import { createClient } from "@supabase/supabase-js";
import { clearPasswordRecovery } from "./passwordRecovery";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

if (!supabaseUrl) {
  throw new Error("Missing env var: NEXT_PUBLIC_SUPABASE_URL");
}

if (!supabaseAnonKey) {
  throw new Error("Missing env var: NEXT_PUBLIC_SUPABASE_ANON_KEY");
}

export const APP_ENV =
  process.env.NEXT_PUBLIC_APP_ENV === "preview" ? "preview" : "production";

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    // The reset page verifies and consumes its own link. Automatic consumption
    // can otherwise clear the URL before the form's effect runs.
    detectSessionInUrl: typeof window === "undefined" || window.location.pathname !== "/reset-password",
  },
});

if (typeof window !== "undefined") {
  supabase.auth.onAuthStateChange(event => {
    if (event === "SIGNED_OUT") clearPasswordRecovery();
  });
}
