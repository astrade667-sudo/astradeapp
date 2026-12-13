import asyncio
from datetime import date, timedelta
from types import SimpleNamespace

from app.core.market_provider import Exchange
from app.core.providers.zerodha import ZerodhaMarketProvider


def test_same_symbol_from_different_exchanges_is_preserved(monkeypatch):
    provider = ZerodhaMarketProvider()
    instruments_by_exchange = {
        "NSE": [{
            "tradingsymbol": "NIFTY",
            "instrument_type": "EQ",
            "exchange": "NSE",
            "name": "NIFTY EQUITY",
            "instrument_token": 101,
            "lot_size": 1,
            "tick_size": 0.05,
        }],
        "NFO": [{
            "tradingsymbol": "NIFTY26DECFUT",
            "instrument_type": "FUT",
            "exchange": "NFO",
            "name": "NIFTY FUTURE",
            "instrument_token": 202,
            "lot_size": 75,
            "tick_size": 0.05,
            "expiry": date.today() + timedelta(days=7),
        }],
    }
    provider.kite = SimpleNamespace(
        instruments=lambda exchange: instruments_by_exchange[exchange]
    )
    monkeypatch.setattr(provider, "_filter_top_stocks", lambda items, _limit: items)

    instruments = asyncio.run(
        provider.get_instruments([Exchange.NSE, Exchange.NFO])
    )

    assert set(instruments) == {"NSE:NIFTY", "NFO:NIFTY"}
    assert instruments["NSE:NIFTY"].instrument_token == 101
    assert instruments["NFO:NIFTY"].instrument_token == 202
