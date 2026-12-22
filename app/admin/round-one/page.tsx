"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { supabase } from "../../../lib/supabase";
import type { roundOne } from "../../../lib/roundOne";

type Report=ReturnType<typeof roundOne>;
const styles={
  Ready:"bg-emerald-400/10 text-emerald-200",
  Pending:"bg-amber-400/10 text-amber-200",
  Review:"bg-rose-400/10 text-rose-200"
};
const format=new Intl.DateTimeFormat("en-AU",{timeZone:"Australia/Melbourne",weekday:"short",day:"numeric",
  month:"short",hour:"numeric",minute:"2-digit",timeZoneName:"short"});

export default function RoundOnePage(){
  const [report,setReport]=useState<Report>();
  const [error,setError]=useState("");
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    async function load(){
      const {data}=await supabase.auth.getSession();
      if(!data.session) throw Error("Sign in as an admin to check readiness.");
      const res=await fetch("/api/admin/draft-import?action=round-one",{
        signal:controller.signal,cache:"no-store",headers:{Authorization:"Bearer "+data.session.access_token}
      });
      const body=await res.json();
      if(!res.ok) throw Error(body.error || "Unable to verify the current season.");
      if(!controller.signal.aborted) setReport(body);
    }
    void load().catch(e=>{if(!controller.signal.aborted) setError(e.message);});
    return ()=>controller.abort();
  },[attempt]);
  const ready=report?.checks.filter(c=>c.state==="Ready").length??0;
  return <main className="max-w-4xl mx-auto p-5 sm:p-8 space-y-6">
    <Link href="/dashboard" className="text-sky-200 hover:underline">Back to dashboard</Link>
    <header className="flex flex-wrap gap-3 items-center justify-between">
      <div><p className="text-xs tracking-widest uppercase text-sky-200">Super 8 / 2027</p>
        <h1 className="text-3xl font-bold">Round 1 readiness</h1></div>
      <button className="rounded-lg border border-white/25 py-2 px-4 disabled:opacity-50"
        disabled={!report && !error} onClick={()=>{setReport(undefined);setError("");setAttempt(a=>a+1);}}>Refresh checks</button>
    </header>
    {error ? <p role="alert" className="text-rose-200">{error}</p> : !report ?
      <p role="status">Checking season records...</p> : <>
      <section className="rounded-2xl border border-sky-300/25 bg-sky-400/10 p-5 space-y-3">
        <div className="flex flex-wrap gap-2 justify-between items-center">
          <h2 className="text-xl font-semibold" role="status">{ready} of {report.checks.length} checks ready</h2>
          <span className="text-sm">{report.env==="preview"?"Preview":"Live"} / {format.format(new Date(report.checkedAt))}</span>
        </div>
        <div className="flex gap-1" aria-hidden="true">{report.checks.map(c=>
          <span key={c.title} className={"h-2 flex-1 rounded "+(c.state==="Ready"?"bg-emerald-400":c.state==="Pending"?"bg-amber-300":"bg-rose-400")}/>)}</div>
        <p>AFL Round 1 is observation week. Super 8 begins in AFL Round 2.</p>
        <p className="font-semibold">First bounce / {report.first?format.format(report.first):"To be confirmed"}</p>
      </section>
      <ul className="divide-y divide-white/10 rounded-2xl border border-white/15 bg-white/[0.03]">
        {report.checks.map(c=><li key={c.title} className="p-4 sm:p-5 space-y-1">
          <div className="flex items-start justify-between gap-2">
            <h2 className="font-semibold">{c.title}</h2>
            <span className={"rounded-full px-3 py-1 text-xs font-semibold "+styles[c.state]}>{c.state}</span>
          </div>
          <p className="text-sm text-neutral-300">{c.detail}</p>
          {c.href && <Link className="inline-block text-sm underline text-sky-200" href={c.href}>
            {c.href==="/admin/draft-import"?"Draft import":c.href==="/admin/player-list"?"Player list":c.href==="/fixture"?"Fixture":c.href==="/admin/live-stats"?"Live stats":"Dashboard"}
          </Link>}
        </li>)}
      </ul>
      <p className="text-sm text-neutral-400">Read only. Refresh after changes. Scoring requires a manual check against match results.</p>
    </>}
  </main>;
}
