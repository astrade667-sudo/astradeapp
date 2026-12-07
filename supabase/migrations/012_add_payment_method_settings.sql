-- Migration: Admin-configurable deposit payment details
-- Created: 2026-08-14
-- Description: Seeds platform_settings keys for the deposit QR image, UPI ID, and
--              bank transfer details so an admin can change them from the admin
--              panel without a code deploy.
--
-- NOTE: platform_settings carries two columns that both mean "type" — data_type
-- (added by migration 005) and setting_type (added by migration 008). This insert
-- names neither, so both column defaults apply and the statement works whether or
-- not 008 has been applied.

INSERT INTO platform_settings (setting_key, setting_value, description)
VALUES
    ('payment_qr_enabled', 'true', 'Show the QR scan method in the deposit modal'),
    ('payment_qr_image', '', 'Active deposit QR as a base64 data URI (empty = frontend uses bundled fallback)'),
    ('payment_qr_payee_name', 'SEKH SAIDARUR RAHAMAN', 'Payee name shown under the deposit QR'),
    ('payment_upi_enabled', 'false', 'Show the UPI ID method in the deposit modal'),
    ('payment_upi_id', '', 'UPI ID users send deposits to'),
    ('payment_upi_payee_name', '', 'Payee name shown beside the UPI ID'),
    ('payment_bank_enabled', 'false', 'Show the bank transfer method in the deposit modal'),
    ('payment_bank_account_name', '', 'Bank account holder name'),
    ('payment_bank_account_number', '', 'Bank account number'),
    ('payment_bank_ifsc', '', 'Bank IFSC code'),
    ('payment_bank_name', '', 'Bank name')
ON CONFLICT (setting_key) DO NOTHING;
