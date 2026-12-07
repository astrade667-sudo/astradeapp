-- Migration: Add brokerage calculation system
-- Created: 2025-12-29
-- Description: Add platform_settings table for brokerage configuration and custom user brokerage rates

-- Create platform_settings table for system-wide configuration
CREATE TABLE IF NOT EXISTS platform_settings (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    setting_key VARCHAR(100) UNIQUE NOT NULL,
    setting_value TEXT NOT NULL,
    data_type VARCHAR(20) DEFAULT 'string', -- 'string', 'number', 'boolean', 'json'
    description TEXT,
    updated_by UUID REFERENCES user_profiles(id),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Insert default brokerage settings
INSERT INTO platform_settings (setting_key, setting_value, data_type, description)
VALUES
    ('flat_brokerage_amount', '50', 'number', 'Flat brokerage per trade in INR (applied to all trades)'),
    ('master_brokerage_rate', '0.0003', 'number', 'Legacy brokerage rate (unused - flat brokerage is used instead)'),
    ('brokerage_type', 'flat', 'string', 'Brokerage calculation type (flat)'),
    ('min_brokerage_amount', '1.0', 'number', 'Minimum brokerage amount in INR'),
    ('intraday_margin_rate', '0.20', 'number', 'Margin requirement for intraday positions (20%)'),
    ('carryforward_margin_rate', '0.50', 'number', 'Margin requirement for carry forward positions (50%)')
ON CONFLICT (setting_key) DO NOTHING;

-- Add custom brokerage columns to user_profiles table
ALTER TABLE user_profiles
ADD COLUMN IF NOT EXISTS custom_brokerage_rate DECIMAL(6,5) NULL,
ADD COLUMN IF NOT EXISTS brokerage_type VARCHAR(20) DEFAULT 'percentage',
ADD COLUMN IF NOT EXISTS custom_margin_multiplier DECIMAL(4,2) DEFAULT 1.0;

-- Add comments for documentation
COMMENT ON TABLE platform_settings IS 'System-wide configuration settings for the trading platform';
COMMENT ON COLUMN platform_settings.setting_key IS 'Unique identifier for the setting';
COMMENT ON COLUMN platform_settings.setting_value IS 'Value stored as text, cast based on data_type';
COMMENT ON COLUMN platform_settings.data_type IS 'Type of value: string, number, boolean, or json';
COMMENT ON COLUMN user_profiles.custom_brokerage_rate IS 'Custom brokerage rate override for specific users (NULL uses master rate)';
COMMENT ON COLUMN user_profiles.brokerage_type IS 'Brokerage calculation method (percentage or flat)';
COMMENT ON COLUMN user_profiles.custom_margin_multiplier IS 'Multiplier for margin requirements (1.0 = default, 2.0 = double margin)';

-- Create index for faster settings lookup
CREATE INDEX IF NOT EXISTS idx_platform_settings_key ON platform_settings(setting_key);

-- Grant permissions (adjust as needed for your setup)
-- GRANT SELECT ON platform_settings TO authenticated;
-- GRANT ALL ON platform_settings TO service_role;
