'use client'

import { useState, useEffect, useRef } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { toast } from 'sonner'
import { QrCode, Smartphone, Landmark, Upload, Coins } from 'lucide-react'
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
  usdt: [
    { key: 'payment_usdt_network', label: 'USDT Network', placeholder: 'TRC20, ERC20, etc.' },
    { key: 'payment_usdt_wallet_address', label: 'Wallet Address (optional)', placeholder: 'Receiving wallet address' },
  ],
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
  const [confirming, setConfirming] = useState<null | { group: 'qr' | 'usdt' | 'upi' | 'bank'; label: string }>(null)
  const [uploading, setUploading] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const usdtFileInput = useRef<HTMLInputElement>(null)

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
    if (key === 'payment_usdt_enabled' && on) {
      if (!settings.payment_usdt_qr_image || !settings.payment_usdt_network?.trim()) {
        toast.error('Upload the USDT wallet QR and save its network before enabling this method.')
        return
      }
    }

    const previousValue = settings[key] ?? 'false'
    set(key, on ? 'true' : 'false')
    const result = await updatePlatformSetting(key, on ? 'true' : 'false')
    if (result.success) {
      toast.success(on ? 'Method enabled' : 'Method disabled')
    } else {
      set(key, previousValue)
      toast.error(result.error || 'Failed to update')
    }
  }

  const saveGroup = async (group: 'qr' | 'usdt' | 'upi' | 'bank') => {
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

  const handleFile = async (
    e: React.ChangeEvent<HTMLInputElement>,
    method: 'qr_scan' | 'usdt'
  ) => {
    const file = e.target.files?.[0]
    if (!file) return
    const input = method === 'usdt' ? usdtFileInput : fileInput

    if (file.size > PAYMENT_QR_MAX_BYTES) {
      toast.error(
        `Image is ${Math.round(file.size / 1024)}KB. The maximum is ${PAYMENT_QR_MAX_BYTES / 1024}KB.`
      )
      if (input.current) input.current.value = ''
      return
    }

    setUploading(true)
    const result = await uploadPaymentQr(file, method)
    setUploading(false)
    if (input.current) input.current.value = ''

    if (result.success && result.data) {
      const settingKey = method === 'usdt' ? 'payment_usdt_qr_image' : 'payment_qr_image'
      set(settingKey, result.data.image)
      toast.success(`${method === 'usdt' ? 'USDT wallet' : 'Payment'} QR updated.`)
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
                onChange={(e) => handleFile(e, 'qr_scan')}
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

      {/* USDT */}
      <Card className="bg-gray-800 border-gray-700">
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-gray-100 flex items-center gap-2">
                <Coins className="w-5 h-5" /> USDT Wallet QR
              </CardTitle>
              <CardDescription>Users can scan this wallet QR and submit their transaction hash</CardDescription>
            </div>
            <Switch
              checked={enabled('payment_usdt_enabled')}
              onCheckedChange={(on) => toggle('payment_usdt_enabled', on)}
            />
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-4 items-start">
            <div className="bg-white rounded p-3 shrink-0">
              {settings.payment_usdt_qr_image ? (
                <img
                  src={settings.payment_usdt_qr_image}
                  alt="USDT receiving wallet QR code"
                  className="w-40 h-40 object-contain"
                />
              ) : (
                <div className="w-40 h-40 flex items-center justify-center text-sm text-gray-500">
                  No USDT QR uploaded
                </div>
              )}
            </div>
            <div className="space-y-2 flex-1">
              <Label className="text-gray-300">Upload USDT wallet QR</Label>
              <input
                ref={usdtFileInput}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => handleFile(e, 'usdt')}
                disabled={uploading}
                className="block w-full text-sm text-gray-400 file:mr-3 file:py-2 file:px-4 file:rounded file:border-0 file:bg-indigo-500 file:text-white hover:file:bg-indigo-600"
              />
              <p className="text-xs text-gray-500">
                PNG, JPEG, or WebP. Max {PAYMENT_QR_MAX_BYTES / 1024}KB.
              </p>
            </div>
          </div>

          {FIELDS.usdt.map((field) => (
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
            <span className="text-xs text-amber-300">
              Verify the network and receiving address before enabling. Deposits are reviewed manually.
            </span>
            <Button
              onClick={() => setConfirming({ group: 'usdt', label: 'USDT Wallet' })}
              disabled={saving === 'usdt'}
              className="bg-indigo-500 hover:bg-indigo-600 shrink-0"
            >
              {saving === 'usdt' ? 'Saving…' : 'Save'}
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
