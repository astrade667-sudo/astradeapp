'use client'

import { use, useEffect, useState } from "react";
import Link from "next/link";
import {
    ArrowLeft,
    FileText,
    CheckCircle2,
    AlertTriangle,
    Receipt,
    TrendingUp,
    TrendingDown,
} from "lucide-react";
import { toast } from "sonner";
import {
    getUserStatement,
    getUserTrades,
    type UserStatementResponse,
    type UserTradesResponse,
    type TradeEntry,
} from "@/lib/api/trading";

const formatINR = (n: number | null | undefined) => {
    const value = Number(n ?? 0);
    // Minus goes BEFORE the ₹ (e.g. -₹500.00), matching the codebase convention.
    const sign = value < 0 ? '-' : '';
    return `${sign}₹${Math.abs(value).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
};

const formatDateTime = (value?: string | null) => {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return date.toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' });
};

const UserStatementPage = ({ params }: { params: Promise<{ id: string }> }) => {
    const { id } = use(params);

    const [statement, setStatement] = useState<UserStatementResponse | null>(null);
    const [tradesData, setTradesData] = useState<UserTradesResponse | null>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        fetchStatement();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [id]);

    const fetchStatement = async () => {
        setLoading(true);
        try {
            const [statementResult, tradesResult] = await Promise.all([
                getUserStatement(id),
                getUserTrades(id, 1, 50),
            ]);

            if (statementResult.success && statementResult.data) {
                setStatement(statementResult.data);
            } else {
                toast.error(statementResult.error || 'Failed to fetch statement');
                setStatement(null);
            }

            if (tradesResult.success && tradesResult.data) {
                setTradesData(tradesResult.data);
            } else {
                toast.error(tradesResult.error || 'Failed to fetch trade history');
                setTradesData(null);
            }
        } catch (error) {
            console.error('Error fetching statement:', error);
            toast.error('An error occurred while fetching the statement');
            setStatement(null);
            setTradesData(null);
        } finally {
            setLoading(false);
        }
    };

    const reconciliation = statement?.reconciliation;
    const timeline = statement?.timeline ?? [];
    const trades: TradeEntry[] = tradesData?.trades ?? [];

    return (
        <div className="space-y-6">
            {/* Header */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div>
                    <Link
                        href="/admin/users"
                        className="inline-flex items-center gap-1.5 text-sm text-gray-400 hover:text-indigo-400 transition-colors mb-2"
                    >
                        <ArrowLeft className="w-4 h-4" />
                        Back to Users
                    </Link>
                    <h1 className="text-2xl md:text-3xl font-bold text-gray-100 flex items-center gap-2">
                        <FileText className="w-7 h-7 text-indigo-400" />
                        User Statement
                    </h1>
                    <p className="text-gray-400 mt-1 font-mono text-sm">{id}</p>
                </div>
            </div>

            {loading ? (
                <div className="space-y-3">
                    {[1, 2, 3].map((i) => (
                        <div key={i} className="h-24 bg-gray-800 rounded animate-pulse" />
                    ))}
                </div>
            ) : (
                <>
                    {/* Reconciliation Banner */}
                    {reconciliation ? (
                        <div
                            className={`rounded-lg p-4 border flex items-start gap-3 ${
                                reconciliation.is_reconciled
                                    ? 'bg-teal-500/10 border-teal-500/30 text-teal-300'
                                    : 'bg-red-500/10 border-red-500/30 text-red-300'
                            }`}
                        >
                            {reconciliation.is_reconciled ? (
                                <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
                            ) : (
                                <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
                            )}
                            <div className="text-sm">
                                <p className="font-medium">
                                    {reconciliation.is_reconciled
                                        ? 'Balance fully explained by the ledger'
                                        : reconciliation.first_break_at === 'endpoint'
                                            ? `The ledger doesn't add up to the current balance (off by ${formatINR(reconciliation.delta)}) — investigate`
                                            : `Unexplained change of ${formatINR(reconciliation.delta)} at ${formatDateTime(reconciliation.first_break_at)} — investigate`}
                                </p>
                                <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-xs text-gray-400">
                                    <span>Expected: {formatINR(reconciliation.expected_balance)}</span>
                                    <span>Actual: {formatINR(reconciliation.actual_balance)}</span>
                                    <span>Delta: {formatINR(reconciliation.delta)}</span>
                                </div>
                                {reconciliation.note && (
                                    <p className="mt-1 text-xs text-gray-400">{reconciliation.note}</p>
                                )}
                            </div>
                        </div>
                    ) : (
                        <div className="bg-gray-800 border border-gray-600 rounded-lg p-6 text-center text-gray-400">
                            No reconciliation data available for this user.
                        </div>
                    )}

                    {/* Timeline */}
                    <section className="bg-gray-800 border border-gray-600 rounded-lg overflow-hidden">
                        <div className="px-4 py-3 border-b border-gray-600">
                            <h2 className="text-lg font-semibold text-gray-100 flex items-center gap-2">
                                <Receipt className="w-5 h-5 text-indigo-400" />
                                Statement Timeline
                            </h2>
                        </div>
                        {timeline.length === 0 ? (
                            <div className="p-12 text-center">
                                <Receipt className="w-16 h-16 mx-auto mb-4 text-gray-600" />
                                <h3 className="text-lg font-semibold text-gray-100 mb-2">No timeline entries</h3>
                                <p className="text-gray-400">This user has no ledger or trade activity yet.</p>
                            </div>
                        ) : (
                            <ul className="divide-y divide-gray-700">
                                {timeline.map((entry, index) => {
                                    const isTrade = entry.kind === 'trade';
                                    const amount = isTrade ? entry.pnl : entry.amount;
                                    const amountIsNumber = typeof amount === 'number';
                                    const amountPositive = amountIsNumber && amount >= 0;

                                    return (
                                        <li key={index} className="px-4 py-3 flex items-start justify-between gap-4">
                                            <div className="flex items-start gap-3">
                                                <span
                                                    className={`mt-0.5 px-2 py-0.5 text-[10px] font-medium rounded border shrink-0 ${
                                                        isTrade
                                                            ? 'bg-indigo-500/20 text-indigo-400 border-indigo-500/30'
                                                            : 'bg-gray-700 text-gray-300 border-gray-600'
                                                    }`}
                                                >
                                                    {isTrade ? 'TRADE' : (entry.transaction_type || 'LEDGER')}
                                                </span>
                                                <div>
                                                    <p className="text-sm text-gray-100">
                                                        {isTrade
                                                            ? `${entry.symbol ?? ''} ${entry.side ?? ''} × ${entry.quantity ?? ''}`.trim()
                                                            : (entry.description || entry.transaction_type || '—')}
                                                    </p>
                                                    <p className="text-xs text-gray-500 mt-0.5">{formatDateTime(entry.created_at)}</p>
                                                </div>
                                            </div>
                                            <div className="text-right shrink-0">
                                                {amountIsNumber && (
                                                    <p className={`text-sm font-medium ${amountPositive ? 'text-teal-400' : 'text-red-400'}`}>
                                                        {isTrade ? 'P&L ' : ''}{formatINR(amount)}
                                                    </p>
                                                )}
                                                {entry.balance_after != null && (
                                                    <p className="text-xs text-gray-500 mt-0.5">
                                                        Balance: {formatINR(entry.balance_after)}
                                                    </p>
                                                )}
                                                {isTrade && entry.status && (
                                                    <p className="text-xs text-gray-500 mt-0.5">{entry.status}</p>
                                                )}
                                            </div>
                                        </li>
                                    );
                                })}
                            </ul>
                        )}
                    </section>

                    {/* Trades */}
                    <section className="space-y-3">
                        <h2 className="text-lg font-semibold text-gray-100 flex items-center gap-2">
                            <TrendingUp className="w-5 h-5 text-indigo-400" />
                            Trades
                        </h2>
                        {trades.length === 0 ? (
                            <div className="bg-gray-800 border border-gray-600 rounded-lg p-12 text-center">
                                <TrendingUp className="w-16 h-16 mx-auto mb-4 text-gray-600" />
                                <h3 className="text-lg font-semibold text-gray-100 mb-2">No trades found</h3>
                                <p className="text-gray-400">This user has not placed any trades yet.</p>
                            </div>
                        ) : (
                            <>
                                {/* Desktop Table */}
                                <div className="hidden md:block overflow-x-auto bg-gray-800 border border-gray-600 rounded-lg">
                                    <table className="w-full">
                                        <thead>
                                            <tr className="border-b border-gray-600">
                                                <th className="text-left py-3 px-4 text-sm font-medium text-gray-400">Symbol</th>
                                                <th className="text-center py-3 px-4 text-sm font-medium text-gray-400">Side</th>
                                                <th className="text-right py-3 px-4 text-sm font-medium text-gray-400">Qty</th>
                                                <th className="text-right py-3 px-4 text-sm font-medium text-gray-400">Entry</th>
                                                <th className="text-right py-3 px-4 text-sm font-medium text-gray-400">Exit</th>
                                                <th className="text-right py-3 px-4 text-sm font-medium text-gray-400">P&L</th>
                                                <th className="text-center py-3 px-4 text-sm font-medium text-gray-400">Status</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {trades.map((t, i) => (
                                                <tr key={i} className="border-b border-gray-700 hover:bg-gray-700/30">
                                                    <td className="py-3 px-4">
                                                        <p className="font-medium text-gray-100">{t.symbol}</p>
                                                        <p className="text-xs text-gray-500">{t.exchange}</p>
                                                    </td>
                                                    <td className="py-3 px-4 text-center">
                                                        <span
                                                            className={`inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium rounded border ${
                                                                t.side === 'BUY'
                                                                    ? 'bg-teal-500/20 text-teal-400 border-teal-500/30'
                                                                    : 'bg-red-500/20 text-red-400 border-red-500/30'
                                                            }`}
                                                        >
                                                            {t.side === 'BUY' ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
                                                            {t.side}
                                                        </span>
                                                    </td>
                                                    <td className="py-3 px-4 text-right text-gray-300">{t.quantity}</td>
                                                    <td className="py-3 px-4 text-right text-gray-300">{formatINR(t.entry_price)}</td>
                                                    <td className="py-3 px-4 text-right text-gray-300">
                                                        {t.exit_price != null ? formatINR(t.exit_price) : '—'}
                                                    </td>
                                                    <td className={`py-3 px-4 text-right font-medium ${t.pnl != null && t.pnl >= 0 ? 'text-teal-400' : 'text-red-400'}`}>
                                                        {t.pnl != null ? formatINR(t.pnl) : '—'}
                                                    </td>
                                                    <td className="py-3 px-4 text-center">
                                                        <span className="px-2 py-1 text-xs font-medium rounded border bg-gray-700 text-gray-300 border-gray-600">
                                                            {t.status}
                                                        </span>
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>

                                {/* Mobile Cards */}
                                <div className="md:hidden space-y-3">
                                    {trades.map((t, i) => (
                                        <div key={i} className="bg-gray-800 border border-gray-600 rounded-lg p-4 space-y-2">
                                            <div className="flex items-start justify-between">
                                                <div>
                                                    <p className="font-semibold text-gray-100">{t.symbol}</p>
                                                    <p className="text-xs text-gray-500">{t.exchange}</p>
                                                </div>
                                                <span
                                                    className={`inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium rounded border ${
                                                        t.side === 'BUY'
                                                            ? 'bg-teal-500/20 text-teal-400 border-teal-500/30'
                                                            : 'bg-red-500/20 text-red-400 border-red-500/30'
                                                    }`}
                                                >
                                                    {t.side}
                                                </span>
                                            </div>
                                            <div className="grid grid-cols-2 gap-2 text-sm border-t border-gray-700 pt-2">
                                                <div>
                                                    <p className="text-xs text-gray-500">Qty</p>
                                                    <p className="text-gray-300">{t.quantity}</p>
                                                </div>
                                                <div>
                                                    <p className="text-xs text-gray-500">Status</p>
                                                    <p className="text-gray-300">{t.status}</p>
                                                </div>
                                                <div>
                                                    <p className="text-xs text-gray-500">Entry</p>
                                                    <p className="text-gray-300">{formatINR(t.entry_price)}</p>
                                                </div>
                                                <div>
                                                    <p className="text-xs text-gray-500">Exit</p>
                                                    <p className="text-gray-300">{t.exit_price != null ? formatINR(t.exit_price) : '—'}</p>
                                                </div>
                                            </div>
                                            <div className="flex items-center justify-between border-t border-gray-700 pt-2">
                                                <span className="text-xs text-gray-500">P&L</span>
                                                <span className={`text-sm font-medium ${t.pnl != null && t.pnl >= 0 ? 'text-teal-400' : 'text-red-400'}`}>
                                                    {t.pnl != null ? formatINR(t.pnl) : '—'}
                                                </span>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </>
                        )}
                    </section>
                </>
            )}
        </div>
    );
};

export default UserStatementPage;
