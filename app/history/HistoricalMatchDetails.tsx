"use client";

import { useState } from "react";
import { supabase } from "../../lib/supabase";
import { HISTORICAL_STAT_COLUMNS, type HistoricalMatch, type HistoricalPlayer } from "../../lib/historicalMatch";

function PlayerTable({ players, label }: { players: HistoricalPlayer[]; label: string }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-white/10" role="region" aria-label={label} tabIndex={0}>
      <table className="w-full min-w-[760px] text-left text-sm">
        <caption className="sr-only">{label}</caption>
        <thead className="bg-white/10 text-white/70">
          <tr>
            <th scope="col" className="p-2">Pos</th><th scope="col" className="p-2">Player</th><th scope="col" className="p-2">Club</th>
            {HISTORICAL_STAT_COLUMNS.map(([key, short, full]) => <th key={key} scope="col" className="p-2 text-right"><abbr title={full}>{short}</abbr></th>)}
            <th scope="col" className="p-2 text-right">Points</th>
          </tr>
        </thead>
        <tbody>
          {players.map(player => (
            <tr key={player.source_row} className="border-t border-white/10">
              <td className="p-2 text-white/60">{player.position}</td>
              <th scope="row" className="whitespace-nowrap p-2 font-medium">{player.name}</th>
              <td className="p-2 text-white/60">{player.club}</td>
              {HISTORICAL_STAT_COLUMNS.map(([key]) => <td key={key} className="p-2 text-right tabular-nums">{player.stats[key] ?? "—"}</td>)}
              <td className="p-2 text-right font-bold tabular-nums text-violet-200">{player.points ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function HistoricalMatchDetails({ season, round, matchup, finalCode }: { season: number; round: number; matchup: number | null; finalCode?: string }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<HistoricalMatch | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const panelId = `player-stats-${season}-${finalCode ?? `${round}-${matchup}`}`;

  async function load() {
    setLoading(true);
    setError("");
    try {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) throw new Error("Please sign in again to view player statistics.");
      const query = finalCode ? `season=${season}&final=${encodeURIComponent(finalCode)}` : `season=${season}&round=${round}&match=${matchup}`;
      const response = await fetch(`/api/history/match?${query}`, {
        headers: { Authorization: `Bearer ${session.session.access_token}` }, cache: "no-store",
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Player statistics could not be loaded.");
      setData(body as HistoricalMatch);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Player statistics could not be loaded.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mt-3">
      <button type="button" aria-expanded={open} aria-controls={panelId}
        className="rounded-lg border border-violet-300/30 bg-violet-300/10 px-3 py-2 font-semibold text-violet-200 hover:bg-violet-300/20 focus-visible:outline-2 focus-visible:outline-violet-300"
        onClick={() => { setOpen(!open); if (!open && !data && !loading) void load(); }}>
        {open ? "Hide player stats" : "View player stats"}
      </button>
      {open && (
        <section id={panelId} aria-label="Historical player statistics" className="mt-4 space-y-5">
          {loading && <p role="status" className="text-white/65">Loading player statistics…</p>}
          {error && <div role="alert" className="rounded-lg border border-red-300/30 p-3 text-red-200">{error}
            <button type="button" onClick={() => void load()} disabled={loading} className="ml-3 underline">Try again</button>
          </div>}
          {data && <>
            <p className="text-white/60">Saved {data.season_year} statistics. Points shown are the original spreadsheet scores. — means unavailable.</p>
            {data.teams.map(team => {
              const counted = team.players.filter(player => player.counts_to_total);
              const others = team.players.filter(player => !player.counts_to_total);
              return <section key={team.name} className="space-y-3">
                <h4 className="flex flex-wrap justify-between gap-2 text-base font-bold"><span>{team.name}</span><span>{team.score} points</span></h4>
                <p className="text-xs text-white/60">{counted.length} players counted in the team score</p>
                <PlayerTable players={counted} label={`${team.name} scoring players`} />
                <details>
                  <summary className="cursor-pointer py-2 text-white/70">Other squad players ({others.length}) — excluded from team score</summary>
                  <PlayerTable players={others} label={`${team.name} other squad players`} />
                </details>
              </section>;
            })}
          </>}
        </section>
      )}
    </div>
  );
}
