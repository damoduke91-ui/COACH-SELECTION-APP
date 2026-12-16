export type AflFixtureRow = {
  season_year: number;
  status: string | null;
  afl_round: number;
  home_app_team_code: string;
  away_app_team_code: string;
  home_team_name: string;
  away_team_name: string;
  utc_start_time: string | null;
  venue: string | null;
};

// Verified against the 2027 AFL fixture. An absent game alone never proves a bye.
const byes2027: Partial<Record<number, string[]>> = {
  11: ["ADE", "BRI", "GCS", "RIC"],
  12: ["GEE", "GWS", "PTA", "SYD"],
  13: ["FRE", "NM"],
  14: ["CAR", "COL", "STK", "WCE"],
  15: ["ESS", "HAW", "MEL", "WBU"],
};

function formatFixtureStartTime(value: string | null): string {
  if (!value) {
    return "Time TBC";
  }

  const parsed = new Date(value);

  if (!Number.isFinite(parsed.getTime())) {
    return "Time TBC";
  }

  return new Intl.DateTimeFormat("en-AU", {
    timeZone: "Australia/Sydney",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(parsed);
}

export function fixtureLabels(
  rows: AflFixtureRow[],
  year: number | null,
  round: number | null,
): Map<string, string> {
  const labels = new Map<string, string>();
  if (!year || !round) return labels;

  const games = rows.filter(row => row.season_year === year && row.afl_round === round);
  for (const game of games) {
    const time = game.status?.trim().toUpperCase() === "PLACEHOLDER"
      ? "Time TBC"
      : formatFixtureStartTime(game.utc_start_time);
    const label = (opponent: string) =>
      [opponent ? `vs ${opponent}` : "", game.venue?.trim(), time].filter(Boolean).join(" • ");
    labels.set(game.home_app_team_code, label(game.away_team_name));
    labels.set(game.away_app_team_code, label(game.home_team_name));
  }

  const byes = year === 2027 ? byes2027[round] : undefined;
  if (byes && games.length * 2 === labels.size && labels.size + byes.length === 18 &&
      byes.every(code => !labels.has(code))) {
    for (const code of byes) labels.set(code, "BYE");
  }
  return labels;
}
