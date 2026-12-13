import assert from "node:assert/strict";
import test from "node:test";
import { passwordValidation, recoveryMarkerMatches, RECOVERY_MAX_AGE, passwordError } from "../lib/passwords.ts";

test("new passwords preserve spaces and require an exact confirmation", () => {
  assert.equal(passwordValidation("  valid password  ", "  valid password  "), null);
  assert(passwordValidation("  valid password  ", "valid password"));
  assert(passwordValidation("short", "short"));
  assert(passwordValidation("        ", "        "));
});
test("recovery markers are short-lived and bound to the verified account", () => {
  const marker = JSON.stringify({ userId: "coach-a", createdAt: 1000 });
  assert(recoveryMarkerMatches(marker, "coach-a", 1001));
  assert(!recoveryMarkerMatches(marker, "coach-b", 1001));
  assert(!recoveryMarkerMatches(marker, "coach-a", 999));
  assert(!recoveryMarkerMatches(marker, "coach-a", 1000 + RECOVERY_MAX_AGE));
  assert(!recoveryMarkerMatches("broken", "coach-a"));
  assert(!recoveryMarkerMatches(null, "coach-a"));
});
test("password errors give actionable messages without exposing backend details", () => {
  assert.match(passwordError({ code: "same_password" }), /different/);
  assert.match(passwordError({ code: "weak_password" }), /stronger/);
  assert.match(passwordError({ status: 429 }), /wait/);
  assert.match(passwordError({ code: "session_not_found" }), /Sign in again/);
});
