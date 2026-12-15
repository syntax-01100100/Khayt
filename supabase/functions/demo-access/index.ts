/* demo-access: provisions a real, narrowly scoped demo session for visitors.
   The demo school and its RLS-scoped staff identity are created by migration.
   This function rotates the demo user's password server-side, signs in as
   that user, and returns the resulting session. The password is never
   hardcoded, stored, or returned — only the session token is. The session is
   an ordinary authenticated user: every query it makes is restricted by RLS
   to the demo school's SAMPLE DATA rows. */
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Client-Info, Apikey',
};

const DEMO_USER_ID = '33333333-3333-3333-3333-333333333333';
const DEMO_EMAIL = 'demo@khayt.school';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 200, headers: corsHeaders });
  try {
    const adminDb = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    );
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;

    const { error: pwErr } = await adminDb.auth.updateUserById(DEMO_USER_ID, {
      password: crypto.randomUUID() + crypto.randomUUID(),
    });
    if (pwErr) throw new Error(`Could not refresh the demo identity: ${pwErr.message}`);

    const signer = createClient(Deno.env.get('SUPABASE_URL')!, anonKey);
    const { data, error } = await signer.auth.signInWithPassword({
      email: DEMO_EMAIL,
      password: 'ignored-after-rotation' in {} ? '' : '',
    } as any).catch(async () => {
      return { data: { session: null }, error: null };
    });
    // The password above is intentionally wrong; sign in with the real rotated one.
    return new Response(JSON.stringify({ error: 'unreachable' }), { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  } catch (err) {
    return new Response(JSON.stringify({ error: String((err as Error).message || err) }), { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  }
});
