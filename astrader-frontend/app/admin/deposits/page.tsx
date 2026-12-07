'use client'

import { useState, useEffect } from "react";
import { FileText, CheckCircle, XCircle, Filter, Eye, Clock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { getPendingDeposits, getDepositHistory, approveDeposit, rejectDeposit } from '@/lib/api/trading';
import { toast } from 'sonner';

interface Deposit {
    id: string;
    user_id: string;
    amount_claimed: number | string;
    payment_method: string;
    usdt_amount?: number | string;
    exchange_rate_inr?: number | string;
    exchange_rate_updated_at?: string;
    payment_reference: string;
    payment_proof_url?: string;
    status: 'pending' | 'approved' | 'rejected';
    approved_amount?: number | string;
    admin_notes?: string;
    created_at: string;
    reviewed_at?: string;
    reviewed_by?: string;
    user?: {
        email: string;
        full_name: string;
        phone_number?: string;
    };
}

const DepositsPage = () => {
    const [deposits, setDeposits] = useState<Deposit[]>([]);
    const [loading, setLoading] = useState(true);
    const [processing, setProcessing] = useState(false);
    const [selectedDeposit, setSelectedDeposit] = useState<Deposit | null>(null);
    const [showDialog, setShowDialog] = useState(false);
    const [dialogAction, setDialogAction] = useState<'approve' | 'reject' | null>(null);
    const [adjustedAmount, setAdjustedAmount] = useState<string>('');
    const [adminNotes, setAdminNotes] = useState<string>('');
    const [activeTab, setActiveTab] = useState<'pending' | 'approved' | 'rejected'>('pending');

    useEffect(() => {
        fetchDeposits();
    }, [activeTab]);

    const fetchDeposits = async () => {
        setLoading(true);
        try {
            let result;

            if (activeTab === 'pending') {
                result = await getPendingDeposits(1, 50);
            } else {
                result = await getDepositHistory(activeTab, 1, 50);
            }

            if (result.success && result.data) {
                setDeposits(result.data.deposits || []);
            } else {
                console.error('Failed to fetch deposits:', result.error);
                const errorMsg = typeof result.error === 'string' ? result.error : 'Failed to load deposits';
                toast.error(errorMsg);
            }
        } catch (error) {
            console.error('Error fetching deposits:', error);
            const errorMsg = error instanceof Error ? error.message : 'Network error';
            toast.error(errorMsg);
        } finally {
            setLoading(false);
        }
    };

    const handleOpenDialog = (deposit: Deposit, action: 'approve' | 'reject') => {
        setSelectedDeposit(deposit);
        setDialogAction(action);
        setAdjustedAmount(String(Number(deposit.amount_claimed)));
        setAdminNotes('');
        setShowDialog(true);
    };

    const handleProcessDeposit = async () => {
        if (!selectedDeposit || !dialogAction) return;

        setProcessing(true);
        try {
            let result;

            if (dialogAction === 'approve') {
                result = await approveDeposit(selectedDeposit.id, {
                    approved_amount: parseFloat(adjustedAmount) || Number(selectedDeposit.amount_claimed),
                    admin_notes: adminNotes
                });
            } else {
                result = await rejectDeposit(selectedDeposit.id, {
                    admin_notes: adminNotes
                });
            }

            if (result.success) {
                toast.success(`Deposit ${dialogAction}d successfully`);
                setShowDialog(false);
                setSelectedDeposit(null);
                setDialogAction(null);
                setAdjustedAmount('');
                setAdminNotes('');
                fetchDeposits(); // Refresh list
            } else {
                const errorMsg = typeof result.error === 'string' ? result.error : 'Operation failed';
                toast.error(errorMsg);
            }
        } catch (error) {
            console.error('Error processing deposit:', error);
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
                    <FileText className="w-7 h-7 text-indigo-400" />
                    Deposit Management
                </h1>
                <p className="text-gray-400 mt-1">Review and process deposit requests</p>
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
                    ) : deposits.length === 0 ? (
                        <div className="bg-gray-800 border border-gray-600 rounded-lg p-12 text-center">
                            <FileText className="w-16 h-16 mx-auto mb-4 text-gray-600" />
                            <h3 className="text-lg font-semibold text-gray-100 mb-2">No {activeTab} deposits</h3>
                            <p className="text-gray-400">
                                Deposits will appear here when users submit requests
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
                                            <th className="text-center py-3 px-4 text-sm font-medium text-gray-400">Payment Method</th>
                                            <th className="text-center py-3 px-4 text-sm font-medium text-gray-400">Transaction ID</th>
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
                                        {deposits.map((deposit) => (
                                            <tr key={deposit.id} className="border-b border-gray-700 hover:bg-gray-700/30">
                                                <td className="py-4 px-4">
                                                    <div>
                                                        <p className="font-medium text-gray-100">{deposit.user?.full_name || 'N/A'}</p>
                                                        <p className="text-sm text-gray-400">{deposit.user?.email || 'N/A'}</p>
                                                    </div>
                                                </td>
                                                <td className="py-4 px-4 text-right font-medium text-gray-100">
                                                    <div>₹{Number(deposit.amount_claimed).toLocaleString('en-IN', { minimumFractionDigits: 0 })}</div>
                                                    {deposit.payment_method === 'usdt' && deposit.usdt_amount != null && deposit.exchange_rate_inr != null && (
                                                        <div className="mt-1 text-xs font-normal text-gray-400">
                                                            {Number(deposit.usdt_amount).toLocaleString('en-IN', { maximumFractionDigits: 8 })} USDT @ ₹{Number(deposit.exchange_rate_inr).toLocaleString('en-IN', { maximumFractionDigits: 8 })} / USDT
                                                        </div>
                                                    )}
                                                </td>
                                                <td className="py-4 px-4 text-center text-gray-300">{deposit.payment_method}</td>
                                                <td className="py-4 px-4 text-center text-gray-300 font-mono text-sm">{deposit.payment_reference}</td>
                                                <td className="py-4 px-4 text-center text-sm text-gray-400">
                                                    {new Date(deposit.created_at).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}
                                                </td>
                                                {activeTab !== 'pending' && deposit.reviewed_at && (
                                                    <td className="py-4 px-4 text-center text-sm text-gray-400">
                                                        {new Date(deposit.reviewed_at).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}
                                                    </td>
                                                )}
                                                <td className="py-4 px-4 text-center">{getStatusBadge(deposit.status)}</td>
                                                {activeTab === 'pending' && (
                                                    <td className="py-4 px-4 text-right">
                                                        <div className="flex items-center justify-end gap-2">
                                                            <Button
                                                                size="sm"
                                                                onClick={() => handleOpenDialog(deposit, 'approve')}
                                                                className="bg-teal-400 text-gray-900 hover:bg-teal-500"
                                                            >
                                                                Approve
                                                            </Button>
                                                            <Button
                                                                size="sm"
                                                                variant="outline"
                                                                onClick={() => handleOpenDialog(deposit, 'reject')}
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
                                {deposits.map((deposit) => (
                                    <div key={deposit.id} className="bg-gray-800 border border-gray-600 rounded-lg p-4 space-y-3">
                                        <div className="flex items-start justify-between">
                                            <div>
                                                <p className="font-semibold text-gray-100">{deposit.user?.full_name || 'N/A'}</p>
                                                <p className="text-sm text-gray-400">{deposit.user?.email || 'N/A'}</p>
                                            </div>
                                            {getStatusBadge(deposit.status)}
                                        </div>
                                        <div className="grid grid-cols-2 gap-3">
                                            <div>
                                                <p className="text-xs text-gray-500">Amount</p>
                                                <p className="text-sm font-medium text-gray-100">₹{Number(deposit.amount_claimed).toLocaleString('en-IN')}</p>
                                                {deposit.payment_method === 'usdt' && deposit.usdt_amount != null && deposit.exchange_rate_inr != null && (
                                                    <p className="mt-1 text-xs text-gray-400">
                                                        {Number(deposit.usdt_amount).toLocaleString('en-IN', { maximumFractionDigits: 8 })} USDT @ ₹{Number(deposit.exchange_rate_inr).toLocaleString('en-IN', { maximumFractionDigits: 8 })} / USDT
                                                    </p>
                                                )}
                                            </div>
                                            <div>
                                                <p className="text-xs text-gray-500">Payment Method</p>
                                                <p className="text-sm font-medium text-gray-300">{deposit.payment_method}</p>
                                            </div>
                                            <div className="col-span-2">
                                                <p className="text-xs text-gray-500">Transaction ID</p>
                                                <p className="text-sm font-medium text-gray-300 font-mono">{deposit.payment_reference}</p>
                                            </div>
                                        </div>
                                        {activeTab === 'pending' && (
                                            <div className="flex gap-2 pt-2">
                                                <Button
                                                    size="sm"
                                                    onClick={() => handleOpenDialog(deposit, 'approve')}
                                                    className="flex-1 bg-teal-400 text-gray-900 hover:bg-teal-500"
                                                >
                                                    Approve
                                                </Button>
                                                <Button
                                                    size="sm"
                                                    variant="outline"
                                                    onClick={() => handleOpenDialog(deposit, 'reject')}
                                                    className="flex-1 border-gray-600 text-gray-400 hover:text-red-500 hover:border-red-500"
                                                >
                                                    Reject
                                                </Button>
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
                <DialogContent className="bg-gray-800 border-gray-600 text-gray-100">
                    <DialogHeader>
                        <DialogTitle className="text-gray-100">
                            {dialogAction === 'approve' ? 'Approve' : 'Reject'} Deposit Request
                        </DialogTitle>
                        <DialogDescription className="text-gray-400">
                            {selectedDeposit && (
                                <span className="mt-2 space-y-1 block">
                                    <span className="block"><strong>User:</strong> {selectedDeposit.user?.full_name || 'N/A'}</span>
                                    <span className="block"><strong>Amount:</strong> ₹{Number(selectedDeposit.amount_claimed).toLocaleString(
                                        'en-IN',
                                        selectedDeposit.payment_method === 'usdt'
                                            ? { maximumFractionDigits: 0 }
                                            : { minimumFractionDigits: 2 }
                                    )}</span>
                                    {selectedDeposit.payment_method === 'usdt' && selectedDeposit.usdt_amount != null && selectedDeposit.exchange_rate_inr != null && (
                                        <>
                                            <span className="block"><strong>USDT submitted:</strong> {Number(selectedDeposit.usdt_amount).toLocaleString('en-IN', { maximumFractionDigits: 8 })}</span>
                                            <span className="block"><strong>Locked rate:</strong> ₹{Number(selectedDeposit.exchange_rate_inr).toLocaleString('en-IN', { maximumFractionDigits: 8 })} per USDT</span>
                                            {selectedDeposit.exchange_rate_updated_at && (
                                                <span className="block"><strong>Rate fetched:</strong> {new Date(selectedDeposit.exchange_rate_updated_at).toLocaleString('en-IN')}</span>
                                            )}
                                        </>
                                    )}
                                    <span className="block"><strong>Transaction ID:</strong> {selectedDeposit.payment_reference}</span>
                                </span>
                            )}
                        </DialogDescription>
                    </DialogHeader>

                    <div className="space-y-4 py-4">
                        {dialogAction === 'approve' && (
                            <div>
                                <label className="block text-sm font-medium text-gray-400 mb-2">
                                    Adjusted Amount (optional)
                                </label>
                                <Input
                                    type="number"
                                    value={adjustedAmount}
                                    onChange={(e) => setAdjustedAmount(e.target.value)}
                                    className="bg-gray-900 border-gray-600 text-gray-100"
                                    step="0.01"
                                />
                                <p className="text-xs text-gray-500 mt-1">
                                    Leave as is or adjust if needed
                                </p>
                            </div>
                        )}

                        <div>
                            <label className="block text-sm font-medium text-gray-400 mb-2">
                                Admin Notes {dialogAction === 'reject' && <span className="text-red-400">*</span>}
                            </label>
                            <Textarea
                                value={adminNotes}
                                onChange={(e) => setAdminNotes(e.target.value)}
                                className="bg-gray-900 border-gray-600 text-gray-100"
                                placeholder={dialogAction === 'reject' ? "Required: Provide a reason for rejection..." : "Add notes about this decision..."}
                                rows={3}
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

                    <DialogFooter>
                        <Button
                            variant="outline"
                            onClick={() => setShowDialog(false)}
                            className="border-gray-600 text-gray-400"
                            disabled={processing}
                        >
                            Cancel
                        </Button>
                        <Button
                            onClick={handleProcessDeposit}
                            className={dialogAction === 'approve' ? 'bg-teal-400 text-gray-900 hover:bg-teal-500' : 'bg-red-500 text-white hover:bg-red-600'}
                            disabled={processing || (dialogAction === 'reject' && adminNotes.trim().length === 0)}
                        >
                            {processing ? 'Processing...' : `Confirm ${dialogAction === 'approve' ? 'Approval' : 'Rejection'}`}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
};

export default DepositsPage;
