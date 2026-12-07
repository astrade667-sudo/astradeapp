-- Migration: Ledger integrity — append-only journal, atomic apply, tamper tripwire
-- Created: 2026-08-10
-- Description: Piece 1/3 of the trade-history + integrity design. Adds an atomic
--   apply_ledger_entry() function, makes wallet_transactions append-only, adds a
--   tripwire that journals any wallet_balance change made outside the function,
--   and stops admins editing balances directly via RLS.
--
-- NOTE: The task brief for this migration named the file 009_ledger_integrity.sql,
-- but 009_add_flat_brokerage_setting.sql and 010_add_market_overrides.sql already
-- exist and are committed on this branch (and main). To avoid colliding with /
-- shadowing those already-applied migrations, this file is numbered 011 instead,
-- continuing the existing sequence. No other content deviates from the brief.

-- =============================================================================
-- STEP 1: New transaction types.
-- ADD VALUE cannot run inside a transaction block; keep these as the first
-- standalone statements of the migration (each is implicitly auto-committed).
-- =============================================================================

ALTER TYPE transaction_type ADD VALUE IF NOT EXISTS 'brokerage';
ALTER TYPE transaction_type ADD VALUE IF NOT EXISTS 'unreconciled';

-- =============================================================================
-- STEP 2: Atomic apply function.
-- Update the balance and journal it in one transaction. SECURITY DEFINER so it
-- runs as owner (bypasses RLS). The txn-local GUC app.ledger_writing tells the
-- tripwire "this change is accounted for".
-- =============================================================================

CREATE OR REPLACE FUNCTION public.apply_ledger_entry(
    p_user_id      uuid,
    p_type         transaction_type,
    p_delta        numeric,
    p_description  text,
    p_reference_id uuid,
    p_created_by   uuid
) RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_before numeric;
    v_after  numeric;
BEGIN
    -- true = txn-local: this GUC resets at transaction end (not statement end),
    -- so it stays 'on' for the rest of THIS transaction only. A same-transaction
    -- out-of-band balance write after this point would be masked from the
    -- tripwire; acceptable here because each Supabase RPC call runs in its own
    -- transaction, so nothing else can piggyback on this one.
    PERFORM set_config('app.ledger_writing', 'on', true);

    SELECT wallet_balance INTO v_before
    FROM public.user_profiles WHERE id = p_user_id FOR UPDATE;
    IF v_before IS NULL THEN
        RAISE EXCEPTION 'user % not found', p_user_id;
    END IF;

    v_after := v_before + p_delta;

    UPDATE public.user_profiles SET wallet_balance = v_after WHERE id = p_user_id;

    INSERT INTO public.wallet_transactions
        (user_id, transaction_type, amount, balance_before, balance_after,
         reference_id, description, created_by)
    VALUES
        (p_user_id, p_type, p_delta, v_before, v_after,
         p_reference_id, p_description, p_created_by);

    RETURN json_build_object('balance_before', v_before, 'balance_after', v_after);
END;
$$;

GRANT EXECUTE ON FUNCTION public.apply_ledger_entry TO authenticated;

-- =============================================================================
-- STEP 3: Append-only trigger for wallet_transactions.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.wallet_txn_no_mutate()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'wallet_transactions is append-only (attempted %)', TG_OP;
END;
$$;

DROP TRIGGER IF EXISTS wallet_txn_append_only ON public.wallet_transactions;
CREATE TRIGGER wallet_txn_append_only
    BEFORE UPDATE OR DELETE ON public.wallet_transactions
    FOR EACH ROW EXECUTE FUNCTION public.wallet_txn_no_mutate();

-- =============================================================================
-- STEP 4: Tamper tripwire.
-- Any wallet_balance change NOT made through apply_ledger_entry (which sets the
-- GUC) gets a loud 'unreconciled' ledger row naming the DB role that did it.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.user_balance_tripwire()
RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER AS $$
BEGIN
    IF NEW.wallet_balance IS DISTINCT FROM OLD.wallet_balance
       AND current_setting('app.ledger_writing', true) IS DISTINCT FROM 'on' THEN
        INSERT INTO public.wallet_transactions
            (user_id, transaction_type, amount, balance_before, balance_after,
             reference_id, description, created_by)
        VALUES
            (NEW.id, 'unreconciled', NEW.wallet_balance - OLD.wallet_balance,
             OLD.wallet_balance, NEW.wallet_balance, NULL,
             '⚠️ balance changed outside apply_ledger_entry by role=' || session_user,
             NEW.id);
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS user_balance_tripwire ON public.user_profiles;
CREATE TRIGGER user_balance_tripwire
    AFTER UPDATE OF wallet_balance ON public.user_profiles
    FOR EACH ROW EXECUTE FUNCTION public.user_balance_tripwire();

-- =============================================================================
-- STEP 5: Tighten admin RLS so direct balance edits are blocked.
-- Admins may edit profiles but NOT wallet_balance/role directly; those must go
-- through apply_ledger_entry / admin_adjust_balance (SECURITY DEFINER).
-- =============================================================================

DROP POLICY IF EXISTS "Admins can update all profiles" ON public.user_profiles;
CREATE POLICY "Admins can update all profiles"
    ON public.user_profiles FOR UPDATE
    TO authenticated
    USING (public.is_admin(auth.uid()))
    WITH CHECK (
        public.is_admin(auth.uid()) AND
        wallet_balance = (SELECT up.wallet_balance FROM public.user_profiles up WHERE up.id = user_profiles.id) AND
        role = (SELECT up.role FROM public.user_profiles up WHERE up.id = user_profiles.id)
    );

-- =============================================================================
-- STEP 6 (fix round 1): Suppress the tripwire for pre-existing SECURITY DEFINER
-- functions that already write their own correct wallet_transactions row.
--
-- approve_deposit (001_initial_schema.sql), admin_adjust_balance
-- (001_initial_schema.sql), and approve_withdrawal (004_add_withdrawal_feature.sql)
-- all UPDATE user_profiles.wallet_balance directly and INSERT their own ledger
-- row, but none of them set app.ledger_writing — so the Step 4 tripwire fired a
-- spurious 'unreconciled' row on every legitimate deposit/withdrawal/admin
-- adjustment, duplicating the balance transition and breaking chain continuity.
--
-- Each function body below is copied VERBATIM from its source migration, with
-- exactly one line added — `PERFORM set_config('app.ledger_writing', 'on',
-- true);` immediately before the balance-changing UPDATE — to tell the tripwire
-- "this write is already accounted for". No other logic changes.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Function: Approve deposit (atomic transaction) — verbatim from
-- 001_initial_schema.sql, + app.ledger_writing GUC before the balance UPDATE.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.approve_deposit(
    p_deposit_id UUID,
    p_approved_amount NUMERIC,
    p_admin_id UUID,
    p_admin_notes TEXT DEFAULT NULL
)
RETURNS JSON AS $$
DECLARE
    v_deposit RECORD;
    v_user RECORD;
    v_balance_before NUMERIC;
    v_balance_after NUMERIC;
    v_transaction_id UUID;
BEGIN
    -- Lock the deposit request row
    SELECT * INTO v_deposit
    FROM public.deposit_requests
    WHERE id = p_deposit_id
    FOR UPDATE;

    -- Check if deposit exists
    IF NOT FOUND THEN
        RETURN json_build_object(
            'success', FALSE,
            'error', 'Deposit request not found'
        );
    END IF;

    -- Check if already processed
    IF v_deposit.status != 'pending' THEN
        RETURN json_build_object(
            'success', FALSE,
            'error', 'Deposit request already processed',
            'current_status', v_deposit.status
        );
    END IF;

    -- Lock the user row and get current balance
    SELECT * INTO v_user
    FROM public.user_profiles
    WHERE id = v_deposit.user_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN json_build_object(
            'success', FALSE,
            'error', 'User not found'
        );
    END IF;

    v_balance_before := v_user.wallet_balance;
    v_balance_after := v_balance_before + p_approved_amount;

    -- Update deposit request
    UPDATE public.deposit_requests
    SET
        status = 'approved',
        approved_amount = p_approved_amount,
        admin_notes = p_admin_notes,
        reviewed_at = NOW(),
        reviewed_by = p_admin_id
    WHERE id = p_deposit_id;

    -- Update user wallet balance
    PERFORM set_config('app.ledger_writing', 'on', true);
    UPDATE public.user_profiles
    SET
        wallet_balance = v_balance_after,
        updated_at = NOW()
    WHERE id = v_deposit.user_id;

    -- Create wallet transaction record
    INSERT INTO public.wallet_transactions (
        user_id,
        transaction_type,
        amount,
        balance_before,
        balance_after,
        reference_id,
        description,
        created_by
    ) VALUES (
        v_deposit.user_id,
        'deposit',
        p_approved_amount,
        v_balance_before,
        v_balance_after,
        p_deposit_id,
        'Deposit approved - Ref: ' || v_deposit.payment_reference,
        p_admin_id
    )
    RETURNING id INTO v_transaction_id;

    RETURN json_build_object(
        'success', TRUE,
        'deposit_id', p_deposit_id,
        'transaction_id', v_transaction_id,
        'user_id', v_deposit.user_id,
        'amount', p_approved_amount,
        'balance_before', v_balance_before,
        'balance_after', v_balance_after
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- -----------------------------------------------------------------------------
-- Function: Admin adjust user balance — verbatim from 001_initial_schema.sql,
-- + app.ledger_writing GUC before the balance UPDATE.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_adjust_balance(
    p_user_id UUID,
    p_amount NUMERIC,
    p_admin_id UUID,
    p_description TEXT
)
RETURNS JSON AS $$
DECLARE
    v_user RECORD;
    v_balance_before NUMERIC;
    v_balance_after NUMERIC;
    v_transaction_type transaction_type;
    v_transaction_id UUID;
BEGIN
    -- Lock the user row
    SELECT * INTO v_user
    FROM public.user_profiles
    WHERE id = p_user_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN json_build_object(
            'success', FALSE,
            'error', 'User not found'
        );
    END IF;

    v_balance_before := v_user.wallet_balance;
    v_balance_after := v_balance_before + p_amount;

    -- Prevent negative balance
    IF v_balance_after < 0 THEN
        RETURN json_build_object(
            'success', FALSE,
            'error', 'Insufficient balance',
            'current_balance', v_balance_before,
            'requested_debit', ABS(p_amount)
        );
    END IF;

    -- Determine transaction type
    IF p_amount >= 0 THEN
        v_transaction_type := 'admin_credit';
    ELSE
        v_transaction_type := 'admin_debit';
    END IF;

    -- Update user balance
    PERFORM set_config('app.ledger_writing', 'on', true);
    UPDATE public.user_profiles
    SET
        wallet_balance = v_balance_after,
        updated_at = NOW()
    WHERE id = p_user_id;

    -- Create transaction record
    INSERT INTO public.wallet_transactions (
        user_id,
        transaction_type,
        amount,
        balance_before,
        balance_after,
        description,
        created_by
    ) VALUES (
        p_user_id,
        v_transaction_type,
        p_amount,
        v_balance_before,
        v_balance_after,
        p_description,
        p_admin_id
    )
    RETURNING id INTO v_transaction_id;

    RETURN json_build_object(
        'success', TRUE,
        'transaction_id', v_transaction_id,
        'user_id', p_user_id,
        'amount', p_amount,
        'balance_before', v_balance_before,
        'balance_after', v_balance_after
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- -----------------------------------------------------------------------------
-- Function: Approve withdrawal (atomic transaction) — verbatim from
-- 004_add_withdrawal_feature.sql, + app.ledger_writing GUC before the balance
-- UPDATE.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.approve_withdrawal(
    p_withdrawal_id UUID,
    p_approved_amount NUMERIC,
    p_admin_id UUID,
    p_admin_notes TEXT DEFAULT NULL
)
RETURNS JSON AS $$
DECLARE
    v_withdrawal RECORD;
    v_user RECORD;
    v_balance_before NUMERIC;
    v_balance_after NUMERIC;
    v_transaction_id UUID;
BEGIN
    -- Lock the withdrawal request row
    SELECT * INTO v_withdrawal
    FROM public.withdrawal_requests
    WHERE id = p_withdrawal_id
    FOR UPDATE;

    -- Check if withdrawal exists
    IF NOT FOUND THEN
        RETURN json_build_object(
            'success', FALSE,
            'error', 'Withdrawal request not found'
        );
    END IF;

    -- Check if already processed
    IF v_withdrawal.status != 'pending' THEN
        RETURN json_build_object(
            'success', FALSE,
            'error', 'Withdrawal request already processed',
            'current_status', v_withdrawal.status
        );
    END IF;

    -- Lock the user row and get current balance
    SELECT * INTO v_user
    FROM public.user_profiles
    WHERE id = v_withdrawal.user_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN json_build_object(
            'success', FALSE,
            'error', 'User not found'
        );
    END IF;

    v_balance_before := v_user.wallet_balance;

    -- Check sufficient balance
    IF v_balance_before < p_approved_amount THEN
        RETURN json_build_object(
            'success', FALSE,
            'error', 'Insufficient balance',
            'available_balance', v_balance_before,
            'requested_amount', p_approved_amount
        );
    END IF;

    -- Calculate new balance (DEDUCT for withdrawal)
    v_balance_after := v_balance_before - p_approved_amount;

    -- Update withdrawal request
    UPDATE public.withdrawal_requests
    SET
        status = 'approved',
        approved_amount = p_approved_amount,
        admin_notes = p_admin_notes,
        reviewed_at = NOW(),
        reviewed_by = p_admin_id,
        updated_at = NOW()
    WHERE id = p_withdrawal_id;

    -- Update user wallet balance (DEDUCT)
    PERFORM set_config('app.ledger_writing', 'on', true);
    UPDATE public.user_profiles
    SET
        wallet_balance = v_balance_after,
        updated_at = NOW()
    WHERE id = v_withdrawal.user_id;

    -- Create wallet transaction record
    INSERT INTO public.wallet_transactions (
        user_id,
        transaction_type,
        amount,
        balance_before,
        balance_after,
        reference_id,
        description,
        created_by
    ) VALUES (
        v_withdrawal.user_id,
        'withdrawal',
        -p_approved_amount,  -- Negative for withdrawal
        v_balance_before,
        v_balance_after,
        p_withdrawal_id,
        'Withdrawal approved - Bank: ' || v_withdrawal.bank_name || ' (' || v_withdrawal.bank_account_number || ')',
        p_admin_id
    )
    RETURNING id INTO v_transaction_id;

    RETURN json_build_object(
        'success', TRUE,
        'withdrawal_id', p_withdrawal_id,
        'transaction_id', v_transaction_id,
        'user_id', v_withdrawal.user_id,
        'amount', p_approved_amount,
        'balance_before', v_balance_before,
        'balance_after', v_balance_after,
        'available_balance', v_balance_after
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
