"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { supabase } from "../../lib/supabase";
import { passwordError } from "../../lib/passwords";
import { clearPasswordRecovery, preparePasswordRecovery } from "../../lib/passwordRecovery";
import PasswordForm from "../PasswordForm";

export default function ResetPasswordPage() {
  const [status, setStatus] = useState<"checking" | "ready" | "invalid" | "saving" | "signout-pending" | "success">("checking");
  const [message, setMessage] = useState("Checking your password reset link...");
  const recoveryUser = useRef<string | null>(null);
  const busy = useRef(false);
  useEffect(() => {
    let mounted = true;
    void preparePasswordRecovery(supabase.auth).then(userId => {
      if (!mounted) return;
      recoveryUser.current = userId;
      setStatus("ready"); setMessage("Enter your new password below.");
    }).catch(() => {
      if (!mounted) return;
      setStatus("invalid"); setMessage("This reset link is invalid or has expired. Request a new email and open the newest link.");
    });
    return () => { mounted = false; };
  }, []);

  async function finishSignOut() {
    try {
      const { error } = await supabase.auth.signOut({ scope: "local" });
      if (error) throw error;
      setStatus("success"); setMessage("Your password has been reset. Sign in with your new password.");
    } catch {
      setStatus("signout-pending");
      setMessage("Your password was saved, but we couldn't finish signing out. Check your connection and try again below.");
    }
  }
  async function save(password: string) {
    if (busy.current || status !== "ready") return;
    busy.current = true; setStatus("saving"); setMessage("Saving your new password...");
    try {
      const userId = await preparePasswordRecovery(supabase.auth);
      if (userId !== recoveryUser.current) throw new Error("Recovery account changed");
      const { error } = await supabase.auth.updateUser({ password });
      if (error) { setStatus("ready"); setMessage(passwordError(error)); return; }
      clearPasswordRecovery();
      await finishSignOut();
    } catch {
      setStatus("invalid"); setMessage("We couldn't verify your reset session. Request a new password reset email.");
    } finally { busy.current = false; }
  }
  return (
    <main className="min-h-screen bg-neutral-950 px-4 py-8 text-white">
      <div className="mx-auto max-w-md rounded-2xl border border-white/10 bg-white/5 p-6">
        <h1 className="text-3xl font-bold">Reset password</h1>
        <p className="mt-2 text-sm text-white/70">Choose a new password for your coach account.</p>
        <p role={status === "invalid" || status === "signout-pending" || (status === "ready" && message !== "Enter your new password below.") ? "alert" : "status"}
          className="mt-4 rounded-xl border border-white/15 p-3 text-sm text-white/85">{message}</p>
        {(status === "ready" || status === "saving") && <PasswordForm saving={status === "saving"} onSave={save} />}
        {status === "signout-pending" && <button className="mt-6 w-full rounded-xl bg-white px-4 py-3 font-semibold text-black"
          onClick={() => void finishSignOut()}>Finish signing out</button>}
        <div className="mt-6 flex flex-wrap justify-between gap-4 text-sm font-semibold text-sky-200">
          {status === "invalid" && <Link href="/forgot-password">Request a new reset email</Link>}
          {status !== "signout-pending" && <Link href="/login">{status === "success" ? "Sign in with new password" : "Back to login"}</Link>}
        </div>
      </div>
    </main>
  );
}
