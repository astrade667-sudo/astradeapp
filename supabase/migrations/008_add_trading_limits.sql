-- Migration: Add trading limits and custom settings for users
-- Created: 2025-12-29
-- Description: Add columns for user-specific trading limits and custom settings overrides

-- Add trading limit columns to user_profiles
ALTER TABLE user_profiles
ADD COLUMN IF NOT EXISTS daily_trade_limit DECIMAL(15,2),
ADD COLUMN IF NOT EXISTS weekly_trade_limit DECIMAL(15,2),
ADD COLUMN IF NOT EXISTS max_position_size DECIMAL(15,2),
ADD COLUMN IF NOT EXISTS custom_settings_updated_at TIMESTAMPTZ,
ADD COLUMN IF NOT EXISTS custom_settings_updated_by UUID REFERENCES user_profiles(id);

-- Add comments for documentation
COMMENT ON COLUMN user_profiles.daily_trade_limit IS 'Maximum trade volume per day (NULL = no limit)';
COMMENT ON COLUMN user_profiles.weekly_trade_limit IS 'Maximum trade volume per week (NULL = no limit)';
COMMENT ON COLUMN user_profiles.max_position_size IS 'Maximum single position size (NULL = no limit)';
COMMENT ON COLUMN user_profiles.custom_settings_updated_at IS 'Timestamp when custom settings were last updated';
COMMENT ON COLUMN user_profiles.custom_settings_updated_by IS 'Admin user who last updated custom settings';

-- Create platform_settings table if it doesn't exist
CREATE TABLE IF NOT EXISTS platform_settings (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    setting_key VARCHAR(100) UNIQUE NOT NULL,
    setting_value TEXT NOT NULL,
    description TEXT,
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    updated_by UUID REFERENCES user_profiles(id)
);

-- Add setting_type column if it doesn't exist (for existing tables)
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'platform_settings'
        AND column_name = 'setting_type'
    ) THEN
        ALTER TABLE platform_settings ADD COLUMN setting_type VARCHAR(50) NOT NULL DEFAULT 'string';
    END IF;
END $$;

-- Insert default platform settings if they don't exist
INSERT INTO platform_settings (setting_key, setting_value, setting_type, description)
VALUES
    ('master_brokerage_rate', '0.0003', 'number', 'Platform-wide brokerage rate (0.03%)'),
    ('min_brokerage_amount', '1.0', 'number', 'Minimum brokerage charge in rupees'),
    ('intraday_margin_rate', '0.20', 'number', 'Intraday margin requirement (20%)'),
    ('carryforward_margin_rate', '0.50', 'number', 'Carry forward margin requirement (50%)')
ON CONFLICT (setting_key) DO NOTHING;

-- Add comments
COMMENT ON TABLE platform_settings IS 'Platform-wide configuration settings';
COMMENT ON COLUMN platform_settings.setting_key IS 'Unique identifier for the setting';
COMMENT ON COLUMN platform_settings.setting_value IS 'The setting value stored as text';
COMMENT ON COLUMN platform_settings.setting_type IS 'Data type hint for the value';
