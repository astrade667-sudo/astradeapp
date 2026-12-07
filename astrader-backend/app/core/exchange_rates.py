"""Fetch and briefly cache the USDT/INR spot rate used for deposit quotes."""

import asyncio
import logging
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Mapping, Optional

import httpx

logger = logging.getLogger(__name__)

COINGECKO_SIMPLE_PRICE_URL = "https://api.coingecko.com/api/v3/simple/price"
QUOTE_CACHE_SECONDS = 15
QUOTE_TIMEOUT_SECONDS = 5


@dataclass(frozen=True)
class UsdtInrQuote:
    rate: Decimal
    fetched_at: datetime


class QuoteUnavailableError(Exception):
    """Raised when a valid live quote cannot be retrieved."""


_cached_quote: Optional[UsdtInrQuote] = None
_cache_updated_at = 0.0
_cache_lock = asyncio.Lock()


def parse_usdt_inr_rate(payload: object) -> Decimal:
    """Validate a CoinGecko response and match the database's rate precision."""
    if not isinstance(payload, Mapping):
        raise ValueError("CoinGecko response must be an object")
    tether = payload.get("tether")
    if not isinstance(tether, Mapping):
        raise ValueError("CoinGecko response is missing Tether pricing")

    try:
        rate = Decimal(str(tether["inr"])).quantize(
            Decimal("0.00000001"),
            rounding=ROUND_HALF_UP,
        )
    except (InvalidOperation, KeyError, TypeError, ValueError) as exc:
        raise ValueError("CoinGecko returned an invalid USDT/INR rate") from exc

    if not rate.is_finite() or rate <= 0:
        raise ValueError("CoinGecko returned a non-positive USDT/INR rate")
    return rate


async def get_usdt_inr_quote(*, force_refresh: bool = False) -> UsdtInrQuote:
    """Return a short-lived quote, or fetch a fresh one when requested."""
    global _cached_quote, _cache_updated_at

    async with _cache_lock:
        if (
            not force_refresh
            and _cached_quote is not None
            and time.monotonic() - _cache_updated_at < QUOTE_CACHE_SECONDS
        ):
            return _cached_quote

        try:
            async with httpx.AsyncClient(timeout=QUOTE_TIMEOUT_SECONDS) as client:
                response = await client.get(
                    COINGECKO_SIMPLE_PRICE_URL,
                    params={
                        "ids": "tether",
                        "vs_currencies": "inr",
                        "include_last_updated_at": "true",
                    },
                )
                response.raise_for_status()
                rate = parse_usdt_inr_rate(response.json())
        except (
            httpx.HTTPError,
            InvalidOperation,
            KeyError,
            TypeError,
            ValueError,
        ) as exc:
            logger.warning("Unable to retrieve a valid USDT/INR quote: %s", exc)
            raise QuoteUnavailableError from exc

        quote = UsdtInrQuote(rate=rate, fetched_at=datetime.now(timezone.utc))
        _cached_quote = quote
        _cache_updated_at = time.monotonic()
        return quote


def convert_usdt_to_inr(usdt_amount: Decimal, rate: Decimal) -> Decimal:
    """Convert USDT to a whole INR amount using standard half-up rounding."""
    return (usdt_amount * rate).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
