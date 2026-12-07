"""
Supabase client initialization.
Provides both sync and async clients for different use cases.
"""

import asyncio
from functools import lru_cache
from typing import Optional

from supabase import Client, create_client
from supabase.lib.client_options import ClientOptions

from app.core.config import settings


_supabase_client: Optional[Client] = None
_supabase_anon_client: Optional[Client] = None


def get_supabase_client() -> Client:
    """
    Get cached Supabase client for regular operations.

    Uses the service_role key for backend operations,
    which bypasses RLS for admin tasks.
    """
    global _supabase_client

    if _supabase_client is None:
        # Validate credentials
        if not settings.supabase_url or not settings.supabase_service_role_key:
            raise ValueError("Supabase URL and service role key must be set in environment variables")

        if settings.supabase_url.startswith("https://your-project"):
            raise ValueError("Please update SUPABASE_URL in .env with your actual Supabase project URL")

        if settings.supabase_service_role_key.startswith("your-"):
            raise ValueError("Please update SUPABASE_SERVICE_ROLE_KEY in .env with your actual key")

        _supabase_client = create_client(
            settings.supabase_url,
            settings.supabase_service_role_key,
            options=ClientOptions(
                auto_refresh_token=False,
                persist_session=False,
            )
        )

    return _supabase_client


def get_supabase_anon_client() -> Client:
    """
    Get cached Supabase client with anon key.

    Use this for operations that should respect RLS policies.
    """
    global _supabase_anon_client

    if _supabase_anon_client is None:
        # Validate credentials
        if not settings.supabase_url or not settings.supabase_anon_key:
            raise ValueError("Supabase URL and anon key must be set in environment variables")

        if settings.supabase_url.startswith("https://your-project"):
            raise ValueError("Please update SUPABASE_URL in .env with your actual Supabase project URL")

        if settings.supabase_anon_key.startswith("your-"):
            raise ValueError("Please update SUPABASE_ANON_KEY in .env with your actual key")

        _supabase_anon_client = create_client(
            settings.supabase_url,
            settings.supabase_anon_key,
            options=ClientOptions(
                auto_refresh_token=False,
                persist_session=False,
            )
        )

    return _supabase_anon_client


# Lazy property-like access for convenience
class SupabaseClientProxy:
    """Proxy object that lazily creates Supabase client on first access."""

    def __getattr__(self, name):
        client = get_supabase_client()
        return getattr(client, name)


class SupabaseAnonClientProxy:
    """Proxy object that lazily creates Supabase anon client on first access."""

    def __getattr__(self, name):
        client = get_supabase_anon_client()
        return getattr(client, name)


# Convenience instances for direct import
supabase = SupabaseClientProxy()
supabase_anon = SupabaseAnonClientProxy()


async def sb(query):
    """Execute a synchronous Supabase/PostgREST query off the event loop.

    The Supabase Python client is synchronous; calling ``.execute()`` directly
    inside an async endpoint blocks the entire asyncio event loop — freezing
    every other in-flight request — for the whole DB round-trip. Passing the
    query builder here offloads that blocking call to a worker thread instead.

    Usage:
        resp = await sb(supabase.table("x").select("*").eq("id", value))
        rows = resp.data
    """
    return await asyncio.to_thread(query.execute)
