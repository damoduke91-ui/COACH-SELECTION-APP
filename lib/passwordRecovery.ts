import type { SupabaseClient } from "@supabase/supabase-js";
import { RECOVERY_STORAGE_KEY, recoveryMarkerMatches } from "./passwords.ts";

type RecoveryAuth = Pick<SupabaseClient["auth"], "setSession" | "getUser">;
let inFlight: Promise<string> | null = null;
let memoryMarker: string | null = null;

export function clearPasswordRecovery() {
  memoryMarker = null;
  try { window.sessionStorage.removeItem(RECOVERY_STORAGE_KEY); } catch { /* Storage may be disabled. */ }
}

// The reset route owns URL consumption. Share the in-flight attempt so React
// Strict Mode cannot consume the same recovery credentials twice.
export function preparePasswordRecovery(auth: RecoveryAuth): Promise<string> {
  if (inFlight) return inFlight;
  inFlight = prepare(auth).finally(() => { inFlight = null; });
  return inFlight;
}

async function prepare(auth: RecoveryAuth): Promise<string> {
  const url = new URL(window.location.href);
  const hash = new URLSearchParams(url.hash.slice(1));
  const callback = hash.has("access_token") || hash.has("refresh_token") || hash.has("type")
    || hash.has("error") || hash.has("error_code") || url.searchParams.has("error") || url.searchParams.has("code");
  if (callback) {
    clearPasswordRecovery();
    window.history.replaceState({}, document.title, url.pathname);
    const accessToken = hash.get("access_token");
    const refreshToken = hash.get("refresh_token");
    if (hash.has("error") || hash.has("error_code") || url.searchParams.has("error")
      || hash.get("type") !== "recovery" || !accessToken || !refreshToken) throw new Error("Invalid recovery link");
    const established = await auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
    if (established.error || !established.data.session) throw new Error("Invalid recovery session");
  }
  const { data, error } = await auth.getUser();
  if (error || !data.user) { clearPasswordRecovery(); throw new Error("Recovery session expired"); }
  if (callback) {
    memoryMarker = JSON.stringify({ userId: data.user.id, createdAt: Date.now() });
    try { window.sessionStorage.setItem(RECOVERY_STORAGE_KEY, memoryMarker); } catch { /* In-memory fallback. */ }
  }
  let stored = memoryMarker;
  try { stored = window.sessionStorage.getItem(RECOVERY_STORAGE_KEY) ?? stored; } catch { /* In-memory fallback. */ }
  if (!recoveryMarkerMatches(stored, data.user.id)) {
    clearPasswordRecovery(); throw new Error("Open a new recovery link");
  }
  return data.user.id;
}
