import type { CoachPlayerPool, PositionKey } from "./playersByCoach.ts";

export type Coach = { coach_id: number; coach_name: string; team_name: string };
export type PickRow = { pick: number; coach: number; label: string; number: number; name: string; club: string; pos: string };
export const minimum = { KD: 4, DEF: 7, MID: 8, FOR: 7, KF: 4, RUC: 3 };
export const positions = Object.keys(minimum) as PositionKey[];
export type Pools = Record<number, CoachPlayerPool>;

export function parsePicks(rows: Record<string, unknown>[]): PickRow[] {
  return rows.map(row => {
    const fields = new Map(Object.entries(row).map(([k,v]) => [k.toLowerCase().replaceAll(" ", "_"), String(v ?? "").trim()]));
    const get = (k: string) => fields.get(k) || "";
    const pick = Number(get("overall_pick"));
    if (Number(get("round")) !== Math.ceil(pick / 8) || Number(get("pick_in_round")) !== (pick-1)%8+1)
      throw Error("Invalid round or pick order. Use the original draft export.");
    return { pick, coach: Number(get("coach_id")), label: get("coach_name"), number: Number(get("player_no")),
      name: get("player_name"), club: get("club").toUpperCase(), pos: get("pos").toUpperCase() };
  });
}

export function review(rows: PickRow[], coaches: Coach[], mapping: Record<number, number>) {
  const problems = new Set<string>();
  const pools: Pools = {};
  const picks = new Set<number>(), numbers = new Set<number>(), names = new Set<string>();
  const labels = new Map<number,string>();
  if (new Set(rows.filter(r=>r.pick>=1 && r.pick<=8).map(r=>r.coach)).size!==8) problems.add("Picks 1 to 8 must include every coach once.");
  if (rows.length !== 368) problems.add("Expected 368 picks. Found " + rows.length + ".");
  if (coaches.length !== 8 || new Set(coaches.map(c=>c.coach_id)).size !== 8) problems.add("Expected eight distinct coach accounts.");
  for (const c of coaches) pools[c.coach_id] = { KD:[], DEF:[], MID:[], FOR:[], KF:[], RUC:[] };
  for (const r of rows) {
    if (!Number.isInteger(r.pick) || r.pick < 1 || r.pick > 368 || picks.has(r.pick)) problems.add("Invalid or duplicate pick " + r.pick);
    picks.add(r.pick);
    if (!Number.isSafeInteger(r.coach) || r.coach < 1 || !r.label || (labels.has(r.coach) && labels.get(r.coach)!==r.label))
      problems.add("Check the coach at pick " + r.pick);
    labels.set(r.coach,r.label);
    const key = r.name.trim().toLowerCase().replace(/\s+/g," ");
    if (!key || !Number.isSafeInteger(r.number) || r.number < 1 || numbers.has(r.number) || names.has(key))
      problems.add("Missing or duplicate player at pick " + r.pick + " " + r.name);
    names.add(key); numbers.add(r.number);
    if (!/^(ADE|BRL|BRI|CAR|COL|ESS|FRE|GCS|GEE|GWS|HAW|MEL|NTH|PTA|RIC|STK|SYD|WCE|WBU|WBD|WB|NM|PA|GC)$/.test(r.club))
      problems.add("Check club for " + r.name + " (" + r.club + ")");
    const tags = [...new Set(r.pos.split("/").map(p=>p.trim()))] as PositionKey[];
    const eligible = tags.filter(p=>!(p==="DEF" && tags.includes("KD")) && !(p==="FOR" && tags.includes("KF")));
    if (!eligible.length || eligible.some(p=>!positions.includes(p))) { problems.add("Check position for " + r.name); continue; }
    const pool = pools[mapping[r.coach]];
    if (!pool) { problems.add("Match every draft coach to a team."); continue; }
    for (const pos of eligible) pool[pos].push({ number:r.number, name:r.name, club:r.club });
  }
  if (labels.size !== 8 || new Set([...labels.keys()].map(id=>mapping[id])).size !== 8) problems.add("Each team must have a different coach.");
  for (const c of coaches) {
    const pool = pools[c.coach_id];
    if (new Set(Object.values(pool).flat().map(p=>p.number)).size !== 46) problems.add(c.team_name + " needs 46 players.");
    // Match each required slot to a distinct player, including dual-position picks.
    const assigned = new Map<number,PositionKey>();
    function fill(pos: PositionKey, seen: Set<number>): boolean {
      for (const player of pool[pos]) {
        if (seen.has(player.number)) continue;
        seen.add(player.number);
        const previous = assigned.get(player.number);
        if (!previous || fill(previous, seen)) { assigned.set(player.number,pos); return true; }
      }
      return false;
    }
    for (const pos of positions) for (let n=0;n<minimum[pos];n++) if (!fill(pos,new Set())) {
      problems.add(c.team_name + " cannot fill all required positions (" + pos + ")."); break;
    }
  }
  return { pools, problems:[...problems] };
}