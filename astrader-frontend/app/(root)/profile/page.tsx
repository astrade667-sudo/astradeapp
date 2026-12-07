'use client'

import { useState, useEffect } from "react";
import { User, Wallet, Settings, LogOut, Plus, ArrowUpRight, Bell, Shield, Moon, Sun, Edit2, Download, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Switch } from "@/components/ui/switch";
import { useRouter } from "next/navigation";
import Link from "next/link";
import DepositDialog from "@/components/DepositDialog";
import WithdrawDialog from "@/components/WithdrawDialog";
import { getUserProfile, getWalletBalance, getPositions, getTransactions, type Transaction } from '@/lib/api/trading';
import { createClient } from '@/lib/supabase/client';

const ProfilePage = () => {
    const router = useRouter();
    const [isEditing, setIsEditing] = useState(false);
    const [showDepositDialog, setShowDepositDialog] = useState(false);
    const [showWithdrawDialog, setShowWithdrawDialog] = useState(false);
    const [loading, setLoading] = useState(true);
    const [userData, setUserData] = useState<any>(null);
    const [walletStats, setWalletStats] = useState({
        balance: 0,
        availableBalance: 0,  // Available for withdrawal (wallet - margin_used)
        marginUsed: 0,
        totalDeposited: 0,
        totalWithdrawn: 0,
        totalTrades: 0,
        winRate: 0
    });

    const [settings, setSettings] = useState({
        emailNotifications: true,
        pushNotifications: false,
        tradeAlerts: true,
        priceAlerts: true,
        twoFactorAuth: false,
        darkMode: true
    });

    useEffect(() => {
        loadProfileData()
    }, [])

    const loadProfileData = async () => {
        setLoading(true)

        // Fetch all data in parallel
        const [profileResult, balanceResult, positionsResult] = await Promise.all([
            getUserProfile(),
            getWalletBalance(),
            getPositions()
        ])

        // Get Supabase user for avatar
        const supabase = createClient()
        const { data: { user } } = await supabase.auth.getUser()

        if (profileResult.success && profileResult.data) {
            setUserData({
                id: profileResult.data.user_id,
                name: profileResult.data.full_name,
                email: profileResult.data.email,
                phone: profileResult.data.phone || 'Not provided',
                avatar: user?.user_metadata?.avatar_url || '',
                joinedDate: profileResult.data.created_at,
                kycStatus: 'VERIFIED' // TODO: Get from backend
            })
        }

        // Calculate trade statistics from positions
        const positions = positionsResult.data || []
        const closedPositions = positions.filter((p: any) => p.status === 'CLOSED')
        const winningTrades = closedPositions.filter((p: any) => (p.pnl || 0) > 0)
        const winRate = closedPositions.length > 0
            ? (winningTrades.length / closedPositions.length) * 100
            : 0

        const balance = balanceResult.success && balanceResult.data
            ? balanceResult.data.wallet_balance
            : 0

        // Available balance accounts for margin locked in active positions
        const marginUsed = balanceResult.success && balanceResult.data
            ? balanceResult.data.margin_used || 0
            : 0

        const availableBalance = balanceResult.success && balanceResult.data
            ? balanceResult.data.available_margin || (balance - marginUsed)
            : 0

        const totalDeposited = balanceResult.success && balanceResult.data
            ? balanceResult.data.total_deposits
            : 0

        const totalWithdrawn = balanceResult.success && balanceResult.data
            ? balanceResult.data.total_withdrawals
            : 0

        setWalletStats({
            balance,
            availableBalance,
            marginUsed,
            totalDeposited,
            totalWithdrawn,
            totalTrades: closedPositions.length,
            winRate: parseFloat(winRate.toFixed(1))
        })

        setLoading(false)
    }

    const handleLogout = async () => {
        // Implement actual logout logic
        router.push("/sign-in");
    };

    const handleSaveProfile = () => {
        // Implement save logic
        setIsEditing(false);
    };

    if (loading || !userData) {
        return (
            <div className="space-y-6">
                <div className="bg-gray-800 border border-gray-600 rounded-lg p-6 animate-pulse">
                    <div className="flex gap-6">
                        <div className="h-24 w-24 bg-gray-700 rounded-full"></div>
                        <div className="flex-1 space-y-3">
                            <div className="h-8 bg-gray-700 rounded w-48"></div>
                            <div className="h-4 bg-gray-700 rounded w-64"></div>
                            <div className="h-4 bg-gray-700 rounded w-32"></div>
                        </div>
                    </div>
                </div>
                <div className="bg-gray-800 border border-gray-600 rounded-lg p-6 animate-pulse">
                    <div className="h-32 bg-gray-700 rounded"></div>
                </div>
                <div className="bg-gray-800 border border-gray-600 rounded-lg p-6 animate-pulse">
                    <div className="h-64 bg-gray-700 rounded"></div>
                </div>
            </div>
        )
    }

    return (
        <div className="space-y-6">
            {/* Header with User Info */}
            <div className="bg-gray-800 border border-gray-600 rounded-lg p-6">
                <div className="flex flex-col md:flex-row md:items-center gap-6">
                    {/* Avatar */}
                    <div className="relative">
                        <Avatar className="h-24 w-24">
                            <AvatarImage src={userData.avatar} />
                            <AvatarFallback className="bg-yellow-400 text-gray-900 text-2xl font-bold">
                                {userData.name[0]}
                            </AvatarFallback>
                        </Avatar>
                        <button className="absolute bottom-0 right-0 bg-yellow-400 text-gray-900 rounded-full p-2 hover:bg-yellow-500 transition-colors">
                            <Edit2 className="w-3 h-3" />
                        </button>
                    </div>

                    {/* User Details */}
                    <div className="flex-1">
                        <h1 className="text-2xl font-bold text-gray-100 mb-1">{userData.name}</h1>
                        <p className="text-gray-400 text-sm mb-2">{userData.email}</p>
                        <div className="flex items-center gap-2">
                            <span className="px-2 py-1 text-xs font-medium rounded bg-teal-500/20 text-teal-400 border border-teal-500/30">
                                {userData.kycStatus}
                            </span>
                            <span className="text-xs text-gray-500">
                                Member since {new Date(userData.joinedDate).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })}
                            </span>
                        </div>
                    </div>

                    {/* Logout Button */}
                    <Button
                        onClick={handleLogout}
                        variant="outline"
                        className="border-gray-600 text-gray-400 hover:text-red-500 hover:border-red-500 gap-2"
                    >
                        <LogOut className="w-4 h-4" />
                        Logout
                    </Button>
                </div>
            </div>

            {/* Wallet Section */}
            <div className="bg-gray-800 border border-gray-600 rounded-lg p-6">
                <div className="flex items-center justify-between mb-6">
                    <h2 className="text-lg font-semibold text-gray-100 flex items-center gap-2">
                        <Wallet className="w-5 h-5 text-yellow-400" />
                        Wallet
                    </h2>
                    <Link href="/history?tab=transactions">
                        <Button variant="ghost" className="text-yellow-400 hover:text-yellow-500 text-sm gap-1">
                            View History
                            <ArrowUpRight className="w-4 h-4" />
                        </Button>
                    </Link>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {/* Balance */}
                    <div className="bg-gray-900 border border-gray-700 rounded-lg p-4">
                        <p className="text-gray-400 text-sm mb-1">Available Balance</p>
                        <h3 className="text-2xl font-bold text-gray-100">
                            ₹{(walletStats?.balance || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </h3>
                    </div>

                    {/* Add Funds */}
                    <Button
                        onClick={() => setShowDepositDialog(true)}
                        className="bg-yellow-400 text-gray-900 hover:bg-yellow-500 h-auto py-4 flex-col gap-2"
                    >
                        <Plus className="w-6 h-6" />
                        <span className="font-semibold">Add Funds</span>
                    </Button>

                    {/* Withdraw */}
                    <Button
                        onClick={() => setShowWithdrawDialog(true)}
                        variant="outline"
                        className="border-gray-600 text-gray-400 hover:text-yellow-400 hover:border-yellow-400 h-auto py-4 flex-col gap-2"
                    >
                        <Upload className="w-6 h-6" />
                        <span className="font-semibold">Withdraw</span>
                    </Button>
                </div>

                {/* Quick Transaction Stats */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-4 pt-4 border-t border-gray-700">
                    <div>
                        <p className="text-xs text-gray-500">Total Deposited</p>
                        <p className="text-sm font-medium text-gray-300">₹{(walletStats?.totalDeposited || 0).toLocaleString('en-IN')}</p>
                    </div>
                    <div>
                        <p className="text-xs text-gray-500">Total Withdrawn</p>
                        <p className="text-sm font-medium text-gray-300">₹{(walletStats?.totalWithdrawn || 0).toLocaleString('en-IN')}</p>
                    </div>
                    <div>
                        <p className="text-xs text-gray-500">Total Trades</p>
                        <p className="text-sm font-medium text-gray-300">{walletStats?.totalTrades || 0}</p>
                    </div>
                    <div>
                        <p className="text-xs text-gray-500">Win Rate</p>
                        <p className="text-sm font-medium text-teal-400">{walletStats?.winRate || 0}%</p>
                    </div>
                </div>
            </div>

            {/* Tabs: Account Info & Settings */}
            <Tabs defaultValue="account" className="space-y-6">
                <TabsList className="bg-gray-800 border border-gray-600 p-1">
                    <TabsTrigger value="account" className="data-[state=active]:bg-yellow-400 data-[state=active]:text-gray-900">
                        Account Info
                    </TabsTrigger>
                    <TabsTrigger value="settings" className="data-[state=active]:bg-yellow-400 data-[state=active]:text-gray-900">
                        Settings
                    </TabsTrigger>
                    <TabsTrigger value="security" className="data-[state=active]:bg-yellow-400 data-[state=active]:text-gray-900">
                        Security
                    </TabsTrigger>
                </TabsList>

                {/* Account Info Tab */}
                <TabsContent value="account" className="space-y-6">
                    <div className="bg-gray-800 border border-gray-600 rounded-lg p-6">
                        <div className="flex items-center justify-between mb-6">
                            <h3 className="text-lg font-semibold text-gray-100">Personal Information</h3>
                            {!isEditing ? (
                                <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => setIsEditing(true)}
                                    className="border-gray-600 text-gray-400 hover:text-yellow-400 hover:border-yellow-400 gap-2"
                                >
                                    <Edit2 className="w-4 h-4" />
                                    Edit
                                </Button>
                            ) : (
                                <div className="flex gap-2">
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() => setIsEditing(false)}
                                        className="border-gray-600 text-gray-400"
                                    >
                                        Cancel
                                    </Button>
                                    <Button
                                        size="sm"
                                        onClick={handleSaveProfile}
                                        className="bg-yellow-400 text-gray-900 hover:bg-yellow-500"
                                    >
                                        Save
                                    </Button>
                                </div>
                            )}
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div>
                                <label className="block text-sm font-medium text-gray-400 mb-2">Full Name</label>
                                {isEditing ? (
                                    <Input
                                        type="text"
                                        defaultValue={userData.name}
                                        className="bg-gray-900 border-gray-600 text-gray-100"
                                    />
                                ) : (
                                    <p className="text-gray-100 py-2">{userData.name}</p>
                                )}
                            </div>

                            <div>
                                <label className="block text-sm font-medium text-gray-400 mb-2">Email</label>
                                {isEditing ? (
                                    <Input
                                        type="email"
                                        defaultValue={userData.email}
                                        className="bg-gray-900 border-gray-600 text-gray-100"
                                    />
                                ) : (
                                    <p className="text-gray-100 py-2">{userData.email}</p>
                                )}
                            </div>

                            <div>
                                <label className="block text-sm font-medium text-gray-400 mb-2">Phone Number</label>
                                {isEditing ? (
                                    <Input
                                        type="tel"
                                        defaultValue={userData.phone}
                                        className="bg-gray-900 border-gray-600 text-gray-100"
                                    />
                                ) : (
                                    <p className="text-gray-100 py-2">{userData.phone}</p>
                                )}
                            </div>

                            <div>
                                <label className="block text-sm font-medium text-gray-400 mb-2">User ID</label>
                                <p className="text-gray-100 py-2">{userData.id}</p>
                            </div>
                        </div>
                    </div>

                    {/* KYC Status */}
                    <div className="bg-gray-800 border border-gray-600 rounded-lg p-6">
                        <h3 className="text-lg font-semibold text-gray-100 mb-4">KYC Status</h3>
                        <div className="flex items-center justify-between">
                            <div>
                                <p className="text-gray-300 mb-1">Your KYC is verified</p>
                                <p className="text-sm text-gray-500">All features are enabled</p>
                            </div>
                            <span className="px-3 py-1.5 text-sm font-medium rounded bg-teal-500/20 text-teal-400 border border-teal-500/30">
                                VERIFIED
                            </span>
                        </div>
                    </div>
                </TabsContent>

                {/* Settings Tab */}
                <TabsContent value="settings" className="space-y-6">
                    <div className="bg-gray-800 border border-gray-600 rounded-lg p-6">
                        <h3 className="text-lg font-semibold text-gray-100 mb-6">Notifications</h3>
                        <div className="space-y-4">
                            <div className="flex items-center justify-between py-3 border-b border-gray-700">
                                <div>
                                    <p className="text-gray-100 font-medium flex items-center gap-2">
                                        <Bell className="w-4 h-4" />
                                        Email Notifications
                                    </p>
                                    <p className="text-sm text-gray-400">Receive updates via email</p>
                                </div>
                                <Switch
                                    checked={settings.emailNotifications}
                                    onCheckedChange={(checked) => setSettings(prev => ({ ...prev, emailNotifications: checked }))}
                                />
                            </div>

                            <div className="flex items-center justify-between py-3 border-b border-gray-700">
                                <div>
                                    <p className="text-gray-100 font-medium">Push Notifications</p>
                                    <p className="text-sm text-gray-400">Receive mobile push notifications</p>
                                </div>
                                <Switch
                                    checked={settings.pushNotifications}
                                    onCheckedChange={(checked) => setSettings(prev => ({ ...prev, pushNotifications: checked }))}
                                />
                            </div>

                            <div className="flex items-center justify-between py-3 border-b border-gray-700">
                                <div>
                                    <p className="text-gray-100 font-medium">Trade Alerts</p>
                                    <p className="text-sm text-gray-400">Notifications for order executions</p>
                                </div>
                                <Switch
                                    checked={settings.tradeAlerts}
                                    onCheckedChange={(checked) => setSettings(prev => ({ ...prev, tradeAlerts: checked }))}
                                />
                            </div>

                            <div className="flex items-center justify-between py-3">
                                <div>
                                    <p className="text-gray-100 font-medium">Price Alerts</p>
                                    <p className="text-sm text-gray-400">Notifications for price movements</p>
                                </div>
                                <Switch
                                    checked={settings.priceAlerts}
                                    onCheckedChange={(checked) => setSettings(prev => ({ ...prev, priceAlerts: checked }))}
                                />
                            </div>
                        </div>
                    </div>

                    <div className="bg-gray-800 border border-gray-600 rounded-lg p-6">
                        <h3 className="text-lg font-semibold text-gray-100 mb-6">Preferences</h3>
                        <div className="space-y-4">
                            <div className="flex items-center justify-between py-3">
                                <div>
                                    <p className="text-gray-100 font-medium flex items-center gap-2">
                                        <Moon className="w-4 h-4" />
                                        Dark Mode
                                    </p>
                                    <p className="text-sm text-gray-400">Use dark theme</p>
                                </div>
                                <Switch
                                    checked={settings.darkMode}
                                    onCheckedChange={(checked) => setSettings(prev => ({ ...prev, darkMode: checked }))}
                                />
                            </div>
                        </div>
                    </div>

                    {/* Data Export */}
                    <div className="bg-gray-800 border border-gray-600 rounded-lg p-6">
                        <h3 className="text-lg font-semibold text-gray-100 mb-4">Data & Privacy</h3>
                        <div className="space-y-3">
                            <Button variant="outline" className="w-full justify-start border-gray-600 text-gray-400 hover:text-yellow-400 hover:border-yellow-400 gap-2">
                                <Download className="w-4 h-4" />
                                Download My Data
                            </Button>
                            <Button variant="outline" className="w-full justify-start border-gray-600 text-gray-400 hover:text-red-500 hover:border-red-500 gap-2">
                                <LogOut className="w-4 h-4" />
                                Delete Account
                            </Button>
                        </div>
                    </div>
                </TabsContent>

                {/* Security Tab */}
                <TabsContent value="security" className="space-y-6">
                    <div className="bg-gray-800 border border-gray-600 rounded-lg p-6">
                        <h3 className="text-lg font-semibold text-gray-100 mb-6">Security Settings</h3>
                        <div className="space-y-4">
                            <div className="flex items-center justify-between py-3 border-b border-gray-700">
                                <div>
                                    <p className="text-gray-100 font-medium flex items-center gap-2">
                                        <Shield className="w-4 h-4" />
                                        Two-Factor Authentication
                                    </p>
                                    <p className="text-sm text-gray-400">Add an extra layer of security</p>
                                </div>
                                <Switch
                                    checked={settings.twoFactorAuth}
                                    onCheckedChange={(checked) => setSettings(prev => ({ ...prev, twoFactorAuth: checked }))}
                                />
                            </div>
                        </div>
                    </div>

                    <div className="bg-gray-800 border border-gray-600 rounded-lg p-6">
                        <h3 className="text-lg font-semibold text-gray-100 mb-4">Change Password</h3>
                        <div className="space-y-4">
                            <div>
                                <label className="block text-sm font-medium text-gray-400 mb-2">Current Password</label>
                                <Input
                                    type="password"
                                    placeholder="Enter current password"
                                    className="bg-gray-900 border-gray-600 text-gray-100"
                                />
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-gray-400 mb-2">New Password</label>
                                <Input
                                    type="password"
                                    placeholder="Enter new password"
                                    className="bg-gray-900 border-gray-600 text-gray-100"
                                />
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-gray-400 mb-2">Confirm New Password</label>
                                <Input
                                    type="password"
                                    placeholder="Confirm new password"
                                    className="bg-gray-900 border-gray-600 text-gray-100"
                                />
                            </div>
                            <Button className="bg-yellow-400 text-gray-900 hover:bg-yellow-500">
                                Update Password
                            </Button>
                        </div>
                    </div>

                    {/* Active Sessions */}
                    <div className="bg-gray-800 border border-gray-600 rounded-lg p-6">
                        <h3 className="text-lg font-semibold text-gray-100 mb-4">Active Sessions</h3>
                        <div className="space-y-3">
                            <div className="flex items-center justify-between p-3 bg-gray-900 border border-gray-700 rounded">
                                <div>
                                    <p className="text-gray-100 font-medium">Current Session</p>
                                    <p className="text-sm text-gray-400">Chrome on Windows • India</p>
                                </div>
                                <span className="px-2 py-1 text-xs font-medium rounded bg-teal-500/20 text-teal-400">
                                    Active
                                </span>
                            </div>
                            <Button variant="outline" className="w-full border-gray-600 text-gray-400 hover:text-red-500 hover:border-red-500">
                                Log Out All Devices
                            </Button>
                        </div>
                    </div>
                </TabsContent>
            </Tabs>

            {/* Deposit Dialog */}
            <DepositDialog
                open={showDepositDialog}
                onOpenChange={setShowDepositDialog}
                onSuccess={() => {
                    // Refresh balance or reload page
                    window.location.reload()
                }}
            />

            {/* Withdraw Dialog */}
            <WithdrawDialog
                open={showWithdrawDialog}
                onOpenChange={setShowWithdrawDialog}
                availableBalance={walletStats.availableBalance}
                marginUsed={walletStats.marginUsed}
                walletBalance={walletStats.balance}
                onSuccess={() => {
                    // Refresh balance or reload page
                    window.location.reload()
                }}
            />
        </div>
    );
};

export default ProfilePage;
