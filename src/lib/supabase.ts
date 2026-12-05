import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://eaarkcwczgrateaeooyj.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_nGi0PzStA2UfukzzDf4r2w_rGPg7JlX';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
  },
});
