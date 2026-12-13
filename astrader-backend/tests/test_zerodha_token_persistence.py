from pathlib import Path

import pytest

from app.routers.zerodha_admin import persist_access_token


def test_persist_access_token_replaces_existing_value_and_preserves_other_settings(tmp_path: Path):
    env_path = tmp_path / ".env"
    env_path.write_text(
        "SUPABASE_URL=http://localhost:54321\n"
        "ZERODHA_ACCESS_TOKEN=old-token\n"
        "MARKET_DATA_PROVIDER=zerodha\n",
        encoding="utf-8",
    )

    persist_access_token(env_path, "fresh-token")

    lines = env_path.read_text(encoding="utf-8").splitlines()
    assert lines == [
        "SUPABASE_URL=http://localhost:54321",
        "ZERODHA_ACCESS_TOKEN=fresh-token",
        "MARKET_DATA_PROVIDER=zerodha",
    ]
    assert env_path.stat().st_mode & 0o777 == 0o600


def test_persist_access_token_adds_missing_setting(tmp_path: Path):
    env_path = tmp_path / ".env"
    env_path.write_text("MARKET_DATA_PROVIDER=zerodha\n", encoding="utf-8")

    persist_access_token(env_path, "fresh-token")

    assert env_path.read_text(encoding="utf-8").splitlines() == [
        "MARKET_DATA_PROVIDER=zerodha",
        "ZERODHA_ACCESS_TOKEN=fresh-token",
    ]


def test_persist_access_token_rejects_empty_token(tmp_path: Path):
    with pytest.raises(ValueError, match="cannot be empty"):
        persist_access_token(tmp_path / ".env", "")
