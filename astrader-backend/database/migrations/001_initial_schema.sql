-- ASTrade Initial Schema Migration
-- Run this in Supabase SQL Editor or via supabase db push

-- =============================================================================
-- EXTENSIONS
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- =============================================================================
-- ENUMS (Custom Types)
-- =============================================================================

CREATE TYPE user_role AS ENUM ('user', 'admin');
CREATE TYPE user_status AS ENUM ('active', 'suspended', 'blocked');
CREATE TYPE payment_method_type AS ENUM ('upi', 'qr_scan', 'bank');
CREATE TYPE deposit_status AS ENUM ('pending', 'approved', 'rejected');
CREATE TYPE transaction_type AS ENUM (
    'deposit',
    'withdrawal',
    'trade_buy',
    'trade_sell',
    'admin_credit',
    'admin_debit'
);

-- =============================================================================
-- TABLES
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. user_profiles
-- -----------------------------------------------------------------------------
CREATE TABLE public.user_profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    full_name TEXT,
    phone_number TEXT,
    email TEXT,
    wallet_balance NUMERIC(15, 2) DEFAULT 0.00 NOT NULL,
    role user_role DEFAULT 'user' NOT NULL,
    status user_status DEFAULT 'active' NOT NULL,
    kyc_verified BOOLEAN DEFAULT FALSE NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

-- Indexes
CREATE INDEX idx_user_profiles_email ON public.user_profiles(email);
CREATE INDEX idx_user_profiles_phone ON public.user_profiles(phone_number);
CREATE INDEX idx_user_profiles_role ON public.user_profiles(role);

-- -----------------------------------------------------------------------------
-- 2. deposit_requests
-- -----------------------------------------------------------------------------
CREATE TABLE public.deposit_requests (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE CASCADE,
    amount_claimed NUMERIC(15, 2) NOT NULL,
    payment_method payment_method_type NOT NULL,
    payment_reference TEXT NOT NULL,
    payment_proof_url TEXT,
    status deposit_status DEFAULT 'pending' NOT NULL,
    approved_amount NUMERIC(15, 2),
    admin_notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
    reviewed_at TIMESTAMPTZ,
    reviewed_by UUID REFERENCES public.user_profiles(id)
);

-- Indexes
CREATE INDEX idx_deposit_requests_user_id ON public.deposit_requests(user_id);
CREATE INDEX idx_deposit_requests_status ON public.deposit_requests(status);
CREATE INDEX idx_deposit_requests_created_at ON public.deposit_requests(created_at DESC);

-- -----------------------------------------------------------------------------
-- 3. wallet_transactions
-- -----------------------------------------------------------------------------
CREATE TABLE public.wallet_transactions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE CASCADE,
    transaction_type transaction_type NOT NULL,
    amount NUMERIC(15, 2) NOT NULL,
    balance_before NUMERIC(15, 2) NOT NULL,
    balance_after NUMERIC(15, 2) NOT NULL,
    reference_id UUID,
    description TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
    created_by UUID NOT NULL REFERENCES public.user_profiles(id)
);

-- Indexes
CREATE INDEX idx_wallet_transactions_user_id ON public.wallet_transactions(user_id);
CREATE INDEX idx_wallet_transactions_type ON public.wallet_transactions(transaction_type);
CREATE INDEX idx_wallet_transactions_created_at ON public.wallet_transactions(created_at DESC);
CREATE INDEX idx_wallet_transactions_reference ON public.wallet_transactions(reference_id);

-- -----------------------------------------------------------------------------
-- 4. payment_methods
-- -----------------------------------------------------------------------------
CREATE TABLE public.payment_methods (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    method_type payment_method_type NOT NULL,
    upi_id TEXT,
    qr_code_image TEXT,
    account_holder_name TEXT,
    bank_name TEXT,
    account_number TEXT,
    ifsc_code TEXT,
    is_active BOOLEAN DEFAULT TRUE NOT NULL,
    display_order INTEGER DEFAULT 0 NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

-- Index
CREATE INDEX idx_payment_methods_active ON public.payment_methods(is_active, display_order);

-- =============================================================================
-- FUNCTIONS
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Function: Update updated_at timestamp
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- -----------------------------------------------------------------------------
-- Function: Auto-create user profile on auth signup
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO public.user_profiles (id, email, phone_number, full_name)
    VALUES (
        NEW.id,
        NEW.email,
        NEW.phone,
        COALESCE(NEW.raw_user_meta_data->>'full_name', '')
    );
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- -----------------------------------------------------------------------------
-- Function: Approve deposit (atomic transaction)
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
-- Function: Reject deposit
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reject_deposit(
    p_deposit_id UUID,
    p_admin_id UUID,
    p_admin_notes TEXT DEFAULT NULL
)
RETURNS JSON AS $$
DECLARE
    v_deposit RECORD;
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

    -- Update deposit request
    UPDATE public.deposit_requests
    SET
        status = 'rejected',
        admin_notes = p_admin_notes,
        reviewed_at = NOW(),
        reviewed_by = p_admin_id
    WHERE id = p_deposit_id;

    RETURN json_build_object(
        'success', TRUE,
        'deposit_id', p_deposit_id,
        'user_id', v_deposit.user_id
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- -----------------------------------------------------------------------------
-- Function: Admin adjust user balance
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
-- Function: Check if user is admin
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_admin(user_id UUID)
RETURNS BOOLEAN AS $$
BEGIN
    RETURN EXISTS (
        SELECT 1 FROM public.user_profiles
        WHERE id = user_id AND role = 'admin'
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

-- =============================================================================
-- TRIGGERS
-- =============================================================================

-- Auto-create user profile on signup
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Update updated_at on user_profiles
CREATE TRIGGER on_user_profiles_updated
    BEFORE UPDATE ON public.user_profiles
    FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- =============================================================================
-- ROW LEVEL SECURITY (RLS) POLICIES
-- =============================================================================

-- Enable RLS on all tables
ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deposit_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_methods ENABLE ROW LEVEL SECURITY;

-- -----------------------------------------------------------------------------
-- user_profiles policies
-- -----------------------------------------------------------------------------

-- Users can read their own profile
CREATE POLICY "Users can view own profile"
    ON public.user_profiles FOR SELECT
    TO authenticated
    USING (auth.uid() = id);

-- Users can update their own profile (except wallet_balance and role)
CREATE POLICY "Users can update own profile"
    ON public.user_profiles FOR UPDATE
    TO authenticated
    USING (auth.uid() = id)
    WITH CHECK (
        auth.uid() = id AND
        wallet_balance = (SELECT wallet_balance FROM public.user_profiles WHERE id = auth.uid()) AND
        role = (SELECT role FROM public.user_profiles WHERE id = auth.uid())
    );

-- Admins can view all profiles
CREATE POLICY "Admins can view all profiles"
    ON public.user_profiles FOR SELECT
    TO authenticated
    USING (public.is_admin(auth.uid()));

-- Admins can update all profiles
CREATE POLICY "Admins can update all profiles"
    ON public.user_profiles FOR UPDATE
    TO authenticated
    USING (public.is_admin(auth.uid()));

-- -----------------------------------------------------------------------------
-- deposit_requests policies
-- -----------------------------------------------------------------------------

-- Users can create their own deposit requests
CREATE POLICY "Users can create deposit requests"
    ON public.deposit_requests FOR INSERT
    TO authenticated
    WITH CHECK (auth.uid() = user_id);

-- Users can view their own deposit requests
CREATE POLICY "Users can view own deposit requests"
    ON public.deposit_requests FOR SELECT
    TO authenticated
    USING (auth.uid() = user_id);

-- Admins can view all deposit requests
CREATE POLICY "Admins can view all deposit requests"
    ON public.deposit_requests FOR SELECT
    TO authenticated
    USING (public.is_admin(auth.uid()));

-- Admins can update deposit requests (for approval/rejection)
CREATE POLICY "Admins can update deposit requests"
    ON public.deposit_requests FOR UPDATE
    TO authenticated
    USING (public.is_admin(auth.uid()));

-- -----------------------------------------------------------------------------
-- wallet_transactions policies
-- -----------------------------------------------------------------------------

-- Users can view their own transactions
CREATE POLICY "Users can view own transactions"
    ON public.wallet_transactions FOR SELECT
    TO authenticated
    USING (auth.uid() = user_id);

-- Admins can view all transactions
CREATE POLICY "Admins can view all transactions"
    ON public.wallet_transactions FOR SELECT
    TO authenticated
    USING (public.is_admin(auth.uid()));

-- Only system functions can insert transactions (via SECURITY DEFINER)
CREATE POLICY "System can insert transactions"
    ON public.wallet_transactions FOR INSERT
    TO authenticated
    WITH CHECK (FALSE); -- Blocked for direct inserts, use functions instead

-- -----------------------------------------------------------------------------
-- payment_methods policies
-- -----------------------------------------------------------------------------

-- Everyone can view active payment methods
CREATE POLICY "Anyone can view active payment methods"
    ON public.payment_methods FOR SELECT
    TO authenticated
    USING (is_active = TRUE);

-- Admins can view all payment methods
CREATE POLICY "Admins can view all payment methods"
    ON public.payment_methods FOR SELECT
    TO authenticated
    USING (public.is_admin(auth.uid()));

-- Admins can insert payment methods
CREATE POLICY "Admins can create payment methods"
    ON public.payment_methods FOR INSERT
    TO authenticated
    WITH CHECK (public.is_admin(auth.uid()));

-- Admins can update payment methods
CREATE POLICY "Admins can update payment methods"
    ON public.payment_methods FOR UPDATE
    TO authenticated
    USING (public.is_admin(auth.uid()));

-- Admins can delete payment methods
CREATE POLICY "Admins can delete payment methods"
    ON public.payment_methods FOR DELETE
    TO authenticated
    USING (public.is_admin(auth.uid()));

-- =============================================================================
-- GRANTS
-- =============================================================================

-- Grant usage on schema
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT USAGE ON SCHEMA public TO anon;

-- Grant access to tables
GRANT SELECT, INSERT, UPDATE ON public.user_profiles TO authenticated;
GRANT SELECT, INSERT ON public.deposit_requests TO authenticated;
GRANT SELECT ON public.wallet_transactions TO authenticated;
GRANT SELECT ON public.payment_methods TO authenticated;

-- Grant execute on functions
GRANT EXECUTE ON FUNCTION public.approve_deposit TO authenticated;
GRANT EXECUTE ON FUNCTION public.reject_deposit TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_adjust_balance TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin TO authenticated;

-- =============================================================================
-- SEED DATA (Optional - for testing)
-- =============================================================================

-- Insert default payment methods (uncomment to use)

INSERT INTO public.payment_methods (method_type, upi_id, display_order) VALUES
('upi', 'astrade@upi', 1);

INSERT INTO public.payment_methods (method_type, qr_code_image, display_order) VALUES
('qr_scan', 'https://your-storage-url/qr-code.png', 2);

INSERT INTO public.payment_methods (
    method_type,
    account_holder_name,
    bank_name,
    account_number,
    ifsc_code,
    display_order
) VALUES (
    'bank',
    'ASTrade Pvt Ltd',
    'HDFC Bank',
    '1234567890123',
    'HDFC0001234',
    3
);

