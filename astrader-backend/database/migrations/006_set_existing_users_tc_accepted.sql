-- Migration: Set tc_accepted for all existing users
-- Created: 2025-12-29
-- Description: Update all existing users to have tc_accepted = true since they're already using the platform
--              Also ensure proper defaults for future users

-- First, ensure columns exist with proper defaults for NEW users
ALTER TABLE user_profiles
ALTER COLUMN tc_accepted SET DEFAULT false,
ALTER COLUMN privacy_accepted SET DEFAULT false,
ALTER COLUMN tc_version SET DEFAULT '1.0';

-- Update all EXISTING users who don't have tc_accepted set
-- This grandfathers in users who were already using the platform
UPDATE user_profiles
SET
    tc_accepted = true,
    tc_accepted_at = COALESCE(tc_accepted_at, created_at),
    tc_version = COALESCE(tc_version, '1.0'),
    privacy_accepted = true,
    privacy_accepted_at = COALESCE(privacy_accepted_at, created_at)
WHERE
    tc_accepted IS NULL
    OR tc_accepted = false;

-- Add comments for documentation
COMMENT ON COLUMN user_profiles.tc_accepted IS 'Whether user has accepted Terms & Conditions (default: false for new users)';
COMMENT ON COLUMN user_profiles.tc_accepted_at IS 'Timestamp when user accepted Terms & Conditions';
COMMENT ON COLUMN user_profiles.tc_version IS 'Version of T&C that user accepted (default: 1.0)';
COMMENT ON COLUMN user_profiles.privacy_accepted IS 'Whether user has accepted Privacy Policy (default: false for new users)';
COMMENT ON COLUMN user_profiles.privacy_accepted_at IS 'Timestamp when user accepted Privacy Policy';
