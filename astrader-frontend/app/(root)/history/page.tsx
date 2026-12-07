'use client'

import { useState, useEffect } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Clock, TrendingUp, TrendingDown, Activity, Download, Filter, Shield } from "lucide-react";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { getPositions, getOrders, getClosedPositionsHistory, getTransactions, getMyDepositRequests, getMyWithdrawalRequests, getTriggerHistory, type TriggerOrder } from '@/lib/api/trading';
import { toast } from 'sonner';

interface Position {
    id: string;
    symbol: string;
    type: 'BUY' | 'SELL';
    quantity: number;
    entryPrice: number;
    currentPrice: number;
    pl: number;
    plPercent: number;
    status: 'OPEN' | 'CLOSED';
    openedAt: string;
    closedAt?: string;
}

interface Order {
    id: string;
    symbol: string;
    type: 'BUY' | 'SELL';
    orderType: 'MARKET' | 'LIMIT' | 'STOP';
    quantity: number;
    price: number;
    status: 'PENDING' | 'EXECUTED' | 'CANCELLED' | 'REJECTED';
    placedAt: string;
    executedAt?: string;
    brokerageAmount?: number;
}

interface Transaction {
    id: string;
    type: 'DEPOSIT' | 'WITHDRAWAL' | 'CREDIT' | 'DEBIT';
    amount: number;
    status: 'PENDING' | 'COMPLETED' | 'FAILED';
    description: string;
    createdAt: string;
}

const HistoryPage = () => {
    const [positionFilter, setPositionFilter] = useState<'all' | 'open' | 'closed'>('all');
    const [orderFilter, setOrderFilter] = useState<'all' | 'pending' | 'executed' | 'cancelled'>('all');
    const [txnFilter, setTxnFilter] = useState<'all' | 'deposits' | 'withdrawals' | 'trades'>('all');
    const [triggerFilter, setTriggerFilter] = useState<'all' | 'triggered' | 'cancelled'>('all');
    const [positions, setPositions] = useState<Position[]>([]);
    const [orders, setOrders] = useState<Order[]>([]);
    const [transactions, setTransactions] = useState<Transaction[]>([]);
    const [triggerOrders, setTriggerOrders] = useState<TriggerOrder[]>([]);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        fetchHistoryData();
    }, []);

    const fetchHistoryData = async () => {
        setLoading(true);
        try {
            const [openPositionsRes, closedPositionsRes, ordersRes] = await Promise.all([
                getPositions(),
                getClosedPositionsHistory(100),
                getOrders()
            ]);

            const allPositions: Position[] = [];

            // Transform open positions
            if (openPositionsRes.success && openPositionsRes.data) {
                const openPositions: Position[] = openPositionsRes.data.map((pos: any, index: number) => ({
                    id: pos.position_id || pos.id || `pos-${index}`,
                    symbol: pos.symbol || 'Unknown',
                    type: pos.side === 'BUY' || pos.side === 'LONG' ? 'BUY' : 'SELL',
                    quantity: pos.quantity || 0,
                    entryPrice: pos.avg_price ?? pos.entry_price ?? 0,
                    currentPrice: pos.current_price ?? pos.avg_price ?? 0,
                    pl: pos.pnl ?? pos.unrealized_pnl ?? 0,
                    plPercent: pos.pnl_percentage ?? 0,
                    status: 'OPEN' as const,
                    openedAt: pos.created_at || new Date().toISOString(),
                    closedAt: undefined
                }));
                allPositions.push(...openPositions);
            }

            // Transform closed positions from history
            if (closedPositionsRes.success && closedPositionsRes.data) {
                const closedPositions: Position[] = closedPositionsRes.data.map((pos: any, index: number) => ({
                    id: pos.position_id || pos.id || `closed-${index}`,
                    symbol: pos.symbol || 'Unknown',
                    type: pos.side === 'BUY' || pos.side === 'LONG' ? 'BUY' : 'SELL',
                    quantity: pos.quantity || 0,
                    entryPrice: pos.entry_price ?? pos.avg_price ?? 0,
                    currentPrice: pos.closing_price ?? pos.exit_price ?? pos.entry_price ?? 0,
                    pl: pos.pnl ?? 0,
                    plPercent: pos.pnl_percentage ?? 0,
                    status: 'CLOSED' as const,
                    openedAt: pos.created_at || pos.opened_at || new Date().toISOString(),
                    closedAt: pos.closed_at
                }));
                allPositions.push(...closedPositions);
            }

            // Sort by date (most recent first)
            allPositions.sort((a, b) => {
                const dateA = new Date(a.closedAt || a.openedAt).getTime();
                const dateB = new Date(b.closedAt || b.openedAt).getTime();
                return dateB - dateA;
            });

            setPositions(allPositions);

            // Transform orders data
            if (ordersRes.success && ordersRes.data) {
                const transformedOrders: Order[] = ordersRes.data.map((order: any) => ({
                    id: order.order_id,
                    symbol: order.symbol,
                    type: order.side === 'BUY' ? 'BUY' : 'SELL',
                    orderType: order.order_type as 'MARKET' | 'LIMIT' | 'STOP',
                    quantity: order.quantity,
                    price: order.price || order.filled_price || 0,
                    status: order.status.toUpperCase() as 'PENDING' | 'EXECUTED' | 'CANCELLED' | 'REJECTED',
                    placedAt: order.created_at,
                    executedAt: order.filled_at,
                    brokerageAmount: order.brokerage_amount || 0
                }));
                setOrders(transformedOrders);
            }

            // Fetch wallet transactions, deposits, and withdrawals
            const [txnRes, depositsRes, withdrawalsRes] = await Promise.all([
                getTransactions(1, 100),
                getMyDepositRequests(),
                getMyWithdrawalRequests(1, 100),
            ]);

            const allTransactions: Transaction[] = [];

            // Wallet transactions (trade P&L, admin credits/debits)
            if (txnRes.success && txnRes.data?.transactions) {
                for (const txn of txnRes.data.transactions) {
                    const typeMap: Record<string, Transaction['type']> = {
                        deposit: 'DEPOSIT',
                        withdrawal: 'WITHDRAWAL',
                        trade_buy: 'DEBIT',
                        trade_sell: 'CREDIT',
                        admin_credit: 'CREDIT',
                        admin_debit: 'DEBIT',
                    };
                    allTransactions.push({
                        id: txn.id,
                        type: typeMap[txn.transaction_type] || 'CREDIT',
                        amount: Math.abs(txn.amount),
                        status: 'COMPLETED',
                        description: txn.description,
                        createdAt: txn.created_at,
                    });
                }
            }

            // Deposit requests (pending/approved/rejected)
            if (depositsRes.success && depositsRes.data) {
                const deposits = Array.isArray(depositsRes.data) ? depositsRes.data : (depositsRes.data as any).deposits || [];
                for (const dep of deposits) {
                    const statusMap: Record<string, Transaction['status']> = {
                        pending: 'PENDING',
                        approved: 'COMPLETED',
                        rejected: 'FAILED',
                    };
                    // Skip if already in wallet transactions (approved deposits appear in both)
                    allTransactions.push({
                        id: `dep-${dep.id}`,
                        type: 'DEPOSIT',
                        amount: Number(dep.approved_amount ?? dep.amount_claimed),
                        status: statusMap[dep.status] || 'PENDING',
                        description: `Deposit via ${dep.payment_method} (Ref: ${dep.payment_reference})`,
                        createdAt: dep.created_at,
                    });
                }
            }

            // Withdrawal requests (pending/approved/rejected)
            if (withdrawalsRes.success && withdrawalsRes.data) {
                const withdrawals = Array.isArray(withdrawalsRes.data) ? withdrawalsRes.data : (withdrawalsRes.data as any).withdrawals || [];
                for (const wd of withdrawals) {
                    const statusMap: Record<string, Transaction['status']> = {
                        pending: 'PENDING',
                        approved: 'COMPLETED',
                        rejected: 'FAILED',
                    };
                    allTransactions.push({
                        id: `wd-${wd.id}`,
                        type: 'WITHDRAWAL',
                        amount: wd.approved_amount || wd.amount_requested,
                        status: statusMap[wd.status] || 'PENDING',
                        description: `Withdrawal to ${wd.bank_name} (${wd.bank_account_number?.slice(-4) || '****'})`,
                        createdAt: wd.created_at,
                    });
                }
            }

            // Deduplicate: remove wallet txns that match deposit/withdrawal requests
            const depositIds = new Set(allTransactions.filter(t => t.id.startsWith('dep-')).map(t => t.id));
            const withdrawalIds = new Set(allTransactions.filter(t => t.id.startsWith('wd-')).map(t => t.id));
            const deduplicated = allTransactions.filter(t => {
                // Keep deposit/withdrawal request entries, filter out matching wallet txns
                if (t.id.startsWith('dep-') || t.id.startsWith('wd-')) return true;
                // Keep wallet transactions that aren't plain deposit/withdrawal (trade P&L, admin adjustments)
                if (t.type === 'CREDIT' || t.type === 'DEBIT') return true;
                return false;
            });

            // Sort by date (most recent first)
            deduplicated.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

            setTransactions(deduplicated);

            // Fetch trigger order history
            const triggerRes = await getTriggerHistory(1, 100);
            if (triggerRes.success && triggerRes.data?.triggers) {
                setTriggerOrders(triggerRes.data.triggers);
            }

        } catch (error) {
            console.error('Error fetching history:', error);
            toast.error('Failed to load history data');
        } finally {
            setLoading(false);
        }
    };

    const filteredPositions = positions.filter(p => {
        if (positionFilter === 'all') return true;
        return p.status.toLowerCase() === positionFilter;
    });

    const filteredOrders = orders.filter(o => {
        if (orderFilter === 'all') return true;
        const statusMap: { [key: string]: string } = {
            'pending': 'PENDING',
            'executed': 'EXECUTED',
            'cancelled': 'CANCELLED'
        };
        return o.status === statusMap[orderFilter];
    });

    const filteredTransactions = transactions.filter(t => {
        if (txnFilter === 'all') return true;
        if (txnFilter === 'deposits') return t.type === 'DEPOSIT';
        if (txnFilter === 'withdrawals') return t.type === 'WITHDRAWAL';
        if (txnFilter === 'trades') return t.type === 'CREDIT' || t.type === 'DEBIT';
        return true;
    });

    const filteredTriggers = triggerOrders.filter(t => {
        if (triggerFilter === 'all') return true;
        return t.status.toLowerCase() === triggerFilter;
    });

    const getStatusBadge = (status: string) => {
        const statusStyles = {
            OPEN: 'bg-teal-500/20 text-teal-400 border-teal-500/30',
            CLOSED: 'bg-gray-600/20 text-gray-400 border-gray-600/30',
            PENDING: 'bg-yellow-500/20 text-yellow-400 border-yellow-500/30',
            EXECUTED: 'bg-teal-500/20 text-teal-400 border-teal-500/30',
            CANCELLED: 'bg-gray-600/20 text-gray-400 border-gray-600/30',
            REJECTED: 'bg-red-500/20 text-red-400 border-red-500/30',
            COMPLETED: 'bg-teal-500/20 text-teal-400 border-teal-500/30',
            FAILED: 'bg-red-500/20 text-red-400 border-red-500/30',
            TRIGGERED: 'bg-teal-500/20 text-teal-400 border-teal-500/30',
            ACTIVE: 'bg-yellow-500/20 text-yellow-400 border-yellow-500/30'
        };

        return (
            <span className={`px-2 py-1 text-xs font-medium rounded border ${statusStyles[status as keyof typeof statusStyles]}`}>
                {status}
            </span>
        );
    };

    return (
        <div className="space-y-6">
            {/* Header */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div>
                    <h1 className="text-2xl md:text-3xl font-bold text-gray-100 flex items-center gap-2">
                        <Clock className="w-7 h-7 text-yellow-400" />
                        History
                    </h1>
                    <p className="text-gray-400 text-sm mt-1">
                        View your trading history and transactions
                    </p>
                </div>
                <Button variant="outline" className="border-gray-600 text-gray-400 hover:text-yellow-400 hover:border-yellow-400 gap-2">
                    <Download className="w-4 h-4" />
                    Export
                </Button>
            </div>

            {/* Tabs */}
            <Tabs defaultValue="positions" className="space-y-6">
                <TabsList className="bg-gray-800 border border-gray-600 p-1">
                    <TabsTrigger value="positions" className="data-[state=active]:bg-yellow-400 data-[state=active]:text-gray-900">
                        Positions
                    </TabsTrigger>
                    <TabsTrigger value="orders" className="data-[state=active]:bg-yellow-400 data-[state=active]:text-gray-900">
                        Orders
                    </TabsTrigger>
                    <TabsTrigger value="transactions" className="data-[state=active]:bg-yellow-400 data-[state=active]:text-gray-900">
                        Transactions
                    </TabsTrigger>
                    <TabsTrigger value="triggers" className="data-[state=active]:bg-yellow-400 data-[state=active]:text-gray-900">
                        Triggers
                    </TabsTrigger>
                </TabsList>

                {/* Positions Tab */}
                <TabsContent value="positions" className="space-y-4">
                    <div className="flex items-center gap-2">
                        <Filter className="w-4 h-4 text-gray-400" />
                        <div className="flex gap-2">
                            {(['all', 'open', 'closed'] as const).map((filter) => (
                                <Button
                                    key={filter}
                                    size="sm"
                                    variant={positionFilter === filter ? "default" : "outline"}
                                    onClick={() => setPositionFilter(filter)}
                                    className={positionFilter === filter ? "bg-yellow-400 text-gray-900 hover:bg-yellow-500" : "border-gray-600 text-gray-400"}
                                    disabled={loading}
                                >
                                    {filter.charAt(0).toUpperCase() + filter.slice(1)}
                                </Button>
                            ))}
                        </div>
                    </div>

                    {loading ? (
                        <div className="space-y-3">
                            {[1, 2, 3].map(i => (
                                <div key={i} className="h-20 bg-gray-800 rounded animate-pulse" />
                            ))}
                        </div>
                    ) : filteredPositions.length === 0 ? (
                        <div className="bg-gray-800 border border-gray-600 rounded-lg p-12 text-center">
                            <Activity className="w-16 h-16 mx-auto mb-4 text-gray-600" />
                            <h3 className="text-lg font-semibold text-gray-100 mb-2">No positions found</h3>
                            <p className="text-gray-400 mb-6">Start trading to see your positions here</p>
                            <Link href="/trade">
                                <Button className="bg-yellow-400 text-gray-900 hover:bg-yellow-500 gap-2">
                                    <TrendingUp className="w-4 h-4" />
                                    Start Trading
                                </Button>
                            </Link>
                        </div>
                    ) : (
                        <>
                    {/* Desktop Table */}
                    <div className="hidden md:block overflow-x-auto bg-gray-800 border border-gray-600 rounded-lg">
                        <table className="w-full">
                            <thead>
                                <tr className="border-b border-gray-600">
                                    <th className="text-left py-3 px-4 text-sm font-medium text-gray-400">Symbol</th>
                                    <th className="text-center py-3 px-4 text-sm font-medium text-gray-400">Type</th>
                                    <th className="text-right py-3 px-4 text-sm font-medium text-gray-400">Qty</th>
                                    <th className="text-right py-3 px-4 text-sm font-medium text-gray-400">Entry</th>
                                    <th className="text-right py-3 px-4 text-sm font-medium text-gray-400">Current</th>
                                    <th className="text-right py-3 px-4 text-sm font-medium text-gray-400">P/L</th>
                                    <th className="text-center py-3 px-4 text-sm font-medium text-gray-400">Status</th>
                                    <th className="text-center py-3 px-4 text-sm font-medium text-gray-400">Time</th>
                                </tr>
                            </thead>
                            <tbody>
                                {filteredPositions.map((position) => (
                                    <tr key={position.id} className="border-b border-gray-700 hover:bg-gray-700/30">
                                        <td className="py-4 px-4 font-medium text-gray-100">{position.symbol}</td>
                                        <td className="py-4 px-4 text-center">
                                            <span className={`px-2 py-1 text-xs font-medium rounded ${position.type === 'BUY' ? 'bg-teal-500/20 text-teal-400' : 'bg-red-500/20 text-red-400'}`}>
                                                {position.type}
                                            </span>
                                        </td>
                                        <td className="py-4 px-4 text-right text-gray-300">{position.quantity}</td>
                                        <td className="py-4 px-4 text-right text-gray-300">₹{(position.entryPrice ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                                        <td className="py-4 px-4 text-right text-gray-300">₹{(position.currentPrice ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                                        <td className={`py-4 px-4 text-right font-medium ${(position.pl ?? 0) >= 0 ? 'text-teal-400' : 'text-red-500'}`}>
                                            <div className="flex items-center justify-end gap-1">
                                                {(position.pl ?? 0) >= 0 ? <TrendingUp className="w-4 h-4" /> : <TrendingDown className="w-4 h-4" />}
                                                <span>{(position.pl ?? 0) >= 0 ? '+' : ''}₹{Math.abs(position.pl ?? 0).toFixed(2)} ({(position.plPercent ?? 0).toFixed(2)}%)</span>
                                            </div>
                                        </td>
                                        <td className="py-4 px-4 text-center">{getStatusBadge(position.status)}</td>
                                        <td className="py-4 px-4 text-center text-sm text-gray-400">
                                            {new Date(position.openedAt).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>

                    {/* Mobile Cards */}
                    <div className="md:hidden space-y-3">
                        {filteredPositions.map((position) => (
                            <div key={position.id} className="bg-gray-800 border border-gray-600 rounded-lg p-4 space-y-3">
                                <div className="flex items-start justify-between">
                                    <div>
                                        <p className="font-semibold text-gray-100">{position.symbol}</p>
                                        <p className="text-sm text-gray-400">
                                            {new Date(position.openedAt).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}
                                        </p>
                                    </div>
                                    <div className="flex flex-col items-end gap-1">
                                        <span className={`px-2 py-1 text-xs font-medium rounded ${position.type === 'BUY' ? 'bg-teal-500/20 text-teal-400' : 'bg-red-500/20 text-red-400'}`}>
                                            {position.type}
                                        </span>
                                        {getStatusBadge(position.status)}
                                    </div>
                                </div>
                                <div className="grid grid-cols-2 gap-3">
                                    <div>
                                        <p className="text-xs text-gray-500">Entry Price</p>
                                        <p className="text-sm font-medium text-gray-300">₹{(position.entryPrice ?? 0).toFixed(2)}</p>
                                    </div>
                                    <div>
                                        <p className="text-xs text-gray-500">Current Price</p>
                                        <p className="text-sm font-medium text-gray-300">₹{(position.currentPrice ?? 0).toFixed(2)}</p>
                                    </div>
                                    <div>
                                        <p className="text-xs text-gray-500">Quantity</p>
                                        <p className="text-sm font-medium text-gray-300">{position.quantity}</p>
                                    </div>
                                    <div>
                                        <p className="text-xs text-gray-500">P/L</p>
                                        <p className={`text-sm font-medium ${(position.pl ?? 0) >= 0 ? 'text-teal-400' : 'text-red-500'}`}>
                                            {(position.pl ?? 0) >= 0 ? '+' : ''}₹{Math.abs(position.pl ?? 0).toFixed(2)} ({(position.plPercent ?? 0).toFixed(2)}%)
                                        </p>
                                    </div>
                                </div>
                            </div>
                        ))}
                    </div>
                    </>
                    )}
                </TabsContent>

                {/* Orders Tab */}
                <TabsContent value="orders" className="space-y-4">
                    <div className="flex items-center gap-2">
                        <Filter className="w-4 h-4 text-gray-400" />
                        <div className="flex flex-wrap gap-2">
                            {(['all', 'pending', 'executed', 'cancelled'] as const).map((filter) => (
                                <Button
                                    key={filter}
                                    size="sm"
                                    variant={orderFilter === filter ? "default" : "outline"}
                                    onClick={() => setOrderFilter(filter)}
                                    className={orderFilter === filter ? "bg-yellow-400 text-gray-900 hover:bg-yellow-500" : "border-gray-600 text-gray-400"}
                                    disabled={loading}
                                >
                                    {filter.charAt(0).toUpperCase() + filter.slice(1)}
                                </Button>
                            ))}
                        </div>
                    </div>

                    {loading ? (
                        <div className="space-y-3">
                            {[1, 2, 3].map(i => (
                                <div key={i} className="h-20 bg-gray-800 rounded animate-pulse" />
                            ))}
                        </div>
                    ) : filteredOrders.length === 0 ? (
                        <div className="bg-gray-800 border border-gray-600 rounded-lg p-12 text-center">
                            <Clock className="w-16 h-16 mx-auto mb-4 text-gray-600" />
                            <h3 className="text-lg font-semibold text-gray-100 mb-2">No orders found</h3>
                            <p className="text-gray-400">Place orders to see them here</p>
                        </div>
                    ) : (
                        <>
                    {/* Desktop Table */}
                    <div className="hidden md:block overflow-x-auto bg-gray-800 border border-gray-600 rounded-lg">
                        <table className="w-full">
                            <thead>
                                <tr className="border-b border-gray-600">
                                    <th className="text-left py-3 px-4 text-sm font-medium text-gray-400">Symbol</th>
                                    <th className="text-center py-3 px-4 text-sm font-medium text-gray-400">Type</th>
                                    <th className="text-center py-3 px-4 text-sm font-medium text-gray-400">Order Type</th>
                                    <th className="text-right py-3 px-4 text-sm font-medium text-gray-400">Qty</th>
                                    <th className="text-right py-3 px-4 text-sm font-medium text-gray-400">Price</th>
                                    <th className="text-right py-3 px-4 text-sm font-medium text-gray-400">Brokerage</th>
                                    <th className="text-center py-3 px-4 text-sm font-medium text-gray-400">Status</th>
                                    <th className="text-center py-3 px-4 text-sm font-medium text-gray-400">Placed At</th>
                                </tr>
                            </thead>
                            <tbody>
                                {filteredOrders.map((order) => (
                                    <tr key={order.id} className="border-b border-gray-700 hover:bg-gray-700/30">
                                        <td className="py-4 px-4 font-medium text-gray-100">{order.symbol}</td>
                                        <td className="py-4 px-4 text-center">
                                            <span className={`px-2 py-1 text-xs font-medium rounded ${order.type === 'BUY' ? 'bg-teal-500/20 text-teal-400' : 'bg-red-500/20 text-red-400'}`}>
                                                {order.type}
                                            </span>
                                        </td>
                                        <td className="py-4 px-4 text-center text-gray-300">{order.orderType}</td>
                                        <td className="py-4 px-4 text-right text-gray-300">{order.quantity}</td>
                                        <td className="py-4 px-4 text-right text-gray-300">₹{(order.price ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                                        <td className="py-4 px-4 text-right text-gray-300">
                                            {order.brokerageAmount ? `₹${order.brokerageAmount.toFixed(2)}` : '-'}
                                        </td>
                                        <td className="py-4 px-4 text-center">{getStatusBadge(order.status)}</td>
                                        <td className="py-4 px-4 text-center text-sm text-gray-400">
                                            {new Date(order.placedAt).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>

                    {/* Mobile Cards */}
                    <div className="md:hidden space-y-3">
                        {filteredOrders.map((order) => (
                            <div key={order.id} className="bg-gray-800 border border-gray-600 rounded-lg p-4 space-y-3">
                                <div className="flex items-start justify-between">
                                    <div>
                                        <p className="font-semibold text-gray-100">{order.symbol}</p>
                                        <p className="text-sm text-gray-400">
                                            {new Date(order.placedAt).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}
                                        </p>
                                    </div>
                                    <div className="flex flex-col items-end gap-1">
                                        <span className={`px-2 py-1 text-xs font-medium rounded ${order.type === 'BUY' ? 'bg-teal-500/20 text-teal-400' : 'bg-red-500/20 text-red-400'}`}>
                                            {order.type} {order.orderType}
                                        </span>
                                        {getStatusBadge(order.status)}
                                    </div>
                                </div>
                                <div className="grid grid-cols-2 gap-3">
                                    <div>
                                        <p className="text-xs text-gray-500">Quantity</p>
                                        <p className="text-sm font-medium text-gray-300">{order.quantity}</p>
                                    </div>
                                    <div>
                                        <p className="text-xs text-gray-500">Price</p>
                                        <p className="text-sm font-medium text-gray-300">₹{(order.price ?? 0).toFixed(2)}</p>
                                    </div>
                                    <div>
                                        <p className="text-xs text-gray-500">Brokerage</p>
                                        <p className="text-sm font-medium text-gray-300">
                                            {order.brokerageAmount ? `₹${order.brokerageAmount.toFixed(2)}` : '-'}
                                        </p>
                                    </div>
                                </div>
                            </div>
                        ))}
                    </div>
                    </>
                    )}
                </TabsContent>

                {/* Transactions Tab */}
                <TabsContent value="transactions" className="space-y-4">
                    <div className="flex items-center gap-2">
                        <Filter className="w-4 h-4 text-gray-400" />
                        <div className="flex flex-wrap gap-2">
                            {(['all', 'deposits', 'withdrawals', 'trades'] as const).map((filter) => (
                                <Button
                                    key={filter}
                                    size="sm"
                                    variant={txnFilter === filter ? "default" : "outline"}
                                    onClick={() => setTxnFilter(filter)}
                                    className={txnFilter === filter ? "bg-yellow-400 text-gray-900 hover:bg-yellow-500" : "border-gray-600 text-gray-400"}
                                    disabled={loading}
                                >
                                    {filter.charAt(0).toUpperCase() + filter.slice(1)}
                                </Button>
                            ))}
                        </div>
                    </div>

                    {loading ? (
                        <div className="space-y-3">
                            {[1, 2, 3].map(i => (
                                <div key={i} className="h-20 bg-gray-800 rounded animate-pulse" />
                            ))}
                        </div>
                    ) : filteredTransactions.length === 0 ? (
                        <div className="bg-gray-800 border border-gray-600 rounded-lg p-12 text-center">
                            <Activity className="w-16 h-16 mx-auto mb-4 text-gray-600" />
                            <h3 className="text-lg font-semibold text-gray-100 mb-2">No transactions</h3>
                            <p className="text-gray-400">Your transactions will appear here</p>
                        </div>
                    ) : (
                        <>
                    {/* Desktop Table */}
                    <div className="hidden md:block overflow-x-auto bg-gray-800 border border-gray-600 rounded-lg">
                        <table className="w-full">
                            <thead>
                                <tr className="border-b border-gray-600">
                                    <th className="text-left py-3 px-4 text-sm font-medium text-gray-400">Type</th>
                                    <th className="text-left py-3 px-4 text-sm font-medium text-gray-400">Description</th>
                                    <th className="text-right py-3 px-4 text-sm font-medium text-gray-400">Amount</th>
                                    <th className="text-center py-3 px-4 text-sm font-medium text-gray-400">Status</th>
                                    <th className="text-center py-3 px-4 text-sm font-medium text-gray-400">Date</th>
                                </tr>
                            </thead>
                            <tbody>
                                {filteredTransactions.map((txn) => (
                                    <tr key={txn.id} className="border-b border-gray-700 hover:bg-gray-700/30">
                                        <td className="py-4 px-4">
                                            <span className={`px-2 py-1 text-xs font-medium rounded ${
                                                txn.type === 'DEPOSIT' || txn.type === 'CREDIT' ? 'bg-teal-500/20 text-teal-400' : 'bg-red-500/20 text-red-400'
                                            }`}>
                                                {txn.type}
                                            </span>
                                        </td>
                                        <td className="py-4 px-4 text-gray-300">{txn.description}</td>
                                        <td className={`py-4 px-4 text-right font-medium ${
                                            txn.type === 'DEPOSIT' || txn.type === 'CREDIT' ? 'text-teal-400' : 'text-red-400'
                                        }`}>
                                            {txn.type === 'DEPOSIT' || txn.type === 'CREDIT' ? '+' : '-'}₹{txn.amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                        </td>
                                        <td className="py-4 px-4 text-center">{getStatusBadge(txn.status)}</td>
                                        <td className="py-4 px-4 text-center text-sm text-gray-400">
                                            {new Date(txn.createdAt).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>

                    {/* Mobile Cards */}
                    <div className="md:hidden space-y-3">
                        {filteredTransactions.map((txn) => (
                            <div key={txn.id} className="bg-gray-800 border border-gray-600 rounded-lg p-4 space-y-3">
                                <div className="flex items-start justify-between">
                                    <div className="flex-1">
                                        <span className={`px-2 py-1 text-xs font-medium rounded ${
                                            txn.type === 'DEPOSIT' || txn.type === 'CREDIT' ? 'bg-teal-500/20 text-teal-400' : 'bg-red-500/20 text-red-400'
                                        }`}>
                                            {txn.type}
                                        </span>
                                        <p className="text-sm text-gray-300 mt-2">{txn.description}</p>
                                        <p className="text-xs text-gray-500 mt-1">
                                            {new Date(txn.createdAt).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}
                                        </p>
                                    </div>
                                    <div className="flex flex-col items-end gap-2">
                                        <p className={`text-lg font-semibold ${
                                            txn.type === 'DEPOSIT' || txn.type === 'CREDIT' ? 'text-teal-400' : 'text-red-400'
                                        }`}>
                                            {txn.type === 'DEPOSIT' || txn.type === 'CREDIT' ? '+' : '-'}₹{txn.amount.toLocaleString('en-IN')}
                                        </p>
                                        {getStatusBadge(txn.status)}
                                    </div>
                                </div>
                            </div>
                        ))}
                    </div>
                    </>
                    )}
                </TabsContent>

                {/* Triggers Tab */}
                <TabsContent value="triggers" className="space-y-4">
                    <div className="flex items-center gap-2">
                        <Filter className="w-4 h-4 text-gray-400" />
                        <div className="flex flex-wrap gap-2">
                            {(['all', 'triggered', 'cancelled'] as const).map((filter) => (
                                <Button
                                    key={filter}
                                    size="sm"
                                    variant={triggerFilter === filter ? "default" : "outline"}
                                    onClick={() => setTriggerFilter(filter)}
                                    className={triggerFilter === filter ? "bg-yellow-400 text-gray-900 hover:bg-yellow-500" : "border-gray-600 text-gray-400"}
                                    disabled={loading}
                                >
                                    {filter.charAt(0).toUpperCase() + filter.slice(1)}
                                </Button>
                            ))}
                        </div>
                    </div>

                    {loading ? (
                        <div className="space-y-3">
                            {[1, 2, 3].map(i => (
                                <div key={i} className="h-20 bg-gray-800 rounded animate-pulse" />
                            ))}
                        </div>
                    ) : filteredTriggers.length === 0 ? (
                        <div className="bg-gray-800 border border-gray-600 rounded-lg p-12 text-center">
                            <Shield className="w-16 h-16 mx-auto mb-4 text-gray-600" />
                            <h3 className="text-lg font-semibold text-gray-100 mb-2">No triggers found</h3>
                            <p className="text-gray-400">Your stop loss and take profit trigger history will appear here</p>
                        </div>
                    ) : (
                        <>
                    {/* Desktop Table */}
                    <div className="hidden md:block overflow-x-auto bg-gray-800 border border-gray-600 rounded-lg">
                        <table className="w-full">
                            <thead>
                                <tr className="border-b border-gray-600">
                                    <th className="text-center py-3 px-4 text-sm font-medium text-gray-400">Time</th>
                                    <th className="text-left py-3 px-4 text-sm font-medium text-gray-400">Symbol</th>
                                    <th className="text-center py-3 px-4 text-sm font-medium text-gray-400">Type</th>
                                    <th className="text-right py-3 px-4 text-sm font-medium text-gray-400">Trigger Price</th>
                                    <th className="text-right py-3 px-4 text-sm font-medium text-gray-400">Exec Price</th>
                                    <th className="text-right py-3 px-4 text-sm font-medium text-gray-400">Qty</th>
                                    <th className="text-center py-3 px-4 text-sm font-medium text-gray-400">Status</th>
                                    <th className="text-left py-3 px-4 text-sm font-medium text-gray-400">Reason</th>
                                </tr>
                            </thead>
                            <tbody>
                                {filteredTriggers.map((trigger) => (
                                    <tr key={trigger.id} className="border-b border-gray-700 hover:bg-gray-700/30">
                                        <td className="py-4 px-4 text-center text-sm text-gray-400">
                                            {new Date(trigger.triggered_at || trigger.cancelled_at || trigger.updated_at).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}
                                        </td>
                                        <td className="py-4 px-4 font-medium text-gray-100">{trigger.symbol}</td>
                                        <td className="py-4 px-4 text-center">
                                            <span className={`px-2 py-1 text-xs font-medium rounded ${trigger.type === 'STOP_LOSS' ? 'bg-red-500/20 text-red-400' : 'bg-teal-500/20 text-teal-400'}`}>
                                                {trigger.type === 'STOP_LOSS' ? 'SL' : 'TP'}
                                            </span>
                                        </td>
                                        <td className="py-4 px-4 text-right text-gray-300">₹{trigger.trigger_price.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                                        <td className="py-4 px-4 text-right text-gray-300">
                                            {trigger.execution_price ? `₹${trigger.execution_price.toLocaleString('en-IN', { minimumFractionDigits: 2 })}` : '—'}
                                        </td>
                                        <td className="py-4 px-4 text-right text-gray-300">{trigger.quantity}</td>
                                        <td className="py-4 px-4 text-center">{getStatusBadge(trigger.status)}</td>
                                        <td className="py-4 px-4 text-xs text-gray-500">
                                            {trigger.cancel_reason ? trigger.cancel_reason.replace(/_/g, ' ').toLowerCase() : '—'}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>

                    {/* Mobile Cards */}
                    <div className="md:hidden space-y-3">
                        {filteredTriggers.map((trigger) => (
                            <div key={trigger.id} className="bg-gray-800 border border-gray-600 rounded-lg p-4 space-y-3">
                                <div className="flex items-start justify-between">
                                    <div>
                                        <p className="font-semibold text-gray-100">{trigger.symbol}</p>
                                        <p className="text-sm text-gray-400">
                                            {new Date(trigger.triggered_at || trigger.cancelled_at || trigger.updated_at).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}
                                        </p>
                                    </div>
                                    <div className="flex flex-col items-end gap-1">
                                        <span className={`px-2 py-1 text-xs font-medium rounded ${trigger.type === 'STOP_LOSS' ? 'bg-red-500/20 text-red-400' : 'bg-teal-500/20 text-teal-400'}`}>
                                            {trigger.type === 'STOP_LOSS' ? 'SL' : 'TP'}
                                        </span>
                                        {getStatusBadge(trigger.status)}
                                    </div>
                                </div>
                                <div className="grid grid-cols-2 gap-3">
                                    <div>
                                        <p className="text-xs text-gray-500">Trigger Price</p>
                                        <p className="text-sm font-medium text-gray-300">₹{trigger.trigger_price.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</p>
                                    </div>
                                    <div>
                                        <p className="text-xs text-gray-500">Exec Price</p>
                                        <p className="text-sm font-medium text-gray-300">
                                            {trigger.execution_price ? `₹${trigger.execution_price.toLocaleString('en-IN', { minimumFractionDigits: 2 })}` : '—'}
                                        </p>
                                    </div>
                                    <div>
                                        <p className="text-xs text-gray-500">Quantity</p>
                                        <p className="text-sm font-medium text-gray-300">{trigger.quantity}</p>
                                    </div>
                                    <div>
                                        <p className="text-xs text-gray-500">Reason</p>
                                        <p className="text-sm font-medium text-gray-300">
                                            {trigger.cancel_reason ? trigger.cancel_reason.replace(/_/g, ' ').toLowerCase() : '—'}
                                        </p>
                                    </div>
                                </div>
                            </div>
                        ))}
                    </div>
                    </>
                    )}
                </TabsContent>
            </Tabs>
        </div>
    );
};

export default HistoryPage;
