'use client'

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
    LayoutDashboard,
    FileText,
    Users,
    ArrowUpFromLine,
    Settings,
    Menu,
    X,
    Key,
    ToggleLeft
} from "lucide-react";
import { useEffect, useState } from "react";
import { getAdminStats } from "@/lib/api/trading";

interface NavCounts {
    pending_deposits: number;
    pending_withdrawals: number;
}

export function AdminNavigation() {
    const pathname = usePathname();
    const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
    const [counts, setCounts] = useState<NavCounts>({
        pending_deposits: 0,
        pending_withdrawals: 0
    });

    const navItems = [
        { href: '/admin', label: 'Dashboard', icon: LayoutDashboard },
        { href: '/admin/deposits', label: 'Deposits', icon: FileText, count: counts.pending_deposits },
        { href: '/admin/withdrawals', label: 'Withdrawals', icon: ArrowUpFromLine, count: counts.pending_withdrawals },
        { href: '/admin/users', label: 'Users', icon: Users },
        { href: '/admin/zerodha-token', label: 'Zerodha Token', icon: Key },
        { href: '/admin/market-control', label: 'Market Control', icon: ToggleLeft },
        { href: '/admin/settings', label: 'Settings', icon: Settings },
    ];

    useEffect(() => {
        const fetchCounts = async () => {
            const result = await getAdminStats();
            if (result.success && result.data) {
                setCounts({
                    pending_deposits: result.data.pending_deposits,
                    pending_withdrawals: result.data.pending_withdrawals
                });
            }
        };

        fetchCounts();
        const interval = setInterval(fetchCounts, 60000);
        return () => clearInterval(interval);
    }, []);

    // Close mobile menu on route change
    useEffect(() => {
        setMobileMenuOpen(false);
    }, [pathname]);

    // Prevent body scroll when menu is open
    useEffect(() => {
        if (mobileMenuOpen) {
            document.body.style.overflow = 'hidden';
        } else {
            document.body.style.overflow = '';
        }
        return () => {
            document.body.style.overflow = '';
        };
    }, [mobileMenuOpen]);

    const isActive = (href: string) => {
        if (href === '/admin') return pathname === href;
        return pathname.startsWith(href);
    };

    return (
        <>
            {/* Mobile Menu Button - Fixed position */}
            <button
                onClick={() => setMobileMenuOpen(true)}
                className="md:hidden fixed bottom-6 right-6 z-50 w-14 h-14 bg-indigo-500 hover:bg-indigo-600 text-white rounded-full shadow-lg shadow-indigo-500/30 flex items-center justify-center transition-all active:scale-95"
                aria-label="Open menu"
            >
                <Menu className="w-6 h-6" />
            </button>

            {/* Mobile Menu Overlay */}
            {mobileMenuOpen && (
                <div
                    className="md:hidden fixed inset-0 bg-black/60 backdrop-blur-sm z-50"
                    onClick={() => setMobileMenuOpen(false)}
                />
            )}

            {/* Mobile Menu Drawer */}
            <div
                className={`md:hidden fixed inset-y-0 left-0 w-72 bg-[#18181b] border-r border-[#27272a] z-50 transform transition-transform duration-300 ease-out ${
                    mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
                }`}
            >
                {/* Drawer Header */}
                <div className="flex items-center justify-between p-4 border-b border-[#27272a]">
                    <div className="flex items-center gap-2">
                        <div className="w-8 h-8 rounded-lg bg-indigo-500/20 flex items-center justify-center">
                            <LayoutDashboard className="w-4 h-4 text-indigo-400" />
                        </div>
                        <span className="font-semibold text-white">Admin Menu</span>
                    </div>
                    <button
                        onClick={() => setMobileMenuOpen(false)}
                        className="w-8 h-8 rounded-lg bg-[#27272a] hover:bg-[#3f3f46] flex items-center justify-center text-zinc-400 hover:text-white transition-colors"
                        aria-label="Close menu"
                    >
                        <X className="w-4 h-4" />
                    </button>
                </div>

                {/* Navigation Items */}
                <nav className="p-3 space-y-1">
                    {navItems.map(({ href, label, icon: Icon, count }) => (
                        <Link
                            key={href}
                            href={href}
                            onClick={() => setMobileMenuOpen(false)}
                            className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl transition-all ${
                                isActive(href)
                                    ? 'bg-indigo-500/10 text-indigo-400 border border-indigo-500/20'
                                    : 'text-zinc-400 hover:text-zinc-200 hover:bg-[#27272a]/50 border border-transparent'
                            }`}
                        >
                            <div className="flex items-center gap-3">
                                <Icon className="w-5 h-5" />
                                <span className="font-medium">{label}</span>
                            </div>
                            {count !== undefined && count > 0 && (
                                <span className="inline-flex items-center justify-center min-w-[24px] h-6 px-2 text-xs font-semibold text-amber-500 bg-amber-500/10 rounded-full border border-amber-500/20">
                                    {count > 99 ? '99+' : count}
                                </span>
                            )}
                        </Link>
                    ))}
                </nav>

                {/* Drawer Footer */}
                <div className="absolute bottom-0 left-0 right-0 p-4 border-t border-[#27272a]">
                    <p className="text-xs text-zinc-500 text-center">
                        Admin Panel v1.0
                    </p>
                </div>
            </div>

            {/* Desktop Navigation - Sidebar */}
            <aside className="hidden md:block w-56 bg-[#18181b] border-r border-[#27272a] min-h-[calc(100vh-56px)] sticky top-14">
                <nav className="p-3 space-y-1">
                    {navItems.map(({ href, label, icon: Icon, count }) => (
                        <Link
                            key={href}
                            href={href}
                            className={`flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg transition-all ${
                                isActive(href)
                                    ? 'bg-indigo-500/10 text-indigo-400 border border-indigo-500/20'
                                    : 'text-zinc-400 hover:text-zinc-200 hover:bg-[#27272a]/50 border border-transparent'
                            }`}
                        >
                            <div className="flex items-center gap-3">
                                <Icon className="w-[18px] h-[18px]" />
                                <span className="text-sm font-medium">{label}</span>
                            </div>
                            {count !== undefined && count > 0 && (
                                <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 text-xs font-semibold text-amber-500 bg-amber-500/10 rounded-full">
                                    {count > 99 ? '99+' : count}
                                </span>
                            )}
                        </Link>
                    ))}
                </nav>
            </aside>
        </>
    );
}
