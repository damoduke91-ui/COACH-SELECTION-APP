export type PlayerStatus =
  | "Awaiting team"
  | "Playing"
  | "Not Playing"
  | "Extended Interchange"
  | "Emergency";

export type TeamListRow = {
  round: number | null;
  player_name: string | null;
  afl_team: string | null;
  role1: string | null;
  role2: string | null;
};

const AFL_TEAM_NAME_ALIASES: Record<string, string> = {
  ADE: "Adelaide",
  Adelaide: "Adelaide",
  BRI: "Brisbane",
  BRL: "Brisbane",
  Brisbane: "Brisbane",
  CAR: "Carlton",
  Carlton: "Carlton",
  COL: "Collingwood",
  Collingwood: "Collingwood",
  ESS: "Essendon",
  Essendon: "Essendon",
  FRE: "Fremantle",
  Fremantle: "Fremantle",
  GEE: "Geelong",
  Geelong: "Geelong",
  GCS: "Gold Coast",
  "Gold Coast": "Gold Coast",
  GWS: "GWS GIANTS",
  "GWS GIANTS": "GWS GIANTS",
  HAW: "Hawthorn",
  Hawthorn: "Hawthorn",
  MEL: "Melbourne",
  Melbourne: "Melbourne",
  NTH: "North Melbourne",
  NM: "North Melbourne",
  "North Melbourne": "North Melbourne",
  PTA: "Port Adelaide",
  "Port Adelaide": "Port Adelaide",
  RIC: "Richmond",
  Richmond: "Richmond",
  STK: "St Kilda",
  "St Kilda": "St Kilda",
  SYD: "Sydney",
  Sydney: "Sydney",
  WCE: "West Coast",
  "West Coast": "West Coast",
  WBU: "Western Bulldogs",
  "Western Bulldogs": "Western Bulldogs",
};

const AFL_APP_TEAM_CODES: Record<string, string> = {
  "adelaide crows": "ADE", "brisbane lions": "BRI", "geelong cats": "GEE",
  "gold coast suns": "GCS", "sydney swans": "SYD", "west coast eagles": "WCE",
  adelaide: "ADE",
  brisbane: "BRI",
  carlton: "CAR",
  collingwood: "COL",
  essendon: "ESS",
  fremantle: "FRE",
  geelong: "GEE",
  "gold coast": "GCS",
  "gws giants": "GWS",
  hawthorn: "HAW",
  melbourne: "MEL",
  "north melbourne": "NM",
  "port adelaide": "PTA",
  richmond: "RIC",
  "st kilda": "STK",
  sydney: "SYD",
  "west coast": "WCE",
  "western bulldogs": "WBU",
};

const FOOTYWIRE_TO_AFL_PLAYER_NAME: Record<string, string> = {
  "alex neal bullen": "Alex N-Bullen",
  "andy m wakefield": "Andy Moniz-Wakefield",
  "archer d wicks": "Archer Day-Wicks",
  "archie may": "Archer May",
  "bradley close": "Brad Close",
  "brandon z thatcher": "Brandon Zerk-Thatcher",
  "callum c jones": "Callum Coleman-Jones",
  "cameron mackenzie": "Cam Mackenzie",
  "cameron rayner": "Cam Rayner",
  "chris scerri": "Christopher Scerri",
  "daniel butler": "Dan Butler",
  "darcy b jones": "Darcy Byrne-Jones",
  "harrison himmelberg": "Harry Himmelberg",
  "jackson macrae": "Jack Macrae",
  "jamarra u hagan": "Jamarra Ugle-Hagan",
  "jason h francis": "Jason Horne-Francis",
  "joseph fonti": "Joe Fonti",
  "josh weddle": "Joshua Weddle",
  "lachlan ash": "Lachie Ash",
  "lachlan fogarty": "Lachie Fogarty",
  "lachlan jones": "Lachie Jones",
  "lachlan schultz": "Lachie Schultz",
  "lachlan weller": "Lachie Weller",
  "lachie sullivan": "Lachlan Sullivan",
  "leo lombard": "Leonardo Lombard",
  "luke d uniacke": "Luke Davies-Uniacke",
  "matthew flynn": "Matt Flynn",
  "matthew roberts": "Matt Roberts",
  "matt carroll": "Matthew Carroll",
  "matt cottrell": "Matthew Cottrell",
  "matt johnson": "Matthew Johnson",
  "matt owies": "Matthew Owies",
  "mitchell knevitt": "Mitch Knevitt",
  "mitchell lewis": "Mitch Lewis",
  "mitchito owens": "Mitch Owens",
  "nasiah w milera": "Nasiah Wanganeen-Milera",
  "nick madden": "Nicholas Madden",
  "nicholas coffield": "Nick Coffield",
  "nicholas holman": "Nick Holman",
  "nikolas cox": "Nik Cox",
  "noah r thomson": "Noah Roberts-Thomson",
  "ollie dempsey": "Oliver Dempsey",
  "ollie greeves": "Oliver Greeves",
  "oliver h brown": "Oliver Hayes-Brown",
  "oliver wines": "Ollie Wines",
  "robert hansen": "Robert Hansen Jr",
  "saad e hawli": "Saad El-Hawli",
  "sam collins": "Samuel Collins",
  "samuel cumming": "Sam Cumming",
  "samuel grlj": "Sam Grlj",
  "samuel swadling": "Sam Swadling",
  "tom edwards": "Thomas Edwards",
  "timothy english": "Tim English",
  "thomas burton": "Tom Burton",
  "thomas liberatore": "Tom Liberatore",
  "tom stewart": "Thomas Stewart",
  "will edwards": "William Edwards",
  "will hayes": "William Hayes",
  "zachary williams": "Zac Williams",
  "zachary merrett": "Zach Merrett",
};

function cleanStatusText(value: string | null | undefined): string {
  return String(value ?? "").trim();
}

function normalisePlayerName(value: string | null | undefined): string {
  return cleanStatusText(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/['`.]/g, "")
    .replace(/[-_]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function resolveFootywirePlayerName(value: string | null | undefined): string {
  const normalisedName = normalisePlayerName(value);
  return FOOTYWIRE_TO_AFL_PLAYER_NAME[normalisedName] ?? cleanStatusText(value);
}

function startsWithEmergency(value: string | null | undefined): boolean {
  return cleanStatusText(value).toLowerCase().startsWith("emerg");
}

function isInterchangeRole(value: string | null | undefined): boolean {
  return cleanStatusText(value).toUpperCase() === "INT";
}

function normaliseAflTeamName(value: string | null | undefined): string {
  const cleaned = cleanStatusText(value);

  if (!cleaned) {
    return "";
  }

  return AFL_TEAM_NAME_ALIASES[cleaned] ?? AFL_TEAM_NAME_ALIASES[cleaned.toUpperCase()] ?? cleaned;
}

export function getAflAppTeamCode(value: string | null | undefined): string {
  const cleaned = value?.trim() ?? "";

  if (!cleaned) {
    return "";
  }

  const upper = cleaned.toUpperCase();
  if (upper === "WB" || upper === "WBD") return "WBU";
  if (upper === "PA") return "PTA";
  if (upper === "GC") return "GCS";

  if (Object.values(AFL_APP_TEAM_CODES).includes(upper)) {
    return upper;
  }

  return AFL_APP_TEAM_CODES[normaliseAflTeamName(cleaned).toLowerCase()] ?? "";
}

export function availabilityForRound(rows: TeamListRow[], round: number | null) {
  const clubs = new Map<string, TeamListRow[]>();
  const statuses = new Map<string, PlayerStatus>();
  const key = (club: string, name: string | null) =>
    club + ":" + normalisePlayerName(resolveFootywirePlayerName(name));
  for (const row of rows) {
    const club = getAflAppTeamCode(row.afl_team);
    if (!round || row.round !== round || !club || !row.player_name?.trim()) continue;
    if (!clubs.has(club)) clubs.set(club, []);
    clubs.get(club)!.push(row);
  }
  const announced = new Set<string>();
  for (const [club, players] of clubs) {
    // Match the importer's minimum before marking anyone absent from a club list.
    if (new Set(players.map(p => p.player_name)).size < 20) continue;
    announced.add(club);
    const emergency = (p: TeamListRow) => startsWithEmergency(p.role1) || startsWithEmergency(p.role2);
    const extended = players.filter(p => isInterchangeRole(p.role2)).length === 8 &&
      !players.some(emergency);
    for (const p of players) {
      statuses.set(key(club, p.player_name), emergency(p) ? "Emergency" :
        extended && isInterchangeRole(p.role2) ? "Extended Interchange" : "Playing");
    }
  }
  return {
    count: announced.size,
    hasClub: (code:string) => announced.has(getAflAppTeamCode(code)),
    status(name: string, team: string): PlayerStatus {
      const club = getAflAppTeamCode(team);
      if (!announced.has(club)) return "Awaiting team";
      return statuses.get(key(club, name)) ?? "Not Playing";
    },
  };
}
