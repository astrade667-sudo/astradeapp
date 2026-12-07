import Header from "@/components/Header";
import MobileBottomNav from "@/components/MobileBottomNav";
import TCGuard from "@/components/TCGuard";
import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";

const Layout = async ({ children }: { children : React.ReactNode }) => {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    // Protect routes - redirect to sign-in if not authenticated
    if (!user) redirect('/sign-in');

    // Resolve T&C acceptance on the server (Vercel Mumbai → Supabase Mumbai,
    // ~2ms) so TCGuard can gate instantly — no client round-trip or full-screen
    // spinner blocking every page load behind a /users/tc-status request.
    const { data: profile } = await supabase
        .from('user_profiles')
        .select('tc_accepted')
        .eq('id', user.id)
        .single();
    const tcAccepted = profile?.tc_accepted ?? false;

    const userData = {
        id: user.id,
        name: user.user_metadata?.full_name || user.email?.split('@')[0] || 'User',
        email: user.email || '',
    }

    return (
        <TCGuard initialTcAccepted={tcAccepted}>
            <main className="min-h-screen text-gray-400">
                <Header user={userData} />

                <div className="container py-10 pb-24 md:pb-10">
                    {children}
                </div>

                <MobileBottomNav />
            </main>
        </TCGuard>
    )
}
export default Layout
