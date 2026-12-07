-- Add USDT as a distinct deposit method and configure its receiving wallet.
ALTER TYPE payment_method_type ADD VALUE IF NOT EXISTS 'usdt';

INSERT INTO public.platform_settings (setting_key, setting_value, description)
VALUES
    ('payment_usdt_enabled', 'false', 'Show the USDT payment method in the deposit modal'),
    ('payment_usdt_qr_image', '', 'USDT receiving wallet QR as a base64 data URI'),
    ('payment_usdt_network', '', 'Blockchain network for USDT deposits, e.g. TRC20'),
    ('payment_usdt_wallet_address', '', 'Optional USDT receiving wallet address')
ON CONFLICT (setting_key) DO NOTHING;

-- Email/password signups store phone as user metadata rather than auth.users.phone.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO public.user_profiles (id, email, phone_number, full_name)
    VALUES (
        NEW.id,
        NEW.email,
        COALESCE(
            NEW.phone,
            NULLIF(BTRIM(NEW.raw_user_meta_data->>'phone_number'), '')
        ),
        COALESCE(NEW.raw_user_meta_data->>'full_name', '')
    );
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
