'use server';

import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";

const getAuthErrorMessage = (error: unknown, fallback: string) => {
    if (error instanceof Error && /fetch failed|failed to fetch/i.test(error.message)) {
        const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
        if (!supabaseUrl) {
            return 'Supabase Auth is not configured. Set NEXT_PUBLIC_SUPABASE_URL and the Supabase anon key.';
        }

        let host = 'configured Supabase URL';
        try {
            host = new URL(supabaseUrl).host;
        } catch {
            return 'NEXT_PUBLIC_SUPABASE_URL is invalid. Set it to your Supabase project URL.';
        }

        return `Cannot reach Supabase Auth at ${host}. Verify the project URL and that Supabase is running.`;
    }

    return error instanceof Error ? error.message : fallback;
};

export const signUpWithEmail = async ({ email, password, fullName, phoneNumber, country, investmentGoals, riskTolerance, preferredIndustry }: SignUpFormData) => {
    try {
        const supabase = await createClient();

        // Sign up the user
        const { data, error } = await supabase.auth.signUp({
            email,
            password,
            options: {
                data: {
                    full_name: fullName,
                    phone_number: phoneNumber.trim(),
                    country,
                    investment_goals: investmentGoals,
                    risk_tolerance: riskTolerance,
                    preferred_industry: preferredIndustry,
                },
            },
        });

        if (error) {
            console.error('Sign up failed:', error);
            return { success: false, error: error.message };
        }

        return { success: true, data };
    } catch (e) {
        console.error('Sign up failed:', e);
        const errorMessage = getAuthErrorMessage(e, 'An unexpected error occurred during sign up');
        return { success: false, error: errorMessage };
    }
}

export const signInWithEmail = async ({ email, password }: SignInFormData) => {
    try {
        const supabase = await createClient();

        const { data, error } = await supabase.auth.signInWithPassword({
            email,
            password,
        });

        if (error) {
            console.error('Sign in failed:', error);
            return { success: false, error: error.message };
        }

        const { data: profile, error: profileError } = await supabase
            .from('user_profiles')
            .select('role')
            .eq('id', data.user.id)
            .single();

        if (profileError || !profile) {
            console.error('Failed to load user role after sign in:', profileError);
            return {
                success: false,
                error: 'Signed in, but could not load your account role. Please try again.',
            };
        }

        return { success: true, data, role: profile.role };
    } catch (e) {
        console.error('Sign in failed', e);
        const errorMessage = getAuthErrorMessage(e, 'Sign in failed');
        return { success: false, error: errorMessage };
    }
}

export const signOut = async () => {
    try {
        const supabase = await createClient();
        await supabase.auth.signOut();
        redirect('/sign-in');
    } catch (e) {
        console.error('Sign out failed', e);
        return { success: false, error: 'Sign out failed' };
    }
}

export const getUser = async () => {
    try {
        const supabase = await createClient();
        const { data: { user }, error } = await supabase.auth.getUser();

        if (error) {
            return { success: false, error: error.message };
        }

        return { success: true, data: user };
    } catch (e) {
        console.error('Get user failed', e);
        return { success: false, error: 'Failed to get user' };
    }
}
