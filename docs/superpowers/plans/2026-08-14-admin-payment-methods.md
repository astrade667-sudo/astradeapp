# Admin-Configurable Deposit Payment Details — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let an admin set the deposit QR image, UPI ID, and bank details from the admin panel, with independent enable toggles per method, so the deposit modal reflects changes without a redeploy.

**Architecture:** Payment details become rows in the existing `platform_settings` key/value table. The QR image is stored as a base64 data URI so swaps are atomic with no CDN cache to go stale. Two pure functions carry all the logic worth testing — image validation and method assembly — and the routes are thin wrappers over them. Text fields and toggles reuse the existing `PUT /api/admin/settings/platform/{key}` endpoint unchanged.

**Tech Stack:** FastAPI + Supabase/PostgREST (backend), pytest, Next.js 15 App Router + React 19 + Tailwind + shadcn UI (frontend).

**Spec:** `docs/superpowers/specs/2026-08-14-admin-payment-methods-design.md`

## Global Constraints

- Backend runs **Python 3.14**. `imghdr` was removed from the stdlib in 3.13 — do not import it. Do not add Pillow or any new dependency; `python-multipart==0.0.20` is already in `requirements.txt`.
- Every Supabase call must go through `await sb(...)` from `app.core.supabase`. Calling `.execute()` directly blocks the asyncio event loop and freezes every in-flight request.
- Max upload size is **500KB** (`512_000` bytes).
- Accepted image formats are **PNG, JPEG, WebP only**, detected by magic bytes, never by the client-declared content type. SVG must be rejected — it can carry JavaScript and this image renders to every user.
- `platform_settings.setting_value` is `TEXT NOT NULL`. Empty values are `''`, never `NULL`.
- `platform_settings` has **two** type columns: `data_type` (migration 005) and `setting_type` (migration 008). Migration 012 must name neither.
- The public read endpoint must never return a `platform_settings` row outside the `payment_*` namespace, and must never return a disabled method's field values.
- `astrader-frontend/public/payment-qr.png` stays in the repo as the fallback image. Do not delete it.
- Withdrawals are out of scope. Do not modify withdrawal code.
- Backend commands run from `astrader-backend/`, frontend commands from `astrader-frontend/`.

---

### Task 1: Migration — seed the payment settings keys

**Files:**
- Create: `astrader-backend/database/migrations/012_add_payment_method_settings.sql`

**Interfaces:**
- Consumes: nothing.
- Produces: eleven `platform_settings` rows — `payment_qr_enabled`, `payment_qr_image`, `payment_qr_payee_name`, `payment_upi_enabled`, `payment_upi_id`, `payment_upi_payee_name`, `payment_bank_enabled`, `payment_bank_account_name`, `payment_bank_account_number`, `payment_bank_ifsc`, `payment_bank_name`. Every later task reads or writes these exact key names.

- [ ] **Step 1: Write the migration**

```sql
-- Migration: Admin-configurable deposit payment details
-- Created: 2026-08-14
-- Description: Seeds platform_settings keys for the deposit QR image, UPI ID, and
--              bank transfer details so an admin can change them from the admin
--              panel without a code deploy.
--
-- NOTE: platform_settings carries two columns that both mean "type" — data_type
-- (added by migration 005) and setting_type (added by migration 008). This insert
-- names neither, so both column defaults apply and the statement works whether or
-- not 008 has been applied.

INSERT INTO platform_settings (setting_key, setting_value, description)
VALUES
    ('payment_qr_enabled', 'true', 'Show the QR scan method in the deposit modal'),
    ('payment_qr_image', '', 'Active deposit QR as a base64 data URI (empty = frontend uses bundled fallback)'),
    ('payment_qr_payee_name', 'SEKH SAIDARUR RAHAMAN', 'Payee name shown under the deposit QR'),
    ('payment_upi_enabled', 'false', 'Show the UPI ID method in the deposit modal'),
    ('payment_upi_id', '', 'UPI ID users send deposits to'),
    ('payment_upi_payee_name', '', 'Payee name shown beside the UPI ID'),
    ('payment_bank_enabled', 'false', 'Show the bank transfer method in the deposit modal'),
    ('payment_bank_account_name', '', 'Bank account holder name'),
    ('payment_bank_account_number', '', 'Bank account number'),
    ('payment_bank_ifsc', '', 'Bank IFSC code'),
    ('payment_bank_name', '', 'Bank name')
ON CONFLICT (setting_key) DO NOTHING;
```

- [ ] **Step 2: Verify it is re-runnable and matches the existing table**

Read `astrader-backend/database/migrations/005_add_brokerage_system.sql` lines 6–26 and confirm three things: the table has a `UNIQUE` constraint on `setting_key` (so `ON CONFLICT (setting_key)` is valid), `setting_value` is `TEXT NOT NULL` (so `''` is accepted and `NULL` is not), and the insert above names no type column.

The seed reproduces today's behaviour exactly: QR on with the current payee name, UPI and bank off.

- [ ] **Step 3: Commit**

```bash
git add astrader-backend/database/migrations/012_add_payment_method_settings.sql
git commit -m "feat(db): seed platform settings for deposit payment methods"
```

---

### Task 2: Image validation helper

A pure module with no FastAPI or Supabase imports, so it can be tested directly without mocking.

**Files:**
- Create: `astrader-backend/app/core/image_upload.py`
- Test: `astrader-backend/tests/test_payment_settings.py`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `MAX_IMAGE_BYTES: int` = `512_000`
  - `class ImageValidationError(ValueError)`
  - `detect_image_mime(data: bytes) -> str | None`
  - `to_data_uri(data: bytes, max_bytes: int = MAX_IMAGE_BYTES) -> str` — raises `ImageValidationError`

- [ ] **Step 1: Write the failing tests**

Create `astrader-backend/tests/test_payment_settings.py`:

```python
"""Admin-configurable deposit payment details: upload validation and method assembly."""
import pytest

from app.core.image_upload import (
    MAX_IMAGE_BYTES,
    ImageValidationError,
    detect_image_mime,
    to_data_uri,
)

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
JPEG = b"\xff\xd8\xff" + b"\x00" * 64
WEBP = b"RIFF" + (100).to_bytes(4, "little") + b"WEBP" + b"\x00" * 64
SVG = b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'


class TestDetectImageMime:
    def test_png_detected(self):
        assert detect_image_mime(PNG) == "image/png"

    def test_jpeg_detected(self):
        assert detect_image_mime(JPEG) == "image/jpeg"

    def test_webp_detected(self):
        assert detect_image_mime(WEBP) == "image/webp"

    def test_svg_rejected(self):
        # An SVG can carry JavaScript and this image renders to every user.
        assert detect_image_mime(SVG) is None

    def test_text_renamed_as_png_rejected(self):
        assert detect_image_mime(b"this is definitely not an image") is None


class TestToDataUri:
    def test_png_round_trips(self):
        import base64

        uri = to_data_uri(PNG)
        assert uri.startswith("data:image/png;base64,")
        assert base64.b64decode(uri.split(",", 1)[1]) == PNG

    def test_jpeg_gets_jpeg_mime(self):
        assert to_data_uri(JPEG).startswith("data:image/jpeg;base64,")

    def test_empty_file_rejected(self):
        with pytest.raises(ImageValidationError, match="empty"):
            to_data_uri(b"")

    def test_oversized_file_rejected(self):
        oversized = b"\x89PNG\r\n\x1a\n" + b"\x00" * MAX_IMAGE_BYTES
        with pytest.raises(ImageValidationError, match="maximum"):
            to_data_uri(oversized)

    def test_size_limit_is_500kb(self):
        assert MAX_IMAGE_BYTES == 512_000

    def test_svg_rejected_with_helpful_message(self):
        with pytest.raises(ImageValidationError, match="PNG, JPEG, or WebP"):
            to_data_uri(SVG)
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pytest tests/test_payment_settings.py -v`
Expected: collection error — `ModuleNotFoundError: No module named 'app.core.image_upload'`

- [ ] **Step 3: Write the implementation**

Create `astrader-backend/app/core/image_upload.py`:

```python
"""Validation for admin-uploaded images that get stored as base64 data URIs.

The uploaded bytes are sniffed for a real image signature rather than trusted
from the client-declared content type, because this image is rendered to every
user on the deposit screen. SVG is deliberately unsupported: it can carry
JavaScript.

Python 3.13 removed ``imghdr`` from the standard library, so the signatures are
checked by hand. That also avoids pulling in Pillow for a four-line check.
"""

import base64

# 500 KB. Base64 inflates this by ~33% in the stored row.
MAX_IMAGE_BYTES = 512_000

_PNG_MAGIC = b"\x89PNG\r\n\x1a\n"
_JPEG_MAGIC = b"\xff\xd8\xff"


class ImageValidationError(ValueError):
    """Raised when an uploaded file is not an acceptable image."""


def detect_image_mime(data: bytes) -> str | None:
    """Return the MIME type implied by the leading bytes, or None if unsupported."""
    if data.startswith(_PNG_MAGIC):
        return "image/png"
    if data.startswith(_JPEG_MAGIC):
        return "image/jpeg"
    # WebP is a RIFF container: "RIFF" <4-byte size> "WEBP"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def to_data_uri(data: bytes, max_bytes: int = MAX_IMAGE_BYTES) -> str:
    """Validate image bytes and encode them as a data URI.

    Raises:
        ImageValidationError: if the file is empty, too large, or not a
            supported image format.
    """
    if not data:
        raise ImageValidationError("The uploaded file is empty.")

    if len(data) > max_bytes:
        raise ImageValidationError(
            f"Image is {len(data) // 1024}KB. The maximum allowed size is "
            f"{max_bytes // 1024}KB."
        )

    mime = detect_image_mime(data)
    if mime is None:
        raise ImageValidationError(
            "Unsupported image format. Upload a PNG, JPEG, or WebP file."
        )

    encoded = base64.b64encode(data).decode("ascii")
    return f"data:{mime};base64,{encoded}"
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pytest tests/test_payment_settings.py -v`
Expected: 11 passed

- [ ] **Step 5: Commit**

```bash
git add astrader-backend/app/core/image_upload.py astrader-backend/tests/test_payment_settings.py
git commit -m "feat(backend): validate uploaded images by magic bytes, reject SVG"
```

---

### Task 3: Payment method assembly helper

The whitelist that guarantees disabled methods and unrelated settings never reach a user.

**Files:**
- Create: `astrader-backend/app/core/payment_methods.py`
- Modify: `astrader-backend/tests/test_payment_settings.py` (append)

**Interfaces:**
- Consumes: the setting keys from Task 1.
- Produces:
  - `PAYMENT_SETTING_KEYS: list[str]` — the eleven keys, for the `.in_()` query in Task 4
  - `build_payment_methods(settings: dict) -> list[dict]`

- [ ] **Step 1: Write the failing tests**

Append to `astrader-backend/tests/test_payment_settings.py`:

```python
from app.core.payment_methods import PAYMENT_SETTING_KEYS, build_payment_methods


def _all_on():
    return {
        "payment_qr_enabled": "true",
        "payment_qr_image": "data:image/png;base64,AAAA",
        "payment_qr_payee_name": "SEKH SAIDARUR RAHAMAN",
        "payment_upi_enabled": "true",
        "payment_upi_id": "astrader@upi",
        "payment_upi_payee_name": "ASTrade",
        "payment_bank_enabled": "true",
        "payment_bank_account_name": "ASTrade Pvt Ltd",
        "payment_bank_account_number": "1234567890",
        "payment_bank_ifsc": "SBIN0001234",
        "payment_bank_name": "State Bank of India",
    }


class TestBuildPaymentMethods:
    def test_all_enabled_returns_three_in_fixed_order(self):
        methods = build_payment_methods(_all_on())
        assert [m["id"] for m in methods] == ["qr_scan", "upi", "bank"]

    def test_qr_carries_image_and_payee(self):
        qr = build_payment_methods(_all_on())[0]
        assert qr["image"] == "data:image/png;base64,AAAA"
        assert qr["payee_name"] == "SEKH SAIDARUR RAHAMAN"

    def test_bank_carries_all_four_fields(self):
        bank = build_payment_methods(_all_on())[2]
        assert bank["account_name"] == "ASTrade Pvt Ltd"
        assert bank["account_number"] == "1234567890"
        assert bank["ifsc"] == "SBIN0001234"
        assert bank["bank_name"] == "State Bank of India"

    def test_disabled_method_is_omitted_entirely(self):
        settings = _all_on()
        settings["payment_upi_enabled"] = "false"
        methods = build_payment_methods(settings)
        assert [m["id"] for m in methods] == ["qr_scan", "bank"]

    def test_disabled_method_leaks_no_field_values(self):
        # The account number must not appear anywhere in the payload when the
        # bank method is switched off.
        settings = _all_on()
        settings["payment_bank_enabled"] = "false"
        payload = str(build_payment_methods(settings))
        assert "1234567890" not in payload
        assert "SBIN0001234" not in payload

    def test_all_disabled_returns_empty_list(self):
        settings = {k: "false" for k in _all_on() if k.endswith("_enabled")}
        assert build_payment_methods(settings) == []

    def test_unrelated_settings_never_leak(self):
        settings = _all_on()
        settings["flat_brokerage_amount"] = "50"
        settings["intraday_margin_rate"] = "0.20"
        payload = str(build_payment_methods(settings))
        assert "flat_brokerage_amount" not in payload
        assert "0.20" not in payload

    def test_enabled_flag_is_case_and_whitespace_tolerant(self):
        settings = _all_on()
        settings["payment_qr_enabled"] = " TRUE "
        assert build_payment_methods(settings)[0]["id"] == "qr_scan"

    def test_missing_keys_default_to_empty_strings(self):
        methods = build_payment_methods({"payment_qr_enabled": "true"})
        assert methods == [
            {"id": "qr_scan", "label": "Scan QR", "image": "", "payee_name": ""}
        ]

    def test_missing_enabled_key_means_disabled(self):
        assert build_payment_methods({}) == []

    def test_key_list_covers_every_key_the_migration_seeds(self):
        assert sorted(PAYMENT_SETTING_KEYS) == sorted(
            [
                "payment_qr_enabled",
                "payment_qr_image",
                "payment_qr_payee_name",
                "payment_upi_enabled",
                "payment_upi_id",
                "payment_upi_payee_name",
                "payment_bank_enabled",
                "payment_bank_account_name",
                "payment_bank_account_number",
                "payment_bank_ifsc",
                "payment_bank_name",
            ]
        )
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pytest tests/test_payment_settings.py -v`
Expected: collection error — `ModuleNotFoundError: No module named 'app.core.payment_methods'`

- [ ] **Step 3: Write the implementation**

Create `astrader-backend/app/core/payment_methods.py`:

```python
"""Shape the platform payment settings into what the deposit modal renders.

This module is a whitelist by construction: it names every field it emits, so a
disabled method contributes nothing and no unrelated platform setting (brokerage
rates, margin requirements) can reach a user even if it is passed in.
"""

PAYMENT_SETTING_KEYS = [
    "payment_qr_enabled",
    "payment_qr_image",
    "payment_qr_payee_name",
    "payment_upi_enabled",
    "payment_upi_id",
    "payment_upi_payee_name",
    "payment_bank_enabled",
    "payment_bank_account_name",
    "payment_bank_account_number",
    "payment_bank_ifsc",
    "payment_bank_name",
]


def _is_on(settings: dict, key: str) -> bool:
    return str(settings.get(key, "")).strip().lower() == "true"


def _text(settings: dict, key: str) -> str:
    return settings.get(key) or ""


def build_payment_methods(settings: dict) -> list[dict]:
    """Return the enabled payment methods, in a fixed display order."""
    methods: list[dict] = []

    if _is_on(settings, "payment_qr_enabled"):
        methods.append({
            "id": "qr_scan",
            "label": "Scan QR",
            "image": _text(settings, "payment_qr_image"),
            "payee_name": _text(settings, "payment_qr_payee_name"),
        })

    if _is_on(settings, "payment_upi_enabled"):
        methods.append({
            "id": "upi",
            "label": "UPI ID",
            "upi_id": _text(settings, "payment_upi_id"),
            "payee_name": _text(settings, "payment_upi_payee_name"),
        })

    if _is_on(settings, "payment_bank_enabled"):
        methods.append({
            "id": "bank",
            "label": "Bank Transfer",
            "account_name": _text(settings, "payment_bank_account_name"),
            "account_number": _text(settings, "payment_bank_account_number"),
            "ifsc": _text(settings, "payment_bank_ifsc"),
            "bank_name": _text(settings, "payment_bank_name"),
        })

    return methods
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pytest tests/test_payment_settings.py -v`
Expected: 22 passed (11 from Task 2, 11 new)

- [ ] **Step 5: Commit**

```bash
git add astrader-backend/app/core/payment_methods.py astrader-backend/tests/test_payment_settings.py
git commit -m "feat(backend): assemble deposit payment methods from platform settings"
```

---

### Task 4: Backend routes

**Files:**
- Modify: `astrader-backend/app/routers/settings.py` (add the upload route at the end of the Platform Settings section, after `update_platform_setting`)
- Modify: `astrader-backend/app/routers/deposits.py` (add the read route)

**Interfaces:**
- Consumes: `to_data_uri`, `MAX_IMAGE_BYTES`, `ImageValidationError` (Task 2); `build_payment_methods`, `PAYMENT_SETTING_KEYS` (Task 3).
- Produces:
  - `POST /api/admin/settings/payment-qr` — multipart, field name `file`. Returns `{"success": true, "image": "<data uri>", "size_bytes": <int>}`.
  - `GET /api/deposits/payment-methods` — returns `{"methods": [...]}`.

Note the mount prefixes: the settings router is `APIRouter(prefix="/settings")` included with `prefix="/api/admin"`, so its full path is `/api/admin/settings/payment-qr`. The deposits router is `APIRouter(prefix="/deposits")` included with `prefix="/api"`.

- [ ] **Step 1: Add the upload route**

In `astrader-backend/app/routers/settings.py`, extend the FastAPI import line to include `File` and `UploadFile`:

```python
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
```

Add below the existing imports:

```python
from app.core.image_upload import MAX_IMAGE_BYTES, ImageValidationError, to_data_uri
```

Append this route immediately after `update_platform_setting`:

```python
@router.post("/payment-qr")
async def upload_payment_qr(
    file: UploadFile = File(...),
    admin_user: dict = Depends(get_admin_user)
):
    """
    Upload and activate the deposit QR image.

    The image is stored base64-encoded in platform_settings rather than in a
    file store, so the swap is atomic — the next user to open the deposit modal
    sees the new QR, with no CDN cache that could still be serving the old one.

    Args:
        file: PNG, JPEG, or WebP image, at most 500KB
        admin_user: Admin performing the upload
    """
    # Read one byte past the limit so an oversized upload trips the size check
    # without buffering the whole thing.
    raw = await file.read(MAX_IMAGE_BYTES + 1)

    try:
        data_uri = to_data_uri(raw)
    except ImageValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc)
        )

    result = await sb(supabase.table("platform_settings").update({
        "setting_value": data_uri,
        "updated_by": admin_user["id"],
        "updated_at": "now()"
    }).eq("setting_key", "payment_qr_image"))

    if not result.data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="payment_qr_image setting is missing. Apply migration 012."
        )

    return {"success": True, "image": data_uri, "size_bytes": len(raw)}
```

- [ ] **Step 2: Add the read route**

In `astrader-backend/app/routers/deposits.py`, add below the existing imports:

```python
from app.core.payment_methods import PAYMENT_SETTING_KEYS, build_payment_methods
```

Insert this route **immediately above the existing `@router.get("/{deposit_id}")`**
(line 83), not at the end of the file. FastAPI matches routes in declaration
order, so a `/{deposit_id}` route declared first swallows `/payment-methods` and
tries to serve it as a deposit lookup with `deposit_id="payment-methods"`.

```python
@router.get("/payment-methods")
async def get_payment_methods(current_user: dict = Depends(get_current_active_user)):
    """
    Get the payment methods currently enabled for deposits.

    Lives here rather than in the settings router because that router is mounted
    under /api/admin and is admin-only; this is the user-facing read the deposit
    modal calls. Only enabled methods are returned, and only their own fields —
    a disabled method's details never leave the server.

    MUST stay declared above GET /{deposit_id}: FastAPI matches routes in
    declaration order, so the path-parameter route would otherwise swallow this
    one and treat "payment-methods" as a deposit id.
    """
    result = await sb(
        supabase.table("platform_settings")
        .select("setting_key, setting_value")
        .in_("setting_key", PAYMENT_SETTING_KEYS)
    )

    settings_map = {
        row["setting_key"]: row["setting_value"]
        for row in (result.data or [])
    }

    return {"methods": build_payment_methods(settings_map)}
```

- [ ] **Step 3: Write route-level tests**

Follows the `TestClient` + `dependency_overrides` pattern already used in
`tests/test_admin_statement.py:6-10`. Unlike that file, this one clears the
overrides after every test — `app` is module-level, so a leaked override would
silently authenticate other test files depending on run order.

Append to `astrader-backend/tests/test_payment_settings.py`:

```python
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def api():
    """TestClient with auth satisfied, overrides torn down afterwards."""
    from app.main import app
    from app.core.auth import get_admin_user, get_current_active_user

    app.dependency_overrides[get_admin_user] = lambda: {"id": "admin-1", "role": "admin"}
    app.dependency_overrides[get_current_active_user] = lambda: {"id": "user-1", "role": "user"}
    yield TestClient(app)
    app.dependency_overrides.clear()


@pytest.fixture
def anon():
    """TestClient with no auth overrides at all."""
    from app.main import app

    app.dependency_overrides.clear()
    yield TestClient(app)
    app.dependency_overrides.clear()


class TestUploadRoute:
    def test_valid_png_is_stored_as_data_uri(self, api):
        updated = MagicMock(data=[{"setting_key": "payment_qr_image"}])
        with patch("app.routers.settings.sb", new=AsyncMock(return_value=updated)):
            r = api.post("/api/admin/settings/payment-qr", files={"file": ("qr.png", PNG, "image/png")})
        assert r.status_code == 200
        assert r.json()["image"].startswith("data:image/png;base64,")
        assert r.json()["size_bytes"] == len(PNG)

    def test_svg_rejected_with_400(self, api):
        with patch("app.routers.settings.sb", new=AsyncMock()):
            r = api.post("/api/admin/settings/payment-qr", files={"file": ("qr.svg", SVG, "image/svg+xml")})
        assert r.status_code == 400
        assert "PNG, JPEG, or WebP" in r.json()["detail"]

    def test_lying_content_type_does_not_help(self, api):
        # Declared image/png, actually text. The magic-byte check must win.
        with patch("app.routers.settings.sb", new=AsyncMock()):
            r = api.post(
                "/api/admin/settings/payment-qr",
                files={"file": ("qr.png", b"not an image at all", "image/png")},
            )
        assert r.status_code == 400

    def test_oversized_rejected_with_400(self, api):
        big = b"\x89PNG\r\n\x1a\n" + b"\x00" * MAX_IMAGE_BYTES
        with patch("app.routers.settings.sb", new=AsyncMock()):
            r = api.post("/api/admin/settings/payment-qr", files={"file": ("qr.png", big, "image/png")})
        assert r.status_code == 400
        assert "maximum" in r.json()["detail"].lower()

    def test_missing_setting_row_returns_404(self, api):
        with patch("app.routers.settings.sb", new=AsyncMock(return_value=MagicMock(data=[]))):
            r = api.post("/api/admin/settings/payment-qr", files={"file": ("qr.png", PNG, "image/png")})
        assert r.status_code == 404
        assert "migration 012" in r.json()["detail"]

    def test_requires_authentication(self, anon):
        r = anon.post("/api/admin/settings/payment-qr", files={"file": ("qr.png", PNG, "image/png")})
        assert r.status_code in (401, 403)


class TestPaymentMethodsRoute:
    def _rows(self, mapping):
        return MagicMock(data=[{"setting_key": k, "setting_value": v} for k, v in mapping.items()])

    def test_returns_enabled_methods(self, api):
        with patch("app.routers.deposits.sb", new=AsyncMock(return_value=self._rows(_all_on()))):
            r = api.get("/api/deposits/payment-methods")
        assert r.status_code == 200
        assert [m["id"] for m in r.json()["methods"]] == ["qr_scan", "upi", "bank"]

    def test_disabled_method_details_never_reach_the_wire(self, api):
        settings = _all_on()
        settings["payment_bank_enabled"] = "false"
        with patch("app.routers.deposits.sb", new=AsyncMock(return_value=self._rows(settings))):
            r = api.get("/api/deposits/payment-methods")
        assert "1234567890" not in r.text
        assert "SBIN0001234" not in r.text

    def test_empty_when_all_disabled(self, api):
        settings = {k: "false" for k in _all_on() if k.endswith("_enabled")}
        with patch("app.routers.deposits.sb", new=AsyncMock(return_value=self._rows(settings))):
            r = api.get("/api/deposits/payment-methods")
        assert r.json() == {"methods": []}

    def test_requires_authentication(self, anon):
        r = anon.get("/api/deposits/payment-methods")
        assert r.status_code in (401, 403)
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pytest tests/test_payment_settings.py -v`
Expected: 32 passed (22 from Tasks 2–3, 10 new)

If the two `test_requires_authentication` tests fail with a 200, an override has
leaked from another test file — run `pytest tests/test_payment_settings.py -v` on
its own to confirm, then check that both fixtures call `clear()`.

- [ ] **Step 5: Verify the routes are registered at the expected paths**

Run:
```bash
python -c "
from app.main import app
paths = {r.path for r in app.routes}
assert '/api/admin/settings/payment-qr' in paths, sorted(p for p in paths if 'payment' in p)
assert '/api/deposits/payment-methods' in paths, sorted(p for p in paths if 'payment' in p)
print('both routes registered')
"
```
Expected: `both routes registered`

- [ ] **Step 6: Run the full backend suite for regressions**

Run: `pytest -q`
Expected: all tests pass, with no failures in the pre-existing files.

- [ ] **Step 7: Commit**

```bash
git add astrader-backend/app/routers/settings.py astrader-backend/app/routers/deposits.py astrader-backend/tests/test_payment_settings.py
git commit -m "feat(api): admin QR upload endpoint + public payment methods read"
```

---

### Task 5: Frontend API client

**Files:**
- Modify: `astrader-frontend/lib/api/trading.ts` (append to the settings section, near `getPlatformSettings` at line ~1211)

**Interfaces:**
- Consumes: the two routes from Task 4.
- Produces:
  - `interface PaymentMethod`
  - `getPaymentMethods(): Promise<ApiResponse<{ methods: PaymentMethod[] }>>`
  - `uploadPaymentQr(file: File): Promise<ApiResponse<{ success: boolean; image: string; size_bytes: number }>>`
  - `PAYMENT_QR_MAX_BYTES: number`

- [ ] **Step 1: Add the types and functions**

Append to `astrader-frontend/lib/api/trading.ts`:

```typescript
// ============================================================================
// Deposit Payment Methods
// ============================================================================

/** Max QR upload size, mirrors MAX_IMAGE_BYTES in app/core/image_upload.py */
export const PAYMENT_QR_MAX_BYTES = 512_000

export interface PaymentMethod {
  id: 'qr_scan' | 'upi' | 'bank'
  label: string
  // qr_scan
  image?: string
  // qr_scan + upi
  payee_name?: string
  // upi
  upi_id?: string
  // bank
  account_name?: string
  account_number?: string
  ifsc?: string
  bank_name?: string
}

/**
 * Get the payment methods currently enabled for deposits.
 */
export async function getPaymentMethods(): Promise<ApiResponse<{ methods: PaymentMethod[] }>> {
  return apiRequest('/deposits/payment-methods')
}

/**
 * Upload and activate a new deposit QR image (Admin only).
 *
 * Does not go through apiRequest: getAuthHeaders() sets a JSON Content-Type,
 * and a multipart body needs the browser to set Content-Type itself so it can
 * include the boundary. So we take the auth header and drop the rest.
 */
export async function uploadPaymentQr(
  file: File
): Promise<ApiResponse<{ success: boolean; image: string; size_bytes: number }>> {
  try {
    const headers = await getAuthHeaders() as Record<string, string>
    const authHeaders: Record<string, string> = {}
    if (headers['Authorization']) {
      authHeaders['Authorization'] = headers['Authorization']
    }

    const body = new FormData()
    body.append('file', file)

    const response = await fetch(`${API_BASE_URL}/admin/settings/payment-qr`, {
      method: 'POST',
      headers: authHeaders,
      body,
    })

    const data = await response.json().catch(() => ({}))

    if (!response.ok) {
      const detail = (data as any)?.detail
      return {
        success: false,
        error: typeof detail === 'string'
          ? detail
          : `HTTP ${response.status}: ${response.statusText}`,
      }
    }

    return { success: true, data }
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to upload QR image',
    }
  }
}
```

- [ ] **Step 2: Verify it type-checks and builds**

Run: `npx tsc --noEmit -p tsconfig.json 2>&1 | grep -E "trading\.ts" || echo "no new errors in trading.ts"`
Expected: `no new errors in trading.ts`

(`next.config.ts` sets `ignoreBuildErrors: true`, so `npm run build` will not catch type errors. Run `tsc` explicitly.)

- [ ] **Step 3: Commit**

```bash
git add astrader-frontend/lib/api/trading.ts
git commit -m "feat(frontend): API client for payment methods + QR upload"
```

---

### Task 6: Admin Payments tab

**Files:**
- Create: `astrader-frontend/components/admin/PaymentMethodsSettings.tsx`
- Modify: `astrader-frontend/app/admin/settings/page.tsx` (add a third tab)

**Interfaces:**
- Consumes: `getPlatformSettings`, `updatePlatformSetting`, `getPaymentMethods` is *not* used here; `uploadPaymentQr`, `PAYMENT_QR_MAX_BYTES`, `PlatformSetting` from `@/lib/api/trading`.
- Produces: `export default function PaymentMethodsSettings()` — self-contained, takes no props, loads its own settings.

The admin tab reads the raw settings via `getPlatformSettings()` (it needs disabled methods' values too, so it must not use the filtered public endpoint).

- [ ] **Step 1: Create the component**

Create `astrader-frontend/components/admin/PaymentMethodsSettings.tsx`:

```tsx
'use client'

import { useState, useEffect, useRef } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { toast } from 'sonner'
import { QrCode, Smartphone, Landmark, Upload } from 'lucide-react'
import {
  getPlatformSettings,
  updatePlatformSetting,
  uploadPaymentQr,
  PAYMENT_QR_MAX_BYTES,
  type PlatformSetting,
} from '@/lib/api/trading'

type Settings = Record<string, string>

const FIELDS: Record<string, { key: string; label: string; placeholder: string }[]> = {
  qr: [{ key: 'payment_qr_payee_name', label: 'Payee Name', placeholder: 'Name shown under the QR' }],
  upi: [
    { key: 'payment_upi_id', label: 'UPI ID', placeholder: 'name@bank' },
    { key: 'payment_upi_payee_name', label: 'Payee Name', placeholder: 'Name shown beside the UPI ID' },
  ],
  bank: [
    { key: 'payment_bank_account_name', label: 'Account Holder Name', placeholder: 'Account holder' },
    { key: 'payment_bank_account_number', label: 'Account Number', placeholder: '1234567890' },
    { key: 'payment_bank_ifsc', label: 'IFSC Code', placeholder: 'SBIN0001234' },
    { key: 'payment_bank_name', label: 'Bank Name', placeholder: 'State Bank of India' },
  ],
}

export default function PaymentMethodsSettings() {
  const [settings, setSettings] = useState<Settings>({})
  const [meta, setMeta] = useState<Record<string, PlatformSetting>>({})
  const [saving, setSaving] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<null | { group: string; label: string }>(null)
  const [uploading, setUploading] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    load()
  }, [])

  const load = async () => {
    const result = await getPlatformSettings()
    if (!result.success || !result.data) {
      toast.error(result.error || 'Failed to load payment settings')
      return
    }
    const values: Settings = {}
    const rows: Record<string, PlatformSetting> = {}
    result.data.settings
      .filter((s) => s.setting_key.startsWith('payment_'))
      .forEach((s) => {
        values[s.setting_key] = s.setting_value
        rows[s.setting_key] = s
      })
    setSettings(values)
    setMeta(rows)
  }

  const set = (key: string, value: string) =>
    setSettings((prev) => ({ ...prev, [key]: value }))

  /** Toggles save immediately — they are one deliberate click, not typed input. */
  const toggle = async (key: string, on: boolean) => {
    set(key, on ? 'true' : 'false')
    const result = await updatePlatformSetting(key, on ? 'true' : 'false')
    if (result.success) {
      toast.success(on ? 'Method enabled' : 'Method disabled')
    } else {
      set(key, on ? 'false' : 'true')
      toast.error(result.error || 'Failed to update')
    }
  }

  const saveGroup = async (group: string) => {
    setSaving(group)
    try {
      for (const field of FIELDS[group]) {
        const result = await updatePlatformSetting(field.key, settings[field.key] ?? '')
        if (!result.success) {
          toast.error(`${field.label}: ${result.error || 'failed to save'}`)
          return
        }
      }
      toast.success('Payment details saved')
      await load()
    } finally {
      setSaving(null)
      setConfirming(null)
    }
  }

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    if (file.size > PAYMENT_QR_MAX_BYTES) {
      toast.error(
        `Image is ${Math.round(file.size / 1024)}KB. The maximum is ${PAYMENT_QR_MAX_BYTES / 1024}KB.`
      )
      if (fileInput.current) fileInput.current.value = ''
      return
    }

    setUploading(true)
    const result = await uploadPaymentQr(file)
    setUploading(false)
    if (fileInput.current) fileInput.current.value = ''

    if (result.success && result.data) {
      set('payment_qr_image', result.data.image)
      toast.success('QR code updated. Users will see it immediately.')
      await load()
    } else {
      toast.error(result.error || 'Failed to upload QR image')
    }
  }

  const lastChanged = (key: string) => {
    const row = meta[key] as PlatformSetting & { updated_at?: string }
    if (!row?.updated_at) return null
    return `Last changed ${new Date(row.updated_at).toLocaleString('en-IN')}`
  }

  const enabled = (key: string) => (settings[key] ?? 'false') === 'true'

  return (
    <div className="space-y-4">
      <p className="text-sm text-yellow-500/90 bg-yellow-500/10 border border-yellow-600/40 rounded-lg p-3">
        Users send real money to whatever is set here. Double-check every value before saving.
      </p>

      {/* QR Code */}
      <Card className="bg-gray-800 border-gray-700">
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-gray-100 flex items-center gap-2">
                <QrCode className="w-5 h-5" /> QR Code
              </CardTitle>
              <CardDescription>Scanned by users in the deposit modal</CardDescription>
            </div>
            <Switch
              checked={enabled('payment_qr_enabled')}
              onCheckedChange={(on) => toggle('payment_qr_enabled', on)}
            />
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-4 items-start">
            <div className="bg-white rounded p-3 shrink-0">
              <img
                src={settings.payment_qr_image || '/payment-qr.png'}
                alt="Active deposit QR code"
                className="w-40 h-40 object-contain"
              />
            </div>
            <div className="space-y-2 flex-1">
              <Label className="text-gray-300">Replace QR image</Label>
              <input
                ref={fileInput}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handleFile}
                disabled={uploading}
                className="block w-full text-sm text-gray-400 file:mr-3 file:py-2 file:px-4 file:rounded file:border-0 file:bg-indigo-500 file:text-white hover:file:bg-indigo-600"
              />
              <p className="text-xs text-gray-500">
                PNG, JPEG, or WebP. Max {PAYMENT_QR_MAX_BYTES / 1024}KB. Takes effect immediately.
              </p>
              {uploading && (
                <p className="text-xs text-indigo-400 flex items-center gap-1">
                  <Upload className="w-3 h-3" /> Uploading…
                </p>
              )}
              {!settings.payment_qr_image && (
                <p className="text-xs text-gray-500 italic">
                  Currently showing the bundled fallback image.
                </p>
              )}
            </div>
          </div>

          {FIELDS.qr.map((field) => (
            <div key={field.key}>
              <Label className="text-gray-300 mb-2 block">{field.label}</Label>
              <Input
                value={settings[field.key] ?? ''}
                placeholder={field.placeholder}
                onChange={(e) => set(field.key, e.target.value)}
                className="bg-gray-700 border-gray-600 text-gray-100"
              />
            </div>
          ))}

          <div className="flex items-center justify-between">
            <span className="text-xs text-gray-500">{lastChanged('payment_qr_payee_name')}</span>
            <Button
              onClick={() => setConfirming({ group: 'qr', label: 'QR Code' })}
              disabled={saving === 'qr'}
              className="bg-indigo-500 hover:bg-indigo-600"
            >
              {saving === 'qr' ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* UPI */}
      <Card className="bg-gray-800 border-gray-700">
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-gray-100 flex items-center gap-2">
                <Smartphone className="w-5 h-5" /> UPI ID
              </CardTitle>
              <CardDescription>Users pay this UPI ID directly</CardDescription>
            </div>
            <Switch
              checked={enabled('payment_upi_enabled')}
              onCheckedChange={(on) => toggle('payment_upi_enabled', on)}
            />
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {FIELDS.upi.map((field) => (
            <div key={field.key}>
              <Label className="text-gray-300 mb-2 block">{field.label}</Label>
              <Input
                value={settings[field.key] ?? ''}
                placeholder={field.placeholder}
                onChange={(e) => set(field.key, e.target.value)}
                className="bg-gray-700 border-gray-600 text-gray-100"
              />
            </div>
          ))}
          <div className="flex items-center justify-between">
            <span className="text-xs text-gray-500">{lastChanged('payment_upi_id')}</span>
            <Button
              onClick={() => setConfirming({ group: 'upi', label: 'UPI ID' })}
              disabled={saving === 'upi'}
              className="bg-indigo-500 hover:bg-indigo-600"
            >
              {saving === 'upi' ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Bank */}
      <Card className="bg-gray-800 border-gray-700">
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-gray-100 flex items-center gap-2">
                <Landmark className="w-5 h-5" /> Bank Transfer
              </CardTitle>
              <CardDescription>Users transfer to this account</CardDescription>
            </div>
            <Switch
              checked={enabled('payment_bank_enabled')}
              onCheckedChange={(on) => toggle('payment_bank_enabled', on)}
            />
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {FIELDS.bank.map((field) => (
            <div key={field.key}>
              <Label className="text-gray-300 mb-2 block">{field.label}</Label>
              <Input
                value={settings[field.key] ?? ''}
                placeholder={field.placeholder}
                onChange={(e) => set(field.key, e.target.value)}
                className="bg-gray-700 border-gray-600 text-gray-100"
              />
            </div>
          ))}
          <div className="flex items-center justify-between">
            <span className="text-xs text-gray-500">{lastChanged('payment_bank_account_number')}</span>
            <Button
              onClick={() => setConfirming({ group: 'bank', label: 'Bank Transfer' })}
              disabled={saving === 'bank'}
              className="bg-indigo-500 hover:bg-indigo-600"
            >
              {saving === 'bank' ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Dialog open={confirming !== null} onOpenChange={(open) => !open && setConfirming(null)}>
        <DialogContent className="bg-gray-800 border-gray-700">
          <DialogHeader>
            <DialogTitle className="text-gray-100">
              Update {confirming?.label} details?
            </DialogTitle>
          </DialogHeader>
          <p className="text-sm text-gray-400">
            Users will send real money to these details. Confirm they are correct.
          </p>
          <div className="flex gap-3 pt-2">
            <Button
              variant="outline"
              onClick={() => setConfirming(null)}
              className="flex-1 border-gray-600 hover:bg-gray-700"
            >
              Cancel
            </Button>
            <Button
              onClick={() => confirming && saveGroup(confirming.group)}
              disabled={saving !== null}
              className="flex-1 bg-indigo-500 hover:bg-indigo-600"
            >
              {saving ? 'Saving…' : 'Confirm & Save'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
```

- [ ] **Step 2: Wire the tab into the settings page**

In `astrader-frontend/app/admin/settings/page.tsx`:

Add to the lucide-react import on line 11 — it currently reads `import { Settings, User, TrendingUp, Shield } from 'lucide-react'`, so append `CreditCard`:

```tsx
import { Settings, User, TrendingUp, Shield, CreditCard } from 'lucide-react'
```

Add below the `@/lib/api/trading` import block:

```tsx
import PaymentMethodsSettings from '@/components/admin/PaymentMethodsSettings'
```

In the `<TabsList>` (starts line ~180), add a third trigger after the existing `value="user"` trigger, matching its styling:

```tsx
<TabsTrigger value="payments" className="data-[state=active]:bg-indigo-500 data-[state=active]:text-white">
  <CreditCard className="w-4 h-4 mr-2" />
  Payments
</TabsTrigger>
```

Add a matching `TabsContent` after the `value="user"` content closes (line ~451), before `</Tabs>`:

```tsx
<TabsContent value="payments" className="space-y-4">
  <PaymentMethodsSettings />
</TabsContent>
```

- [ ] **Step 3: Verify it type-checks**

Run: `npx tsc --noEmit -p tsconfig.json 2>&1 | grep -E "PaymentMethodsSettings|admin/settings" || echo "no errors in the new files"`
Expected: `no errors in the new files`

- [ ] **Step 4: Commit**

```bash
git add astrader-frontend/components/admin/PaymentMethodsSettings.tsx astrader-frontend/app/admin/settings/page.tsx
git commit -m "feat(admin): Payments tab for deposit QR, UPI, and bank details"
```

---

### Task 7: Deposit modal reads live payment methods

**Files:**
- Modify: `astrader-frontend/components/DepositDialog.tsx` (replace lines 94–208, the whole payment-details block including the commented-out UPI and bank sections)

**Interfaces:**
- Consumes: `getPaymentMethods`, `type PaymentMethod` (Task 5).
- Produces: nothing downstream.

- [ ] **Step 1: Add the fetch**

In `astrader-frontend/components/DepositDialog.tsx`, change the React import on line 3 to include `useEffect`:

```tsx
import { useState, useEffect } from 'react'
```

Extend the trading import on line 8:

```tsx
import { createDepositRequest, getPaymentMethods, type PaymentMethod } from '@/lib/api/trading'
```

Add state and a loader below the existing `const { setRequestStatus } = useRequestStatus()` line:

```tsx
  const [methods, setMethods] = useState<PaymentMethod[]>([])
  const [methodsLoading, setMethodsLoading] = useState(true)

  useEffect(() => {
    if (!open) return

    let cancelled = false
    setMethodsLoading(true)

    getPaymentMethods().then((result) => {
      if (cancelled) return
      if (result.success && result.data) {
        setMethods(result.data.methods)
        // Keep the current selection if it is still offered, else pick the first.
        setFormData((prev) =>
          result.data!.methods.some((m) => m.id === prev.paymentMethod)
            ? prev
            : { ...prev, paymentMethod: result.data!.methods[0]?.id ?? '' }
        )
      } else {
        // Don't block a deposit on a settings fetch failure — fall back to the
        // bundled QR, which is what shipped before this was configurable.
        setMethods([{ id: 'qr_scan', label: 'Scan QR', image: '', payee_name: '' }])
        setFormData((prev) => ({ ...prev, paymentMethod: 'qr_scan' }))
      }
      setMethodsLoading(false)
    })

    return () => {
      cancelled = true
    }
  }, [open])

  const selected = methods.find((m) => m.id === formData.paymentMethod)
```

- [ ] **Step 2: Replace the payment details block**

Delete lines 94–208 in full — the `{/* Payment method is QR-only for now ... */}` comment, the `{formData.paymentMethod && (...)}` wrapper, the QR block, and both commented-out UPI and bank blocks — and put this in their place:

```tsx
          {/* Payment method selector — hidden when only one method is enabled,
              which is how this shipped before the details became configurable. */}
          {methods.length > 1 && (
            <div>
              <Label htmlFor="method" className="text-gray-300 mb-2 block">Payment Method *</Label>
              <select
                id="method"
                value={formData.paymentMethod}
                onChange={(e) => setFormData(prev => ({ ...prev, paymentMethod: e.target.value }))}
                className="w-full bg-gray-700 border border-gray-600 text-gray-100 rounded-md px-3 py-2 text-sm"
              >
                {methods.map((m) => (
                  <option key={m.id} value={m.id}>{m.label}</option>
                ))}
              </select>
            </div>
          )}

          {methodsLoading && (
            <div className="bg-blue-900/20 border border-blue-700/50 rounded-lg p-4">
              <div className="h-4 w-32 bg-gray-700 rounded animate-pulse mb-3" />
              <div className="h-40 bg-gray-700 rounded animate-pulse" />
            </div>
          )}

          {!methodsLoading && methods.length === 0 && (
            <div className="bg-yellow-900/20 border border-yellow-700/50 rounded-lg p-4">
              <p className="text-sm text-yellow-300">Deposits are temporarily unavailable.</p>
              <p className="text-xs text-gray-400 mt-1">Please contact support to add funds.</p>
            </div>
          )}

          {!methodsLoading && selected && (
            <div className="bg-blue-900/20 border border-blue-700/50 rounded-lg p-4 space-y-3">
              <h4 className="text-sm font-semibold text-blue-300">Payment Details</h4>

              {selected.id === 'qr_scan' && (
                <div className="space-y-2">
                  <p className="text-xs text-gray-400">Scan this QR code with any UPI app:</p>
                  <div className="flex justify-center p-4 bg-white rounded">
                    <img
                      src={selected.image || '/payment-qr.png'}
                      alt="Deposit payment QR code"
                      className="w-56 h-auto"
                      onError={(e) => {
                        const target = e.currentTarget
                        target.src = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="192" height="192"%3E%3Crect width="192" height="192" fill="%23ddd"/%3E%3Ctext x="50%25" y="50%25" text-anchor="middle" dy=".3em" fill="%23666" font-size="14"%3EQR Code%3C/text%3E%3C/svg%3E'
                      }}
                    />
                  </div>
                  {selected.payee_name && (
                    <p className="text-xs text-gray-300 text-center">
                      Paying to: <span className="text-gray-100 font-medium">{selected.payee_name}</span>
                    </p>
                  )}
                  <p className="text-xs text-gray-500 italic">
                    Scan this QR code and enter transaction reference below
                  </p>
                </div>
              )}

              {selected.id === 'upi' && (
                <div className="space-y-2">
                  <p className="text-xs text-gray-400">Send payment to this UPI ID:</p>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 bg-gray-700 px-3 py-2 rounded text-yellow-400 font-mono text-sm break-all">
                      {selected.upi_id}
                    </code>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        navigator.clipboard.writeText(selected.upi_id || '')
                        toast.success('UPI ID copied!')
                      }}
                      className="border-gray-600 hover:bg-gray-700 shrink-0"
                    >
                      <Copy className="w-4 h-4" />
                    </Button>
                  </div>
                  {selected.payee_name && (
                    <p className="text-xs text-gray-300">
                      Paying to: <span className="text-gray-100 font-medium">{selected.payee_name}</span>
                    </p>
                  )}
                  <p className="text-xs text-gray-500 italic">
                    Send payment to this UPI ID and enter transaction reference below
                  </p>
                </div>
              )}

              {selected.id === 'bank' && (
                <div className="space-y-3">
                  <p className="text-xs text-gray-400">Transfer to this bank account:</p>
                  <div className="space-y-2 text-sm">
                    <div className="flex justify-between py-1">
                      <span className="text-gray-400">Account Name:</span>
                      <span className="text-gray-200 font-medium">{selected.account_name}</span>
                    </div>
                    <div className="flex items-center justify-between py-1">
                      <span className="text-gray-400">Account Number:</span>
                      <div className="flex items-center gap-2">
                        <code className="text-yellow-400 font-mono">{selected.account_number}</code>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            navigator.clipboard.writeText(selected.account_number || '')
                            toast.success('Account number copied!')
                          }}
                          className="h-6 px-2 hover:bg-gray-700"
                        >
                          <Copy className="w-3 h-3" />
                        </Button>
                      </div>
                    </div>
                    <div className="flex items-center justify-between py-1">
                      <span className="text-gray-400">IFSC Code:</span>
                      <div className="flex items-center gap-2">
                        <code className="text-yellow-400 font-mono">{selected.ifsc}</code>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            navigator.clipboard.writeText(selected.ifsc || '')
                            toast.success('IFSC copied!')
                          }}
                          className="h-6 px-2 hover:bg-gray-700"
                        >
                          <Copy className="w-3 h-3" />
                        </Button>
                      </div>
                    </div>
                    <div className="flex justify-between py-1">
                      <span className="text-gray-400">Bank:</span>
                      <span className="text-gray-200">{selected.bank_name}</span>
                    </div>
                  </div>
                  <p className="text-xs text-gray-500 italic">
                    Transfer to this account and enter UTR number below
                  </p>
                </div>
              )}
            </div>
          )}
```

- [ ] **Step 3: Disable submit when no method is available**

Find the submit button (currently line ~243, `disabled={loading}`) and change it to:

```tsx
              disabled={loading || methodsLoading || methods.length === 0}
```

- [ ] **Step 4: Verify it type-checks**

Run: `npx tsc --noEmit -p tsconfig.json 2>&1 | grep -E "DepositDialog" || echo "no errors in DepositDialog"`
Expected: `no errors in DepositDialog`

- [ ] **Step 5: Confirm the fallback path is intact**

Run: `ls -la astrader-frontend/public/payment-qr.png && grep -c "payment-qr.png" astrader-frontend/components/DepositDialog.tsx`
Expected: the file exists, and the grep prints `1` — the bundled image is still referenced as the fallback.

- [ ] **Step 6: Commit**

```bash
git add astrader-frontend/components/DepositDialog.tsx
git commit -m "feat(deposit): render payment details from admin settings"
```

---

## Manual verification before shipping

Run after all tasks, with the backend and frontend both running locally and migration 012 applied:

1. Admin → Settings → Payments. The QR card shows the bundled image and the payee name `SEKH SAIDARUR RAHAMAN`. UPI and Bank are toggled off.
2. Open the deposit modal as a normal user. QR shows, no method dropdown, payee name visible under the QR. This is the pre-change behaviour.
3. Upload a new PNG in the admin panel. Reopen the deposit modal — the new QR appears, no hard refresh needed.
4. Try uploading a 2MB image. It is rejected client-side with a size message.
5. Rename a `.txt` to `.png` and upload. Rejected server-side with "Unsupported image format".
6. Enable UPI, fill in an ID, save through the confirmation dialog. The deposit modal now shows a method dropdown with two entries.
7. Toggle all three methods off. The deposit modal shows "Deposits are temporarily unavailable" and the submit button is disabled.
8. As a normal user, hit `GET /api/deposits/payment-methods` directly and confirm the response contains no brokerage or margin settings, and nothing from a disabled method.

## Deployment

1. Apply `012_add_payment_method_settings.sql` to Supabase.
2. Deploy the backend.
3. Deploy the frontend.

Each step is backward-compatible with the previous one: the old frontend ignores the new settings, and the new frontend falls back to the bundled QR if the settings are missing.
