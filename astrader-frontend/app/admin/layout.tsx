import Link from "next/link";
import { ArrowLeft, Shield } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import { AdminNavigation } from "@/components/admin/AdminNavigation";

const AdminLayout = async ({ children }: { children: React.ReactNode }) => {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) redirect('/sign-in');

    const { data: userProfile } = await supabase
        .from('user_profiles')
        .select('role, full_name')
        .eq('id', user.id)
        .single();

    if (!userProfile || userProfile.role !== 'admin') {
        redirect('/');
    }

    const adminName = userProfile.full_name || 'Admin';

    return (
        <div className="min-h-screen bg-[#111113]">
            {/* Header */}
            <header className="bg-[#18181b] border-b border-[#27272a] sticky top-0 z-40">
                <div className="px-4 md:px-6 h-14 flex items-center justify-between relative">
                    {/* Left - Return to User */}
                    <Link
                        href="/"
                        className="flex items-center gap-1.5 text-zinc-400 hover:text-white transition-colors group z-10"
                    >
                        <ArrowLeft className="w-4 h-4 group-hover:-translate-x-0.5 transition-transform" />
                        <span className="text-xs sm:text-sm">Exit Admin</span>
                    </Link>

                    {/* Center - Admin Panel Logo */}
                    <div className="absolute left-1/2 -translate-x-1/2 flex items-center gap-2">
                        <div className="w-8 h-8 rounded-lg bg-indigo-500/20 flex items-center justify-center border border-indigo-500/30">
                            <Shield className="w-4 h-4 text-indigo-400" />
                        </div>
                        <span className="text-sm font-semibold text-white">Admin Panel</span>
                    </div>

                    {/* Right - Admin Info */}
                    <div className="flex items-center gap-3 z-10">
                        <div className="text-right hidden md:block">
                            <p className="text-sm font-medium text-zinc-200">{adminName}</p>
                            <p className="text-xs text-indigo-400">Administrator</p>
                        </div>
                        <div className="w-9 h-9 rounded-full bg-indigo-500/20 flex items-center justify-center text-indigo-400 text-sm font-semibold border border-indigo-500/30">
                            {adminName.charAt(0).toUpperCase()}
                        </div>
                    </div>
                </div>
            </header>

            <div className="flex">
                <AdminNavigation />
                <main className="flex-1 p-4 md:p-6 overflow-auto min-h-[calc(100vh-56px)]">
                    {children}
                </main>
            </div>
        </div>
    );
};

export default AdminLayout;
