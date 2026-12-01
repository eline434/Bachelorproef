/* ---------- SUPABASE: copy this file to supabase.local.js and fill in ----------
   supabase.local.js is in .gitignore, so your key stays out of the repository.
   url     = Project URL (Supabase dashboard → Project Settings → Data API), without /rest/v1
   anonKey = the public key: "sb_publishable_…" (or the legacy "anon" key), from Project Settings → API Keys.
             Never the "sb_secret_…" / service_role key: the app refuses it.
   If supabase.local.js is missing, the app runs as before and saves nothing. */
const SUPABASE = {
    url: 'https://YOUR-PROJECT.supabase.co',
    anonKey: 'YOUR-ANON-KEY',
};
