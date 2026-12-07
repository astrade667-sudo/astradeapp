'use client'

import { useState, useEffect } from "react";
import {
    Users,
    Wallet,
    TrendingUp,
    Clock,
    CheckCircle2,
    XCircle,
    ArrowUpRight,
    RefreshCw,
    FileText,
    Settings,
    ArrowDownToLine,
    ArrowUpFromLine
} from "lucide-react";
import Link from "next/link";
import { getAdminStats } from '@/lib/api/trading';
import { toast } from 'sonner';

interface DashboardStats {
    totalUsers: number;
    totalBalance: number;
    pendingDeposits: number;
    approvedDeposits: number;
    rejectedDeposits: number;
    totalDeposits: number;
    pendingWithdrawals: number;
}

const AdminDashboard = () => {
    const [stats, setStats] = useState<DashboardStats>({
        totalUsers: 0,
        totalBalance: 0,
        pendingDeposits: 0,
        approvedDeposits: 0,
        rejectedDeposits: 0,
        totalDeposits: 0,
        pendingWithdrawals: 0
    });
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);

    useEffect(() => {
        fetchStats();
        const interval = setInterval(() => fetchStats(true), 60000);
        return () => clearInterval(interval);
    }, []);

    const fetchStats = async (silent = false) => {
        if (!silent) setLoading(true);
        else setRefreshing(true);

        try {
            const result = await getAdminStats();
            if (result.success && result.data) {
                setStats({
                    totalUsers: result.data.total_users,
                    totalBalance: result.data.total_balance,
                    pendingDeposits: result.data.pending_deposits,
                    approvedDeposits: result.data.approved_deposits,
                    rejectedDeposits: result.data.rejected_deposits,
                    totalDeposits: result.data.total_deposited,
                    pendingWithdrawals: result.data.pending_withdrawals || 0
                });
            } else if (!silent) {
                toast.error(result.error || 'Failed to load statistics');
            }
        } catch {
            if (!silent) toast.error('Network error');
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    };

    if (loading) {
        return (
            <div className="space-y-5 animate-pulse">
                <div className="flex justify-between">
                    <div className="h-7 bg-[#27272a] rounded w-32" />
                    <div className="h-8 bg-[#27272a] rounded w-24" />
                </div>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                    {[1, 2, 3, 4].map(i => <div key={i} className="h-28 bg-[#18181b] rounded-xl" />)}
                </div>
                <div className="grid lg:grid-cols-2 gap-4">
                    <div className="h-48 bg-[#18181b] rounded-xl" />
                    <div className="h-48 bg-[#18181b] rounded-xl" />
                </div>
            </div>
        );
    }

    return (
        <div className="space-y-5 pb-20 md:pb-0">
            {/* Header */}
            <div className="flex items-center justify-between gap-4">
                <div>
                    <h1 className="text-xl font-semibold text-white">Dashboard</h1>
                    <p className="text-sm text-zinc-500">Platform overview and management</p>
                </div>
                <button
                    onClick={() => fetchStats(true)}
                    disabled={refreshing}
                    className="flex items-center gap-2 px-3 py-2 text-sm text-zinc-400 hover:text-white bg-[#27272a] hover:bg-[#3f3f46] rounded-lg transition-colors shrink-0"
                >
                    <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
                    <span className="hidden sm:inline">Refresh</span>
                </button>
            </div>

            {/* Key Metrics Row */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
                {/* Total Balance */}
                <div className="bg-[#18181b] rounded-xl p-4 border border-[#27272a]">
                    <div className="flex items-center gap-2 mb-3">
                        <div className="p-1.5 rounded-md bg-emerald-500/10">
                            <Wallet className="w-4 h-4 text-emerald-500" />
                        </div>
                        <span className="text-xs text-zinc-400 font-medium">Total Balance</span>
                    </div>
                    <p className="text-xl md:text-2xl font-bold text-white truncate">
                        ₹{stats.totalBalance.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                    </p>
                </div>

                {/* Total Users */}
                <Link href="/admin/users" className="group bg-[#18181b] rounded-xl p-4 border border-[#27272a] hover:border-[#3f3f46] transition-colors">
                    <div className="flex items-center justify-between mb-3">
                        <div className="flex items-center gap-2">
                            <div className="p-1.5 rounded-md bg-blue-500/10">
                                <Users className="w-4 h-4 text-blue-500" />
                            </div>
                            <span className="text-xs text-zinc-400 font-medium">Total Users</span>
                        </div>
                        <ArrowUpRight className="w-4 h-4 text-zinc-600 group-hover:text-zinc-400 transition-colors" />
                    </div>
                    <p className="text-xl md:text-2xl font-bold text-white">{stats.totalUsers}</p>
                </Link>

                {/* Total Deposited */}
                <Link href="/admin/deposits" className="group bg-[#18181b] rounded-xl p-4 border border-[#27272a] hover:border-[#3f3f46] transition-colors">
                    <div className="flex items-center justify-between mb-3">
                        <div className="flex items-center gap-2">
                            <div className="p-1.5 rounded-md bg-violet-500/10">
                                <TrendingUp className="w-4 h-4 text-violet-500" />
                            </div>
                            <span className="text-xs text-zinc-400 font-medium">Deposited</span>
                        </div>
                        <ArrowUpRight className="w-4 h-4 text-zinc-600 group-hover:text-zinc-400 transition-colors" />
                    </div>
                    <p className="text-xl md:text-2xl font-bold text-white truncate">₹{stats.totalDeposits.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</p>
                </Link>

                {/* Pending Actions */}
                <Link href="/admin/deposits?status=pending" className="group bg-[#18181b] rounded-xl p-4 border border-[#27272a] hover:border-amber-500/30 transition-colors relative">
                    <div className="flex items-center justify-between mb-3">
                        <div className="flex items-center gap-2">
                            <div className="p-1.5 rounded-md bg-amber-500/10">
                                <Clock className="w-4 h-4 text-amber-500" />
                            </div>
                            <span className="text-xs text-zinc-400 font-medium">Pending</span>
                        </div>
                        <ArrowUpRight className="w-4 h-4 text-zinc-600 group-hover:text-amber-500 transition-colors" />
                    </div>
                    <p className="text-xl md:text-2xl font-bold text-white">{stats.pendingDeposits + stats.pendingWithdrawals}</p>
                    {(stats.pendingDeposits + stats.pendingWithdrawals) > 0 && (
                        <span className="absolute top-3 right-3 w-2 h-2 bg-amber-500 rounded-full animate-pulse" />
                    )}
                </Link>
            </div>

            {/* Two Column Layout */}
            <div className="grid lg:grid-cols-2 gap-4">
                {/* Deposits Card */}
                <div className="bg-[#18181b] rounded-xl border border-[#27272a]">
                    <div className="px-4 py-3 border-b border-[#27272a] flex items-center justify-between">
                        <div className="flex items-center gap-2">
                            <ArrowDownToLine className="w-4 h-4 text-zinc-400" />
                            <h2 className="font-medium text-white">Deposits</h2>
                        </div>
                        <Link href="/admin/deposits" className="text-xs text-indigo-400 hover:text-indigo-300 transition-colors">
                            View all
                        </Link>
                    </div>
                    <div className="p-4 grid grid-cols-3 gap-3">
                        <div className="text-center p-3 rounded-lg bg-[#27272a]/50">
                            <div className="flex items-center justify-center gap-1.5 mb-2">
                                <Clock className="w-3.5 h-3.5 text-amber-500" />
                                <span className="text-xs text-zinc-400">Pending</span>
                            </div>
                            <p className="text-2xl font-bold text-white">{stats.pendingDeposits}</p>
                        </div>
                        <div className="text-center p-3 rounded-lg bg-[#27272a]/50">
                            <div className="flex items-center justify-center gap-1.5 mb-2">
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                                <span className="text-xs text-zinc-400">Approved</span>
                            </div>
                            <p className="text-2xl font-bold text-white">{stats.approvedDeposits}</p>
                        </div>
                        <div className="text-center p-3 rounded-lg bg-[#27272a]/50">
                            <div className="flex items-center justify-center gap-1.5 mb-2">
                                <XCircle className="w-3.5 h-3.5 text-red-500" />
                                <span className="text-xs text-zinc-400">Rejected</span>
                            </div>
                            <p className="text-2xl font-bold text-white">{stats.rejectedDeposits}</p>
                        </div>
                    </div>
                    {stats.pendingDeposits > 0 && (
                        <div className="px-4 pb-4">
                            <Link href="/admin/deposits?status=pending" className="flex items-center justify-center gap-2 w-full py-2.5 bg-amber-500/10 hover:bg-amber-500/20 text-amber-500 text-sm font-medium rounded-lg transition-colors">
                                Review {stats.pendingDeposits} pending
                            </Link>
                        </div>
                    )}
                </div>

                {/* Withdrawals Card */}
                <div className="bg-[#18181b] rounded-xl border border-[#27272a]">
                    <div className="px-4 py-3 border-b border-[#27272a] flex items-center justify-between">
                        <div className="flex items-center gap-2">
                            <ArrowUpFromLine className="w-4 h-4 text-zinc-400" />
                            <h2 className="font-medium text-white">Withdrawals</h2>
                        </div>
                        <Link href="/admin/withdrawals" className="text-xs text-indigo-400 hover:text-indigo-300 transition-colors">
                            View all
                        </Link>
                    </div>
                    <div className="p-4">
                        <div className="text-center p-4 rounded-lg bg-[#27272a]/50">
                            <div className="flex items-center justify-center gap-1.5 mb-2">
                                <Clock className="w-3.5 h-3.5 text-amber-500" />
                                <span className="text-xs text-zinc-400">Pending Withdrawals</span>
                            </div>
                            <p className="text-3xl font-bold text-white">{stats.pendingWithdrawals}</p>
                        </div>
                    </div>
                    {stats.pendingWithdrawals > 0 && (
                        <div className="px-4 pb-4">
                            <Link href="/admin/withdrawals" className="flex items-center justify-center gap-2 w-full py-2.5 bg-amber-500/10 hover:bg-amber-500/20 text-amber-500 text-sm font-medium rounded-lg transition-colors">
                                Process {stats.pendingWithdrawals} withdrawal{stats.pendingWithdrawals > 1 ? 's' : ''}
                            </Link>
                        </div>
                    )}
                </div>
            </div>

            {/* Quick Actions Grid */}
            <div>
                <h2 className="text-sm font-medium text-zinc-400 mb-3">Quick Actions</h2>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    <Link href="/admin/deposits?status=pending" className="group bg-[#18181b] rounded-xl p-4 border border-[#27272a] hover:border-[#3f3f46] transition-all">
                        <FileText className="w-5 h-5 text-zinc-500 group-hover:text-indigo-400 mb-3 transition-colors" />
                        <p className="text-sm font-medium text-white mb-0.5">Review Deposits</p>
                        <p className="text-xs text-zinc-500">{stats.pendingDeposits} pending</p>
                    </Link>
                    <Link href="/admin/withdrawals" className="group bg-[#18181b] rounded-xl p-4 border border-[#27272a] hover:border-[#3f3f46] transition-all">
                        <ArrowUpFromLine className="w-5 h-5 text-zinc-500 group-hover:text-indigo-400 mb-3 transition-colors" />
                        <p className="text-sm font-medium text-white mb-0.5">Withdrawals</p>
                        <p className="text-xs text-zinc-500">{stats.pendingWithdrawals} pending</p>
                    </Link>
                    <Link href="/admin/users" className="group bg-[#18181b] rounded-xl p-4 border border-[#27272a] hover:border-[#3f3f46] transition-all">
                        <Users className="w-5 h-5 text-zinc-500 group-hover:text-indigo-400 mb-3 transition-colors" />
                        <p className="text-sm font-medium text-white mb-0.5">Manage Users</p>
                        <p className="text-xs text-zinc-500">{stats.totalUsers} users</p>
                    </Link>
                    <Link href="/admin/settings" className="group bg-[#18181b] rounded-xl p-4 border border-[#27272a] hover:border-[#3f3f46] transition-all">
                        <Settings className="w-5 h-5 text-zinc-500 group-hover:text-indigo-400 mb-3 transition-colors" />
                        <p className="text-sm font-medium text-white mb-0.5">Settings</p>
                        <p className="text-xs text-zinc-500">Platform config</p>
                    </Link>
                </div>
            </div>
        </div>
    );
};

export default AdminDashboard;
