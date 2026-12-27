import { createClient } from 'npm:@supabase/supabase-js@2.121.0'
import { handle } from './handle.ts'

const secrets = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}')
const admin = createClient(Deno.env.get('SUPABASE_URL')!, secrets.default ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
})

Deno.serve((req) => handle(req, {
  fetch,
  async rpc(name, args) {
    const { data, error } = await admin.rpc(name, args)
    if (error) throw new Error(`${name}: ${error.message}`)
    return data
  },
  async userOf(jwt) {
    if (!jwt) return null
    const { data } = await admin.auth.getUser(jwt)
    return data.user?.id ?? null
  },
}))
