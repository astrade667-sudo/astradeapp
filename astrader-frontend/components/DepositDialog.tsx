'use client'

import { useState, useEffect } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { createDepositRequest, getPaymentMethods, getUsdtInrQuote, type PaymentMethod, type UsdtInrQuote } from '@/lib/api/trading'
import { toast } from 'sonner'
import { Copy } from 'lucide-react'
import { useRequestStatus } from '@/contexts/RequestStatusContext'

function multiplyIntegerStrings(left: string, right: string): string {
  const product = Array(left.length + right.length).fill(0)
  for (let leftIndex = 0; leftIndex < left.length; leftIndex++) {
    let carry = 0
    const leftDigit = Number(left[left.length - 1 - leftIndex])
    for (let rightIndex = 0; rightIndex < right.length; rightIndex++) {
      const index = leftIndex + rightIndex
      const value = product[index] +
        leftDigit * Number(right[right.length - 1 - rightIndex]) +
        carry
      product[index] = value % 10
      carry = Math.floor(value / 10)
    }
    product[leftIndex + right.length] = carry
  }
  return product.reverse().join('').replace(/^0+(?=\d)/, '')
}

function formatIndianAmount(amount: string): string {
  if (amount.length <= 3) return amount
  const lastThreeDigits = amount.slice(-3)
  const leadingDigits = amount.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',')
  return `${leadingDigits},${lastThreeDigits}`
}

function formatIndianRate(rate: string): string {
  const [whole, fraction = ''] = rate.split('.')
  const trimmedFraction = fraction.replace(/0+$/, '')
  return `${formatIndianAmount(whole)}${trimmedFraction ? `.${trimmedFraction}` : ''}`
}

function getRoundedInrEstimate(usdtAmount: string, rate: string): string | null {
  const amountParts = usdtAmount.match(/^(\d+)(?:\.(\d{1,8}))?$/)
  const rateParts = rate.match(/^(\d+)(?:\.(\d{1,8}))?$/)
  if (!amountParts || !rateParts) return null

  const amountFraction = amountParts[2] || ''
  const amountInteger = `${amountParts[1]}${amountFraction}`.replace(/^0+(?=\d)/, '')
  const rateFraction = rateParts[2] || ''
  const rateInteger = `${rateParts[1]}${rateFraction}`
  if (/^0+$/.test(rateInteger)) return null
  const product = multiplyIntegerStrings(amountInteger, rateInteger)
  const decimalPlaces = amountFraction.length + rateFraction.length
  const integerPart = product.length > decimalPlaces
    ? product.slice(0, -decimalPlaces)
    : '0'
  const fractionalPart = product.slice(-decimalPlaces).padStart(decimalPlaces, '0')

  if (Number(fractionalPart[0]) >= 5) {
    const digits = integerPart.split('')
    let carry = 1
    for (let index = digits.length - 1; index >= 0 && carry; index--) {
      const value = Number(digits[index]) + carry
      digits[index] = String(value % 10)
      carry = Math.floor(value / 10)
    }
    if (carry) digits.unshift('1')
    return digits.join('')
  }
  return integerPart
}

interface DepositDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSuccess?: () => void
}

export default function DepositDialog({ open, onOpenChange, onSuccess }: DepositDialogProps) {
  const [formData, setFormData] = useState({
    amount: '',
    paymentMethod: 'qr_scan',
    reference: '',
    proofUrl: ''
  })
  const [loading, setLoading] = useState(false)
  const { setRequestStatus } = useRequestStatus()

  const [methods, setMethods] = useState<PaymentMethod[]>([])
  const [methodsLoading, setMethodsLoading] = useState(true)
  const [usdtQuote, setUsdtQuote] = useState<UsdtInrQuote | null>(null)
  const [quoteLoading, setQuoteLoading] = useState(false)
  const [quoteError, setQuoteError] = useState('')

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
            : {
                ...prev,
                amount: '',
                reference: '',
                proofUrl: '',
                paymentMethod: result.data!.methods[0]?.id ?? ''
              }
        )
      } else {
        // Don't block a deposit on a settings fetch failure — fall back to the
        // bundled QR, which is what shipped before this was configurable.
        setMethods([{ id: 'qr_scan', label: 'Scan QR', image: '', payee_name: '' }])
        setFormData((prev) => ({
          ...prev,
          amount: '',
          reference: '',
          proofUrl: '',
          paymentMethod: 'qr_scan'
        }))
      }
      setMethodsLoading(false)
    })

    return () => {
      cancelled = true
    }
  }, [open])

  useEffect(() => {
    if (!open || formData.paymentMethod !== 'usdt') {
      setUsdtQuote(null)
      setQuoteError('')
      setQuoteLoading(false)
      return
    }

    let cancelled = false
    let hasQuote = false
    const refreshQuote = async () => {
      if (!hasQuote) setQuoteLoading(true)
      try {
        const result = await getUsdtInrQuote()
        if (cancelled) return
        if (result.success && result.data) {
          setUsdtQuote(result.data)
          setQuoteError('')
          hasQuote = true
        } else {
          setUsdtQuote(null)
          setQuoteError(result.error || 'Unable to load the USDT/INR rate.')
        }
      } catch (error) {
        if (cancelled) return
        setUsdtQuote(null)
        setQuoteError(error instanceof Error ? error.message : 'Unable to load the USDT/INR rate.')
      } finally {
        if (!cancelled) setQuoteLoading(false)
      }
    }

    void refreshQuote()
    const intervalId = window.setInterval(refreshQuote, 15_000)
    return () => {
      cancelled = true
      window.clearInterval(intervalId)
    }
  }, [open, formData.paymentMethod])

  const selected = methods.find((m) => m.id === formData.paymentMethod)
  const isUsdt = selected?.id === 'usdt'
  const estimatedInr = isUsdt && usdtQuote
    ? getRoundedInrEstimate(formData.amount, usdtQuote.rate)
    : null

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    if (!formData.amount || !formData.reference) {
      toast.error('Please fill in all required fields')
      return
    }

    const amount = parseFloat(formData.amount)
    if (!Number.isFinite(amount) || amount <= 0) {
      toast.error('Enter a valid amount')
      return
    }

    if (!selected) {
      toast.error('Select an available payment method')
      return
    }

    if (selected.id !== 'usdt' && amount < 100) {
      toast.error('Minimum deposit amount is ₹100')
      return
    }

    if (selected.id === 'usdt' && (!usdtQuote || estimatedInr === null)) {
      toast.error(quoteError || 'Wait for the current USDT/INR rate before submitting')
      return
    }

    if (selected.id === 'usdt' && estimatedInr !== null && estimatedInr.padStart(3, '0') < '100') {
      toast.error('The converted INR deposit amount must be at least ₹100')
      return
    }

    setLoading(true)
    const commonFields = {
      payment_reference: formData.reference,
      payment_proof_url: formData.proofUrl || undefined
    }
    const result = await createDepositRequest(
      selected.id === 'usdt'
        ? { ...commonFields, payment_method: 'usdt', usdt_amount: formData.amount }
        : { ...commonFields, payment_method: selected.id, amount_claimed: amount }
    )

    if (result.success && result.data) {
      const creditedAmount = Number(result.data.amount_claimed)
      toast.success(
        selected.id === 'usdt'
          ?           `USDT deposit submitted: ₹${creditedAmount.toLocaleString('en-IN')} at ₹${formatIndianRate(String(result.data.exchange_rate_inr))} per USDT`
          : 'Deposit request submitted successfully'
      )

      // Set request status to track progress
      setRequestStatus({
        id: result.data.id,
        type: 'deposit',
        status: 'submitted',
        amount: creditedAmount,
        timestamp: Date.now()
      })

      onOpenChange(false)
      setFormData({ amount: '', paymentMethod: 'qr_scan', reference: '', proofUrl: '' })
      onSuccess?.()
    } else {
      toast.error(result.error || 'Failed to submit request')
    }
    setLoading(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[500px] bg-gray-800 border-gray-700">
        <DialogHeader>
          <DialogTitle className="text-xl font-bold text-gray-100">Add Funds</DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 mt-4">
          <div>
            <Label htmlFor="amount" className="text-gray-300 mb-2 block">
              {isUsdt ? 'Amount (USDT) *' : 'Amount (INR) *'}
            </Label>
            <Input
              id="amount"
              type="number"
              placeholder={isUsdt ? 'Enter USDT amount' : 'Enter INR amount'}
              value={formData.amount}
              onChange={(e) => setFormData(prev => ({ ...prev, amount: e.target.value }))}
              className="bg-gray-700 border-gray-600 text-gray-100"
              min={isUsdt ? '0.00000001' : '100'}
              step={isUsdt ? '0.00000001' : '0.01'}
              required
            />
            {isUsdt && (
              <div className="mt-2 text-sm" aria-live="polite">
                {quoteLoading && !usdtQuote ? (
                  <p className="text-gray-400">Loading live USDT/INR rate...</p>
                ) : quoteError ? (
                  <p className="text-red-300">{quoteError}</p>
                ) : usdtQuote ? (
                  <>
                    <p className="text-gray-300">
                      Rate: <span className="font-medium text-yellow-300">₹{formatIndianRate(usdtQuote.rate)} per USDT</span>
                    </p>
                    <p className="text-gray-300">
                      INR equivalent: <span className="font-semibold text-green-300">
                        {estimatedInr === null ? '—' : `₹${formatIndianAmount(estimatedInr)}`}
                      </span>
                    </p>
                    <p className="text-xs text-gray-500">
                      Rate refreshed every 15 seconds. The final INR amount uses a fresh rate when submitted.
                    </p>
                  </>
                ) : null}
                {isUsdt && formData.amount && usdtQuote && estimatedInr === null && (
                  <p className="text-xs text-red-300">Enter a positive USDT amount with up to 8 decimal places.</p>
                )}
              </div>
            )}
          </div>

          {/* Payment method selector — hidden when only one method is enabled,
              which is how this shipped before the details became configurable. */}
          {methods.length > 1 && (
            <div>
              <Label htmlFor="method" className="text-gray-300 mb-2 block">Payment Method *</Label>
              <select
                id="method"
                value={formData.paymentMethod}
                onChange={(e) => setFormData(prev => ({
                  ...prev,
                  amount: '',
                  reference: '',
                  proofUrl: '',
                  paymentMethod: e.target.value
                }))}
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

              {(selected.id === 'qr_scan' || selected.id === 'usdt') && (
                <div className="space-y-2">
                  <p className="text-xs text-gray-400">
                    {selected.id === 'usdt'
                      ? 'Scan this QR code with your wallet to send USDT:'
                      : 'Scan this QR code with any UPI app:'}
                  </p>
                  <div className="flex justify-center p-4 bg-white rounded">
                    <img
                      src={selected.image || (selected.id === 'usdt' ? '' : '/payment-qr.png')}
                      alt={selected.id === 'usdt' ? 'USDT deposit wallet QR code' : 'Deposit payment QR code'}
                      className="w-56 h-auto"
                      onError={(e) => {
                        if (selected.id === 'usdt') return
                        const target = e.currentTarget
                        target.src = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="192" height="192"%3E%3Crect width="192" height="192" fill="%23ddd"/%3E%3Ctext x="50%25" y="50%25" text-anchor="middle" dy=".3em" fill="%23666" font-size="14"%3EQR Code%3C/text%3E%3C/svg%3E'
                      }}
                    />
                  </div>
                  {selected.network && (
                    <p className="text-xs text-amber-300 text-center">
                      Network: <span className="font-semibold">{selected.network}</span>
                    </p>
                  )}
                  {selected.id === 'usdt' && selected.wallet_address && (
                    <div className="flex items-center gap-2">
                      <code className="flex-1 bg-gray-700 px-3 py-2 rounded text-yellow-400 font-mono text-xs break-all">
                        {selected.wallet_address}
                      </code>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          navigator.clipboard.writeText(selected.wallet_address || '')
                          toast.success('Wallet address copied!')
                        }}
                        className="border-gray-600 hover:bg-gray-700 shrink-0"
                      >
                        <Copy className="w-4 h-4" />
                      </Button>
                    </div>
                  )}
                  {selected.payee_name && (
                    <p className="text-xs text-gray-300 text-center">
                      Paying to: <span className="text-gray-100 font-medium">{selected.payee_name}</span>
                    </p>
                  )}
                  <p className="text-xs text-gray-500 italic">
                    {selected.id === 'usdt'
                      ? 'Enter the USDT transaction hash below. Your requested INR wallet credit is rounded to the nearest rupee; an admin will verify the transfer.'
                      : 'Scan this QR code and enter transaction reference below'}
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

          <div>
            <Label htmlFor="reference" className="text-gray-300 mb-2 block">
              {selected?.id === 'usdt' ? 'USDT Transaction ID / Hash *' : 'Transaction Reference/UTR *'}
            </Label>
            <Input
              id="reference"
              placeholder={selected?.id === 'usdt' ? 'Enter blockchain transaction hash' : 'Enter transaction ID'}
              value={formData.reference}
              onChange={(e) => setFormData(prev => ({ ...prev, reference: e.target.value }))}
              className="bg-gray-700 border-gray-600 text-gray-100"
              required
            />
          </div>

          <div>
            <Label htmlFor="proof" className="text-gray-300 mb-2 block">Payment Proof URL (Optional)</Label>
            <Input
              id="proof"
              placeholder="Screenshot URL (if any)"
              value={formData.proofUrl}
              onChange={(e) => setFormData(prev => ({ ...prev, proofUrl: e.target.value }))}
              className="bg-gray-700 border-gray-600 text-gray-100"
            />
          </div>

          <div className="flex gap-3 pt-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              className="flex-1 border-gray-600 hover:bg-gray-700"
              disabled={loading}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              className="flex-1 bg-yellow-400 text-black hover:bg-yellow-500"
              disabled={
                loading ||
                methodsLoading ||
                methods.length === 0 ||
                (isUsdt && (
                  !usdtQuote ||
                  quoteLoading ||
                  quoteError !== '' ||
                  estimatedInr === null ||
                  estimatedInr.padStart(3, '0') < '100'
                ))
              }
            >
              {loading ? 'Submitting...' : 'Submit Request'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
