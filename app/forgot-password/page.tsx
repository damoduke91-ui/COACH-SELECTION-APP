"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { supabase } from "../../lib/supabase";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [message, setMessage] = useState("");
  const [cooldown, setCooldown] = useState(0);
  const busy = useRef(false);
  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setTimeout(() => setCooldown(value => Math.max(0, value - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current || cooldown > 0) return;
    if (!email.trim()) { setStatus("error"); setMessage("Enter your email address."); return; }
    busy.current = true; setStatus("sending"); setMessage("");
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (error) {
        setStatus("error");
        const limited = error.status === 429 || error.code === "over_email_send_rate_limit";
        setMessage(limited ? "Please wait a minute before requesting another reset email." : "We couldn't send the reset email. Please try again.");
        if (limited) setCooldown(60);
        return;
      }
      setStatus("sent"); setCooldown(60);
      setMessage("If an account exists for that email address, a reset link has been sent. Check your inbox and spam folder, and open the newest email.");
    } catch {
      setStatus("error"); setMessage("We couldn't connect. Check your connection and try again.");
    } finally { busy.current = false; }
  }
  return (
    <main className="min-h-screen bg-neutral-950 px-4 py-8 text-white">
      <div className="mx-auto max-w-md rounded-2xl border border-white/10 bg-white/5 p-6">
        <h1 className="text-3xl font-bold">Forgot password</h1>
        <p className="mt-2 text-sm text-white/70">Enter the email address you use to sign in. We&apos;ll send you a password reset link.</p>
        <Link className="mt-4 block text-sky-200" href="/reset-code">Use a reset code from your admin</Link>
        <form onSubmit={submit} className="mt-6 space-y-4">
          <div>
            <label htmlFor="email" className="mb-2 block text-sm font-medium text-white/80">Email</label>
            <input id="email" name="email" type="email" required autoComplete="email" value={email}
              onChange={event => { setEmail(event.target.value); if (status !== "sending") { setStatus("idle"); setMessage(""); } }}
              disabled={status === "sending"}
              className="w-full rounded-xl border border-white/20 bg-neutral-900 px-4 py-3 text-white outline-none focus:border-sky-300" />
          </div>
          {message && <p role={status === "error" ? "alert" : "status"}
            className={`rounded-xl border p-3 text-sm ${status === "error" ? "border-red-400/30 text-red-200" : "border-emerald-400/30 text-emerald-200"}`}>{message}</p>}
          <button type="submit" disabled={status === "sending" || cooldown > 0}
            className="w-full rounded-xl bg-white px-4 py-3 font-semibold text-black disabled:opacity-50">
            {status === "sending" ? "Sending..." : cooldown > 0 ? `Send again in ${cooldown}s` : "Send reset email"}
          </button>
        </form>
        <Link href="/login" className="mt-6 block text-center text-sm font-semibold text-sky-200">Back to login</Link>
      </div>
    </main>
  );
}
