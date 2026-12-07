-- Migration: Add notifications system
-- Created: 2025-12-29
-- Description: Create user_notifications table for deposit, withdrawal, and trading event notifications

-- Create user_notifications table
CREATE TABLE IF NOT EXISTS user_notifications (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
    type VARCHAR(50) NOT NULL, -- 'deposit', 'withdrawal', 'order', 'position'
    title VARCHAR(200) NOT NULL,
    message TEXT NOT NULL,
    reference_id UUID, -- Links to deposit_id, withdrawal_id, order_id, etc.
    is_read BOOLEAN DEFAULT false,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    read_at TIMESTAMPTZ
);

-- Create indexes for performance
CREATE INDEX IF NOT EXISTS idx_user_notifications_user_id ON user_notifications(user_id);
CREATE INDEX IF NOT EXISTS idx_user_notifications_created_at ON user_notifications(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_notifications_unread ON user_notifications(user_id, is_read) WHERE is_read = false;

-- Add comments for documentation
COMMENT ON TABLE user_notifications IS 'User notifications for deposits, withdrawals, and trading events';
COMMENT ON COLUMN user_notifications.type IS 'Type of notification: deposit, withdrawal, order, position';
COMMENT ON COLUMN user_notifications.reference_id IS 'UUID reference to the related entity (deposit_id, withdrawal_id, etc.)';
COMMENT ON COLUMN user_notifications.is_read IS 'Whether the user has read this notification';
