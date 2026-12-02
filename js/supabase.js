import { createClient } from '@supabase/supabase-js';

const environment = import.meta.env ?? {};
const projectUrl = environment.VITE_SUPABASE_URL?.trim() ?? '';
const publishableKey = environment.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() ?? '';

export const isSupabaseConfigured = Boolean(projectUrl && publishableKey);
export const hasPartialSupabaseConfiguration = Boolean(projectUrl) !== Boolean(publishableKey);
export const supabaseConfigurationError = hasPartialSupabaseConfiguration
  ? 'Add both VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to .env.local, or leave both blank to use preview data.'
  : '';

export const supabase = isSupabaseConfigured
  ? createClient(projectUrl, publishableKey, {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
      },
    })
  : null;
