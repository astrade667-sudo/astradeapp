'use client'

import { useState, useEffect } from "react";
import Link from "next/link";
import { Users, Search, Wallet, UserPlus, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { getAdminUsers, adjustUserBalance, createAdminUser, type AdminUser } from "@/lib/api/trading";

interface User {
    id: string;
    name: string;
    email: string;
    phone: string;
    balance: number;
    status: 'ACTIVE' | 'SUSPENDED' | 'BLOCKED';
    kycStatus: 'PENDING' | 'VERIFIED' | 'REJECTED';
    joinedAt: string;
    lastActive: string;
}

const UsersManagementPage = () => {
    const [users, setUsers] = useState<User[]>([]);
    const [loading, setLoading] = useState(true);
    const [searchQuery, setSearchQuery] = useState('');
    const [selectedUser, setSelectedUser] = useState<User | null>(null);
    const [showDialog, setShowDialog] = useState(false);
    const [adjustmentType, setAdjustmentType] = useState<'credit' | 'debit'>('credit');
    const [adjustmentAmount, setAdjustmentAmount] = useState<string>('');
    const [adminNotes, setAdminNotes] = useState<string>('');

    // Create user dialog state
    const [showCreateDialog, setShowCreateDialog] = useState(false);
    const [createUserData, setCreateUserData] = useState({
        email: '',
        password: '',
        full_name: '',
        phone_number: '',
        role: 'user' as 'user' | 'admin',
        initial_balance: '0'
    });

    useEffect(() => {
        fetchUsers();
    }, []);

    const fetchUsers = async () => {
        setLoading(true);

        try {
            const result = await getAdminUsers(1, 100); // Fetch first 100 users

            if (result.success && result.data) {
                // Transform backend data to match frontend User interface
                const transformedUsers: User[] = result.data.users.map((user: AdminUser) => ({
                    id: user.id,
                    name: user.full_name || 'N/A',
                    email: user.email,
                    phone: user.phone_number || 'N/A',
                    balance: parseFloat(String(user.wallet_balance)) || 0,
                    status: user.status.toUpperCase() as 'ACTIVE' | 'SUSPENDED' | 'BLOCKED',
                    kycStatus: user.kyc_verified ? 'VERIFIED' : 'PENDING',
                    joinedAt: user.created_at,
                    lastActive: user.updated_at
                }));

                setUsers(transformedUsers);
            } else {
                toast.error(result.error || 'Failed to fetch users');
                setUsers([]);
            }
        } catch (error) {
            console.error('Error fetching users:', error);
            toast.error('An error occurred while fetching users');
            setUsers([]);
        } finally {
            setLoading(false);
        }
    };

    const filteredUsers = users.filter(user =>
        user.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        user.email.toLowerCase().includes(searchQuery.toLowerCase()) ||
        user.phone.includes(searchQuery)
    );

    const handleOpenDialog = (user: User) => {
        setSelectedUser(user);
        setAdjustmentType('credit');
        setAdjustmentAmount('');
        setAdminNotes('');
        setShowDialog(true);
    };

    const [adjusting, setAdjusting] = useState(false);

    const handleAdjustBalance = async () => {
        if (!selectedUser || !adjustmentAmount || !adminNotes.trim()) return;

        setAdjusting(true);
        try {
            const result = await adjustUserBalance(selectedUser.id, {
                adjustment_type: adjustmentType,
                amount: parseFloat(adjustmentAmount),
                admin_notes: adminNotes.trim()
            });

            if (result.success) {
                toast.success(`Balance ${adjustmentType === 'credit' ? 'credited' : 'debited'} successfully`);
                setShowDialog(false);
                setAdjustmentAmount('');
                setAdminNotes('');
                fetchUsers();
            } else {
                toast.error(result.error || 'Failed to adjust balance');
            }
        } catch (error) {
            console.error('Error adjusting balance:', error);
            toast.error('An error occurred while adjusting balance');
        } finally {
            setAdjusting(false);
        }
    };

    const [creating, setCreating] = useState(false);

    const handleCreateUser = async () => {
        setCreating(true);
        try {
            const result = await createAdminUser(createUserData);

            if (result.success) {
                toast.success('User created successfully!');
                setShowCreateDialog(false);
                setCreateUserData({
                    email: '',
                    password: '',
                    full_name: '',
                    phone_number: '',
                    role: 'user',
                    initial_balance: '0'
                });
                fetchUsers();
            } else {
                toast.error(result.error || 'Failed to create user');
            }
        } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Failed to create user');
        } finally {
            setCreating(false);
        }
    };

    const getStatusBadge = (status: string) => {
        const statusStyles = {
            ACTIVE: 'bg-teal-500/20 text-teal-400 border-teal-500/30',
            SUSPENDED: 'bg-yellow-500/20 text-yellow-400 border-yellow-500/30',
            BLOCKED: 'bg-red-500/20 text-red-400 border-red-500/30',
            PENDING: 'bg-yellow-500/20 text-yellow-400 border-yellow-500/30',
            VERIFIED: 'bg-teal-500/20 text-teal-400 border-teal-500/30',
            REJECTED: 'bg-red-500/20 text-red-400 border-red-500/30'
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
                        <Users className="w-7 h-7 text-indigo-400" />
                        User Management
                    </h1>
                    <p className="text-gray-400 mt-1">
                        {users.length} user{users.length !== 1 ? 's' : ''} registered
                    </p>
                </div>
                <Button
                    onClick={() => setShowCreateDialog(true)}
                    className="bg-indigo-500 hover:bg-indigo-600 text-white font-medium"
                >
                    <UserPlus className="w-4 h-4 mr-2" />
                    Create User
                </Button>
            </div>

            {/* Search */}
            <div className="relative">
                <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-5 h-5" />
                <Input
                    type="text"
                    placeholder="Search by name, email, or phone..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="pl-10 bg-gray-800 border-gray-600 text-gray-100 placeholder:text-gray-500 focus:border-indigo-400"
                />
            </div>

            {/* Users Table/Cards */}
            {loading ? (
                <div className="space-y-3">
                    {[1, 2, 3].map(i => (
                        <div key={i} className="h-32 bg-gray-800 rounded animate-pulse" />
                    ))}
                </div>
            ) : filteredUsers.length === 0 ? (
                <div className="bg-gray-800 border border-gray-600 rounded-lg p-12 text-center">
                    <Users className="w-16 h-16 mx-auto mb-4 text-gray-600" />
                    <h3 className="text-lg font-semibold text-gray-100 mb-2">No users found</h3>
                    <p className="text-gray-400">
                        {searchQuery ? 'Try adjusting your search query' : 'No users registered yet'}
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
                                    <th className="text-left py-3 px-4 text-sm font-medium text-gray-400">Contact</th>
                                    <th className="text-right py-3 px-4 text-sm font-medium text-gray-400">Balance</th>
                                    <th className="text-center py-3 px-4 text-sm font-medium text-gray-400">Status</th>
                                    <th className="text-center py-3 px-4 text-sm font-medium text-gray-400">KYC</th>
                                    <th className="text-center py-3 px-4 text-sm font-medium text-gray-400">Joined</th>
                                    <th className="text-right py-3 px-4 text-sm font-medium text-gray-400">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {filteredUsers.map((user) => (
                                    <tr key={user.id} className="border-b border-gray-700 hover:bg-gray-700/30">
                                        <td className="py-4 px-4">
                                            <div>
                                                <p className="font-medium text-gray-100">{user.name}</p>
                                                <p className="text-xs text-gray-500">{user.id}</p>
                                            </div>
                                        </td>
                                        <td className="py-4 px-4">
                                            <div>
                                                <p className="text-sm text-gray-300">{user.email}</p>
                                                <p className="text-xs text-gray-500">{user.phone}</p>
                                            </div>
                                        </td>
                                        <td className="py-4 px-4 text-right font-medium text-gray-100">
                                            ₹{user.balance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                        </td>
                                        <td className="py-4 px-4 text-center">{getStatusBadge(user.status)}</td>
                                        <td className="py-4 px-4 text-center">{getStatusBadge(user.kycStatus)}</td>
                                        <td className="py-4 px-4 text-center text-sm text-gray-400">
                                            {new Date(user.joinedAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
                                        </td>
                                        <td className="py-4 px-4 text-right">
                                            <div className="flex items-center justify-end gap-2">
                                                <Link href={`/admin/users/${user.id}/statement`}>
                                                    <Button
                                                        size="sm"
                                                        variant="outline"
                                                        className="border-gray-600 text-gray-400 hover:text-indigo-400 hover:border-indigo-400"
                                                    >
                                                        <FileText className="w-4 h-4 mr-1" />
                                                        Statement
                                                    </Button>
                                                </Link>
                                                <Button
                                                    size="sm"
                                                    variant="outline"
                                                    onClick={() => handleOpenDialog(user)}
                                                    className="border-gray-600 text-gray-400 hover:text-indigo-400 hover:border-indigo-400"
                                                >
                                                    <Wallet className="w-4 h-4 mr-1" />
                                                    Adjust Balance
                                                </Button>
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>

                    {/* Mobile Cards */}
                    <div className="md:hidden space-y-3">
                        {filteredUsers.map((user) => (
                            <div key={user.id} className="bg-gray-800 border border-gray-600 rounded-lg p-4 space-y-3">
                                <div className="flex items-start justify-between">
                                    <div>
                                        <p className="font-semibold text-gray-100">{user.name}</p>
                                        <p className="text-sm text-gray-400">{user.email}</p>
                                        <p className="text-xs text-gray-500 mt-1">{user.phone}</p>
                                    </div>
                                    <div className="flex flex-col items-end gap-1">
                                        {getStatusBadge(user.status)}
                                        {getStatusBadge(user.kycStatus)}
                                    </div>
                                </div>

                                <div className="grid grid-cols-2 gap-3 py-2 border-t border-gray-700">
                                    <div>
                                        <p className="text-xs text-gray-500">Balance</p>
                                        <p className="text-sm font-medium text-gray-100">₹{user.balance.toLocaleString('en-IN')}</p>
                                    </div>
                                    <div>
                                        <p className="text-xs text-gray-500">Joined</p>
                                        <p className="text-sm font-medium text-gray-300">
                                            {new Date(user.joinedAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}
                                        </p>
                                    </div>
                                </div>

                                <div className="flex gap-2">
                                    <Link href={`/admin/users/${user.id}/statement`} className="flex-1">
                                        <Button
                                            size="sm"
                                            variant="outline"
                                            className="w-full border-gray-600 text-gray-400 hover:text-indigo-400 hover:border-indigo-400"
                                        >
                                            <FileText className="w-4 h-4 mr-2" />
                                            Statement
                                        </Button>
                                    </Link>
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() => handleOpenDialog(user)}
                                        className="flex-1 border-gray-600 text-gray-400 hover:text-indigo-400 hover:border-indigo-400"
                                    >
                                        <Wallet className="w-4 h-4 mr-2" />
                                        Adjust Balance
                                    </Button>
                                </div>
                            </div>
                        ))}
                    </div>
                </>
            )}

            {/* Adjust Balance Dialog */}
            <Dialog open={showDialog} onOpenChange={setShowDialog}>
                <DialogContent className="bg-gray-800 border-gray-600 text-gray-100">
                    <DialogHeader>
                        <DialogTitle className="text-gray-100">Adjust User Balance</DialogTitle>
                        <DialogDescription asChild className="text-gray-400">
                            <div>
                                {selectedUser && (
                                    <div className="mt-2 space-y-2">
                                        <span className="block"><strong>User:</strong> {selectedUser.name}</span>
                                        <span className="block"><strong>Current Balance:</strong> ₹{selectedUser.balance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                                    </div>
                                )}
                            </div>
                        </DialogDescription>
                    </DialogHeader>

                    <div className="space-y-4 py-4">
                        <div>
                            <label className="block text-sm font-medium text-gray-400 mb-2">
                                Adjustment Type
                            </label>
                            <Select value={adjustmentType} onValueChange={(value: 'credit' | 'debit') => setAdjustmentType(value)}>
                                <SelectTrigger className="bg-gray-900 border-gray-600 text-gray-100">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent className="bg-gray-900 border-gray-600">
                                    <SelectItem value="credit">Credit (Add funds)</SelectItem>
                                    <SelectItem value="debit">Debit (Deduct funds)</SelectItem>
                                </SelectContent>
                            </Select>
                        </div>

                        <div>
                            <label className="block text-sm font-medium text-gray-400 mb-2">
                                Amount
                            </label>
                            <Input
                                type="number"
                                value={adjustmentAmount}
                                onChange={(e) => setAdjustmentAmount(e.target.value)}
                                className="bg-gray-900 border-gray-600 text-gray-100"
                                placeholder="Enter amount"
                                step="0.01"
                            />
                            {selectedUser && adjustmentAmount && (
                                <p className="text-xs text-gray-500 mt-1">
                                    New balance: ₹
                                    {(adjustmentType === 'credit'
                                        ? selectedUser.balance + parseFloat(adjustmentAmount)
                                        : selectedUser.balance - parseFloat(adjustmentAmount)
                                    ).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                </p>
                            )}
                        </div>

                        <div>
                            <label className="block text-sm font-medium text-gray-400 mb-2">
                                Admin Notes (Required)
                            </label>
                            <Textarea
                                value={adminNotes}
                                onChange={(e) => setAdminNotes(e.target.value)}
                                className="bg-gray-900 border-gray-600 text-gray-100"
                                placeholder="Reason for adjustment..."
                                rows={3}
                            />
                        </div>
                    </div>

                    <DialogFooter>
                        <Button
                            variant="outline"
                            onClick={() => setShowDialog(false)}
                            className="border-gray-600 text-gray-400"
                            disabled={adjusting}
                        >
                            Cancel
                        </Button>
                        <Button
                            onClick={handleAdjustBalance}
                            disabled={!adjustmentAmount || !adminNotes.trim() || adjusting}
                            className={adjustmentType === 'credit' ? 'bg-teal-400 text-gray-900 hover:bg-teal-500' : 'bg-red-500 text-white hover:bg-red-600'}
                        >
                            {adjusting ? 'Processing...' : `Confirm ${adjustmentType === 'credit' ? 'Credit' : 'Debit'}`}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Create User Dialog */}
            <Dialog open={showCreateDialog} onOpenChange={setShowCreateDialog}>
                <DialogContent className="bg-gray-800 border-gray-600 text-gray-100 max-w-md">
                    <DialogHeader>
                        <DialogTitle className="text-gray-100 flex items-center gap-2">
                            <UserPlus className="w-5 h-5 text-indigo-400" />
                            Create New User
                        </DialogTitle>
                        <DialogDescription className="text-gray-400">
                            Create a new user account with login credentials
                        </DialogDescription>
                    </DialogHeader>

                    <div className="space-y-4 py-4">
                        <div>
                            <Label className="text-gray-400">Full Name *</Label>
                            <Input
                                value={createUserData.full_name}
                                onChange={(e) => setCreateUserData({ ...createUserData, full_name: e.target.value })}
                                className="bg-gray-900 border-gray-600 text-gray-100 mt-1"
                                placeholder="John Doe"
                            />
                        </div>

                        <div>
                            <Label className="text-gray-400">Email *</Label>
                            <Input
                                type="email"
                                value={createUserData.email}
                                onChange={(e) => setCreateUserData({ ...createUserData, email: e.target.value })}
                                className="bg-gray-900 border-gray-600 text-gray-100 mt-1"
                                placeholder="user@example.com"
                            />
                        </div>

                        <div>
                            <Label className="text-gray-400">Password *</Label>
                            <Input
                                type="password"
                                value={createUserData.password}
                                onChange={(e) => setCreateUserData({ ...createUserData, password: e.target.value })}
                                className="bg-gray-900 border-gray-600 text-gray-100 mt-1"
                                placeholder="Min 8 characters"
                            />
                        </div>

                        <div>
                            <Label className="text-gray-400">Phone Number</Label>
                            <Input
                                type="tel"
                                value={createUserData.phone_number}
                                onChange={(e) => setCreateUserData({ ...createUserData, phone_number: e.target.value })}
                                className="bg-gray-900 border-gray-600 text-gray-100 mt-1"
                                placeholder="+91 98765 43210"
                            />
                        </div>

                        <div>
                            <Label className="text-gray-400">Role *</Label>
                            <Select
                                value={createUserData.role}
                                onValueChange={(value: 'user' | 'admin') => setCreateUserData({ ...createUserData, role: value })}
                            >
                                <SelectTrigger className="bg-gray-900 border-gray-600 text-gray-100 mt-1">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent className="bg-gray-900 border-gray-600">
                                    <SelectItem value="user">User</SelectItem>
                                    <SelectItem value="admin">Admin</SelectItem>
                                </SelectContent>
                            </Select>
                        </div>

                        <div>
                            <Label className="text-gray-400">Initial Balance (₹)</Label>
                            <Input
                                type="number"
                                value={createUserData.initial_balance}
                                onChange={(e) => setCreateUserData({ ...createUserData, initial_balance: e.target.value })}
                                className="bg-gray-900 border-gray-600 text-gray-100 mt-1"
                                placeholder="0.00"
                                step="0.01"
                            />
                        </div>
                    </div>

                    <DialogFooter>
                        <Button
                            variant="outline"
                            onClick={() => {
                                setShowCreateDialog(false);
                                setCreateUserData({
                                    email: '',
                                    password: '',
                                    full_name: '',
                                    phone_number: '',
                                    role: 'user',
                                    initial_balance: '0'
                                });
                            }}
                            className="border-gray-600 text-gray-400"
                            disabled={creating}
                        >
                            Cancel
                        </Button>
                        <Button
                            onClick={handleCreateUser}
                            disabled={!createUserData.email || !createUserData.password || !createUserData.full_name || createUserData.password.length < 8 || creating}
                            className="bg-indigo-500 text-white hover:bg-indigo-600"
                        >
                            {creating ? 'Creating...' : 'Create User'}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
};

export default UsersManagementPage;
