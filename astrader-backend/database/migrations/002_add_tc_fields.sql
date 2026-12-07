-- Migration: Add Terms & Conditions acceptance tracking to user_profiles
-- Created: 2025-12-21
-- Description: Adds columns to track when users accept T&C and privacy policy

-- Add T&C acceptance tracking columns
ALTER TABLE user_profiles
ADD COLUMN IF NOT EXISTS tc_accepted BOOLEAN DEFAULT FALSE,
ADD COLUMN IF NOT EXISTS tc_accepted_at TIMESTAMPTZ,
ADD COLUMN IF NOT EXISTS tc_version VARCHAR(20) DEFAULT '1.0',
ADD COLUMN IF NOT EXISTS privacy_accepted BOOLEAN DEFAULT FALSE,
ADD COLUMN IF NOT EXISTS privacy_accepted_at TIMESTAMPTZ;

-- Create index for faster lookups of users who haven't accepted T&C
CREATE INDEX IF NOT EXISTS idx_user_profiles_tc_accepted ON user_profiles(tc_accepted);

-- Add comment explaining the columns
COMMENT ON COLUMN user_profiles.tc_accepted IS 'Whether user has accepted Terms & Conditions';
COMMENT ON COLUMN user_profiles.tc_accepted_at IS 'Timestamp when user accepted T&C';
COMMENT ON COLUMN user_profiles.tc_version IS 'Version of T&C that was accepted';
COMMENT ON COLUMN user_profiles.privacy_accepted IS 'Whether user has accepted Privacy Policy';
COMMENT ON COLUMN user_profiles.privacy_accepted_at IS 'Timestamp when user accepted Privacy Policy';
