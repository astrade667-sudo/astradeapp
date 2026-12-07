-- =============================================================================
-- WITHDRAWAL FEATURE MIGRATION
-- Adds withdrawal_requests table and approval/rejection stored procedures
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Create withdrawal_status enum
-- -----------------------------------------------------------------------------
CREATE TYPE withdrawal_status AS ENUM ('pending', 'approved', 'rejected');

-- -----------------------------------------------------------------------------
-- 2. Create withdrawal_requests table
-- -----------------------------------------------------------------------------
CREATE TABLE public.withdrawal_requests (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE CASCADE,

    -- Amount fields (consistent naming with deposits)
    amount_requested NUMERIC(15, 2) NOT NULL,  -- What user wants to withdraw
    approved_amount NUMERIC(15, 2),            -- What admin approves (may differ)

    -- Bank details for withdrawal
    bank_account_name TEXT NOT NULL,
    bank_account_number TEXT NOT NULL,
    bank_ifsc_code TEXT NOT NULL,
    bank_name TEXT NOT NULL,

    -- Status tracking
    status withdrawal_status DEFAULT 'pending' NOT NULL,

    -- Admin review
    admin_notes TEXT,
    reviewed_at TIMESTAMPTZ,
    reviewed_by UUID REFERENCES public.user_profiles(id),

    -- Timestamps
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

-- Indexes for performance
CREATE INDEX idx_withdrawal_requests_user_id ON public.withdrawal_requests(user_id);
CREATE INDEX idx_withdrawal_requests_status ON public.withdrawal_requests(status);
CREATE INDEX idx_withdrawal_requests_created_at ON public.withdrawal_requests(created_at DESC);

-- Comments for documentation
COMMENT ON TABLE public.withdrawal_requests IS 'User withdrawal requests with bank details';
COMMENT ON COLUMN public.withdrawal_requests.amount_requested IS 'Amount user wants to withdraw';
COMMENT ON COLUMN public.withdrawal_requests.approved_amount IS 'Amount admin approves for withdrawal';

-- -----------------------------------------------------------------------------
-- 3. Function: Approve withdrawal (atomic transaction)
-- Deducts from user balance and creates transaction record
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

-- -----------------------------------------------------------------------------
-- 4. Function: Reject withdrawal
-- Marks withdrawal as rejected without changing balance
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reject_withdrawal(
    p_withdrawal_id UUID,
    p_admin_id UUID,
    p_admin_notes TEXT DEFAULT NULL
)
RETURNS JSON AS $$
DECLARE
    v_withdrawal RECORD;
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

    -- Update withdrawal request
    UPDATE public.withdrawal_requests
    SET
        status = 'rejected',
        admin_notes = p_admin_notes,
        reviewed_at = NOW(),
        reviewed_by = p_admin_id,
        updated_at = NOW()
    WHERE id = p_withdrawal_id;

    RETURN json_build_object(
        'success', TRUE,
        'withdrawal_id', p_withdrawal_id,
        'user_id', v_withdrawal.user_id
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- -----------------------------------------------------------------------------
-- 5. Grant permissions
-- -----------------------------------------------------------------------------
GRANT EXECUTE ON FUNCTION public.approve_withdrawal TO authenticated;
GRANT EXECUTE ON FUNCTION public.reject_withdrawal TO authenticated;

-- Grant table access
GRANT SELECT, INSERT ON public.withdrawal_requests TO authenticated;

-- -----------------------------------------------------------------------------
-- 6. Row Level Security (RLS) Policies
-- -----------------------------------------------------------------------------
ALTER TABLE public.withdrawal_requests ENABLE ROW LEVEL SECURITY;

-- Users can view their own withdrawal requests
CREATE POLICY "Users can view own withdrawal requests"
    ON public.withdrawal_requests FOR SELECT
    TO authenticated
    USING (auth.uid() = user_id);

-- Users can create withdrawal requests
CREATE POLICY "Users can create withdrawal requests"
    ON public.withdrawal_requests FOR INSERT
    TO authenticated
    WITH CHECK (auth.uid() = user_id);

-- Admins can view all withdrawal requests
CREATE POLICY "Admins can view all withdrawal requests"
    ON public.withdrawal_requests FOR SELECT
    TO authenticated
    USING (public.is_admin(auth.uid()));

-- Admins can update withdrawal requests (for approval/rejection)
CREATE POLICY "Admins can update withdrawal requests"
    ON public.withdrawal_requests FOR UPDATE
    TO authenticated
    USING (public.is_admin(auth.uid()));
