"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { supabase } from "../../../lib/supabase";

type Coach = { id: string; coach_name: string; team_name: string; coach_id: number };

async function request(id?: string) {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new Error("Sign in as an admin.");
  const response = await fetch("/api/admin/coach-reset", {
    method: id ? "POST" : "GET", cache: "no-store",
    headers: { Authorization: "Bearer " + data.session.access_token, "Content-Type": "application/json" },
    body: id ? JSON.stringify({ id }) : undefined,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

export default function CoachReset() {
  const [coaches, setCoaches] = useState<Coach[]>([]);
  const [id, select] = useState("");
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    void request().then(data => setCoaches(data.coaches)).catch(e => setError(e.message));
  }, []);
  useEffect(() => {
    if (!code) return;
    const timer = setTimeout(() => setCode(""), 60000);
    return () => clearTimeout(timer);
  }, [code]);
  async function issue() {
    setBusy(true); setError(""); setCode("");
    try { setCode((await request(id)).code); }
    catch (e) { setError(e instanceof Error ? e.message : "Please try again."); }
    finally { setBusy(false); }
  }
  return <main className="mx-auto max-w-md space-y-5 px-5 py-10 text-white">
    <h1 className="text-3xl font-bold">Reset a coach’s password</h1>
    <p>Confirm who you’re speaking to, then give them the code privately. No email is sent.</p>
    <label className="block">Coach
      <select disabled={busy} className="mt-2 w-full rounded-xl bg-neutral-800 p-3" value={id}
        onChange={e => { select(e.target.value); setCode(""); setError(""); }}>
        <option value="">Choose a coach</option>
        {coaches.map(c => <option key={c.id} value={c.id}>{c.coach_name || "Coach " + c.coach_id} · {c.team_name}</option>)}
      </select>
    </label>
    {error && <p role="alert">{error}</p>}
    {code ? <section className="space-y-4 rounded-xl border border-white/20 p-4">
      <p role="status" className="text-center font-mono text-3xl tracking-widest">{code}</p>
      <p>Ask the coach to select “Use a reset code” on the login page and enter their email and this code. The code is hidden here after one minute.</p>
      <button onClick={() => setCode("")} className="text-sky-200">Hide code</button>
    </section> : <button disabled={!id || busy} onClick={issue} className="w-full rounded-xl bg-white p-3 font-bold text-black disabled:opacity-50">
      {busy ? "Creating code…" : "Create one-time code"}
    </button>}
    <Link className="block text-sky-200" href="/dashboard">Back to dashboard</Link>
  </main>;
}
