/* ---------- SUPABASE: copy this file to supabase.local.js and fill in ----------
   supabase.local.js is in .gitignore, so your key and password stay out of the repository.
   url      = Project URL (Supabase dashboard → Project Settings → Data API), without /rest/v1
   anonKey  = the public key: "sb_publishable_…" (or the legacy "anon" key), from Project Settings → API Keys.
              Never the "sb_secret_…" / service_role key: the app refuses it.
   email    = the user you created under Authentication → Users (only this user may add/delete dots)
   password = that user's password
   If supabase.local.js is missing, the app runs as before and saves nothing. */
const SUPABASE = {
    url: 'https://YOUR-PROJECT.supabase.co',
    anonKey: 'YOUR-PUBLISHABLE-KEY',
    email: 'YOUR-EMAIL',
    password: 'YOUR-PASSWORD',
};
