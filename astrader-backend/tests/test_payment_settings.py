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


from unittest.mock import AsyncMock, MagicMock, patch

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
