"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "../../../lib/supabase";
import { compareSeasons, readSheet, type SavedList } from "../../../lib/playerListImport";

type Settings = {year:number; savedList:SavedList|null; listEnabled:boolean; existing:unknown};
type Preview = ReturnType<typeof readSheet> & {source:string; sheet:string; grid:unknown[][]};

async function request(body?:object) {
  const {data} = await supabase.auth.getSession();
  if (!data.session) throw Error("Sign in as an admin.");
  const response = await fetch("/api/admin/draft-import?action=players", {
    method:body?"POST":"GET", cache:"no-store",
    headers:{Authorization:"Bearer "+data.session.access_token,"Content-Type":"application/json"},
    body:body ? JSON.stringify(body) : undefined,
  });
  const result = await response.json();
  if(!response.ok) throw Error(result.error);
  return result;
}

export default function PlayerList() {
  const [config,setConfig]=useState<Settings>();
  const [preview,setPreview]=useState<Preview>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [confirmation,setConfirmation]=useState("");
  const [search,setSearch]=useState("");
  const [success,setSuccess]=useState(false);
  useEffect(()=>{void request().then(setConfig).catch(e=>setError(e.message));},[]);
  const saved=config?.savedList;
  const players=preview?.players??saved?.players;
  const changes=useMemo(()=>players?compareSeasons(players):{},[players]);
  const filtered=players?.filter(p=>[p.name,p.club,p.pos,String(p.number)].some(v=>v.toLowerCase().includes(search.toLowerCase().trim())));
  const field="rounded-xl bg-black/30 border border-white/20 px-3 py-2 max-w-full";
  const panel="rounded-2xl border border-white/15 bg-neutral-900 p-5 space-y-3";
  async function upload(file:File) {
    setPreview(undefined);setConfirmation("");setError("");setBusy(true);setSearch("");setSuccess(false);
    try {
      if(file.size>5000000) throw Error("Choose an Excel workbook under 5 MB.");
      const x=await import("xlsx");
      const book=x.read(await file.arrayBuffer(),{type:"array"});
      const sheets=book.SheetNames.filter(n=>/^(?:20\d\d\s+)?player list$/i.test(n.trim()));
      if(sheets.length>1) throw Error("Keep only the intended Player List sheet in the workbook.");
      const sheet=sheets[0]??book.SheetNames[0];
      const grid=x.utils.sheet_to_json<unknown[]>(book.Sheets[sheet],{header:1,defval:null});
      if(JSON.stringify(grid).length>2000000) throw Error("Remove unused rows or columns and retry.");
      const result=readSheet(grid,sheet,file.name);
      setPreview({...result,grid,sheet,source:file.name});
    }catch(e){setError(e instanceof Error?e.message:"Unable to read workbook.");}
    finally{setBusy(false);}
  }
  async function save(){
    if(!config?.listEnabled || preview?.year!==2027 || confirmation!=="SAVE 2027") return;
    setBusy(true);setError("");
    try {
      const {source,sheet,grid,year}=preview;
      await request({source,sheet,grid,year,revision:saved?.revision??0,confirm:confirmation});
      setPreview(undefined);setConfirmation("");setSuccess(true);
      setConfig(await request());
    } catch(e){setError(e instanceof Error?e.message:"Reload to check the saved list.");}
    finally{setBusy(false);}
  }
  return <main className="max-w-4xl mx-auto px-4 py-8 space-y-5 text-white">
    <nav className="flex justify-between text-sky-200"><Link href="/dashboard">← Dashboard</Link>
      <Link href="/admin/draft-import">Draft import →</Link></nav>
    <h1 className="text-3xl font-bold">AFL playing list</h1>
    {error && <p role="alert" className="text-amber-200">{error}</p>}
    {!config ? !error && <p>Checking access…</p> : <>
      {success && <p role="status" className="text-emerald-300">Playing list saved. No coach teams changed.</p>}
      <section className={panel}>
        <h2 className="font-bold text-lg">{config.year} · {saved ? saved.players.length+" players saved" : "No playing list saved"}</h2>
        {saved && <p className="text-neutral-300 break-words">{saved.source} · Revision {saved.revision} · {new Date(saved.imported_at).toLocaleDateString("en-AU")}</p>}
        <p>Use the Super 8 Player List sheet or one table with No., Pos, Club and Player. Include the season in the sheet name, title or Year column.</p>
        <label className="block">Preview workbook <input type="file" accept=".xlsx" className={field} disabled={busy}
          onChange={e=>{const file=e.target.files?.[0];if(file)void upload(file);e.target.value="";}}/></label>
        <p className="text-sm text-neutral-300">2026 files are for practice. A saved 2027 list is used to check the draft. Saving does not assign players to coaches.</p>
        {busy && <p role="status">Processing…</p>}
        {preview && <div className="flex flex-wrap justify-between gap-2 text-sky-200">
          <span>{preview.year} preview · {preview.sheet} · {preview.players.length} players</span>
          <button disabled={busy} className="underline" onClick={()=>{setPreview(undefined);setConfirmation("");setSearch("");}}>Discard preview</button>
        </div>}
      </section>
      {players && <>
        <section className={panel}>
          <h2 className="font-bold text-lg">Compared with the 2026 playing list</h2>
          <p className="text-sm text-neutral-300">Players are matched by name because numbers can change. Check missing names for spelling changes, retirements or delistings.</p>
          {Object.entries(changes).map(([title,items])=><details key={title} className="border-t border-white/10 pt-2">
            <summary className="cursor-pointer">{title} · {items.length}</summary>
            <ul className="max-h-60 overflow-auto mt-2 text-sm text-neutral-300">{items.map(item=><li key={item}>{item}</li>)}</ul>
          </details>)}
        </section>
        <section className={panel}>
          <div className="flex flex-wrap justify-between items-center gap-2"><h2 className="text-lg font-bold">{filtered?.length} players</h2>
            <input className={field} aria-label="Search players" placeholder="Name, number, club or position" value={search} onChange={e=>setSearch(e.target.value)}/></div>
          <div className="max-h-72 overflow-auto"><table className="w-full text-left text-sm">
            <thead className="sticky top-0 bg-neutral-900 text-neutral-400"><tr><th>No.</th><th>Player</th><th>Club</th><th>Pos</th></tr></thead>
            <tbody>{filtered?.map(p=><tr key={p.number} className="border-t border-white/10"><td className="py-2">{p.number}</td><td>{p.name}</td><td>{p.club}</td><td>{p.pos}</td></tr>)}</tbody>
          </table></div>
        </section>
      </>}
      {preview && (preview.year!==2027 ? <p>Practice only. The 2026 list cannot be saved.</p> :
        !config.listEnabled ? <p>Preview only. Saving requires the active 2027 season before draft import and team selections.</p> :
        <section className={panel}>
          <p>{saved?"This will replace the current list for draft checks. Previous revisions are retained.":"Review the full list before confirming."}</p>
          <label className="block">Type SAVE 2027 <input className={field} disabled={busy} value={confirmation} onChange={e=>setConfirmation(e.target.value)}/></label>
          <button className="rounded-xl px-4 py-3 bg-white text-black font-bold disabled:opacity-40" disabled={busy||confirmation!=="SAVE 2027"} onClick={()=>void save()}>Save 2027 playing list</button>
        </section>)}
    </>}
  </main>;
}
