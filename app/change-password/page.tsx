"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { supabase } from "../../lib/supabase";
import { passwordError } from "../../lib/passwords";
import PasswordForm from "../PasswordForm";

export default function ChangePasswordPage() {
  const [status, setStatus] = useState<"checking" | "ready" | "saving" | "success" | "signed-out">("checking");
  const [message, setMessage] = useState("");
  const busy = useRef(false);
  const accountId = useRef<string | null>(null);
  useEffect(() => {
    let mounted = true;
    void supabase.auth.getUser().then(({ data, error }) => {
      if (mounted) {
        accountId.current = data.user?.id ?? null;
        setStatus(error || !data.user?.email ? "signed-out" : "ready");
      }
    }).catch(() => { if (mounted) setStatus("signed-out"); });
    const { data: { subscription } } = supabase.auth.onAuthStateChange(event => {
      if (mounted && event === "SIGNED_OUT") setStatus("signed-out");
    });
    return () => { mounted = false; subscription.unsubscribe(); };
  }, []);

  async function save(password: string) {
    if (busy.current || status !== "ready") return;
    busy.current = true;
    setStatus("saving"); setMessage("");
    try {
      const { data: { user }, error } = await supabase.auth.getUser();
      if (error || !user?.email || user.id !== accountId.current) { setStatus("signed-out"); return; }
      const updated = await supabase.auth.updateUser({ password });
      if (updated.error) { setMessage(passwordError(updated.error)); setStatus("ready"); return; }
      setStatus("success"); setMessage("Your password has been changed. Use your new password next time you sign in.");
    } catch {
      setMessage("We couldn't connect. Check your connection and try again."); setStatus("ready");
    } finally { busy.current = false; }
  }

  return (
    <main className="min-h-screen bg-neutral-950 px-4 py-8 text-white">
      <div className="mx-auto max-w-md rounded-2xl border border-white/10 bg-white/5 p-6">
        <h1 className="text-3xl font-bold">Change password</h1>
        <p className="mt-2 text-sm text-white/70">Enter your new password twice to save it immediately.</p>
        {status === "checking" && <p role="status" className="mt-4">Checking your session...</p>}
        {status === "signed-out" && <p role="alert" className="mt-4">Please <Link href="/login" className="text-sky-200 underline">sign in</Link> to change your password.</p>}
        {message && <p role={status === "success" ? "status" : "alert"} className={`mt-4 rounded-xl border p-3 text-sm ${status === "success" ? "border-emerald-400/30 text-emerald-200" : "border-red-400/30 text-red-200"}`}>{message}</p>}
        {(status === "ready" || status === "saving") && <PasswordForm saving={status === "saving"} onSave={save} />}
        <div className="mt-6 flex flex-wrap justify-between gap-4 text-sm font-semibold text-sky-200">

          <Link href="/dashboard">Back to dashboard</Link>
        </div>
      </div>
    </main>
  );
}
