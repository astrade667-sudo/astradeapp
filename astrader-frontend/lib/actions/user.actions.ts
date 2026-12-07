'use server';

import { createClient } from '@/lib/supabase/server';

export const getAllUsersForNewsEmail = async () => {
    try {
        const supabase = await createClient();

        // Get all users from Supabase auth
        const { data: { users }, error } = await supabase.auth.admin.listUsers();

        if (error) {
            console.error('Error fetching users:', error);
            return [];
        }

        return users
            .filter((user) => user.email && user.user_metadata?.name)
            .map((user) => ({
                id: user.id,
                email: user.email!,
                name: user.user_metadata?.name || 'User'
            }));
    } catch (e) {
        console.error('Error fetching users for news email:', e);
        return [];
    }
}
