ALTER TABLE public.deposit_requests
    ADD COLUMN IF NOT EXISTS usdt_amount NUMERIC(20, 8),
    ADD COLUMN IF NOT EXISTS exchange_rate_inr NUMERIC(20, 8),
    ADD COLUMN IF NOT EXISTS exchange_rate_updated_at TIMESTAMPTZ;

COMMENT ON COLUMN public.deposit_requests.usdt_amount IS
    'USDT amount reported by the user for a USDT deposit';
COMMENT ON COLUMN public.deposit_requests.exchange_rate_inr IS
    'Server-fetched INR value for one USDT at deposit request time';
COMMENT ON COLUMN public.deposit_requests.exchange_rate_updated_at IS
    'Server timestamp when the USDT/INR conversion rate was fetched';
