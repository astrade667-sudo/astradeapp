-- Migration: Add market override settings to platform_settings
-- These allow admins to close markets for holidays/festivals

INSERT INTO platform_settings (setting_key, setting_value, data_type, description)
VALUES
    ('market_master_override', 'open', 'string', 'Master market override: open or closed'),
    ('market_override_mcx', 'open', 'string', 'MCX market override: open or closed'),
    ('market_override_nse', 'open', 'string', 'NSE market override: open or closed'),
    ('market_override_nfo', 'open', 'string', 'NFO market override: open or closed'),
    ('market_override_cds', 'open', 'string', 'CDS market override: open or closed'),
    ('market_override_reason', '', 'string', 'Reason for market closure (e.g., Holi)')
ON CONFLICT (setting_key) DO NOTHING;
