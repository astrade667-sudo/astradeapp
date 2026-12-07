'use client'

import { useState } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from 'sonner'
import { AlertCircle } from 'lucide-react'
import { useRequestStatus } from '@/contexts/RequestStatusContext'

interface WithdrawDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  availableBalance: number
  marginUsed?: number      // Margin locked in active positions
  walletBalance?: number   // Total wallet balance (for display)
  onSuccess?: () => void
}

export default function WithdrawDialog({
  open,
  onOpenChange,
  availableBalance,
  marginUsed = 0,
  walletBalance,
  onSuccess
}: WithdrawDialogProps) {
  const [formData, setFormData] = useState({
    amount: '',
    bankAccountName: '',
    bankAccountNumber: '',
    bankIfscCode: '',
    bankName: ''
  })
  const [loading, setLoading] = useState(false)
  const { setRequestStatus } = useRequestStatus()

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    // Validate all fields are filled
    if (!formData.amount || !formData.bankAccountName || !formData.bankAccountNumber ||
        !formData.bankIfscCode || !formData.bankName) {
      toast.error('Please fill in all required fields')
      return
    }

    const amount = parseFloat(formData.amount)

    // Validate minimum amount
    if (amount < 100) {
      toast.error('Minimum withdrawal amount is ₹100')
      return
    }

    // Validate sufficient balance
    if (amount > availableBalance) {
      toast.error(`Insufficient balance. Available: ₹${availableBalance.toFixed(2)}`)
      return
    }

    // Validate IFSC code format
    const ifscRegex = /^[A-Z]{4}0[A-Z0-9]{6}$/
    const ifscUpper = formData.bankIfscCode.toUpperCase()
    if (!ifscRegex.test(ifscUpper)) {
      toast.error('Invalid IFSC code format. Should be 11 characters (e.g., SBIN0001234)')
      return
    }

    setLoading(true)

    // Import the API function dynamically to avoid circular dependency issues
    const { createWithdrawalRequest } = await import('@/lib/api/trading')

    const result = await createWithdrawalRequest({
      amount_requested: amount,
      bank_account_name: formData.bankAccountName,
      bank_account_number: formData.bankAccountNumber,
      bank_ifsc_code: ifscUpper,
      bank_name: formData.bankName
    })

    if (result.success) {
      toast.success('Withdrawal request submitted successfully')

      // Set request status to track progress
      setRequestStatus({
        id: result.data.id,
        type: 'withdrawal',
        status: 'submitted',
        amount: amount,
        timestamp: Date.now()
      })

      onOpenChange(false)
      setFormData({
        amount: '',
        bankAccountName: '',
        bankAccountNumber: '',
        bankIfscCode: '',
        bankName: ''
      })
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
          <DialogTitle className="text-xl font-bold text-gray-100">Withdraw Funds</DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 mt-4">
          {/* Available Balance Info */}
          <div className="bg-blue-900/20 border border-blue-700/50 rounded-lg p-3">
            {walletBalance !== undefined && marginUsed > 0 ? (
              <>
                <div className="flex items-center justify-between text-sm mb-1">
                  <span className="text-gray-400">Wallet Balance:</span>
                  <span className="text-gray-300">₹{walletBalance.toFixed(2)}</span>
                </div>
                <div className="flex items-center justify-between text-sm mb-1">
                  <span className="text-gray-400">Margin in Use:</span>
                  <span className="text-red-400">-₹{marginUsed.toFixed(2)}</span>
                </div>
                <div className="border-t border-blue-700/50 my-2"></div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-gray-400">Available for Withdrawal:</span>
                  <span className="text-yellow-400 font-semibold">₹{availableBalance.toFixed(2)}</span>
                </div>
              </>
            ) : (
              <div className="flex items-center gap-2 text-sm">
                <span className="text-gray-400">Available Balance:</span>
                <span className="text-yellow-400 font-semibold">₹{availableBalance.toFixed(2)}</span>
              </div>
            )}
            <p className="text-xs text-gray-500 mt-2">
              Minimum withdrawal: ₹100
            </p>
          </div>

          {/* Warning if margin is locked */}
          {marginUsed > 0 && (
            <div className="bg-orange-900/20 border border-orange-700/50 rounded-lg p-3 flex gap-2">
              <AlertCircle className="w-5 h-5 text-orange-400 shrink-0 mt-0.5" />
              <div className="text-xs text-gray-300">
                <p className="font-medium text-orange-400">Active Positions Detected</p>
                <p className="text-gray-400 mt-1">
                  ₹{marginUsed.toFixed(2)} is currently locked as margin for your open positions.
                  Close your positions to free up this amount for withdrawal.
                </p>
              </div>
            </div>
          )}

          {/* Amount */}
          <div>
            <Label htmlFor="amount" className="text-gray-300 mb-2 block">Withdrawal Amount *</Label>
            <Input
              id="amount"
              type="number"
              placeholder="Enter amount"
              value={formData.amount}
              onChange={(e) => setFormData(prev => ({ ...prev, amount: e.target.value }))}
              className="bg-gray-700 border-gray-600 text-gray-100"
              min="100"
              max={availableBalance}
              step="0.01"
              required
            />
          </div>

          {/* Bank Account Name */}
          <div>
            <Label htmlFor="accountName" className="text-gray-300 mb-2 block">Account Holder Name *</Label>
            <Input
              id="accountName"
              placeholder="As per bank records"
              value={formData.bankAccountName}
              onChange={(e) => setFormData(prev => ({ ...prev, bankAccountName: e.target.value }))}
              className="bg-gray-700 border-gray-600 text-gray-100"
              maxLength={100}
              required
            />
          </div>

          {/* Bank Account Number */}
          <div>
            <Label htmlFor="accountNumber" className="text-gray-300 mb-2 block">Bank Account Number *</Label>
            <Input
              id="accountNumber"
              placeholder="Enter account number"
              value={formData.bankAccountNumber}
              onChange={(e) => setFormData(prev => ({ ...prev, bankAccountNumber: e.target.value }))}
              className="bg-gray-700 border-gray-600 text-gray-100"
              minLength={8}
              maxLength={20}
              required
            />
          </div>

          {/* IFSC Code */}
          <div>
            <Label htmlFor="ifsc" className="text-gray-300 mb-2 block">IFSC Code *</Label>
            <Input
              id="ifsc"
              placeholder="e.g., SBIN0001234"
              value={formData.bankIfscCode}
              onChange={(e) => setFormData(prev => ({ ...prev, bankIfscCode: e.target.value.toUpperCase() }))}
              className="bg-gray-700 border-gray-600 text-gray-100"
              maxLength={11}
              required
            />
            <p className="text-xs text-gray-500 mt-1">
              11 characters: 4 letters + 0 + 6 alphanumeric
            </p>
          </div>

          {/* Bank Name */}
          <div>
            <Label htmlFor="bankName" className="text-gray-300 mb-2 block">Bank Name *</Label>
            <Input
              id="bankName"
              placeholder="e.g., State Bank of India"
              value={formData.bankName}
              onChange={(e) => setFormData(prev => ({ ...prev, bankName: e.target.value }))}
              className="bg-gray-700 border-gray-600 text-gray-100"
              maxLength={100}
              required
            />
          </div>

          {/* Warning */}
          <div className="bg-yellow-900/20 border border-yellow-700/50 rounded-lg p-3 flex gap-2">
            <AlertCircle className="w-5 h-5 text-yellow-400 shrink-0 mt-0.5" />
            <div className="text-xs text-gray-300">
              <p className="font-medium">Important:</p>
              <ul className="list-disc list-inside mt-1 space-y-0.5 text-gray-400">
                <li>Withdrawal requests are reviewed by admin</li>
                <li>Processing may take 1-3 business days</li>
                <li>Ensure bank details are accurate</li>
              </ul>
            </div>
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
              disabled={loading}
            >
              {loading ? 'Submitting...' : 'Submit Request'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
