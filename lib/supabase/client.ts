import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import { boundedFetch } from "@/lib/connectivity";

// Only restores the local UI. Server access still requires Supabase auth and RLS.
// Reuse the SDK's session, not a second user cache that could survive sign-out.
export function getLocallyStoredUser(): User | null {
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    if (!url || typeof window === "undefined") return null;
    const key = `sb-${new URL(url).hostname.split(".")[0]}-auth-token`;
    const session = JSON.parse(window.localStorage.getItem(key) || "null");
    return typeof session?.user?.id === "string" && session?.access_token
      ? session.user as User : null;
  } catch {
    return null;
  }
}

let client: SupabaseClient | undefined;

export function getSupabaseBrowserClient(): SupabaseClient {
  if (client) return client;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (!url || !publishableKey) {
    throw new Error("Configurazione Supabase mancante.");
  }

  // L'app viene pubblicata come PWA statica su GitHub Pages: localStorage mantiene
  // la sessione dell'utente e la invia anche alle richieste protette da RLS.
  client = createClient(url, publishableKey, {
    global: { fetch: boundedFetch },
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
  return client;
}
