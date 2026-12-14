"use client";

import Link from "next/link";
import { useState } from "react";
import { supabase } from "../../lib/supabase";
import { RECOVERY_STORAGE_KEY } from "../../lib/passwords";

export default function ResetCode() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    setBusy(true); setError("");
    try {
      const { data, error } = await supabase.auth.verifyOtp({
        email: String(fields.get("email")).trim(), token: String(fields.get("code")).trim(), type: "recovery",
      });
      if (error || !data.session) {
        setError(error?.status === 429 ? "Please wait before trying again." : "Check your email address and code, or ask your admin for a fresh code.");
        return;
      }
      sessionStorage.setItem(RECOVERY_STORAGE_KEY, JSON.stringify({ userId: data.session.user.id, createdAt: Date.now() }));
      window.location.replace("/reset-password");
    } catch { setError("Unable to complete the reset. Check your connection and try again."); }
    finally { setBusy(false); }
  }
  return <main className="mx-auto max-w-md space-y-5 px-5 py-10 text-white">
    <h1 className="text-3xl font-bold">Use a reset code</h1>
    <p>Enter your login email and the one-time code your admin gave you.</p>
    <form className="space-y-4" onSubmit={submit}>
      <label className="block">Email<input required type="email" name="email" autoComplete="email" className="mt-2 block w-full rounded-xl bg-neutral-800 p-3" /></label>
      <label className="block">Reset code<input required name="code" inputMode="numeric" autoComplete="one-time-code" className="mt-2 block w-full rounded-xl bg-neutral-800 p-3" /></label>
      {error && <p role="alert" className="text-red-200">{error}</p>}
      <button disabled={busy} className="w-full rounded-xl bg-white p-3 font-bold text-black">{busy ? "Checking…" : "Continue"}</button>
    </form>
    <Link className="block text-sky-200" href="/forgot-password">Request an email instead</Link>
    <Link className="block text-sky-200" href="/login">Back to login</Link>
  </main>;
}
