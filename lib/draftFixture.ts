import type { Coach, PickRow } from "./draftImport.ts";

// Season fixture, columns B/D. Columns F/H reverse the venues.
const draw = [
  [12,34,56,78], [41,62,83,75], [16,48,27,35], [81,76,54,32],
  [17,85,63,42], [51,37,28,46], [13,52,74,86]
];
const aflRounds = [2,3,4,5,6,7,8,9,10,16,17,18,19,20];

export function generateFixture(picks: PickRow[], coaches: Coach[], mapping: Record<number,number>) {
  const first = picks.filter(p=>p.pick>=1 && p.pick<=8).sort((a,b)=>a.pick-b.pick);
  const order = first.flatMap(p=>coaches.filter(c=>c.coach_id===mapping[p.coach]));
  if (first.length!==8 || first.some((p,i)=>p.pick!==i+1) || order.length!==8 ||
      new Set(order.map(c=>c.coach_id)).size!==8) return null;
  const rounds = aflRounds.map((afl,i)=>({
    round:i+1, afl,
    games:draw[i%7].map(pair=>{
      const a=order[Math.floor(pair/10)-1], b=order[pair%10-1];
      return i<7 ? {home:a,away:b} : {home:b,away:a};
    })
  }));
  return {order,rounds};
}

export type Fixture = NonNullable<ReturnType<typeof generateFixture>>;

export function fixtureRows(fixture: Fixture, environment: string) {
  // Insert home first so the lower identity in each pair records the venue.
  return fixture.rounds.flatMap(({round,afl,games})=>games.flatMap(({home,away},index)=>
    [[home,away],[away,home]].map(([team,opponent])=>({
      environment, season_year:2027, competition_round:round, afl_round:afl, matchup_index:index+1,
      coach_id:team.coach_id, coach_name:team.team_name,
      opponent_coach_id:opponent.coach_id, opponent_coach_name:opponent.team_name
    }))
  ));
}
