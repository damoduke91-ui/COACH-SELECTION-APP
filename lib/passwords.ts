export function passwordValidation(password: string, confirmation: string): string | null {
  if (password.length < 8) return "Use at least 8 characters for your new password.";
  if (!password.trim()) return "Your password cannot contain only spaces.";
  if (password !== confirmation) return "The new passwords do not match.";
  return null;
}

export function passwordError(error: { code?: string; status?: number } | null): string {
  if (error?.code === "same_password") return "Choose a password different from your current password.";
  if (error?.code === "weak_password") return "Choose a stronger password with a mix of letters, numbers and symbols.";
  if (error?.status === 429 || error?.code === "over_email_send_rate_limit" || error?.code === "over_request_rate_limit") {
    return "Too many attempts. Please wait a minute and try again.";
  }
  if (["session_not_found", "refresh_token_not_found", "refresh_token_already_used", "reauthentication_needed"].includes(error?.code ?? "")) {
    return "Your session has expired. Sign in again or request a new password reset link.";
  }
  return "We couldn't update your password. Please try again.";
}

export const RECOVERY_STORAGE_KEY = "coach-password-recovery";
export const RECOVERY_MAX_AGE = 30 * 60 * 1000;

export function recoveryMarkerMatches(value: string | null, userId: string, now = Date.now()): boolean {
  try {
    const marker = JSON.parse(value ?? "null");
    return marker?.userId === userId && Number.isFinite(marker.createdAt)
      && now >= marker.createdAt && now - marker.createdAt < RECOVERY_MAX_AGE;
  } catch { return false; }
}
