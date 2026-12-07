# Admin-configurable deposit payment details

**Date:** 2026-08-14
**Status:** Approved, ready for implementation planning

## Problem

The deposit payment details are hardcoded in the frontend bundle. The QR image is a
static file at `astrader-frontend/public/payment-qr.png`, referenced directly in
`components/DepositDialog.tsx:136`, and the payee name is buried in that image's `alt`
text. UPI and bank transfer blocks exist in the same file but are commented out because
they hold placeholder values.

Changing where users send money therefore requires a code commit and a frontend redeploy.
The client needs to change it from the admin panel.

## Goal

An admin can set the deposit QR image, UPI ID, and bank transfer details from the admin
panel, and enable or disable each of the three methods independently. The deposit modal
reflects the current configuration without a redeploy.

Withdrawals are out of scope and untouched.

## Design decisions

### The QR image is stored base64-encoded in the database

The uploaded image is converted to a `data:image/png;base64,...` URI and stored in the
existing `platform_settings` table as ordinary text. The frontend puts that string
directly into an `<img src>`.

The alternative considered was a public Supabase Storage bucket holding the file, with the
URL in settings. It was rejected because CDN caching introduces a dangerous failure mode:
after an admin changes the QR, users could keep receiving the previous image and send money
to the wrong account. Storing the bytes in the row makes the swap atomic — the next modal
open shows the new image, with no cache layer to invalidate.

The cost is response size. A QR PNG is typically 20–200KB, and base64 inflates it by about
a third. Uploads are capped at 500KB to bound this, and the response is cached client-side.

### Settings are stored as flat keys, not a JSON blob

This matches the existing convention in `platform_settings` (`flat_brokerage_amount`,
`intraday_margin_rate`, etc.) and means every text field and toggle can reuse the existing
`PUT /api/admin/settings/platform/{setting_key}` endpoint unchanged. Only the image upload
and the public read need new backend code.

### The public read endpoint lives in the deposits router

The settings router is mounted at prefix `/api/admin` (`app/main.py:367`) and every route
in it requires `get_admin_user`. A user-facing read cannot live there. It goes in the
deposits router instead, which is user-facing and already the semantic home for deposit
payment information.

## Data model

Migration `012_add_payment_method_settings.sql` seeds eleven rows into `platform_settings`.

| setting_key | seed value | description |
|---|---|---|
| `payment_qr_enabled` | `true` | Show the QR method in the deposit modal |
| `payment_qr_image` | `` (empty) | Active QR as a base64 data URI |
| `payment_qr_payee_name` | `SEKH SAIDARUR RAHAMAN` | Name shown under the QR |
| `payment_upi_enabled` | `false` | Show the UPI method |
| `payment_upi_id` | `` (empty) | UPI ID users pay to |
| `payment_upi_payee_name` | `` (empty) | Name shown beside the UPI ID |
| `payment_bank_enabled` | `false` | Show the bank transfer method |
| `payment_bank_account_name` | `` (empty) | Account holder name |
| `payment_bank_account_number` | `` (empty) | Account number |
| `payment_bank_ifsc` | `` (empty) | IFSC code |
| `payment_bank_name` | `` (empty) | Bank name |

The seed reproduces today's behaviour exactly: QR enabled with the existing payee name,
UPI and bank disabled. An empty `payment_qr_image` makes the frontend fall back to the
bundled `public/payment-qr.png`, so the current QR keeps working until the first upload.

### Migration constraint

`platform_settings` has two columns that mean the same thing, because migration `005`
created the table with `data_type VARCHAR(20) DEFAULT 'string'` and migration `008` later
added `setting_type VARCHAR(50) NOT NULL DEFAULT 'string'` via a `DO $$` block. Both
columns exist in a database that has run both migrations.

Migration 012 must insert only `(setting_key, setting_value, description)` and rely on the
defaults for both columns. It must use `ON CONFLICT (setting_key) DO NOTHING`, matching the
existing migrations, so re-running is safe.

`setting_value` is `TEXT NOT NULL`, so empty values are seeded as `''`, never `NULL`.

## Backend

### `POST /api/admin/settings/payment-qr`

New route in `app/routers/settings.py`. Admin only, via the existing `get_admin_user`
dependency. Accepts `multipart/form-data` with a single `file` field as a FastAPI
`UploadFile`. `python-multipart==0.0.20` is already in `requirements.txt`; no new
dependency is required.

Validation, in order, each failing with a specific 400 message:

1. **Size.** Reject if the raw file exceeds 500KB, read with a bounded read so an oversized
   upload is not fully buffered.
2. **Format.** Sniff the leading bytes rather than trusting the client-declared content
   type. Accept exactly three signatures:
   - PNG — `89 50 4E 47 0D 0A 1A 0A`
   - JPEG — `FF D8 FF`
   - WebP — `52 49 46 46` (`RIFF`) at offset 0 and `57 45 42 50` (`WEBP`) at offset 8

   Everything else is rejected. SVG is rejected explicitly and deliberately: an SVG can
   carry JavaScript, and this image is rendered to every user.

   The check is hand-rolled because `imghdr` was removed from the standard library in
   Python 3.13 and the backend runs Python 3.14. Pillow is not installed and is not needed.
3. **Non-empty.** Reject a zero-byte file.

On success, base64-encode the bytes, build `data:<detected-mime>;base64,<payload>`, and
update the `payment_qr_image` row, setting `updated_by` to the admin's id and `updated_at`
to `now()` — matching how `update_platform_setting` already writes.

Returns the stored data URI and the byte size, so the admin UI can show the new preview
without a refetch.

### `GET /api/deposits/payment-methods`

New route in `app/routers/deposits.py`. Requires `get_current_user` — any logged-in user,
not admin.

Reads the `payment_*` keys, then returns **only enabled methods, and only their own
fields**. A disabled method's details must never appear in the response body; this is a
filter applied server-side, not a flag the client is trusted to respect.

```json
{
  "methods": [
    {
      "id": "qr_scan",
      "label": "Scan QR",
      "image": "data:image/png;base64,...",
      "payee_name": "SEKH SAIDARUR RAHAMAN"
    },
    {
      "id": "upi",
      "label": "UPI ID",
      "upi_id": "...",
      "payee_name": "..."
    },
    {
      "id": "bank",
      "label": "Bank Transfer",
      "account_name": "...",
      "account_number": "...",
      "ifsc": "...",
      "bank_name": "..."
    }
  ]
}
```

Methods appear in this fixed order. The response must not include any `platform_settings`
row outside the `payment_*` namespace — brokerage rates and margin requirements are not
user-visible.

### Reused unchanged

Every text field and every enable toggle is written through the existing
`PUT /api/admin/settings/platform/{setting_key}`. That endpoint uses `.update()` and
returns 404 when no row matches, which is correct here because migration 012 seeds all
eleven keys before the feature ships.

## Admin UI

A third tab, "Payments", alongside the existing Platform and User Settings tabs in
`app/admin/settings/page.tsx`. That file is already 455 lines, so the tab's contents live
in a new `components/admin/PaymentMethodsSettings.tsx` rather than growing it further.

Three cards:

**QR Code** — preview of the currently active image, a file input restricted to
`image/png,image/jpeg,image/webp`, a client-side size check before upload so oversized
files fail fast with a clear message, an "Upload & Activate" button, a payee name field,
and an enable switch.

**UPI** — UPI ID field, payee name field, enable switch.

**Bank Transfer** — account name, account number, IFSC, bank name, enable switch.

Each card shows "Last changed by _admin_ on _date_", read from the `updated_by` and
`updated_at` columns already present on every row.

Saving any card opens a confirmation dialog first. Users send real money to these details,
so a mistyped account number should not be one click away.

## Deposit modal

`components/DepositDialog.tsx` fetches `/api/deposits/payment-methods` when the dialog
opens and renders from the response.

- **No methods enabled** — show "Deposits are temporarily unavailable, please contact
  support" and disable the submit button.
- **One method enabled** — render it with no method selector, which is exactly how the
  modal behaves today.
- **Two or more enabled** — restore the method dropdown. The code for it already exists
  and is only commented out at lines 94–96.

The QR renders `method.image || '/payment-qr.png'`, keeping the bundled static file as the
fallback for as long as no image has been uploaded. The existing broken-image `onError`
placeholder is retained.

The hardcoded UPI block (lines 103–129) and bank block (lines 151+) are deleted and
rebuilt from API data, including the existing copy-to-clipboard affordance on the UPI ID.
The payee name moves from the image `alt` attribute into visible text under the QR, so
users can verify who they are paying.

Loading and error states: while the fetch is in flight the payment details area shows a
skeleton; if the fetch fails, fall back to the QR-only view against the bundled image
rather than blocking the deposit entirely.

## Testing

Backend tests alongside the existing `tests/test_deposits.py`.

Upload endpoint:
- rejects a file over 500KB
- rejects an SVG
- rejects a text file renamed to `.png`
- rejects a zero-byte file
- accepts a real PNG and a real JPEG, and stores a correctly-prefixed data URI
- requires an admin token; a normal user token gets 403

Read endpoint:
- omits a disabled method entirely, including its field values
- returns no `platform_settings` key outside the `payment_*` namespace
- returns an empty list when all three methods are disabled
- requires authentication

## Deployment

Order matters, and each step is backward-compatible with the one before it:

1. Apply migration `012_add_payment_method_settings.sql`.
2. Deploy the backend.
3. Deploy the frontend.

`astrader-frontend/public/payment-qr.png` stays in the repository as the fallback image and
is not deleted.

## Out of scope

- Withdrawal payment details.
- Any change to how deposit requests are reviewed or approved.
- Migrating the existing `public/payment-qr.png` into the database; the admin uploads the
  image once through the new UI when they are ready.
