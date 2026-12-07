-- Migration: Add flat_brokerage_amount setting
-- Created: 2026-03-31
-- Description: Insert flat brokerage setting for existing deployments.
--              The trading engine uses this as the per-trade brokerage (default ₹50).

INSERT INTO platform_settings (setting_key, setting_value, data_type, description)
VALUES
    ('flat_brokerage_amount', '50', 'number', 'Flat brokerage per trade in INR (applied to all trades)')
ON CONFLICT (setting_key) DO NOTHING;
