"use client";
import { COACH_PLAYER_POOLS } from "../../../lib/playersByCoach";
import { parseList, compareList, type ListedPlayer } from "../../../lib/draftReadiness";
import type { SavedList } from "../../../lib/playerListImport";
import Link from "next/link";
import { useEffect,useState } from "react";
import { supabase } from "../../../lib/supabase";
import { parsePicks,review,type PickRow,type Coach } from "../../../lib/draftImport";

async function api(query="",body?:object) {
  const {data}=await supabase.auth.getSession();
  if (!data.session) throw Error("Sign in as an admin.");
  const res=await fetch("/api/admin/draft-import"+query,{cache:"no-store",method:body?"POST":"GET",
    headers:{Authorization:"Bearer "+data.session.access_token,"Content-Type":"application/json"},body:JSON.stringify(body)});
  if (!res.ok) throw Error((await res.json()).error);
  return res;
}

export default function DraftImport() {
  const [config,setConfig]=useState<{year:number; savedList?:SavedList|null; registered:number; blockers:string[]; coaches:Coach[]; enabled:boolean; existing:{source:string}|null}>();
  const [room,setRoom]=useState("");
  const [rows,setRows]=useState<PickRow[]>([]);
  const [mapping,setMapping]=useState<Record<number,number>>({});
  const [source,setSource]=useState("");
  const [confirmation,confirm]=useState("");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [localList,setList]=useState<ListedPlayer[]>([]);
  const list=config?.savedList?.players??localList;
  const [listName,setListName]=useState("");
  const [listError,setListError]=useState("");
  async function checkList(file:File) {
    if(!config) return;
    setBusy(true);confirm("");setList([]);setListName(file.name);setListError("");
    try {
      if(file.size>5000000) throw Error("Choose a playing list under 5 MB.");
      const x=await import("xlsx");
      const book=x.read(await file.arrayBuffer(),{type:"array",sheets:0});
      setList(parseList(x.utils.sheet_to_json(book.Sheets[book.SheetNames[0]]),config.year));
    } catch(e){setListError(e instanceof Error?e.message:"Check the playing list.");}
    finally{setBusy(false);}
  }
  useEffect(()=>{void api().then(r=>r.json()).then(setConfig).catch(e=>setError(e.message));},[]);
  const coaches=config?.coaches??[];
  const squadIssues=rows.length ? review(rows,coaches,mapping).problems : [];
  const differences=list.length ? compareList(rows,list) : [];
  const problems=[...squadIssues,...differences];
  const practice=/dummy|simulat|practice|test.room|2026/i.test(source);
  const ready=!!config?.enabled && !config.blockers.length && !!rows.length && !practice && !!list.length && !problems.length;
  const groups=[...new Set(rows.map(r=>r.coach))];
  async function preview(file?:File) {
    setBusy(true);setError("");setRows([]);confirm("");
    try {
      const data=file?await file.arrayBuffer():await (await api("?room="+encodeURIComponent(room.trim()))).arrayBuffer();
      if(data.byteLength>3000000) throw Error("Choose the original draft export under 3 MB.");
      const x=await import("xlsx");
      const book=x.read(data,{type:"array",sheetRows:400});
      const sheet=book.Sheets["Live Draft Result"]??book.Sheets["Overall Picks"];
      if(!sheet) throw Error("Choose Live Draft Result or Overall Picks from the draft app.");
      const picks=parsePicks(x.utils.sheet_to_json(sheet));
      if(!picks.length) throw Error("No draft picks found.");
      setSource(file?file.name:"Room "+room.trim());
      const matches:Record<number,number>={};
      for(const p of picks) {
        const coach=coaches.find(c=>[c.team_name,c.coach_name,c.coach_name?.split(" ")[0]].some(n=>n?.toLowerCase()===p.label.toLowerCase()));
        if(coach) matches[p.coach]=coach.coach_id;
      }
      setMapping(matches);setRows(picks);
    } catch(e){setError(e instanceof Error?e.message:"Check the export.");}
    finally{setBusy(false);}
  }
  function demo(){
    const entries=Object.entries(COACH_PLAYER_POOLS);
    const picks=entries.flatMap(([label,pool],i)=>Object.entries(pool).flatMap(([pos,players])=>
      players.map(player=>({...player,pos}))).map((p,j)=>({...p,pick:j*8+i+1,coach:i+1,label})));
    setMapping(Object.fromEntries(entries.map(([label],i)=>[i+1,coaches.find(c=>c.coach_name===label)?.coach_id??0])));
    setRows(picks);setSource("2026 practice draft");setError("");confirm("");
  }
  async function save(){
    setBusy(true);setError("");
    try{
      await api("",{source,year:config?.year,rows,mapping,confirm:confirmation,listRevision:config?.savedList?.revision??null});
      window.location.replace("/admin/draft-import");
    }catch(e){setError(e instanceof Error?e.message:"Check the import status.");setBusy(false);}
  }
  const field="rounded-xl border border-white/20 bg-neutral-900 p-3 max-w-full";
  const button="rounded-xl bg-white px-4 py-3 font-semibold text-black disabled:opacity-40";
  return <main className="mx-auto max-w-4xl space-y-5 px-4 py-8 text-white">
    <Link href="/dashboard" className="text-sky-200">← Dashboard</Link>
    <h1 className="text-3xl font-bold">{config?.year} Draft import</h1>
    {error && <p role="alert" className="text-red-200">{error}</p>}
    {!config ? !error && <p>Checking access…</p> : config.existing ?
      <p role="status">Squads imported from {config.existing.source}. Coaches can refresh Team Selection to see their squads.</p> : <>
      <section aria-label="Draft night readiness" className="space-y-3 rounded-2xl border border-white/15 bg-neutral-900 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl font-bold">Draft night readiness</h2>
          <span role="status" className={ready?"text-emerald-300":"text-amber-200"}>
            {ready?"Ready to confirm":config.blockers.length || listError || problems.length?"Needs attention":
            rows.length && (practice || !config.enabled)?"Practice or preview only":"Checks pending"}
          </span>
        </div>
        <dl className="divide-y divide-white/10 text-sm">
          {[
            ["Registered coaches",config.registered+" of 8 verified"],
            ["Season and teams",config.blockers.length?"Review issues below":config.year+" active · No selections, submissions or results"],
            ["Squads and positions",!rows.length?"Awaiting draft":squadIssues.length?"Review issues below":"8 teams · 46 each · All positions covered"],
            ["Player numbers and names",!rows.length?"Awaiting draft":
              new Set(rows.map(p=>p.number)).size===368 && rows.length===368 &&
              new Set(rows.map(p=>p.name.trim().toLowerCase().replace(/\s+/g," "))).size===368 &&
              rows.every(p=>p.name.trim() && p.number>0 && Number.isSafeInteger(p.number))?"368 unique players":"Check missing or duplicate players"],
            [config.year+" playing list",listError?"Could not read file":!list.length?"Not checked":!rows.length?list.length+" players · Awaiting draft":
              differences.length?differences.length+" discrepancies":rows.length+" picks matched"]
          ].map(([title,value])=><div key={title} className="flex flex-wrap justify-between gap-2 py-2"><dt className="text-neutral-300">{title}</dt><dd>{value}</dd></div>)}
        </dl>
        {config.blockers.map((b,i)=><p role="alert" key={i} className="text-amber-200">{b}</p>)}
        <Link className="block text-sky-200 underline" href="/admin/player-list">Manage AFL playing list</Link>
        {config.savedList ? <p>Checking against {config.savedList.source} · revision {config.savedList.revision}</p> : <fieldset disabled={busy} className="space-y-2">
          <label className="block">Compare AFL playing list <input className={field} type="file" accept=".xlsx" onChange={e=>{const f=e.target.files?.[0];if(f)void checkList(f);e.target.value="";}}/></label>
          <p className="text-sm text-neutral-300">Optional Excel check in this browser only. Use the first sheet with Player No, Player Name, Club and Pos. Include Year to verify the season. Undrafted players are allowed.</p>
          {listName && <button type="button" className="text-sky-200 underline" onClick={()=>{setList([]);setListError("");setListName("");confirm("");}}>Clear {listName}</button>}
          {listError && <p role="alert" className="text-amber-200">{listError}</p>}
        </fieldset>}
        {problems.length>0 && <ul role="alert" className="max-h-52 overflow-auto text-amber-200">{problems.map(p=><li key={p}>{p}</li>)}</ul>}
      </section>
      <p>Enter the completed draft room ID or upload its Excel export. Previewing won’t change any teams.</p>
      <fieldset disabled={busy} className="space-y-4">
        <div className="flex flex-wrap gap-3"><input aria-label="Draft room ID" placeholder="Draft room ID" className={field} value={room} onChange={e=>setRoom(e.target.value)}/>
          <button className={button} disabled={!room.trim()} onClick={()=>void preview()}>Preview room</button></div>
        <label className="block">Excel export <input className={field} type="file" accept=".xlsx" onChange={e=>{const f=e.target.files?.[0];if(f)void preview(f);e.target.value="";}}/></label>
        <button className="text-sky-200 underline" onClick={demo}>Try a 2026 practice draft</button>
        {rows.length>0 && <>
          <h2 className="text-xl font-bold">{source} · {rows.length} picks</h2>
          <p>Check every assignment. Expand a squad to review its players.</p>
          {groups.map(id=>{
            const squad=rows.filter(r=>r.coach===id);
            return <section key={id} className="rounded-xl border border-white/15 p-4">
              <label className="flex flex-wrap items-center justify-between gap-2">{squad[0].label} · Draft coach {id}
                <select className={field} value={mapping[id]||""} onChange={e=>{setMapping({...mapping,[id]:Number(e.target.value)});confirm("");}}>
                  <option value="">Choose team</option>{coaches.map(c=><option key={c.coach_id} value={c.coach_id}>{c.team_name} · {c.coach_name}</option>)}
                </select></label>
              <details><summary className="cursor-pointer text-sky-200">{squad.length} players</summary>
                {squad.map((p,i)=><div key={i} className="border-t border-white/10 py-2">#{p.pick} · {p.name} · {p.club} · {p.pos}</div>)}</details>
            </section>;
          })}
          {problems.length || config.blockers.length || listError ? <p>Resolve the issues in Draft night readiness before saving.</p> :
            !config.enabled || practice ? <p>Preview only. Saving is disabled for this source or season.</p> :
            <div className="space-y-3"><p>All eight squads passed squad checks. {!list.length && "The AFL playing list has not been checked."} Confirm this is the final 2027 draft. This import can only be saved once.</p>
              <label className="block">Type IMPORT 2027 <input className={field} value={confirmation} onChange={e=>confirm(e.target.value)}/></label>
              <button className={button} disabled={confirmation!=="IMPORT 2027"} onClick={()=>void save()}>Import all eight squads</button>
            </div>}
        </>}
      </fieldset>{busy && <p role="status">Processing draft…</p>}
    </>}
  </main>;
}
