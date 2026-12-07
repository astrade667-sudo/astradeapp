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
