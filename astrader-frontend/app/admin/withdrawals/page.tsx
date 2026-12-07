'use client'

import { useState, useEffect } from "react";
import { DollarSign, CheckCircle, XCircle, Clock, Banknote, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { getPendingWithdrawals, getWithdrawalHistory, approveWithdrawal, rejectWithdrawal } from '@/lib/api/trading';
import { toast } from 'sonner';

interface TradingInfo {
    wallet_balance: number;
    margin_used: number;
    available_balance: number;
    open_positions_count: number;
    has_warning: boolean;
}

interface Withdrawal {
    id: string;
    user_id: string;
    amount_requested: number;
    approved_amount?: number;
    bank_account_name: string;
    bank_account_number: string;
    bank_ifsc_code: string;
    bank_name: string;
    status: 'pending' | 'approved' | 'rejected';
    admin_notes?: string;
    created_at: string;
    reviewed_at?: string;
    reviewed_by?: string;
    user?: {
        email: string;
        full_name: string;
        phone_number?: string;
    };
    trading_info?: TradingInfo;
}

const WithdrawalsPage = () => {
    const [withdrawals, setWithdrawals] = useState<Withdrawal[]>([]);
    const [loading, setLoading] = useState(true);
    const [processing, setProcessing] = useState(false);
    const [selectedWithdrawal, setSelectedWithdrawal] = useState<Withdrawal | null>(null);
    const [showDialog, setShowDialog] = useState(false);
    const [dialogAction, setDialogAction] = useState<'approve' | 'reject' | null>(null);
    const [adjustedAmount, setAdjustedAmount] = useState<string>('');
    const [adminNotes, setAdminNotes] = useState<string>('');
    const [activeTab, setActiveTab] = useState<'pending' | 'approved' | 'rejected'>('pending');

    useEffect(() => {
        fetchWithdrawals();
    }, [activeTab]);

    const fetchWithdrawals = async () => {
        setLoading(true);
        try {
            let result;

            if (activeTab === 'pending') {
                result = await getPendingWithdrawals(1, 50);
            } else {
                result = await getWithdrawalHistory(activeTab, 1, 50);
            }

            if (result.success && result.data) {
                setWithdrawals(result.data.withdrawals || []);
            } else {
                console.error('Failed to fetch withdrawals:', result.error);
                const errorMsg = typeof result.error === 'string' ? result.error : 'Failed to load withdrawals';
                toast.error(errorMsg);
            }
        } catch (error) {
            console.error('Error fetching withdrawals:', error);
            const errorMsg = error instanceof Error ? error.message : 'Network error';
            toast.error(errorMsg);
        } finally {
            setLoading(false);
        }
    };

    const handleOpenDialog = (withdrawal: Withdrawal, action: 'approve' | 'reject') => {
        setSelectedWithdrawal(withdrawal);
        setDialogAction(action);
        setAdjustedAmount(withdrawal.amount_requested.toString());
        setAdminNotes('');
        setShowDialog(true);
    };

    const handleProcessWithdrawal = async () => {
        if (!selectedWithdrawal || !dialogAction) return;

        setProcessing(true);
        try {
            let result;

            if (dialogAction === 'approve') {
                result = await approveWithdrawal(selectedWithdrawal.id, {
                    approved_amount: parseFloat(adjustedAmount) || selectedWithdrawal.amount_requested,
                    admin_notes: adminNotes
                });
            } else {
                result = await rejectWithdrawal(selectedWithdrawal.id, {
                    admin_notes: adminNotes
                });
            }

            if (result.success) {
                toast.success(`Withdrawal ${dialogAction}d successfully`);
                setShowDialog(false);
                setSelectedWithdrawal(null);
                setDialogAction(null);
                setAdjustedAmount('');
                setAdminNotes('');
                fetchWithdrawals(); // Refresh list
            } else {
                const errorMsg = typeof result.error === 'string' ? result.error : 'Operation failed';
                toast.error(errorMsg);
            }
        } catch (error) {
            console.error('Error processing withdrawal:', error);
            const errorMsg = error instanceof Error ? error.message : 'An error occurred';
            toast.error(errorMsg);
        } finally {
            setProcessing(false);
        }
    };

    const getStatusBadge = (status: string) => {
        const statusStyles = {
            pending: 'bg-yellow-500/20 text-yellow-400 border-yellow-500/30',
            approved: 'bg-teal-500/20 text-teal-400 border-teal-500/30',
            rejected: 'bg-red-500/20 text-red-400 border-red-500/30'
        };

        return (
            <span className={`px-2 py-1 text-xs font-medium rounded border ${statusStyles[status as keyof typeof statusStyles]}`}>
                {status.toUpperCase()}
            </span>
        );
    };

    return (
        <div className="space-y-6">
            {/* Header */}
            <div>
                <h1 className="text-2xl md:text-3xl font-bold text-gray-100 flex items-center gap-2">
                    <DollarSign className="w-7 h-7 text-indigo-400" />
                    Withdrawal Management
                </h1>
                <p className="text-gray-400 mt-1">Review and process withdrawal requests</p>
            </div>

            {/* Tabs */}
            <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as any)} className="space-y-6">
                <TabsList className="bg-gray-800 border border-gray-600 p-1">
                    <TabsTrigger value="pending" className="data-[state=active]:bg-indigo-500 data-[state=active]:text-white">
                        <Clock className="w-4 h-4 mr-2" />
                        Pending
                    </TabsTrigger>
                    <TabsTrigger value="approved" className="data-[state=active]:bg-indigo-500 data-[state=active]:text-white">
                        <CheckCircle className="w-4 h-4 mr-2" />
                        Approved
                    </TabsTrigger>
                    <TabsTrigger value="rejected" className="data-[state=active]:bg-indigo-500 data-[state=active]:text-white">
                        <XCircle className="w-4 h-4 mr-2" />
                        Rejected
                    </TabsTrigger>
                </TabsList>

                <TabsContent value={activeTab} className="space-y-4">
                    {loading ? (
                        <div className="space-y-3">
                            {[1, 2, 3].map(i => (
                                <div key={i} className="h-32 bg-gray-800 rounded animate-pulse" />
                            ))}
                        </div>
                    ) : withdrawals.length === 0 ? (
                        <div className="bg-gray-800 border border-gray-600 rounded-lg p-12 text-center">
                            <DollarSign className="w-16 h-16 mx-auto mb-4 text-gray-600" />
                            <h3 className="text-lg font-semibold text-gray-100 mb-2">No {activeTab} withdrawals</h3>
                            <p className="text-gray-400">
                                Withdrawals will appear here when users submit requests
                            </p>
                        </div>
                    ) : (
                        <>
                            {/* Desktop Table */}
                            <div className="hidden md:block overflow-x-auto bg-gray-800 border border-gray-600 rounded-lg">
                                <table className="w-full">
                                    <thead>
                                        <tr className="border-b border-gray-600">
                                            <th className="text-left py-3 px-4 text-sm font-medium text-gray-400">User</th>
                                            <th className="text-right py-3 px-4 text-sm font-medium text-gray-400">Amount</th>
                                            {activeTab === 'pending' && (
                                                <th className="text-left py-3 px-4 text-sm font-medium text-gray-400">Balance Info</th>
                                            )}
                                            <th className="text-left py-3 px-4 text-sm font-medium text-gray-400">Bank Details</th>
                                            <th className="text-center py-3 px-4 text-sm font-medium text-gray-400">Requested</th>
                                            {activeTab !== 'pending' && (
                                                <th className="text-center py-3 px-4 text-sm font-medium text-gray-400">Processed</th>
                                            )}
                                            <th className="text-center py-3 px-4 text-sm font-medium text-gray-400">Status</th>
                                            {activeTab === 'pending' && (
                                                <th className="text-right py-3 px-4 text-sm font-medium text-gray-400">Actions</th>
                                            )}
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {withdrawals.map((withdrawal) => (
                                            <tr key={withdrawal.id} className={`border-b border-gray-700 hover:bg-gray-700/30 ${withdrawal.trading_info?.has_warning ? 'bg-orange-900/10' : ''}`}>
                                                <td className="py-4 px-4">
                                                    <div>
                                                        <p className="font-medium text-gray-100">{withdrawal.user?.full_name || 'N/A'}</p>
                                                        <p className="text-sm text-gray-400">{withdrawal.user?.email || 'N/A'}</p>
                                                    </div>
                                                </td>
                                                <td className="py-4 px-4 text-right">
                                                    <div className="flex items-center justify-end gap-2">
                                                        {withdrawal.trading_info?.has_warning && (
                                                            <AlertTriangle className="w-4 h-4 text-orange-400" />
                                                        )}
                                                        <span className="font-medium text-gray-100">
                                                            ₹{withdrawal.amount_requested.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                        </span>
                                                    </div>
                                                </td>
                                                {activeTab === 'pending' && (
                                                    <td className="py-4 px-4">
                                                        {withdrawal.trading_info ? (
                                                            <div className="text-xs space-y-1">
                                                                <div className="flex justify-between">
                                                                    <span className="text-gray-500">Wallet:</span>
                                                                    <span className="text-gray-300">₹{withdrawal.trading_info.wallet_balance.toLocaleString('en-IN')}</span>
                                                                </div>
                                                                {withdrawal.trading_info.margin_used > 0 && (
                                                                    <div className="flex justify-between">
                                                                        <span className="text-gray-500">Margin Used:</span>
                                                                        <span className="text-red-400">-₹{withdrawal.trading_info.margin_used.toLocaleString('en-IN')}</span>
                                                                    </div>
                                                                )}
                                                                <div className="flex justify-between border-t border-gray-700 pt-1">
                                                                    <span className="text-gray-500">Available:</span>
                                                                    <span className={withdrawal.trading_info.has_warning ? 'text-orange-400 font-medium' : 'text-teal-400'}>
                                                                        ₹{withdrawal.trading_info.available_balance.toLocaleString('en-IN')}
                                                                    </span>
                                                                </div>
                                                                {withdrawal.trading_info.open_positions_count > 0 && (
                                                                    <div className="text-orange-400 mt-1">
                                                                        {withdrawal.trading_info.open_positions_count} active position(s)
                                                                    </div>
                                                                )}
                                                            </div>
                                                        ) : (
                                                            <span className="text-gray-500 text-sm">N/A</span>
                                                        )}
                                                    </td>
                                                )}
                                                <td className="py-4 px-4">
                                                    <div className="text-sm space-y-0.5">
                                                        <p className="text-gray-300 font-medium">{withdrawal.bank_account_name}</p>
                                                        <p className="text-gray-400 font-mono">A/C: {withdrawal.bank_account_number}</p>
                                                        <p className="text-gray-400 font-mono">IFSC: {withdrawal.bank_ifsc_code}</p>
                                                        <p className="text-gray-500 text-xs">{withdrawal.bank_name}</p>
                                                    </div>
                                                </td>
                                                <td className="py-4 px-4 text-center text-sm text-gray-400">
                                                    {new Date(withdrawal.created_at).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}
                                                </td>
                                                {activeTab !== 'pending' && withdrawal.reviewed_at && (
                                                    <td className="py-4 px-4 text-center text-sm text-gray-400">
                                                        {new Date(withdrawal.reviewed_at).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}
                                                    </td>
                                                )}
                                                <td className="py-4 px-4 text-center">{getStatusBadge(withdrawal.status)}</td>
                                                {activeTab === 'pending' && (
                                                    <td className="py-4 px-4 text-right">
                                                        <div className="flex items-center justify-end gap-2">
                                                            <Button
                                                                size="sm"
                                                                onClick={() => handleOpenDialog(withdrawal, 'approve')}
                                                                className="bg-teal-400 text-gray-900 hover:bg-teal-500"
                                                            >
                                                                Approve
                                                            </Button>
                                                            <Button
                                                                size="sm"
                                                                variant="outline"
                                                                onClick={() => handleOpenDialog(withdrawal, 'reject')}
                                                                className="border-gray-600 text-gray-400 hover:text-red-500 hover:border-red-500"
                                                            >
                                                                Reject
                                                            </Button>
                                                        </div>
                                                    </td>
                                                )}
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>

                            {/* Mobile Cards */}
                            <div className="md:hidden space-y-3">
                                {withdrawals.map((withdrawal) => (
                                    <div key={withdrawal.id} className={`bg-gray-800 border rounded-lg p-4 space-y-3 ${withdrawal.trading_info?.has_warning ? 'border-orange-600/50' : 'border-gray-600'}`}>
                                        <div className="flex items-start justify-between">
                                            <div>
                                                <p className="font-medium text-gray-100">{withdrawal.user?.full_name || 'N/A'}</p>
                                                <p className="text-sm text-gray-400">{withdrawal.user?.email || 'N/A'}</p>
                                            </div>
                                            <div className="flex items-center gap-2">
                                                {withdrawal.trading_info?.has_warning && (
                                                    <AlertTriangle className="w-4 h-4 text-orange-400" />
                                                )}
                                                {getStatusBadge(withdrawal.status)}
                                            </div>
                                        </div>

                                        <div className="flex items-center justify-between py-2 border-y border-gray-700">
                                            <span className="text-gray-400 text-sm">Requested Amount</span>
                                            <span className="font-semibold text-gray-100">
                                                ₹{withdrawal.amount_requested.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                            </span>
                                        </div>

                                        {/* Trading Info for pending withdrawals */}
                                        {activeTab === 'pending' && withdrawal.trading_info && (
                                            <div className={`rounded p-2 text-xs space-y-1 ${withdrawal.trading_info.has_warning ? 'bg-orange-900/20 border border-orange-700/50' : 'bg-gray-900 border border-gray-700'}`}>
                                                <div className="flex justify-between">
                                                    <span className="text-gray-500">Wallet Balance:</span>
                                                    <span className="text-gray-300">₹{withdrawal.trading_info.wallet_balance.toLocaleString('en-IN')}</span>
                                                </div>
                                                {withdrawal.trading_info.margin_used > 0 && (
                                                    <div className="flex justify-between">
                                                        <span className="text-gray-500">Margin in Use:</span>
                                                        <span className="text-red-400">-₹{withdrawal.trading_info.margin_used.toLocaleString('en-IN')}</span>
                                                    </div>
                                                )}
                                                <div className="flex justify-between border-t border-gray-700 pt-1">
                                                    <span className="text-gray-500">Available:</span>
                                                    <span className={withdrawal.trading_info.has_warning ? 'text-orange-400 font-medium' : 'text-teal-400'}>
                                                        ₹{withdrawal.trading_info.available_balance.toLocaleString('en-IN')}
                                                    </span>
                                                </div>
                                                {withdrawal.trading_info.open_positions_count > 0 && (
                                                    <div className="text-orange-400 pt-1">
                                                        {withdrawal.trading_info.open_positions_count} active position(s)
                                                    </div>
                                                )}
                                            </div>
                                        )}

                                        <div className="space-y-1 text-sm">
                                            <p className="text-gray-400">Bank Details:</p>
                                            <p className="text-gray-300 font-medium">{withdrawal.bank_account_name}</p>
                                            <p className="text-gray-400 font-mono">A/C: {withdrawal.bank_account_number}</p>
                                            <p className="text-gray-400 font-mono">IFSC: {withdrawal.bank_ifsc_code}</p>
                                            <p className="text-gray-500 text-xs">{withdrawal.bank_name}</p>
                                        </div>

                                        <div className="text-xs text-gray-500">
                                            Requested: {new Date(withdrawal.created_at).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}
                                        </div>

                                        {activeTab === 'pending' && (
                                            <div className="flex gap-2 pt-2">
                                                <Button
                                                    size="sm"
                                                    onClick={() => handleOpenDialog(withdrawal, 'approve')}
                                                    className="flex-1 bg-teal-400 text-gray-900 hover:bg-teal-500"
                                                >
                                                    Approve
                                                </Button>
                                                <Button
                                                    size="sm"
                                                    variant="outline"
                                                    onClick={() => handleOpenDialog(withdrawal, 'reject')}
                                                    className="flex-1 border-gray-600 text-gray-400 hover:text-red-500 hover:border-red-500"
                                                >
                                                    Reject
                                                </Button>
                                            </div>
                                        )}

                                        {activeTab !== 'pending' && withdrawal.reviewed_at && (
                                            <div className="text-xs text-gray-500">
                                                Processed: {new Date(withdrawal.reviewed_at).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}
                                            </div>
                                        )}

                                        {withdrawal.admin_notes && (
                                            <div className="bg-gray-900 border border-gray-700 rounded p-2">
                                                <p className="text-xs text-gray-500 mb-1">Admin Notes:</p>
                                                <p className="text-sm text-gray-300">{withdrawal.admin_notes}</p>
                                            </div>
                                        )}
                                    </div>
                                ))}
                            </div>
                        </>
                    )}
                </TabsContent>
            </Tabs>

            {/* Approve/Reject Dialog */}
            <Dialog open={showDialog} onOpenChange={setShowDialog}>
                <DialogContent className="sm:max-w-[500px] bg-gray-800 border-gray-600">
                    <DialogHeader>
                        <DialogTitle className="text-xl font-bold text-gray-100">
                            {dialogAction === 'approve' ? 'Approve Withdrawal' : 'Reject Withdrawal'}
                        </DialogTitle>
                        <DialogDescription className="text-gray-400">
                            {dialogAction === 'approve'
                                ? 'Review and confirm withdrawal details. Amount will be deducted from user wallet.'
                                : 'Provide a reason for rejecting this withdrawal request.'}
                        </DialogDescription>
                    </DialogHeader>

                    {selectedWithdrawal && (
                        <div className="space-y-4">
                            {/* Warning Banner */}
                            {selectedWithdrawal.trading_info?.has_warning && dialogAction === 'approve' && (
                                <div className="bg-orange-900/30 border border-orange-600/50 rounded-lg p-3 flex gap-2">
                                    <AlertTriangle className="w-5 h-5 text-orange-400 shrink-0 mt-0.5" />
                                    <div className="text-sm">
                                        <p className="font-medium text-orange-400">Warning: Active Positions</p>
                                        <p className="text-gray-300 text-xs mt-1">
                                            This user has {selectedWithdrawal.trading_info.open_positions_count} active position(s) using
                                            ₹{selectedWithdrawal.trading_info.margin_used.toLocaleString('en-IN')} margin.
                                            Approving this withdrawal may affect their trading positions.
                                        </p>
                                    </div>
                                </div>
                            )}

                            {/* User Info */}
                            <div className="bg-gray-900 border border-gray-700 rounded-lg p-3 space-y-2 text-sm">
                                <div className="flex justify-between">
                                    <span className="text-gray-400">User:</span>
                                    <span className="text-gray-100 font-medium">{selectedWithdrawal.user?.full_name || 'N/A'}</span>
                                </div>
                                <div className="flex justify-between">
                                    <span className="text-gray-400">Email:</span>
                                    <span className="text-gray-300">{selectedWithdrawal.user?.email || 'N/A'}</span>
                                </div>
                                <div className="flex justify-between">
                                    <span className="text-gray-400">Requested Amount:</span>
                                    <span className="text-yellow-400 font-semibold">
                                        ₹{selectedWithdrawal.amount_requested.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                    </span>
                                </div>
                            </div>

                            {/* Trading Info */}
                            {selectedWithdrawal.trading_info && (
                                <div className={`rounded-lg p-3 text-sm space-y-2 ${selectedWithdrawal.trading_info.has_warning ? 'bg-orange-900/20 border border-orange-700/50' : 'bg-teal-900/20 border border-teal-700/50'}`}>
                                    <p className={`font-semibold ${selectedWithdrawal.trading_info.has_warning ? 'text-orange-300' : 'text-teal-300'}`}>
                                        Account Balance Info
                                    </p>
                                    <div className="flex justify-between">
                                        <span className="text-gray-400">Wallet Balance:</span>
                                        <span className="text-gray-100">₹{selectedWithdrawal.trading_info.wallet_balance.toLocaleString('en-IN')}</span>
                                    </div>
                                    {selectedWithdrawal.trading_info.margin_used > 0 && (
                                        <div className="flex justify-between">
                                            <span className="text-gray-400">Margin in Use:</span>
                                            <span className="text-red-400">-₹{selectedWithdrawal.trading_info.margin_used.toLocaleString('en-IN')}</span>
                                        </div>
                                    )}
                                    <div className="flex justify-between border-t border-gray-700 pt-2">
                                        <span className="text-gray-400">Available for Withdrawal:</span>
                                        <span className={`font-semibold ${selectedWithdrawal.trading_info.has_warning ? 'text-orange-400' : 'text-teal-400'}`}>
                                            ₹{selectedWithdrawal.trading_info.available_balance.toLocaleString('en-IN')}
                                        </span>
                                    </div>
                                    {selectedWithdrawal.trading_info.open_positions_count > 0 && (
                                        <div className="text-xs text-orange-400">
                                            {selectedWithdrawal.trading_info.open_positions_count} active trading position(s)
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* Bank Details */}
                            <div className="bg-blue-900/20 border border-blue-700/50 rounded-lg p-3">
                                <p className="text-sm font-semibold text-blue-300 mb-2">Bank Details</p>
                                <div className="space-y-1 text-sm">
                                    <div className="flex justify-between">
                                        <span className="text-gray-400">Account Name:</span>
                                        <span className="text-gray-100 font-medium">{selectedWithdrawal.bank_account_name}</span>
                                    </div>
                                    <div className="flex justify-between">
                                        <span className="text-gray-400">Account Number:</span>
                                        <span className="text-gray-100 font-mono">{selectedWithdrawal.bank_account_number}</span>
                                    </div>
                                    <div className="flex justify-between">
                                        <span className="text-gray-400">IFSC Code:</span>
                                        <span className="text-gray-100 font-mono">{selectedWithdrawal.bank_ifsc_code}</span>
                                    </div>
                                    <div className="flex justify-between">
                                        <span className="text-gray-400">Bank:</span>
                                        <span className="text-gray-100">{selectedWithdrawal.bank_name}</span>
                                    </div>
                                </div>
                            </div>

                            {dialogAction === 'approve' && (
                                <div>
                                    <label className="block text-sm font-medium text-gray-300 mb-2">
                                        Approved Amount *
                                    </label>
                                    <Input
                                        type="number"
                                        value={adjustedAmount}
                                        onChange={(e) => setAdjustedAmount(e.target.value)}
                                        placeholder="Enter amount to approve"
                                        className="bg-gray-700 border-gray-600 text-gray-100"
                                        min="0.01"
                                        step="0.01"
                                    />
                                    <p className="text-xs text-gray-500 mt-1">
                                        You can adjust the amount if needed (e.g., for transaction fees)
                                    </p>
                                </div>
                            )}

                            <div>
                                <label className="block text-sm font-medium text-gray-300 mb-2">
                                    Admin Notes {dialogAction === 'reject' && <span className="text-red-400">*</span>}
                                </label>
                                <Textarea
                                    value={adminNotes}
                                    onChange={(e) => setAdminNotes(e.target.value)}
                                    placeholder={dialogAction === 'approve' ? 'Optional notes...' : 'Required: Provide a reason for rejection...'}
                                    className="bg-gray-700 border-gray-600 text-gray-100 min-h-[80px]"
                                    maxLength={500}
                                />
                                {dialogAction === 'reject' && (
                                    <p className="text-xs text-red-400 mt-1">
                                        * Required: Please provide a reason for rejection
                                    </p>
                                )}
                                {adminNotes.trim().length > 0 && (
                                    <p className="text-xs text-gray-500 mt-1">
                                        {adminNotes.length}/500 characters
                                    </p>
                                )}
                            </div>
                        </div>
                    )}

                    <DialogFooter className="gap-2">
                        <Button
                            variant="outline"
                            onClick={() => setShowDialog(false)}
                            disabled={processing}
                            className="border-gray-600 text-gray-400 hover:bg-gray-700"
                        >
                            Cancel
                        </Button>
                        <Button
                            onClick={handleProcessWithdrawal}
                            disabled={processing || (dialogAction === 'reject' && adminNotes.trim().length === 0)}
                            className={
                                dialogAction === 'approve'
                                    ? 'bg-teal-400 text-gray-900 hover:bg-teal-500'
                                    : 'bg-red-500 text-white hover:bg-red-600'
                            }
                        >
                            {processing ? 'Processing...' : dialogAction === 'approve' ? 'Approve' : 'Reject'}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
};

export default WithdrawalsPage;
