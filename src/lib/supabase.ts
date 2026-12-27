import { createClient } from '@supabase/supabase-js'

export const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string
export const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_KEY as string

// Implicit flow: the letter may be opened in another browser than the one that asked for it.
export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { flowType: 'implicit' } })
