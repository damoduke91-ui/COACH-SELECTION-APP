"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import * as coachConfigModule from "../../lib/coachConfig";
import {
  type CoachPlayerPool,
  type PositionKey,
  getPlayersForCoach,
} from "../../lib/playersByCoach";
import { APP_ENV, supabase } from "../../lib/supabase";
import { fixtureLabels, type AflFixtureRow } from "../../lib/fixtureLabels";
import { useActiveSeason } from "../../lib/activeSeason";
import { getExactPreviousRound } from "../../lib/teamCarryForward";
import { sanitiseTeamSelection } from "../../lib/teamSelectionSanitiser";
import {
  buildFinalsSeeds,
  FINALS_TEAM_NAMES,
  getFinalsWeekForAflRound,
  getFinalsWeekForCompetitionRound,
} from "../../lib/finals";

type PositionState = {
  onField: string[];
  emergencies: string[];
};

type TeamState = Record<PositionKey, PositionState>;
type TeamsByCoach = Record<number, TeamState>;

type CoachConfigShape = {
  id: number;
  name: string;
  slots: Record<PositionKey, number>;
  emergencyLimits: Record<PositionKey, number>;
};

type SavedTeamRow = {
  coach_id: number;
  coach_name: string;
  team_data: unknown;
  is_submitted: boolean;
  submitted_at: string | null;
  updated_at: string;
  environment: "production" | "preview";
  season_year: number;
};

type CoachMeta = {
  updatedAt: string | null;
  submittedAt: string | null;
};

type SaveIndicatorState = "unsaved" | "saving" | "saved";

type SaveTeamOptions = {
  coach: CoachConfigShape;
  team: TeamState;
  isSubmitting: boolean;
  skipIncompleteWarning?: boolean;
  source?: "manual" | "auto";
};

type ExportPlayerRow = {
  "Player No.": number | string;
  Position: string;
  Club: string;
  "Player Name": string;
  Selected: string;
  "Selection Order": number | string;
};

type LoginSession = {
  userId: string;
  email: string;
  role: "admin" | "coach";
  coachId: number | null;
  coachName: string;
};

type UserProfileRow = {
  id: string;
  role: "admin" | "coach";
  coach_id: number | null;
  coach_name: string | null;
};

type AppSettingsRow = {
  environment: "production" | "preview";
  team_lockout?: boolean | null;
  updated_at?: string | null;
  lockout_enabled?: boolean | null;
  lockout_day?: string | null;
  lockout_time?: string | null;
  lockout_timezone?: string | null;
  lockout_at?: string | null;
  current_afl_round?: number | null;
  latest_team_list_round?: number | null;
  current_super8_round?: number | null;
};

type RoundSubmissionRow = {
  coach_id: number;
  coach_name: string;
  team_data: TeamState;
  is_submitted: boolean;
  submitted_at: string | null;
  updated_at: string | null;
  environment: "production" | "preview";
  season_year: number;
  round_number: number;
  afl_round: number | null;
  lockout_at: string;
  snapshot_created_at: string;
};

type PlayerStatus =
  | "Playing"
  | "Not Playing"
  | "Extended Interchange"
  | "Emergency";

type TeamListRow = {
  round: number | null;
  player_name: string | null;
  afl_team: string | null;
  role1: string | null;
  role2: string | null;
};

const POSITIONS: PositionKey[] = ["KD", "DEF", "MID", "FOR", "KF", "RUC"];

const DEFAULT_ON_FIELD_SLOTS: Record<PositionKey, number> = {
  KD: 2,
  DEF: 4,
  MID: 5,
  FOR: 4,
  KF: 2,
  RUC: 1,
};

const DEFAULT_EMERGENCY_LIMITS: Record<PositionKey, number> = {
  KD: 3,
  DEF: 2,
  MID: 0,
  FOR: 2,
  KF: 3,
  RUC: 0,
};

const FALLBACK_COACH_CONFIGS: CoachConfigShape[] = [
  {
    id: 1,
    name: "Adrian Coach 1",
    slots: DEFAULT_ON_FIELD_SLOTS,
    emergencyLimits: DEFAULT_EMERGENCY_LIMITS,
  },
  {
    id: 2,
    name: "Chris Coach 2",
    slots: DEFAULT_ON_FIELD_SLOTS,
    emergencyLimits: DEFAULT_EMERGENCY_LIMITS,
  },
  {
    id: 3,
    name: "Damian Coach 3",
    slots: DEFAULT_ON_FIELD_SLOTS,
    emergencyLimits: DEFAULT_EMERGENCY_LIMITS,
  },
  {
    id: 4,
    name: "Dane Coach 4",
    slots: DEFAULT_ON_FIELD_SLOTS,
    emergencyLimits: DEFAULT_EMERGENCY_LIMITS,
  },
  {
    id: 5,
    name: "Josh Coach 5",
    slots: DEFAULT_ON_FIELD_SLOTS,
    emergencyLimits: DEFAULT_EMERGENCY_LIMITS,
  },
  {
    id: 6,
    name: "Mark Coach 6",
    slots: DEFAULT_ON_FIELD_SLOTS,
    emergencyLimits: DEFAULT_EMERGENCY_LIMITS,
  },
  {
    id: 7,
    name: "Rick Coach 7",
    slots: DEFAULT_ON_FIELD_SLOTS,
    emergencyLimits: DEFAULT_EMERGENCY_LIMITS,
  },
  {
    id: 8,
    name: "Troy Coach 8",
    slots: DEFAULT_ON_FIELD_SLOTS,
    emergencyLimits: DEFAULT_EMERGENCY_LIMITS,
  },
];

const COACH_TEAM_NAMES: Record<number, string> = {
  1: "The Cattery",
  2: "Kalamata Pythons",
  3: "Damos Magpies",
  4: "Spread Eagle",
  5: "Push Up Kings",
  6: "Western Warriors",
  7: "Pogers Bombers",
  8: "Snow Coast",
};

const OPPONENT_MAP: Record<number, number> = {
  1: 2,
  2: 1,
  3: 4,
  4: 3,
  5: 6,
  6: 5,
  7: 8,
  8: 7,
};

const AUTO_SAVE_DEBOUNCE_MS = 10000;
const LOCKOUT_TICK_MS = 1000;
const DEFAULT_LOCKOUT_DAY = "Thursday";
const DEFAULT_LOCKOUT_TIME = "19:20";
const DEFAULT_LOCKOUT_TIMEZONE = "Australia/Melbourne";
const WEEKDAY_OPTIONS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

type WeekdayName = (typeof WEEKDAY_OPTIONS)[number];
type EffectiveLockoutCause = "none" | "manual" | "scheduled" | "manual_and_scheduled";

const PLAYER_STATUS_CLASSES: Record<PlayerStatus, string> = {
  Playing: "bg-green-400 shadow-green-400/40",
  "Not Playing": "bg-red-500 shadow-red-500/40",
  Emergency: "bg-yellow-400 shadow-yellow-400/40",
  "Extended Interchange": "bg-blue-400 shadow-blue-400/40",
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

function isValidTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

function normaliseWeekday(value: string | null | undefined): WeekdayName {
  const match = WEEKDAY_OPTIONS.find(
    (weekday) => weekday.toLowerCase() === String(value ?? "").trim().toLowerCase()
  );

  return match ?? DEFAULT_LOCKOUT_DAY;
}

function normaliseTimeValue(value: string | null | undefined): string {
  const raw = String(value ?? "").trim();

  if (!raw) return DEFAULT_LOCKOUT_TIME;

  const match = raw.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);

  if (!match) return DEFAULT_LOCKOUT_TIME;

  const hours = Number(match[1]);
  const minutes = Number(match[2]);

  if (!Number.isInteger(hours) || hours < 0 || hours > 23) return DEFAULT_LOCKOUT_TIME;
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 59) return DEFAULT_LOCKOUT_TIME;

  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function getTimeZoneOffsetMinutes(date: Date, timeZone: string): number {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    timeZoneName: "shortOffset",
    hour: "2-digit",
  });

  const parts = formatter.formatToParts(date);
  const offsetValue = parts.find((part) => part.type === "timeZoneName")?.value ?? "GMT+0";
  const match = offsetValue.match(/^GMT([+-])(\d{1,2})(?::?(\d{2}))?$/i);

  if (!match) {
    return 0;
  }

  const sign = match[1] === "-" ? -1 : 1;
  const hours = Number(match[2] ?? "0");
  const minutes = Number(match[3] ?? "0");

  return sign * (hours * 60 + minutes);
}

function getTimeZoneNowParts(timeZone: string) {
  const formatter = new Intl.DateTimeFormat("en-AU", {
    timeZone,
    weekday: "long",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });

  const parts = formatter.formatToParts(new Date());
  const values: Record<string, string> = {};

  for (const part of parts) {
    if (part.type !== "literal") {
      values[part.type] = part.value;
    }
  }

  return {
    weekday: normaliseWeekday(values.weekday),
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour),
    minute: Number(values.minute),
    second: Number(values.second),
  };
}

function buildLockoutAtIso(day: string, time: string, timeZone: string): string {
  const weekday = normaliseWeekday(day);
  const [hourText, minuteText] = normaliseTimeValue(time).split(":");
  const targetHour = Number(hourText);
  const targetMinute = Number(minuteText);

  const nowParts = getTimeZoneNowParts(timeZone);
  const currentIndex = WEEKDAY_OPTIONS.indexOf(nowParts.weekday);
  const targetIndex = WEEKDAY_OPTIONS.indexOf(weekday);

  let daysAhead = (targetIndex - currentIndex + 7) % 7;

  const currentMinutes = nowParts.hour * 60 + nowParts.minute;
  const targetMinutes = targetHour * 60 + targetMinute;

  if (daysAhead === 0 && targetMinutes <= currentMinutes) {
    daysAhead = 7;
  }

  const roughUtc = new Date(
    Date.UTC(
      nowParts.year,
      nowParts.month - 1,
      nowParts.day + daysAhead,
      targetHour,
      targetMinute,
      0,
      0
    )
  );

  let offsetMinutes = getTimeZoneOffsetMinutes(roughUtc, timeZone);
  let finalUtcMs =
    Date.UTC(
      nowParts.year,
      nowParts.month - 1,
      nowParts.day + daysAhead,
      targetHour,
      targetMinute,
      0,
      0
    ) -
    offsetMinutes * 60 * 1000;

  const adjustedDate = new Date(finalUtcMs);
  const adjustedOffsetMinutes = getTimeZoneOffsetMinutes(adjustedDate, timeZone);

  if (adjustedOffsetMinutes !== offsetMinutes) {
    offsetMinutes = adjustedOffsetMinutes;
    finalUtcMs =
      Date.UTC(
        nowParts.year,
        nowParts.month - 1,
        nowParts.day + daysAhead,
        targetHour,
        targetMinute,
        0,
        0
      ) -
      offsetMinutes * 60 * 1000;
  }

  return new Date(finalUtcMs).toISOString();
}

function isScheduledLockoutActive(settings: {
  enabled: boolean;
  lockoutAt: string | null;
}): boolean {
  if (!settings.enabled) return false;
  if (!settings.lockoutAt) return false;

  const lockoutDate = new Date(settings.lockoutAt);

  if (Number.isNaN(lockoutDate.getTime())) return false;

  return Date.now() >= lockoutDate.getTime();
}

function getEffectiveLockoutCause(
  manualLockout: boolean,
  scheduledLockoutActive: boolean
): EffectiveLockoutCause {
  if (manualLockout && scheduledLockoutActive) return "manual_and_scheduled";
  if (manualLockout) return "manual";
  if (scheduledLockoutActive) return "scheduled";
  return "none";
}

function getEffectiveLockoutText(cause: EffectiveLockoutCause): string {
  switch (cause) {
    case "manual":
      return "Manual";
    case "scheduled":
      return "Scheduled";
    case "manual_and_scheduled":
      return "Manual + Scheduled";
    default:
      return "Off";
  }
}

function formatScheduleSummary(options: {
  enabled: boolean;
  lockoutDay: string;
  lockoutTime: string;
  lockoutTimezone: string;
  lockoutAt: string | null;
}): string {
  if (!options.enabled) {
    return "Schedule OFF";
  }

  const base = `${normaliseWeekday(options.lockoutDay)} at ${normaliseTimeValue(
    options.lockoutTime
  )} (${options.lockoutTimezone || DEFAULT_LOCKOUT_TIMEZONE})`;

  if (!options.lockoutAt) {
    return `Schedule ON • ${base}`;
  }

  return `Schedule ON • ${base} • Next lockout: ${formatTimestamp(options.lockoutAt)}`;
}

function formatCountdown(durationMs: number): string {
  if (durationMs <= 0) {
    return "00d 00h 00m 00s";
  }

  const totalSeconds = Math.floor(durationMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  return `${String(days).padStart(2, "0")}d ${String(hours).padStart(2, "0")}h ${String(
    minutes
  ).padStart(2, "0")}m ${String(seconds).padStart(2, "0")}s`;
}

function getCountdownLabel(options: {
  enabled: boolean;
  lockoutAt: string | null;
  scheduledLockoutActive: boolean;
}): string {
  if (!options.enabled) {
    return "Countdown unavailable — schedule is off.";
  }

  if (!options.lockoutAt) {
    return "Countdown unavailable — next lockout is not set.";
  }

  if (options.scheduledLockoutActive) {
    return "Scheduled lockout is active now.";
  }

  const lockoutDate = new Date(options.lockoutAt);

  if (Number.isNaN(lockoutDate.getTime())) {
    return "Countdown unavailable — saved lockout date is invalid.";
  }

  const remainingMs = lockoutDate.getTime() - Date.now();

  return `Time until scheduled lockout: ${formatCountdown(remainingMs)}`;
}

function normaliseAppSettingsRow(input: unknown): AppSettingsRow {
  const row = input && typeof input === "object" ? (input as Record<string, unknown>) : {};

  return {
    environment: APP_ENV,
    team_lockout: Boolean(row.team_lockout),
    updated_at: typeof row.updated_at === "string" ? row.updated_at : null,
    lockout_enabled:
      typeof row.lockout_enabled === "boolean" ? row.lockout_enabled : Boolean(row.lockout_at),
    lockout_day: typeof row.lockout_day === "string" ? row.lockout_day : DEFAULT_LOCKOUT_DAY,
    lockout_time: typeof row.lockout_time === "string" ? row.lockout_time : DEFAULT_LOCKOUT_TIME,
    lockout_timezone:
      typeof row.lockout_timezone === "string" && row.lockout_timezone.trim()
        ? row.lockout_timezone
        : DEFAULT_LOCKOUT_TIMEZONE,
    lockout_at: typeof row.lockout_at === "string" ? row.lockout_at : null,
    current_afl_round:
      typeof row.current_afl_round === "number"
        ? row.current_afl_round
        : Number.isFinite(Number(row.current_afl_round))
          ? Number(row.current_afl_round)
          : null,
    latest_team_list_round:
      typeof row.latest_team_list_round === "number"
        ? row.latest_team_list_round
        : Number.isFinite(Number(row.latest_team_list_round))
          ? Number(row.latest_team_list_round)
          : null,
    current_super8_round:
      typeof row.current_super8_round === "number"
        ? row.current_super8_round
        : Number.isFinite(Number(row.current_super8_round))
          ? Number(row.current_super8_round)
          : null,
  };
}

function emptyTeamState(): TeamState {
  return {
    KD: { onField: [], emergencies: [] },
    DEF: { onField: [], emergencies: [] },
    MID: { onField: [], emergencies: [] },
    FOR: { onField: [], emergencies: [] },
    KF: { onField: [], emergencies: [] },
    RUC: { onField: [], emergencies: [] },
  };
}

function toNumber(value: unknown, fallback: number): number {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function buildCoachConfig(rawCoach: unknown, fallbackId: number): CoachConfigShape {
  const coach = rawCoach && typeof rawCoach === "object" ? rawCoach : {};
  const coachRecord = coach as Record<string, unknown>;
  const id = toNumber(coachRecord.id ?? coachRecord.coachId ?? fallbackId, fallbackId);
  const name = String(
    coachRecord.name ?? coachRecord.coachName ?? coachRecord.label ?? `Coach ${id}`
  );

  const rawSlots =
    coachRecord.slots ??
    coachRecord.positionLimits ??
    coachRecord.onFieldSlots ??
    coachRecord.positions ??
    {};

  const rawEmergencyLimits =
    coachRecord.emergencyLimits ??
    coachRecord.emergencies ??
    coachRecord.benchLimits ??
    coachRecord.emergencySlots ??
    {};

  const slotsRecord =
    rawSlots && typeof rawSlots === "object" ? (rawSlots as Record<string, unknown>) : {};
  const emergencyLimitsRecord =
    rawEmergencyLimits && typeof rawEmergencyLimits === "object"
      ? (rawEmergencyLimits as Record<string, unknown>)
      : {};

  return {
    id,
    name,
    slots: {
      KD: toNumber(slotsRecord.KD, DEFAULT_ON_FIELD_SLOTS.KD),
      DEF: toNumber(slotsRecord.DEF, DEFAULT_ON_FIELD_SLOTS.DEF),
      MID: toNumber(slotsRecord.MID, DEFAULT_ON_FIELD_SLOTS.MID),
      FOR: toNumber(slotsRecord.FOR, DEFAULT_ON_FIELD_SLOTS.FOR),
      KF: toNumber(slotsRecord.KF, DEFAULT_ON_FIELD_SLOTS.KF),
      RUC: toNumber(slotsRecord.RUC, DEFAULT_ON_FIELD_SLOTS.RUC),
    },
    emergencyLimits: {
      KD: toNumber(emergencyLimitsRecord.KD, DEFAULT_EMERGENCY_LIMITS.KD),
      DEF: toNumber(emergencyLimitsRecord.DEF, DEFAULT_EMERGENCY_LIMITS.DEF),
      MID: toNumber(emergencyLimitsRecord.MID, DEFAULT_EMERGENCY_LIMITS.MID),
      FOR: toNumber(emergencyLimitsRecord.FOR, DEFAULT_EMERGENCY_LIMITS.FOR),
      KF: toNumber(emergencyLimitsRecord.KF, DEFAULT_EMERGENCY_LIMITS.KF),
      RUC: toNumber(emergencyLimitsRecord.RUC, DEFAULT_EMERGENCY_LIMITS.RUC),
    },
  };
}

function normaliseCoachConfigs(): CoachConfigShape[] {
  const mod = coachConfigModule as Record<string, unknown>;

  const arrayCandidate =
    mod.coachConfigs ??
    mod.COACH_CONFIGS ??
    mod.coaches ??
    mod.COACHES ??
    mod.default;

  if (Array.isArray(arrayCandidate) && arrayCandidate.length > 0) {
    return arrayCandidate.map((coach, index: number) => buildCoachConfig(coach, index + 1));
  }

  const objectCandidate =
    mod.coachConfig ??
    mod.COACH_CONFIG ??
    mod.defaultCoachConfig ??
    mod.default_coach_config;

  if (objectCandidate && typeof objectCandidate === "object") {
    const entries = Object.entries(objectCandidate as Record<string, unknown>);

    if (entries.length > 0) {
      return entries.map(([key, coach], index) => {
        const coachRecord =
          coach && typeof coach === "object" ? (coach as Record<string, unknown>) : {};

        return buildCoachConfig(
          {
            id: coachRecord.id ?? coachRecord.coachId ?? key,
            ...coachRecord,
          },
          index + 1
        );
      });
    }
  }

  return FALLBACK_COACH_CONFIGS;
}

function createTeamsByCoach(coaches: CoachConfigShape[]): TeamsByCoach {
  const initial: TeamsByCoach = {};

  for (const coach of coaches) {
    initial[coach.id] = emptyTeamState();
  }

  return initial;
}

function sanitiseTeamState(input: unknown, coachPool?: CoachPlayerPool): TeamState {
  return sanitiseTeamSelection({
    input,
    positions: POSITIONS,
    roster: coachPool,
  }) as TeamState;
}

function getAllSelectedPlayers(teamState: TeamState): string[] {
  return POSITIONS.flatMap((position) => [
    ...teamState[position].onField,
    ...teamState[position].emergencies,
  ]);
}

function isPlayerAlreadySelected(teamState: TeamState, playerName: string): boolean {
  return getAllSelectedPlayers(teamState).includes(playerName);
}

function removePlayerFromAllSlots(teamState: TeamState, playerName: string): TeamState {
  const nextState = structuredClone(teamState) as TeamState;

  for (const position of POSITIONS) {
    nextState[position].onField = nextState[position].onField.filter(
      (name) => name !== playerName
    );
    nextState[position].emergencies = nextState[position].emergencies.filter(
      (name) => name !== playerName
    );
  }

  return nextState;
}

function getCoachPool(selectedCoach: CoachConfigShape | undefined): CoachPlayerPool {
  return getPlayersForCoach({
    coachId: selectedCoach?.id,
    coachName: selectedCoach?.name,
  });
}

function moveItem<T>(items: T[], fromIndex: number, toIndex: number): T[] {
  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

function formatTimestamp(value: string | null | undefined): string {
  if (!value) return "—";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "—";

  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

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

function getAflAppTeamCode(value: string | null | undefined): string {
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

function isAflTeamAnnouncedForRound(
  round: number,
  teamList: TeamListRow[],
  playerClub: string
): boolean {
  const normalisedPlayerClub = normaliseAflTeamName(playerClub).toLowerCase();

  if (!normalisedPlayerClub) {
    return false;
  }

  return teamList.some(
    (row) =>
      Number(row.round) === round &&
      normaliseAflTeamName(row.afl_team).toLowerCase() === normalisedPlayerClub
  );
}

function getPlayerStatus(
  playerName: string,
  round: number,
  teamList: TeamListRow[]
): PlayerStatus | null {
  const trimmedName = cleanStatusText(playerName);

  if (!trimmedName) {
    return null;
  }

  const matchingRow = teamList.find(
    (row) =>
      Number(row.round) === round &&
      normalisePlayerName(resolveFootywirePlayerName(row.player_name)) ===
        normalisePlayerName(resolveFootywirePlayerName(trimmedName))
  );

  if (!matchingRow) {
    return "Not Playing";
  }

  if (startsWithEmergency(matchingRow.role1) || startsWithEmergency(matchingRow.role2)) {
    return "Emergency";
  }

  const aflTeam = normaliseAflTeamName(matchingRow.afl_team);

  if (isInterchangeRole(matchingRow.role2) && aflTeam) {
    const teamRows = teamList.filter(
      (row) =>
        Number(row.round) === round &&
        normaliseAflTeamName(row.afl_team).toLowerCase() === aflTeam.toLowerCase()
    );

    const interchangeCount = teamRows.filter((row) => isInterchangeRole(row.role2)).length;
    const emergencyCount = teamRows.filter(
      (row) => startsWithEmergency(row.role1) || startsWithEmergency(row.role2)
    ).length;

    if (interchangeCount === 8 && emergencyCount === 0) {
      return "Extended Interchange";
    }
  }

  return "Playing";
}

function PlayerStatusBadge({
  status,
  tooltip,
}: {
  status: PlayerStatus | null;
  tooltip?: string;
}) {
  if (!status) {
    return null;
  }

  const label = tooltip ?? status;

  return (
    <span
      aria-label={label}
      className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full shadow-sm ${PLAYER_STATUS_CLASSES[status]}`}
      title={label}
    />
  );
}

function safeSheetName(input: string): string {
  return input.replace(/[\\/?*[\]:]/g, "").slice(0, 31) || "Coach";
}

async function loadAppSettings(): Promise<AppSettingsRow> {
  const { data, error } = await supabase
    .from("app_settings")
    .select("*")
    .eq("environment", APP_ENV)
    .maybeSingle();

  if (error) {
    console.error("Failed to load app settings:", error.message);
    return normaliseAppSettingsRow(null);
  }

  return normaliseAppSettingsRow(data);
}

async function saveAppSettingsRow(
  payload: Record<string, unknown>
): Promise<{ errorMessage: string | null }> {
  const environment = String(payload.environment ?? APP_ENV);

  const { data: existingRow, error: existingError } = await supabase
    .from("app_settings")
    .select("environment")
    .eq("environment", environment)
    .maybeSingle();

  if (existingError) {
    return { errorMessage: existingError.message };
  }

  if (existingRow) {
    const { error: updateError } = await supabase
      .from("app_settings")
      .update(payload)
      .eq("environment", environment);

    return { errorMessage: updateError?.message ?? null };
  }

  const { error: insertError } = await supabase.from("app_settings").insert(payload);

  return { errorMessage: insertError?.message ?? null };
}

export default function SelectTeamPage() {
  const router = useRouter();
  const { seasonYear, isLoading: isLoadingSeason, error: seasonError } = useActiveSeason();
  const coachConfigs = useMemo(() => normaliseCoachConfigs(), []);

  const [loginSession, setLoginSession] = useState<LoginSession | null>(null);
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [isAuthenticating, setIsAuthenticating] = useState(true);

  const [selectedCoachId, setSelectedCoachId] = useState<number>(coachConfigs[0]?.id ?? 1);
  const [teamsByCoach, setTeamsByCoach] = useState<TeamsByCoach>(() =>
    createTeamsByCoach(coachConfigs)
  );
  const [submitMessage, setSubmitMessage] = useState<string>("");
  const [isLoadingTeam, setIsLoadingTeam] = useState(false);
  const [isSavingTeam, setIsSavingTeam] = useState(false);
    const [isLoadingLastTeam, setIsLoadingLastTeam] = useState(false);
  const [opponentTeam, setOpponentTeam] = useState<TeamState | null>(null);
  const [opponentCoachName, setOpponentCoachName] = useState<string>("");
  const [isLoadingOpponentTeam, setIsLoadingOpponentTeam] = useState(false);
  const [manualTeamLockout, setManualTeamLockout] = useState(false);
  const [lockoutScheduleEnabled, setLockoutScheduleEnabled] = useState(false);
  const [lockoutScheduleDay, setLockoutScheduleDay] = useState<WeekdayName>(DEFAULT_LOCKOUT_DAY);
  const [lockoutScheduleTime, setLockoutScheduleTime] = useState(DEFAULT_LOCKOUT_TIME);
  const [lockoutScheduleTimezone, setLockoutScheduleTimezone] = useState(
    DEFAULT_LOCKOUT_TIMEZONE
  );
  const [lockoutScheduleAt, setLockoutScheduleAt] = useState<string | null>(null);
  const [currentAflRound, setCurrentAflRound] = useState<number | null>(null);
  const [latestTeamListRound, setLatestTeamListRound] = useState<number | null>(null);
  const [currentSuper8Round, setCurrentSuper8Round] = useState<number | null>(null);
  const [finalsWeekOneEligibleNames, setFinalsWeekOneEligibleNames] = useState<Set<string>>(
    new Set(),
  );
  const [isFinalsWeekOne, setIsFinalsWeekOne] = useState(false);
  const [weeklyTeamListRows, setWeeklyTeamListRows] = useState<TeamListRow[]>([]);
  const [weeklyTeamListError, setWeeklyTeamListError] = useState("");
  const [isLoadingWeeklyTeamLists, setIsLoadingWeeklyTeamLists] = useState(false);
  const [aflFixtureRows, setAflFixtureRows] = useState<AflFixtureRow[]>([]);
  const [isTogglingLockout, setIsTogglingLockout] = useState(false);
  const [isSavingLockoutSchedule, setIsSavingLockoutSchedule] = useState(false);
  const [lockoutClockTick, setLockoutClockTick] = useState(() => Date.now());
  const [loadedCoachIds, setLoadedCoachIds] = useState<Record<number, boolean>>({});
  const [submittedCoachIds, setSubmittedCoachIds] = useState<Record<number, boolean>>({});
  const [coachMetaById, setCoachMetaById] = useState<Record<number, CoachMeta>>({});
  const [dirtyCoachIds, setDirtyCoachIds] = useState<Record<number, boolean>>({});
  const [saveIndicatorByCoachId, setSaveIndicatorByCoachId] = useState<
    Record<number, SaveIndicatorState>
  >({});
  const autoSaveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const changeVersionByCoachIdRef = useRef<Record<number, number>>({});
  const lastScheduledLockoutActiveRef = useRef(false);
  const lastSnapshotLockoutAtRef = useRef<string | null>(null);
  const snapshotInFlightRef = useRef(false);

  const isAdmin = loginSession?.role === "admin";

  const scheduledTeamLockoutActive = useMemo(
    () =>
      isScheduledLockoutActive({
        enabled: lockoutScheduleEnabled,
        lockoutAt: lockoutScheduleAt,
      }),
    [lockoutClockTick, lockoutScheduleAt, lockoutScheduleEnabled]
  );

  const effectiveLockoutCause = getEffectiveLockoutCause(
    manualTeamLockout,
    scheduledTeamLockoutActive
  );
  const isTeamLocked = effectiveLockoutCause !== "none";
  const lockoutModeText = getEffectiveLockoutText(effectiveLockoutCause);

  const firstBounce = seasonYear === 2027;
  const roundGames = aflFixtureRows.filter(game =>
    game.season_year === seasonYear && game.afl_round === currentAflRound);
  const expectedGames = currentAflRound === 13 ? 8 :
    currentAflRound && currentAflRound >= 11 && currentAflRound <= 15 ? 7 : 9;
  const openingTime = currentAflRound && currentAflRound <= 24 &&
    roundGames.length === expectedGames && roundGames.every(game =>
      game.status && ["SCHEDULED","LIVE","POST_GAME","POSTGAME","CONCLUDED","COMPLETED"].includes(game.status) &&
      game.utc_start_time && Number.isFinite(Date.parse(game.utc_start_time)))
    ? roundGames[0].utc_start_time : null;
  const bounceLabel = (at: string | null) => at
    ? new Intl.DateTimeFormat("en-AU", {
        timeZone: DEFAULT_LOCKOUT_TIMEZONE, weekday: "short", day: "numeric",
        month: "short", hour: "numeric", minute: "2-digit", timeZoneName: "short",
      }).format(new Date(at))
    : "Pending confirmed AFL times";
  const lockoutScheduleSummary = firstBounce
    ? lockoutScheduleEnabled ? "First bounce • " + bounceLabel(lockoutScheduleAt) : "Schedule OFF"
    : formatScheduleSummary({
    enabled: lockoutScheduleEnabled,
    lockoutDay: lockoutScheduleDay,
    lockoutTime: lockoutScheduleTime,
    lockoutTimezone: lockoutScheduleTimezone,
    lockoutAt: lockoutScheduleAt,
  });

  const countdownLabel = useMemo(
    () =>
      getCountdownLabel({
        enabled: lockoutScheduleEnabled,
        lockoutAt: lockoutScheduleAt,
        scheduledLockoutActive: scheduledTeamLockoutActive,
      }),
    [lockoutClockTick, lockoutScheduleAt, lockoutScheduleEnabled, scheduledTeamLockoutActive]
  );

  const selectedCoach =
    coachConfigs.find((coach) => coach.id === selectedCoachId) ?? coachConfigs[0];
  const selectedCoachTeamName = COACH_TEAM_NAMES[selectedCoach?.id] ?? selectedCoach?.name ?? "Coach";
  const playerStatusRound = latestTeamListRound ?? currentAflRound;

  const teamState = teamsByCoach[selectedCoachId] ?? emptyTeamState();
  const coachPool = getCoachPool(selectedCoach);
  const selectedOnFieldCount = POSITIONS.reduce(
    (total, position) => total + teamState[position].onField.length,
    0
  );
  const requiredOnFieldCount = selectedCoach
    ? POSITIONS.reduce((total, position) => total + selectedCoach.slots[position], 0)
    : 0;
  const selectedEmergencyCount = POSITIONS.reduce(
    (total, position) => total + teamState[position].emergencies.length,
    0
  );
  const allowedEmergencyCount = selectedCoach
    ? POSITIONS.reduce(
        (total, position) => total + selectedCoach.emergencyLimits[position],
        0
      )
    : 0;
  const selectedPlayerNames = getAllSelectedPlayers(teamState);
  const isSelectedTeamReady = Boolean(
    selectedCoach &&
      selectedOnFieldCount === requiredOnFieldCount &&
      selectedEmergencyCount <= allowedEmergencyCount &&
      new Set(selectedPlayerNames).size === selectedPlayerNames.length
  );

  const canViewSelectedCoach = Boolean(
    selectedCoach && loginSession && (isAdmin || loginSession.coachId === selectedCoach.id)
  );

  const canEditSelectedCoach = Boolean(
    selectedCoach &&
      loginSession &&
      !isLoadingTeam &&
      canViewSelectedCoach &&
      !Boolean(submittedCoachIds[selectedCoach.id]) &&
      (isAdmin || !isTeamLocked) &&
      (!isFinalsWeekOne ||
        finalsWeekOneEligibleNames.has(
          (FINALS_TEAM_NAMES[selectedCoach.id] ?? selectedCoach.name).trim().toLowerCase(),
        ))
  );

  const canUnlockSelectedCoach = Boolean(
    selectedCoach &&
      loginSession &&
      !isLoadingTeam &&
      canViewSelectedCoach &&
      Boolean(submittedCoachIds[selectedCoach.id]) &&
      (isAdmin || !isTeamLocked)
  );

  const getSelectedPlayerStatus = useCallback(
    (playerName: string): PlayerStatus | null => {
      if (
        typeof playerStatusRound !== "number" ||
        !Number.isFinite(playerStatusRound) ||
        playerStatusRound < 1
      ) {
        return null;
      }

      return getPlayerStatus(playerName, playerStatusRound, weeklyTeamListRows);
    },
    [playerStatusRound, weeklyTeamListRows]
  );

  const playerLookup = useMemo(() => {
    const lookup = new Map<string, { name: string; club: string; number: number }>();

    for (const position of POSITIONS) {
      for (const player of coachPool[position]) {
        lookup.set(player.name, {
          name: player.name,
          club: player.club,
          number: player.number,
        });
      }
    }

    return lookup;
  }, [coachPool]);

  const fixtureByClubCode = useMemo(
    () => fixtureLabels(aflFixtureRows, seasonYear, currentAflRound),
    [aflFixtureRows, seasonYear, currentAflRound]
  );

  const resetSessionScopedState = useCallback(() => {
    setLoadedCoachIds({});
    setSubmittedCoachIds({});
    setCoachMetaById({});
    setDirtyCoachIds({});
    setSaveIndicatorByCoachId({});
    setSubmitMessage("");
    setTeamsByCoach(createTeamsByCoach(coachConfigs));
    changeVersionByCoachIdRef.current = {};
  }, [coachConfigs]);

  const loadProfileForUser = useCallback(
    async (userId: string, email: string): Promise<LoginSession | null> => {
      const { data, error } = await supabase
        .from("profiles")
        .select("id, role, coach_id, coach_name")
        .eq("id", userId)
        .eq("environment", APP_ENV)
        .maybeSingle();

      if (error) {
        setLoginError(`Profile load failed: ${error.message}`);
        return null;
      }

      let profile = data as UserProfileRow | null;

      if (!profile && APP_ENV === "preview") {
        const { data: productionData, error: productionError } = await supabase
          .from("profiles")
          .select("id, role, coach_id, coach_name")
          .eq("id", userId)
          .eq("environment", "production")
          .maybeSingle();
        if (productionError) {
          setLoginError(`Profile load failed: ${productionError.message}`);
          return null;
        }
        profile = productionData as UserProfileRow | null;
      }

      if (!profile) {
        setLoginError("No profile found for this user.");
        return null;
      }

      if (profile.role === "coach" && !profile.coach_id) {
        setLoginError("Coach profile is missing coach_id.");
        return null;
      }

      return {
        userId,
        email,
        role: profile.role,
        coachId: profile.coach_id,
        coachName:
          profile.coach_name?.trim() ||
          (profile.role === "admin"
            ? "Admin"
            : `Coach ${profile.coach_id ?? ""}`.trim()),
      };
    },
    []
  );

  useEffect(() => {
    let isMounted = true;

    async function bootstrapAuth() {
      setIsAuthenticating(true);
      setLoginError("");

      const {
        data: { session },
        error,
      } = await supabase.auth.getSession();

      if (!isMounted) return;

      if (error) {
        setLoginError(`Session check failed: ${error.message}`);
        setIsAuthenticating(false);
        return;
      }

      if (!session?.user) {
        setLoginSession(null);
        setIsAuthenticating(false);
        return;
      }

      const nextSession = await loadProfileForUser(session.user.id, session.user.email ?? "");

      if (!isMounted) return;

      if (nextSession) {
        setLoginSession(nextSession);

        if (nextSession.role === "coach" && nextSession.coachId) {
          setSelectedCoachId(nextSession.coachId);
        }
      } else {
        setLoginSession(null);
      }

      setIsAuthenticating(false);
    }

    void bootstrapAuth();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      void (async () => {
        if (!isMounted) return;

        if (!session?.user) {
          setLoginSession(null);
          resetSessionScopedState();
          setIsAuthenticating(false);
          router.replace("/login");
          return;
        }

        const nextSession = await loadProfileForUser(session.user.id, session.user.email ?? "");

        if (!isMounted) return;

        if (nextSession) {
          setLoginSession(nextSession);

          if (nextSession.role === "coach" && nextSession.coachId) {
            setSelectedCoachId(nextSession.coachId);
          }
        } else {
          setLoginSession(null);
          router.replace("/login");
        }

        setIsAuthenticating(false);
      })();
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, [loadProfileForUser, resetSessionScopedState, router]);

  useEffect(() => {
    if (!isAuthenticating && !loginSession) {
      router.replace("/login");
    }
  }, [isAuthenticating, loginSession, router]);

  useEffect(() => {
    if (!loginSession) return;

    if (loginSession.role === "coach" && loginSession.coachId) {
      setSelectedCoachId(loginSession.coachId);
    }
  }, [loginSession]);

  const applyAppSettings = useCallback((row: AppSettingsRow) => {
    setManualTeamLockout(Boolean(row.team_lockout));
    setLockoutScheduleEnabled(Boolean(row.lockout_enabled));
    setLockoutScheduleDay(normaliseWeekday(row.lockout_day));
    setLockoutScheduleTime(normaliseTimeValue(row.lockout_time));
    setLockoutScheduleTimezone(row.lockout_timezone || DEFAULT_LOCKOUT_TIMEZONE);
    setLockoutScheduleAt(row.lockout_at ?? null);
    setCurrentAflRound(
      typeof row.current_afl_round === "number" && Number.isFinite(row.current_afl_round)
        ? row.current_afl_round
        : null
    );
    setLatestTeamListRound(
      typeof row.latest_team_list_round === "number" &&
        Number.isFinite(row.latest_team_list_round)
        ? row.latest_team_list_round
        : null
    );
    setCurrentSuper8Round(
      typeof row.current_super8_round === "number" && Number.isFinite(row.current_super8_round)
        ? row.current_super8_round
        : null
    );
  }, []);

  const refreshAppSettings = useCallback(async () => {
    const settings = await loadAppSettings();
    applyAppSettings(settings);
    setLockoutClockTick(Date.now());
  }, [applyAppSettings]);

  const getSnapshotRoundNumber = useCallback(async (): Promise<number> => {
    if (
      typeof currentSuper8Round === "number" &&
      Number.isFinite(currentSuper8Round) &&
      currentSuper8Round > 0
    ) {
      return currentSuper8Round;
    }

    if (
      typeof currentAflRound === "number" &&
      Number.isFinite(currentAflRound) &&
      currentAflRound > 0
    ) {
      const { data, error } = await supabase
        .from("season_fixture")
        .select("competition_round")
        .eq("environment", APP_ENV)
        .eq("season_year", seasonYear)
        .eq("afl_round", currentAflRound)
        .order("competition_round", { ascending: false })
        .limit(1);

      if (!error) {
        const fixtureRound = Number(data?.[0]?.competition_round ?? 0);

        if (Number.isFinite(fixtureRound) && fixtureRound > 0) {
          return fixtureRound;
        }
      }
    }

    return 1;
  }, [currentAflRound, currentSuper8Round, seasonYear]);

  const createScheduledLockoutSnapshot = useCallback(async () => {
    if (seasonYear === null) {
      return;
    }

    if (!lockoutScheduleAt) {
      return;
    }

    if (snapshotInFlightRef.current) {
      return;
    }

    if (lastSnapshotLockoutAtRef.current === lockoutScheduleAt) {
      return;
    }

    snapshotInFlightRef.current = true;

    try {
      const snapshotRoundNumber = await getSnapshotRoundNumber();

      const { data: selectionRows, error: selectionError } = await supabase
        .from("coach_team_selections")
        .select(
          "coach_id, coach_name, team_data, is_submitted, submitted_at, updated_at, environment"
        )
        .eq("environment", APP_ENV)
        .eq("season_year", seasonYear);

      if (selectionError) {
        setSubmitMessage(`Auto snapshot load failed: ${selectionError.message}`);
        return;
      }

      const selectionMap = new Map<number, SavedTeamRow>();

      for (const row of (selectionRows ?? []) as SavedTeamRow[]) {
        selectionMap.set(row.coach_id, row);
      }

      const snapshotCreatedAt = new Date().toISOString();
      const snapshotSeasonYear = seasonYear;
      const snapshotRows: RoundSubmissionRow[] = coachConfigs.map((coach) => {
        const existingRow = selectionMap.get(coach.id);

        return {
          coach_id: coach.id,
          coach_name: existingRow?.coach_name ?? coach.name,
          team_data: sanitiseTeamState(
            existingRow?.team_data,
            getPlayersForCoach({ coachId: coach.id, coachName: coach.name })
          ),
          is_submitted: Boolean(existingRow?.is_submitted),
          submitted_at: existingRow?.submitted_at ?? null,
          updated_at: existingRow?.updated_at ?? null,
          environment: APP_ENV,
          season_year: snapshotSeasonYear,
          round_number: snapshotRoundNumber,
          afl_round: currentAflRound,
          lockout_at: lockoutScheduleAt,
          snapshot_created_at: snapshotCreatedAt,
        };
      });

      const { error: upsertError } = await supabase
        .from("round_submissions")
        .upsert(snapshotRows, {
          onConflict: "environment,season_year,coach_id,round_number",
        });

      if (upsertError) {
        setSubmitMessage(`Auto snapshot save failed: ${upsertError.message}`);
        return;
      }

      lastSnapshotLockoutAtRef.current = lockoutScheduleAt;
      setSubmitMessage(`Scheduled lockout snapshot created for Super 8 round ${snapshotRoundNumber}.`);
    } finally {
      snapshotInFlightRef.current = false;
    }
  }, [coachConfigs, currentAflRound, getSnapshotRoundNumber, lockoutScheduleAt, seasonYear]);

  useEffect(() => {
    let isMounted = true;

    async function initialLoadAppSettings() {
      const settings = await loadAppSettings();

      if (!isMounted) return;
      applyAppSettings(settings);
      setLockoutClockTick(Date.now());
    }

    void initialLoadAppSettings();

    return () => {
      isMounted = false;
    };
  }, [applyAppSettings]);

  useEffect(() => {
    let mounted = true;
    async function loadFinalsEligibility() {
      const weekOneActive =
        getFinalsWeekForCompetitionRound(currentSuper8Round) === 1 ||
        getFinalsWeekForAflRound(currentAflRound) === 1;
      if (mounted) setIsFinalsWeekOne(weekOneActive);

      if (!weekOneActive) {
        if (mounted) setFinalsWeekOneEligibleNames(new Set());
        return;
      }
      const { data } = await supabase
        .from("super8_match_results")
        .select("round_number, coach_1_name, coach_1_score, coach_2_name, coach_2_score")
        .eq("environment", APP_ENV)
        .eq("season_year", seasonYear)
        .lte("round_number", 14);
      if (!mounted) return;
      setFinalsWeekOneEligibleNames(
        new Set(
          buildFinalsSeeds(data ?? [])
            .filter((team) => team.seed !== 1)
            .map((team) => team.name.trim().toLowerCase()),
        ),
      );
    }
    void loadFinalsEligibility();
    return () => {
      mounted = false;
    };
  }, [currentAflRound, currentSuper8Round, seasonYear]);

  useEffect(() => {
    let isMounted = true;

    async function loadWeeklyTeamLists() {
      if (
        typeof playerStatusRound !== "number" ||
        !Number.isFinite(playerStatusRound) ||
        playerStatusRound < 1
      ) {
        setWeeklyTeamListRows([]);
        setWeeklyTeamListError("");
        setIsLoadingWeeklyTeamLists(false);
        return;
      }

      setIsLoadingWeeklyTeamLists(true);
      setWeeklyTeamListError("");

      const { data, error } = await supabase
        .from("weekly_team_lists")
        .select("round, player_name, afl_team, role1, role2")
        .eq("environment", APP_ENV)
        .eq("season_year", seasonYear)
        .eq("round", playerStatusRound);

      if (!isMounted) return;

      if (error) {
        setWeeklyTeamListRows([]);
        setWeeklyTeamListError(error.message);
        setIsLoadingWeeklyTeamLists(false);
        return;
      }

      setWeeklyTeamListRows((data ?? []) as TeamListRow[]);
      setIsLoadingWeeklyTeamLists(false);
    }

    void loadWeeklyTeamLists();

    return () => {
      isMounted = false;
    };
  }, [playerStatusRound, seasonYear]);

  useEffect(() => {
    let isMounted = true;

    async function loadAflFixtures() {
      if (
        typeof currentAflRound !== "number" ||
        !Number.isFinite(currentAflRound) ||
        currentAflRound < 1
      ) {
        setAflFixtureRows([]);
        return;
      }

      const { data, error } = await supabase
        .from("afl_matches")
        .select(
          "season_year, afl_round, status, home_app_team_code, away_app_team_code, home_team_name, away_team_name, utc_start_time, venue"
        )
        .eq("environment", APP_ENV)
        .eq("season_year", seasonYear)
        .eq("afl_round", currentAflRound)
        .order("utc_start_time", { ascending: true });

      if (!isMounted) return;

      setAflFixtureRows(error ? [] : ((data ?? []) as AflFixtureRow[]));
    }

    void loadAflFixtures();

    return () => {
      isMounted = false;
    };
  }, [currentAflRound, seasonYear]);

  useEffect(() => {
    const channel = supabase
      .channel(`app-settings-${APP_ENV}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "app_settings",
          filter: `environment=eq.${APP_ENV}`,
        },
        () => {
          void refreshAppSettings();
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [refreshAppSettings]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      setLockoutClockTick(Date.now());
    }, LOCKOUT_TICK_MS);

    return () => {
      window.clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    if (!lockoutScheduleEnabled || !lockoutScheduleAt) {
      lastScheduledLockoutActiveRef.current = false;
      return;
    }

    const hasJustBecomeScheduledLocked =
      scheduledTeamLockoutActive && !lastScheduledLockoutActiveRef.current;

    lastScheduledLockoutActiveRef.current = scheduledTeamLockoutActive;

    if (!hasJustBecomeScheduledLocked) {
      return;
    }

    void createScheduledLockoutSnapshot();
  }, [
    createScheduledLockoutSnapshot,
    lockoutScheduleAt,
    lockoutScheduleEnabled,
    scheduledTeamLockoutActive,
  ]);

  useEffect(() => {
    if (!lockoutScheduleAt || scheduledTeamLockoutActive) {
      return;
    }

    if (lastSnapshotLockoutAtRef.current !== lockoutScheduleAt) {
      return;
    }

    snapshotInFlightRef.current = false;
  }, [lockoutScheduleAt, scheduledTeamLockoutActive]);

  useEffect(() => {
    async function loadCoachTeam() {
      if (!selectedCoach) return;
      if (!loginSession) return;
      if (loadedCoachIds[selectedCoach.id]) return;

      setIsLoadingTeam(true);

      const { data, error } = await supabase
        .from("coach_team_selections")
        .select(
          "coach_id, coach_name, team_data, is_submitted, submitted_at, updated_at, environment"
        )
        .eq("coach_id", selectedCoach.id)
        .eq("environment", APP_ENV)
        .eq("season_year", seasonYear)
        .maybeSingle();

      if (error) {
        setSubmitMessage(`Load failed: ${error.message}`);
        setIsLoadingTeam(false);
        return;
      }

      const row = data as SavedTeamRow | null;

      if (row?.team_data) {
        const cleanTeam = sanitiseTeamState(row.team_data, getCoachPool(selectedCoach));

        setTeamsByCoach((prev) => ({
          ...prev,
          [selectedCoach.id]: cleanTeam,
        }));
      }

      setSubmittedCoachIds((prev) => ({
        ...prev,
        [selectedCoach.id]: Boolean(row?.is_submitted),
      }));

      setCoachMetaById((prev) => ({
        ...prev,
        [selectedCoach.id]: {
          updatedAt: row?.updated_at ?? null,
          submittedAt: row?.submitted_at ?? null,
        },
      }));

      setLoadedCoachIds((prev) => ({
        ...prev,
        [selectedCoach.id]: true,
      }));

      changeVersionByCoachIdRef.current[selectedCoach.id] = 0;

      setDirtyCoachIds((prev) => ({
        ...prev,
        [selectedCoach.id]: false,
      }));

      setSaveIndicatorByCoachId((prev) => ({
        ...prev,
        [selectedCoach.id]: "saved",
      }));

      setIsLoadingTeam(false);
    }

    void loadCoachTeam();
  }, [selectedCoach, loadedCoachIds, loginSession, seasonYear]);

  useEffect(() => {
    async function loadAllCoachTeamsForAdmin() {
      if (!loginSession || !isAdmin) return;

      setIsLoadingTeam(true);

      const { data, error } = await supabase
        .from("coach_team_selections")
        .select(
          "coach_id, coach_name, team_data, is_submitted, submitted_at, updated_at, environment"
        )
        .eq("environment", APP_ENV)
        .eq("season_year", seasonYear);

      if (error) {
        setSubmitMessage(`Admin summary load failed: ${error.message}`);
        setIsLoadingTeam(false);
        return;
      }

      const rows = (data ?? []) as SavedTeamRow[];

      if (rows.length > 0) {
        setTeamsByCoach((prev) => {
          const next = { ...prev };

          for (const row of rows) {
            const coach = coachConfigs.find((item) => item.id === row.coach_id);
            next[row.coach_id] = sanitiseTeamState(row.team_data, getCoachPool(coach));
          }

          return next;
        });

        setLoadedCoachIds((prev) => {
          const next = { ...prev };

          for (const row of rows) {
            next[row.coach_id] = true;
          }

          return next;
        });

        setSubmittedCoachIds((prev) => {
          const next = { ...prev };

          for (const row of rows) {
            next[row.coach_id] = Boolean(row.is_submitted);
          }

          return next;
        });

        setCoachMetaById((prev) => {
          const next = { ...prev };

          for (const row of rows) {
            next[row.coach_id] = {
              updatedAt: row.updated_at ?? null,
              submittedAt: row.submitted_at ?? null,
            };
          }

          return next;
        });

        setDirtyCoachIds((prev) => {
          const next = { ...prev };

          for (const row of rows) {
            next[row.coach_id] = false;
            changeVersionByCoachIdRef.current[row.coach_id] = 0;
          }

          return next;
        });

        setSaveIndicatorByCoachId((prev) => {
          const next = { ...prev };

          for (const row of rows) {
            next[row.coach_id] = "saved";
          }

          return next;
        });
      }

      setIsLoadingTeam(false);
    }

    void loadAllCoachTeamsForAdmin();
  }, [loginSession, isAdmin, seasonYear]);

  useEffect(() => {
    async function loadOpponentTeam() {
      if (!loginSession) return;
      if (isAdmin) return;
      if (!selectedCoach) return;

      if (!isTeamLocked) {
        setOpponentTeam(null);
        setOpponentCoachName("");
        return;
      }

      const opponentCoachId = OPPONENT_MAP[selectedCoach.id];

      if (!opponentCoachId) {
        setOpponentTeam(null);
        setOpponentCoachName("");
        return;
      }

      const opponentCoach = coachConfigs.find((coach) => coach.id === opponentCoachId);

      setIsLoadingOpponentTeam(true);

      const { data, error } = await supabase
        .from("coach_team_selections")
        .select(
          "coach_id, coach_name, team_data, is_submitted, submitted_at, updated_at, environment"
        )
        .eq("coach_id", opponentCoachId)
        .eq("environment", APP_ENV)
        .eq("season_year", seasonYear)
        .maybeSingle();

      if (error) {
        setSubmitMessage(`Opponent team load failed: ${error.message}`);
        setOpponentTeam(null);
        setOpponentCoachName(opponentCoach?.name ?? "");
        setIsLoadingOpponentTeam(false);
        return;
      }

      const row = data as SavedTeamRow | null;

      setOpponentTeam(
        row?.team_data
          ? sanitiseTeamState(row.team_data, getCoachPool(opponentCoach))
          : emptyTeamState()
      );
      setOpponentCoachName(row?.coach_name ?? opponentCoach?.name ?? `Coach ${opponentCoachId}`);
      setIsLoadingOpponentTeam(false);
    }

    void loadOpponentTeam();
  }, [coachConfigs, isAdmin, isTeamLocked, loginSession, selectedCoach]);

  function getPlayerClub(playerName: string): string {
    return playerLookup.get(playerName)?.club ?? "";
  }

  function getPlayerFixtureText(playerClub: string): string {
    return fixtureByClubCode.get(getAflAppTeamCode(playerClub)) ?? "";
  }

  function getSelectedPlayerStatusTooltip(playerName: string): string | undefined {
    const status = getSelectedPlayerStatus(playerName);

    if (!status) {
      return undefined;
    }

    if (status !== "Not Playing") {
      return status;
    }

    if (
      typeof currentAflRound !== "number" ||
      !Number.isFinite(currentAflRound) ||
      currentAflRound < 1
    ) {
      return status;
    }

    const playerClub = getPlayerClub(playerName);
    const isTeamAnnounced = isAflTeamAnnouncedForRound(
      currentAflRound,
      weeklyTeamListRows,
      playerClub
    );

    return isTeamAnnounced ? "Not playing (team announced)" : "Team not announced yet";
  }

  const setCoachDirtyState = useCallback((coachId: number, nextState: SaveIndicatorState) => {
    setSaveIndicatorByCoachId((prev) => ({
      ...prev,
      [coachId]: nextState,
    }));
  }, []);

  const getCoachChangeVersion = useCallback((coachId: number): number => {
    return changeVersionByCoachIdRef.current[coachId] ?? 0;
  }, []);

  const markCoachAsDirty = useCallback(
    (coachId: number) => {
      changeVersionByCoachIdRef.current[coachId] = getCoachChangeVersion(coachId) + 1;

      setDirtyCoachIds((prev) => ({
        ...prev,
        [coachId]: true,
      }));

      setCoachDirtyState(coachId, "unsaved");
    },
    [getCoachChangeVersion, setCoachDirtyState]
  );

  const markCoachAsSaved = useCallback(
    (coachId: number, expectedVersion?: number) => {
      if (
        typeof expectedVersion === "number" &&
        getCoachChangeVersion(coachId) !== expectedVersion
      ) {
        setCoachDirtyState(coachId, "unsaved");
        return false;
      }

      setDirtyCoachIds((prev) => ({
        ...prev,
        [coachId]: false,
      }));

      setCoachDirtyState(coachId, "saved");
      return true;
    },
    [getCoachChangeVersion, setCoachDirtyState]
  );

  function updateCoachTeamState(nextTeamState: TeamState) {
    setTeamsByCoach((prev) => ({
      ...prev,
      [selectedCoachId]: nextTeamState,
    }));

    markCoachAsDirty(selectedCoachId);
    setSubmitMessage("");
  }

  async function handleLogin(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const email = loginEmail.trim();
    const password = loginPassword;

    if (!email) {
      setLoginError("Enter your email.");
      return;
    }

    if (!password) {
      setLoginError("Enter your password.");
      return;
    }

    setLoginError("");
    setIsAuthenticating(true);

    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error) {
      setLoginError(error.message);
      setIsAuthenticating(false);
      return;
    }

    const {
      data: { session },
      error: sessionError,
    } = await supabase.auth.getSession();

    if (sessionError || !session?.user) {
      setLoginError(sessionError?.message ?? "Login failed.");
      setIsAuthenticating(false);
      return;
    }

    const nextSession = await loadProfileForUser(session.user.id, session.user.email ?? "");

    if (!nextSession) {
      await supabase.auth.signOut();
      setIsAuthenticating(false);
      return;
    }

    setLoginSession(nextSession);
    resetSessionScopedState();

    if (nextSession.role === "coach" && nextSession.coachId) {
      setSelectedCoachId(nextSession.coachId);
    }

    setLoginEmail("");
    setLoginPassword("");
    setIsAuthenticating(false);
    router.replace("/select-team");
  }

  async function handleLogout() {
    setIsAuthenticating(true);
    await supabase.auth.signOut();
    resetSessionScopedState();
    setLoginSession(null);
    setIsAuthenticating(false);
    router.replace("/login");
  }

  function handleCoachChange(nextCoachId: number) {
    if (!loginSession) return;

    if (!isAdmin && loginSession.coachId !== nextCoachId) {
      return;
    }

    if (nextCoachId === selectedCoachId) return;

    if (dirtyCoachIds[selectedCoachId]) {
      const currentCoachName =
        coachConfigs.find((coach) => coach.id === selectedCoachId)?.name ?? "this coach";
      const nextCoachName =
        coachConfigs.find((coach) => coach.id === nextCoachId)?.name ?? "the selected coach";
      const confirmed = window.confirm(
        `${currentCoachName}'s team has unsaved changes. Switch to ${nextCoachName} anyway?`
      );

      if (!confirmed) return;
    }

    setSelectedCoachId(nextCoachId);
    setSubmitMessage("");
  }

  function getAvailablePlayersForPosition(position: PositionKey): CoachPlayerPool[PositionKey] {
    return coachPool[position].filter((player) => !isPlayerAlreadySelected(teamState, player.name));
  }

  function handleAddPlayer(
    position: PositionKey,
    slotType: keyof PositionState,
    playerName: string
  ) {
    if (!selectedCoach) return;
    if (isSavingTeam) return;
    if (!canEditSelectedCoach) return;

    const nextState = removePlayerFromAllSlots(teamState, playerName);
    nextState[position][slotType] = [...nextState[position][slotType], playerName];
    updateCoachTeamState(nextState);
  }

  function handleRemovePlayer(
    position: PositionKey,
    slotType: keyof PositionState,
    playerName: string
  ) {
    if (!selectedCoach) return;
    if (isSavingTeam) return;
    if (!canEditSelectedCoach) return;

    const nextState = structuredClone(teamState) as TeamState;
    nextState[position][slotType] = nextState[position][slotType].filter(
      (name) => name !== playerName
    );
    updateCoachTeamState(nextState);
  }

  function handleMoveOnFieldUp(position: PositionKey, index: number) {
    if (!selectedCoach) return;
    if (isSavingTeam) return;
    if (!canEditSelectedCoach) return;
    if (index <= 0) return;

    const nextState = structuredClone(teamState) as TeamState;
    nextState[position].onField = moveItem(nextState[position].onField, index, index - 1);
    updateCoachTeamState(nextState);
  }

  function handleMoveOnFieldDown(position: PositionKey, index: number) {
    if (!selectedCoach) return;
    if (isSavingTeam) return;
    if (!canEditSelectedCoach) return;
    if (index >= teamState[position].onField.length - 1) return;

    const nextState = structuredClone(teamState) as TeamState;
    nextState[position].onField = moveItem(nextState[position].onField, index, index + 1);
    updateCoachTeamState(nextState);
  }

  function handleMoveEmergencyUp(position: PositionKey, index: number) {
    if (!selectedCoach) return;
    if (isSavingTeam) return;
    if (!canEditSelectedCoach) return;
    if (index <= 0) return;

    const nextState = structuredClone(teamState) as TeamState;
    nextState[position].emergencies = moveItem(
      nextState[position].emergencies,
      index,
      index - 1
    );
    updateCoachTeamState(nextState);
  }

  function handleMoveEmergencyDown(position: PositionKey, index: number) {
    if (!selectedCoach) return;
    if (isSavingTeam) return;
    if (!canEditSelectedCoach) return;
    if (index >= teamState[position].emergencies.length - 1) return;

    const nextState = structuredClone(teamState) as TeamState;
    nextState[position].emergencies = moveItem(
      nextState[position].emergencies,
      index,
      index + 1
    );
    updateCoachTeamState(nextState);
  }

  function handleResetCoachTeam() {
    if (!selectedCoach) return;
    if (isSavingTeam) return;
    if (!canEditSelectedCoach) return;

    updateCoachTeamState(emptyTeamState());
    setSubmitMessage(`Team reset for ${selectedCoach.name}. Save it again when ready.`);
  }

  async function handleUseLastWeekTeam() {
    if (!selectedCoach) return;
    if (!loginSession) return;
    if (!canEditSelectedCoach) return;

    const confirmed = window.confirm(
      "Replace your current team with last week's team?"
    );

    if (!confirmed) return;

    setIsLoadingLastTeam(true);
    setSubmitMessage("Loading last week's team...");

    try {
      const currentRoundNumber = await getSnapshotRoundNumber();
      const previousRoundNumber = getExactPreviousRound(currentRoundNumber);

      if (previousRoundNumber === null) {
        setSubmitMessage(
          `No previous Super 8 round exists before round ${currentRoundNumber}.`
        );
        setIsLoadingLastTeam(false);
        return;
      }

      const { data, error } = await supabase
        .from("round_submissions")
        .select(
          "team_data, round_number, afl_round, submitted_at, snapshot_created_at, is_submitted"
        )
        .eq("coach_id", selectedCoach.id)
        .eq("environment", APP_ENV)
        .eq("season_year", seasonYear)
        .eq("round_number", previousRoundNumber)
        .eq("is_submitted", true)
        .order("submitted_at", { ascending: false, nullsFirst: false })
        .order("snapshot_created_at", { ascending: false })
        .limit(1);

      if (error) throw error;

      if (!data || data.length === 0) {
        setSubmitMessage(
          `No submitted team was found for ${selectedCoach.name} in Super 8 round ${previousRoundNumber}.`
        );
        setIsLoadingLastTeam(false);
        return;
      }

      const lastTeam = sanitiseTeamState(data[0].team_data, getCoachPool(selectedCoach));

      setTeamsByCoach((prev) => ({
        ...prev,
        [selectedCoach.id]: lastTeam,
      }));

      setLoadedCoachIds((prev) => ({
        ...prev,
        [selectedCoach.id]: true,
      }));

      setSubmittedCoachIds((prev) => ({
        ...prev,
        [selectedCoach.id]: false,
      }));

      setCoachMetaById((prev) => ({
        ...prev,
        [selectedCoach.id]: {
          ...prev[selectedCoach.id],
          updatedAt: prev[selectedCoach.id]?.updatedAt ?? null,
          submittedAt: null,
        },
      }));

      markCoachAsDirty(selectedCoach.id);
      const previousAflRound = Number(data[0].afl_round);
      const aflRoundLabel =
        Number.isFinite(previousAflRound) && previousAflRound > 0
          ? ` / AFL round ${previousAflRound}`
          : "";
      setSubmitMessage(
        `Last round loaded: Super 8 round ${previousRoundNumber}${aflRoundLabel}. Save or submit when ready.`
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unknown error loading last week's team.";
      setSubmitMessage(`Failed to load last week's team: ${message}`);
    }

    setIsLoadingLastTeam(false);
  }

  function validateTeamState(
    coach: CoachConfigShape | undefined,
    team: TeamState
  ): { valid: boolean; errors: string[] } {
    if (!coach) {
      return { valid: false, errors: ["No coach selected."] };
    }

    const errors: string[] = [];

    for (const position of POSITIONS) {
      const onFieldRequired = coach.slots[position];
      const emergenciesAllowed = coach.emergencyLimits[position];
      const onFieldCount = team[position].onField.length;
      const emergencyCount = team[position].emergencies.length;

      if (onFieldCount !== onFieldRequired) {
        errors.push(
          `${position}: on-field requires ${onFieldRequired}, currently ${onFieldCount}.`
        );
      }

      if (emergencyCount > emergenciesAllowed) {
        errors.push(
          `${position}: emergencies allow ${emergenciesAllowed}, currently ${emergencyCount}.`
        );
      }
    }

    const allPlayers = getAllSelectedPlayers(team);
    const uniquePlayers = new Set(allPlayers);

    if (allPlayers.length !== uniquePlayers.size) {
      errors.push("Duplicate player detected across team selections.");
    }

    return {
      valid: errors.length === 0,
      errors,
    };
  }

  const saveTeam = useCallback(
    async ({
      coach,
      team,
      isSubmitting,
      skipIncompleteWarning = false,
      source = "manual",
    }: SaveTeamOptions) => {
      if (!loginSession) {
        setSubmitMessage("You must be logged in to save a team.");
        return;
      }

      if (!isAdmin && loginSession.coachId !== coach.id) {
        setSubmitMessage("You do not have permission to save this team.");
        return;
      }

      if (!isAdmin && isTeamLocked) {
        setSubmitMessage("Team selection is locked. You can view your team but cannot make changes.");
        return;
      }

      if (!isSubmitting && (submittedCoachIds[coach.id] ?? false)) {
        setSubmitMessage(
          `${coach.name} is locked because the final team has already been submitted.`
        );
        return;
      }

      let adminSubmissionReason: string | null = null;
      let auditErrorMessage = "";
      const safeTeam = sanitiseTeamState(team, getCoachPool(coach));
      const result = validateTeamState(coach, safeTeam);

      if (isSubmitting) {
        if (!result.valid) {
          setSubmitMessage(`Team not ready to submit: ${result.errors.join(" ")}`);
          return;
        }
      } else if (!result.valid && !skipIncompleteWarning) {
        const confirmed = window.confirm(
          `This team is incomplete.\n\n${result.errors.join(
            "\n"
          )}\n\nDo you still want to save it as a draft?`
        );

        if (!confirmed) {
          setSubmitMessage("Save cancelled. Team not saved.");
          return;
        }
      }

      if (isAdmin && isSubmitting && source === "manual") {
        const confirmed = window.confirm(
          `Submit this team on behalf of ${coach.name}?`
        );

        if (!confirmed) {
          setSubmitMessage(`Submission cancelled. ${coach.name}'s team was not submitted.`);
          return;
        }

        const enteredReason = window.prompt(
          "Optional: add a reason for submitting on this coach's behalf.",
          ""
        );
        adminSubmissionReason = enteredReason?.trim() || null;
      }

      setIsSavingTeam(true);

      if (source === "auto") {
        setCoachDirtyState(coach.id, "saving");
      }

      if (source === "manual") {
        setSubmitMessage(isSubmitting ? "Submitting final team..." : "Saving team...");
      }

      const alreadySubmitted = submittedCoachIds[coach.id] ?? false;
      const nowIso = new Date().toISOString();
      const existingMeta = coachMetaById[coach.id];
      const saveVersion = getCoachChangeVersion(coach.id);

      const payload = {
        coach_id: coach.id,
        coach_name: coach.name,
        team_data: safeTeam,
        environment: APP_ENV,
        season_year: seasonYear,
        is_submitted: isSubmitting ? true : alreadySubmitted,
        submitted_at: isSubmitting ? nowIso : existingMeta?.submittedAt ?? null,
        updated_at: nowIso,
      };

      const { error } = await supabase
        .from("coach_team_selections")
        .upsert(payload, { onConflict: "environment,season_year,coach_id" });

      if (error) {
        setSubmitMessage(
          source === "auto" ? `Auto-save failed: ${error.message}` : `Save failed: ${error.message}`
        );
        setCoachDirtyState(coach.id, dirtyCoachIds[coach.id] ? "unsaved" : "saved");
        setIsSavingTeam(false);
        return;
      }

      if (isSubmitting) {
        const snapshotRoundNumber = await getSnapshotRoundNumber();

        const snapshotPayload = {
          coach_id: coach.id,
          coach_name: coach.name,
          team_data: safeTeam,
          is_submitted: true,
          submitted_at: nowIso,
          updated_at: nowIso,
          environment: APP_ENV,
          season_year: seasonYear,
          round_number: snapshotRoundNumber,
          afl_round: currentAflRound,
          lockout_at: lockoutScheduleAt ?? nowIso,
          snapshot_created_at: nowIso,
        };

        const { error: snapshotError } = await supabase
          .from("round_submissions")
          .upsert(snapshotPayload, {
            onConflict: "environment,season_year,coach_id,round_number",
          });

        if (snapshotError) {
          setSubmitMessage(`Team submitted, but snapshot save failed: ${snapshotError.message}`);
          setIsSavingTeam(false);
          return;
        }

        if (isAdmin) {
          const { error: auditError } = await supabase.from("admin_team_audit_log").insert({
            environment: APP_ENV,
            season_year: seasonYear,
            coach_id: coach.id,
            coach_name: coach.name,
            admin_user_id: loginSession.userId,
            admin_email: loginSession.email,
            action: "submit_team_on_behalf",
            reason: adminSubmissionReason,
            created_at: nowIso,
          });

          if (auditError) {
            auditErrorMessage = ` Audit logging failed: ${auditError.message}`;
          }
        }
      }

      setCoachMetaById((prev) => ({
        ...prev,
        [coach.id]: {
          updatedAt: nowIso,
          submittedAt: isSubmitting ? nowIso : prev[coach.id]?.submittedAt ?? null,
        },
      }));

      if (isSubmitting) {
        setSubmittedCoachIds((prev) => ({
          ...prev,
          [coach.id]: true,
        }));
        setSubmitMessage(
          isAdmin
            ? `${coach.name}'s team was submitted by Admin at ${formatTimestamp(
                nowIso
              )}. ${coach.name} remains locked out of this submitted team.${auditErrorMessage}`
            : `Final team submitted for ${coach.name}. It is now locked.`
        );
      } else if (source === "manual") {
        setSubmitMessage(
          result.valid
            ? `Team saved for ${coach.name}.`
            : `Incomplete draft saved for ${coach.name}.`
        );
      }

      setLoadedCoachIds((prev) => ({
        ...prev,
        [coach.id]: true,
      }));

      markCoachAsSaved(coach.id, saveVersion);
      setIsSavingTeam(false);
    },
    [
      coachMetaById,
      dirtyCoachIds,
      getCoachChangeVersion,
      getSnapshotRoundNumber,
      isAdmin,
      isTeamLocked,
      loginSession,
      markCoachAsSaved,
      setCoachDirtyState,
      submittedCoachIds,
      currentAflRound,
      lockoutScheduleAt,
      seasonYear,
    ]
  );

  async function unlockTeam() {
    if (!selectedCoach) return;
    if (!loginSession) {
      setSubmitMessage("You must be logged in to unlock a team.");
      return;
    }

    const canUnlockThisTeam = isAdmin || (!isTeamLocked && loginSession.coachId === selectedCoach.id);

    if (!canUnlockThisTeam) {
      setSubmitMessage("You do not have permission to unlock this team.");
      return;
    }

    setIsSavingTeam(true);
    setCoachDirtyState(selectedCoach.id, "saving");
    setSubmitMessage(`Unlocking ${selectedCoach.name}'s team for changes...`);

    const nowIso = new Date().toISOString();

    const payload = {
      coach_id: selectedCoach.id,
      coach_name: selectedCoach.name,
      team_data: teamState,
      environment: APP_ENV,
      season_year: seasonYear,
      is_submitted: false,
      submitted_at: null,
      updated_at: nowIso,
    };

    const { error } = await supabase
      .from("coach_team_selections")
      .upsert(payload, { onConflict: "environment,season_year,coach_id" });

    if (error) {
      setSubmitMessage(`Unlock failed: ${error.message}`);
      setCoachDirtyState(selectedCoach.id, dirtyCoachIds[selectedCoach.id] ? "unsaved" : "saved");
      setIsSavingTeam(false);
      return;
    }

    setSubmittedCoachIds((prev) => ({
      ...prev,
      [selectedCoach.id]: false,
    }));

    setCoachMetaById((prev) => ({
      ...prev,
      [selectedCoach.id]: {
        updatedAt: nowIso,
        submittedAt: null,
      },
    }));

    setLoadedCoachIds((prev) => ({
      ...prev,
      [selectedCoach.id]: true,
    }));

    setDirtyCoachIds((prev) => ({
      ...prev,
      [selectedCoach.id]: false,
    }));

    setSaveIndicatorByCoachId((prev) => ({
      ...prev,
      [selectedCoach.id]: "saved",
    }));

    markCoachAsSaved(selectedCoach.id);
    setSubmitMessage(
      `${selectedCoach.name}'s team has been unlocked. Save Team, Reset Team, and Submit Final Team are available again.`
    );
    setIsSavingTeam(false);
  }

  async function handleResetAllTeams() {
    if (!loginSession || !isAdmin) {
      setSubmitMessage("Only admin can reset all teams.");
      return;
    }

    if (firstBounce && scheduledTeamLockoutActive) {
      setSubmitMessage("Advance the AFL round or disable first-bounce lockout before resetting teams.");
      return;
    }
    const confirmed = window.confirm(
      "Reset ALL coach teams?\n\nThis will clear all selections, unlock all teams, and remove all submitted statuses."
    );

    if (!confirmed) return;

    setIsSavingTeam(true);
    setSubmitMessage("Resetting all teams...");

    const nowIso = new Date().toISOString();
    const nextLockoutAt = firstBounce ? lockoutScheduleAt : lockoutScheduleEnabled
      ? buildLockoutAtIso(lockoutScheduleDay, lockoutScheduleTime, lockoutScheduleTimezone)
      : null;
    const settingsResult = await saveAppSettingsRow({
      environment: APP_ENV,
      team_lockout: false,
      lockout_enabled: lockoutScheduleEnabled,
      lockout_day: lockoutScheduleDay,
      lockout_time: `${normaliseTimeValue(lockoutScheduleTime)}:00`,
      lockout_timezone: lockoutScheduleTimezone,
      lockout_at: nextLockoutAt,
      updated_at: nowIso,
    });

    if (settingsResult.errorMessage) {
      setSubmitMessage(`Reset all teams failed: ${settingsResult.errorMessage}`);
      setIsSavingTeam(false);
      return;
    }

    const resetRows = coachConfigs.map((coach) => ({
      coach_id: coach.id,
      coach_name: coach.name,
      team_data: emptyTeamState(),
      environment: APP_ENV,
      season_year: seasonYear,
      is_submitted: false,
      submitted_at: null,
      updated_at: nowIso,
    }));

    const { error } = await supabase
      .from("coach_team_selections")
      .upsert(resetRows, { onConflict: "environment,season_year,coach_id" });

    if (error) {
      setSubmitMessage(`Reset all teams failed: ${error.message}`);
      setIsSavingTeam(false);
      return;
    }

    const resetTeams = createTeamsByCoach(coachConfigs);
    const resetSubmitted: Record<number, boolean> = {};
    const resetMeta: Record<number, CoachMeta> = {};
    const resetLoaded: Record<number, boolean> = {};
    const resetDirty: Record<number, boolean> = {};
    const resetIndicator: Record<number, SaveIndicatorState> = {};

    for (const coach of coachConfigs) {
      resetSubmitted[coach.id] = false;
      resetMeta[coach.id] = {
        updatedAt: nowIso,
        submittedAt: null,
      };
      resetLoaded[coach.id] = true;
      resetDirty[coach.id] = false;
      resetIndicator[coach.id] = "saved";
      changeVersionByCoachIdRef.current[coach.id] = 0;
    }

    setTeamsByCoach(resetTeams);
    setSubmittedCoachIds(resetSubmitted);
    setCoachMetaById(resetMeta);
    setLoadedCoachIds(resetLoaded);
    setDirtyCoachIds(resetDirty);
    setSaveIndicatorByCoachId(resetIndicator);
    setManualTeamLockout(false);
    setLockoutScheduleAt(nextLockoutAt);
    setLockoutClockTick(Date.now());

    setSubmitMessage(
      lockoutScheduleEnabled
        ? `All coach teams have been reset and unlocked. Next lockout — ${firstBounce ? bounceLabel(nextLockoutAt) : formatTimestamp(nextLockoutAt)}.`
        : "All coach teams have been reset and unlocked."
    );
    setIsSavingTeam(false);
  }

  async function handleToggleTeamLockout() {
    if (!loginSession || !isAdmin) {
      setSubmitMessage("Only admin can change team lockout.");
      return;
    }

    const nextManualLockState = !manualTeamLockout;
    const actionLabel = nextManualLockState ? "turn ON" : "turn OFF";
    const confirmed = window.confirm(
      `Are you sure you want to ${actionLabel} manual team lockout?`
    );

    if (!confirmed) return;

    setIsTogglingLockout(true);
    setSubmitMessage(
      nextManualLockState
        ? "Turning manual team lockout ON..."
        : "Turning manual team lockout OFF..."
    );

    const result = await saveAppSettingsRow({
      environment: APP_ENV,
      team_lockout: nextManualLockState,
      updated_at: new Date().toISOString(),
    });

    if (result.errorMessage) {
      setSubmitMessage(`Manual team lockout update failed: ${result.errorMessage}`);
      setIsTogglingLockout(false);
      return;
    }

    setManualTeamLockout(nextManualLockState);
    setLockoutClockTick(Date.now());

    const nextEffectiveCause = getEffectiveLockoutCause(
      nextManualLockState,
      scheduledTeamLockoutActive
    );

    if (nextManualLockState) {
      setSubmitMessage(
        "Manual team lockout is now ON. Coaches can view but cannot change teams."
      );
    } else if (nextEffectiveCause === "scheduled" || nextEffectiveCause === "manual_and_scheduled") {
      setSubmitMessage(
        "Manual team lockout is now OFF. Teams are still locked because the scheduled lockout is currently active."
      );
    } else {
      setSubmitMessage(
        "Manual team lockout is now OFF. Teams are unlocked unless the schedule is turned on and becomes active later."
      );
    }

    setIsTogglingLockout(false);
  }

  async function toggleFirstBounce() {
    if (!isAdmin || !firstBounce || !currentAflRound || isSavingLockoutSchedule) return;
    const enable = !lockoutScheduleEnabled;
    if (!window.confirm(enable
      ? "Lock all coaches at the first bounce of each 2027 AFL round? Current round — " + bounceLabel(openingTime)
      : "Turn off first-bounce lockouts? Teams can edit again unless manual lockout is on.")) return;
    setIsSavingLockoutSchedule(true);
    try {
      const {data, error} = await supabase.from("app_settings")
        .update({lockout_enabled: enable, lockout_at: null, updated_at: new Date().toISOString()})
        .eq("environment", APP_ENV).eq("season_year", 2027)
        .eq("current_afl_round", currentAflRound)
        .select("*").single();
      if (error || !data) throw Error("Refresh the page and check the active round.");
      const saved = normaliseAppSettingsRow(data);
      applyAppSettings(saved);
      setLockoutClockTick(Date.now());
      setSubmitMessage(enable ? "First-bounce lockout enabled. " + bounceLabel(saved.lockout_at ?? null)
        : "First-bounce lockout disabled.");
    } catch {
      setSubmitMessage("Could not verify the lockout change. Refresh and check the active round.");
    } finally {
      setIsSavingLockoutSchedule(false);
    }
  }

  async function handleSaveLockoutSchedule() {
    if (!loginSession || !isAdmin) {
      setSubmitMessage("Only admin can save the lockout schedule.");
      return;
    }

    const normalisedDay = normaliseWeekday(lockoutScheduleDay);
    const normalisedTime = normaliseTimeValue(lockoutScheduleTime);
    const requestedTimezone = lockoutScheduleTimezone.trim() || DEFAULT_LOCKOUT_TIMEZONE;

    if (!isValidTimeZone(requestedTimezone)) {
      setSubmitMessage(
        `Lockout schedule save failed: "${requestedTimezone}" is not a valid timezone.`
      );
      return;
    }

    const normalisedTimezone = requestedTimezone;
    const nextLockoutAt = lockoutScheduleEnabled
      ? buildLockoutAtIso(normalisedDay, normalisedTime, normalisedTimezone)
      : null;

    setIsSavingLockoutSchedule(true);
    setSubmitMessage(
      lockoutScheduleEnabled ? "Saving lockout schedule..." : "Clearing lockout schedule..."
    );

    const result = await saveAppSettingsRow({
      environment: APP_ENV,
      team_lockout: manualTeamLockout,
      lockout_enabled: lockoutScheduleEnabled,
      lockout_day: normalisedDay,
      lockout_time: `${normalisedTime}:00`,
      lockout_timezone: normalisedTimezone,
      lockout_at: nextLockoutAt,
      updated_at: new Date().toISOString(),
    });

    if (result.errorMessage) {
      setSubmitMessage(`Lockout schedule save failed: ${result.errorMessage}`);
      setIsSavingLockoutSchedule(false);
      return;
    }

    setLockoutScheduleDay(normalisedDay);
    setLockoutScheduleTime(normalisedTime);
    setLockoutScheduleTimezone(normalisedTimezone);
    setLockoutScheduleAt(nextLockoutAt);
    setLockoutClockTick(Date.now());

    setSubmitMessage(
      lockoutScheduleEnabled
        ? `Lockout schedule saved for ${normalisedDay} at ${normalisedTime} (${normalisedTimezone}).`
        : "Lockout schedule has been turned off. If manual lockout is also off, teams are now unlocked."
    );
    setIsSavingLockoutSchedule(false);
  }

  useEffect(() => {
    if (autoSaveTimeoutRef.current) {
      clearTimeout(autoSaveTimeoutRef.current);
      autoSaveTimeoutRef.current = null;
    }

    if (!selectedCoach) return;
    if (!loginSession) return;
    if (!loadedCoachIds[selectedCoach.id]) return;
    if (!dirtyCoachIds[selectedCoach.id]) return;
    if (submittedCoachIds[selectedCoach.id]) return;
    if (!isAdmin && isTeamLocked) return;
    if (isLoadingTeam) return;
    if (isSavingTeam) return;

    const coachSnapshot = selectedCoach;
    const teamSnapshot = structuredClone(teamState) as TeamState;

    autoSaveTimeoutRef.current = setTimeout(() => {
      void saveTeam({
        coach: coachSnapshot,
        team: teamSnapshot,
        isSubmitting: false,
        skipIncompleteWarning: true,
        source: "auto",
      });
    }, AUTO_SAVE_DEBOUNCE_MS);

    return () => {
      if (autoSaveTimeoutRef.current) {
        clearTimeout(autoSaveTimeoutRef.current);
        autoSaveTimeoutRef.current = null;
      }
    };
  }, [
    dirtyCoachIds,
    isAdmin,
    isLoadingTeam,
    isSavingTeam,
    isTeamLocked,
    loadedCoachIds,
    loginSession,
    saveTeam,
    selectedCoach,
    submittedCoachIds,
    teamState,
  ]);



 

  if (isAuthenticating || isLoadingSeason) {
    return (
      <main className="min-h-screen bg-neutral-950 px-4 py-8 text-white">
        <div className="mx-auto max-w-7xl">
          <div className="rounded-2xl border border-white/10 bg-white/5 p-6 text-center">
            <div className="text-2xl font-bold">Loading team selection...</div>
            <div className="mt-2 text-sm text-white/70">
              Checking session and loading current environment.
            </div>
          </div>
        </div>
      </main>
    );
  }

  if (seasonError || seasonYear === null) {
    return (
      <main className="min-h-screen bg-neutral-950 px-4 py-8 text-white">
        <div className="mx-auto max-w-7xl">
          <div className="rounded-2xl border border-red-400/30 bg-red-500/10 p-6 text-center">
            <div className="text-2xl font-bold">Season unavailable</div>
            <div className="mt-2 text-sm text-red-100/80">
              {seasonError ?? "No active season is configured for this environment."}
            </div>
          </div>
        </div>
      </main>
    );
  }

  if (!loginSession) {
    return (
      <main className="min-h-screen bg-neutral-950 px-4 py-8 text-white">
        <div className="mx-auto max-w-md">
          <div className="rounded-2xl border border-white/10 bg-white/5 p-6">
            <h1 className="mb-2 text-3xl font-bold">Coach Team Selection</h1>
            <p className="mb-6 text-sm text-white/70">
              Sign in with your Supabase email and password.
            </p>

            <form className="space-y-4" onSubmit={handleLogin}>
              <div>
                <label className="mb-1 block text-sm font-medium text-white/80">Email</label>
                <input
                  type="email"
                  value={loginEmail}
                  onChange={(event) => setLoginEmail(event.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none transition focus:border-violet-400"
                  autoComplete="email"
                />
              </div>

              <div>
                <label className="mb-1 block text-sm font-medium text-white/80">Password</label>
                <div className="flex gap-2">
                  <input
                    type={showPassword ? "text" : "password"}
                    value={loginPassword}
                    onChange={(event) => setLoginPassword(event.target.value)}
                    className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none transition focus:border-violet-400"
                    autoComplete="current-password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm text-white/80 hover:bg-white/10"
                  >
                    {showPassword ? "Hide" : "Show"}
                  </button>
                </div>
              </div>

              {loginError ? (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">
                  {loginError}
                </div>
              ) : null}

              <button
                type="submit"
                className="w-full rounded-xl bg-violet-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-violet-400 disabled:cursor-not-allowed disabled:opacity-40"
                disabled={isAuthenticating}
              >
                {isAuthenticating ? "Signing in..." : "Sign In"}
              </button>
            </form>
          </div>
        </div>
      </main>
    );
  }

  const selectedCoachMeta = selectedCoach ? coachMetaById[selectedCoach.id] : undefined;
  const selectedCoachSubmitted = selectedCoach ? submittedCoachIds[selectedCoach.id] ?? false : false;
  const selectedCoachSaveIndicator = selectedCoach
    ? saveIndicatorByCoachId[selectedCoach.id] ?? "saved"
    : "saved";

  return (
    <main className="min-h-screen bg-neutral-950 px-4 py-8 text-white">
      <div className="mx-auto max-w-7xl space-y-6">
        <section className="rounded-2xl border border-white/10 bg-white/5 p-6">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div>
              {isAdmin ? (
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <span className="rounded-full border border-violet-500/30 bg-violet-500/10 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-violet-200">
                    {APP_ENV}
                  </span>
                  <span className="rounded-full border border-white/10 bg-black/20 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-white/70">
                    {loginSession.role === "admin" ? "Admin" : "Coach"}
                  </span>
                </div>
              ) : null}

              <h1 className="text-3xl font-bold">
                {isAdmin ? "Coach Team Selection" : `${selectedCoachTeamName} Team Selection`}
              </h1>
            </div>

            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => router.push("/dashboard")}
                className="rounded-xl border border-white/10 bg-white/5 px-4 py-2 text-sm font-semibold text-white transition hover:bg-white/10"
              >
                ← Back to Dashboard
              </button>

              <button
                type="button"
                onClick={() => void handleLogout()}
                className="rounded-xl border border-white/10 bg-white/5 px-4 py-2 text-sm font-semibold text-white transition hover:bg-white/10"
              >
                Log Out
              </button>
            </div>
          </div>
        </section>

        {isAdmin && isTeamLocked && selectedCoach ? (
          <section
            role="status"
            className="rounded-2xl border border-sky-400/30 bg-sky-400/10 p-4 text-sky-100"
          >
            <div className="text-sm font-semibold uppercase tracking-wide text-sky-300">
              Admin override active
            </div>
            <div className="mt-1 text-sm text-sky-100/90">
              Coaches remain locked. You are editing {selectedCoachTeamName}&apos;s team.
            </div>
          </section>
        ) : null}

        {isAdmin ? (
          <section className="rounded-2xl border border-white/10 bg-white/5 p-6">
            <div className="grid gap-4 xl:grid-cols-4">
              <div className="rounded-xl border border-white/10 bg-black/20 p-4">
                <div className="mb-2 text-sm font-semibold uppercase tracking-wide text-white/60">
                  Effective Lockout
                </div>
                <div className="text-2xl font-bold">{lockoutModeText}</div>
                <div className="mt-2 text-xs text-white/60">
                  Manual: {manualTeamLockout ? "ON" : "OFF"}
                </div>
              </div>

              <div className="rounded-xl border border-white/10 bg-black/20 p-4">
                <div className="mb-2 text-sm font-semibold uppercase tracking-wide text-white/60">
                  Schedule Summary
                </div>
                <div className="text-sm font-medium text-white/90">{lockoutScheduleSummary}</div>
              </div>

              <div className="rounded-xl border border-white/10 bg-black/20 p-4">
                <div className="mb-2 text-sm font-semibold uppercase tracking-wide text-white/60">
                  Countdown
                </div>
                <div className="text-sm font-medium text-white/90">{countdownLabel}</div>
              </div>

              <div className="rounded-xl border border-white/10 bg-black/20 p-4">
                <div className="mb-2 text-sm font-semibold uppercase tracking-wide text-white/60">
                  Team Status
                </div>
                <div className="text-sm font-medium text-white/90">
                  {isTeamLocked ? "Locked" : "Unlocked"}
                </div>
              </div>
            </div>
          </section>
        ) : null}

        {isAdmin ? (
          <section className="rounded-2xl border border-white/10 bg-white/5 p-6">
            <div className="mb-4">
              <h2 className="text-2xl font-bold">Admin Controls</h2>
              <p className="mt-1 text-sm text-white/70">
                Manage manual lockout, scheduled lockout, resets, and coach access.
              </p>
            </div>

            <div className="grid gap-6 xl:grid-cols-2">
              <div className="rounded-xl border border-white/10 bg-black/20 p-4">
                <div className="mb-3 text-lg font-semibold">Manual Team Lockout</div>
                <p className="mb-4 text-sm text-white/70">
                  Toggle immediate team lockout for the current environment.
                </p>

                <div className="mb-4 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => void handleToggleTeamLockout()}
                    disabled={isTogglingLockout}
                    className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2 text-sm font-semibold text-rose-200 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {isTogglingLockout
                      ? "Updating..."
                      : manualTeamLockout
                        ? "Turn Manual Lockout OFF"
                        : "Turn Manual Lockout ON"}
                  </button>

                  <div className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-white/70">
                    Manual lockout: {manualTeamLockout ? "ON" : "OFF"}
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-white/10 bg-black/20 p-4">
                <div className="mb-3 text-lg font-semibold">Reset All Coach Teams</div>
                <p className="mb-4 text-sm text-white/70">
                  Clear all team selections, unlock all teams, and remove submitted status.
                </p>

                <button
                  type="button"
                  onClick={() => void handleResetAllTeams()}
                  disabled={isSavingTeam}
                  className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-sm font-semibold text-amber-200 transition hover:bg-amber-500/20 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {isSavingTeam ? "Processing..." : "Reset All Teams"}
                </button>
              </div>
            </div>

            <div className="mt-6 rounded-xl border border-white/10 bg-black/20 p-4">
              {firstBounce ? <>
                <h3 className="mb-2 text-lg font-semibold">First-bounce lockout</h3>
                <p>All coaches lock together at the first scheduled AFL game each round.</p>
                <p className="my-2 text-sm text-white/80">AFL Round {currentAflRound ?? "—"} · {bounceLabel(lockoutScheduleEnabled ? lockoutScheduleAt : openingTime)}</p>
                <p className="text-sm text-white/70">The deadline follows the fixture until teams lock. Provisional times do not trigger a lockout. Manual lockout remains separate.</p>
                <button type="button" onClick={() => void toggleFirstBounce()}
                  disabled={isSavingLockoutSchedule || !currentAflRound}
                  className="mt-4 rounded-xl border border-violet-500/30 bg-violet-500/10 px-4 py-2 text-sm font-semibold text-violet-200 disabled:opacity-40">
                  {isSavingLockoutSchedule ? "Saving…" : lockoutScheduleEnabled ? "Disable first-bounce lockout" : "Enable first-bounce lockout"}
                </button>
              </> : <>
              <div className="mb-3 text-lg font-semibold">Scheduled Lockout</div>
              <p className="mb-4 text-sm text-white/70">
                Save the weekly lockout schedule for this environment. When the scheduled lockout becomes active, a one-time round snapshot will be created automatically.
              </p>

              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                <div>
                  <label className="mb-1 block text-sm font-medium text-white/80">Schedule</label>
                  <select
                    value={lockoutScheduleEnabled ? "on" : "off"}
                    onChange={(event) => setLockoutScheduleEnabled(event.target.value === "on")}
                    className="w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none transition focus:border-violet-400"
                  >
                    <option value="off">OFF</option>
                    <option value="on">ON</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-sm font-medium text-white/80">Day</label>
                  <select
                    value={lockoutScheduleDay}
                    onChange={(event) =>
                      setLockoutScheduleDay(normaliseWeekday(event.target.value))
                    }
                    className="w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none transition focus:border-violet-400"
                  >
                    {WEEKDAY_OPTIONS.map((weekday) => (
                      <option key={weekday} value={weekday}>
                        {weekday}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-sm font-medium text-white/80">Time</label>
                  <input
                    type="time"
                    value={lockoutScheduleTime}
                    onChange={(event) => setLockoutScheduleTime(event.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none transition focus:border-violet-400"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-sm font-medium text-white/80">Timezone</label>
                  <input
                    type="text"
                    value={lockoutScheduleTimezone}
                    onChange={(event) => setLockoutScheduleTimezone(event.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none transition focus:border-violet-400"
                    placeholder={DEFAULT_LOCKOUT_TIMEZONE}
                  />
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => void handleSaveLockoutSchedule()}
                  disabled={isSavingLockoutSchedule}
                  className="rounded-xl border border-violet-500/30 bg-violet-500/10 px-4 py-2 text-sm font-semibold text-violet-200 transition hover:bg-violet-500/20 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {isSavingLockoutSchedule ? "Saving..." : "Save Lockout Schedule"}
                </button>

                <div className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-white/70">
                  Scheduled lockout currently: {scheduledTeamLockoutActive ? "ACTIVE" : "INACTIVE"}
                </div>
              </div>
              </>}
            </div>
          </section>
        ) : null}

        {isFinalsWeekOne &&
        selectedCoach &&
        !finalsWeekOneEligibleNames.has(
          (FINALS_TEAM_NAMES[selectedCoach.id] ?? selectedCoach.name).trim().toLowerCase(),
        ) ? (
          <section className="rounded-2xl border border-yellow-300/30 bg-yellow-300/10 p-4 text-sm text-yellow-100">
            Finals Week 1 selection is available only to teams seeded 2nd–5th.
            The 1st-placed team has the week off.
          </section>
        ) : null}

        {submitMessage ? (
          <section className="rounded-2xl border border-violet-500/20 bg-violet-500/10 p-4 text-sm text-violet-100">
            {submitMessage}
          </section>
        ) : null}

        {!isAdmin ? (
          <section className="rounded-2xl border border-white/10 bg-white/5 p-4">
            <div className="mb-3">
              <h2 className="text-2xl font-bold">Lockout Status</h2>
            </div>

            <div className="rounded-xl border border-white/10 bg-black/20 p-4">
              <div className="mb-2 text-sm font-semibold uppercase tracking-wide text-white/60">
                Countdown
              </div>
              <div className="text-sm font-medium text-white/90">{countdownLabel}</div>
            </div>
          </section>
        ) : null}

        <section className="rounded-2xl border border-white/10 bg-white/5 p-4">
          <div className="mb-3 flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <h2 className="text-2xl font-bold">Team Controls</h2>
            </div>

            <div className="w-full max-w-xs">
              {isAdmin ? (
                <select
                  value={selectedCoachId}
                  onChange={(event) => handleCoachChange(Number(event.target.value))}
                  className="w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none transition focus:border-violet-400"
                >
                  {coachConfigs.map((coach) => (
                    <option key={coach.id} value={coach.id}>
                      {coach.name}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white">
                  {selectedCoach?.name ?? "—"}
                </div>
              )}
            </div>
          </div>

          {selectedCoach ? (
            <div className="grid gap-4 xl:grid-cols-3">
              <div className="rounded-xl border border-white/10 bg-black/20 p-4">
                <div className="mb-2 text-sm font-semibold uppercase tracking-wide text-white/60">
                  Submitted
                </div>
                <div className="text-lg font-bold">{selectedCoachSubmitted ? "Yes" : "No"}</div>
              </div>

              <div className="rounded-xl border border-white/10 bg-black/20 p-4">
                <div className="mb-2 text-sm font-semibold uppercase tracking-wide text-white/60">
                  Last Updated
                </div>
                <div className="text-sm font-medium text-white/90">
                  {formatTimestamp(selectedCoachMeta?.updatedAt ?? null)}
                </div>
              </div>

              <div className="rounded-xl border border-white/10 bg-black/20 p-4">
                <div className="mb-2 text-sm font-semibold uppercase tracking-wide text-white/60">
                  Save State
                </div>
                <div className="text-lg font-bold capitalize">{selectedCoachSaveIndicator}</div>
              </div>
            </div>
          ) : null}

          {selectedCoach ? (
            <div
              className={`mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3 text-sm ${
                isSelectedTeamReady
                  ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-100"
                  : "border-amber-400/30 bg-amber-400/10 text-amber-100"
              }`}
            >
              <span className="font-semibold">
                {isSelectedTeamReady ? "Team ready" : "Team incomplete"}
              </span>
              <span>
                {selectedOnFieldCount}/{requiredOnFieldCount} on-field · {selectedEmergencyCount}/
                {allowedEmergencyCount} emergencies
              </span>
            </div>
          ) : null}

          <div className="mt-4 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() =>
                selectedCoach
                  ? void saveTeam({
                      coach: selectedCoach,
                      team: teamState,
                      isSubmitting: false,
                      source: "manual",
                    })
                  : undefined
              }
              disabled={!selectedCoach || !canEditSelectedCoach || isSavingTeam}
              className="rounded-xl border border-violet-500/30 bg-violet-500/10 px-4 py-2 text-sm font-semibold text-violet-200 transition hover:bg-violet-500/20 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {isSavingTeam
                ? "Saving..."
                : isAdmin && selectedCoach
                  ? `Save for ${selectedCoachTeamName}`
                  : "Save Team"}
            </button>

            <button
  type="button"
  onClick={() => handleUseLastWeekTeam()}
  disabled={
    !selectedCoach || !canEditSelectedCoach || isSavingTeam || isLoadingLastTeam
  }
  className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-4 py-2 text-sm font-semibold text-indigo-200 transition hover:bg-indigo-500/20 disabled:cursor-not-allowed disabled:opacity-40"
>
  {isLoadingLastTeam ? "Loading..." : "Use Last Week's Team"}
</button>

            <button
              type="button"
              onClick={() => handleResetCoachTeam()}
              disabled={!selectedCoach || !canEditSelectedCoach || isSavingTeam}
              className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-sm font-semibold text-amber-200 transition hover:bg-amber-500/20 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Reset Team
            </button>

            <button
              type="button"
              onClick={() =>
                selectedCoach
                  ? void saveTeam({
                      coach: selectedCoach,
                      team: teamState,
                      isSubmitting: true,
                      source: "manual",
                    })
                  : undefined
              }
              disabled={!selectedCoach || !canEditSelectedCoach || isSavingTeam}
              className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2 text-sm font-semibold text-emerald-200 transition hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {isAdmin && selectedCoach
                ? `Submit for ${selectedCoachTeamName}`
                : "Submit Final Team"}
            </button>

            {selectedCoachSubmitted ? (
              <button
                type="button"
                onClick={() => void unlockTeam()}
                disabled={!selectedCoach || !canUnlockSelectedCoach || isSavingTeam}
                className="rounded-xl border border-sky-500/30 bg-sky-500/10 px-4 py-2 text-sm font-semibold text-sky-200 transition hover:bg-sky-500/20 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {isAdmin ? "Reopen Submitted Team" : "Unlock Team"}
              </button>
            ) : null}
          </div>
        </section>

        <section className="rounded-2xl border border-white/10 bg-white/5 p-4">
          <div className="mb-3">
            <h2 className="text-2xl font-bold">Player Selection</h2>
            <div className="mt-1 text-xs text-white/50">
              {isLoadingWeeklyTeamLists
                ? "Loading AFL team-list statuses..."
                : weeklyTeamListError
                  ? `AFL team-list statuses unavailable: ${weeklyTeamListError}`
                  : playerStatusRound
                    ? `AFL Round ${playerStatusRound} statuses loaded for ${weeklyTeamListRows.length} players.`
                    : "AFL team-list round not set yet, so player statuses are hidden."}
            </div>
          </div>

          <div className="grid gap-6 xl:grid-cols-2">
            {POSITIONS.map((position) => {
              const onFieldRequired = selectedCoach?.slots[position] ?? 0;
              const emergencyLimit = selectedCoach?.emergencyLimits[position] ?? 0;
              const availablePlayers = getAvailablePlayersForPosition(position);
              const onFieldSelected = teamState[position].onField;
              const emergenciesSelected = teamState[position].emergencies;

              return (
                <div
                  key={position}
                  className="rounded-xl border border-white/10 bg-black/20 p-4"
                >
                  <div className="mb-4 flex items-start justify-between gap-4">
                    <div>
                      <h3 className="text-xl font-bold">{position}</h3>
                      <p className="mt-1 text-xs text-white/60">
                        On-field: {onFieldSelected.length}/{onFieldRequired} • Emergencies:{" "}
                        {emergenciesSelected.length}/{emergencyLimit}
                      </p>
                    </div>
                  </div>

                  <div className="grid gap-4 lg:grid-cols-2">
                    <div>
                      <div className="mb-2 text-sm font-semibold uppercase tracking-wide text-violet-200">
                        On-Field
                      </div>

                      <div className="space-y-2">
                        {onFieldSelected.length === 0 ? (
                          <div className="rounded-xl border border-dashed border-white/10 bg-black/20 px-3 py-3 text-xs text-white/40">
                            No on-field players selected yet.
                          </div>
                        ) : (
                          onFieldSelected.map((playerName, index) => (
                            <div
                              key={`on-${position}-${playerName}-${index}`}
                              className="rounded-xl border border-white/10 bg-black/30 p-3"
                            >
                              <div className="flex items-start justify-between gap-3">
                                <div>
                                  <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-white/90">
                                    <span>
                                      {index + 1}. {playerName}
                                    </span>
                                    <PlayerStatusBadge
                                      status={getSelectedPlayerStatus(playerName)}
                                      tooltip={getSelectedPlayerStatusTooltip(playerName)}
                                    />
                                  </div>
                                  <div className="mt-1 text-xs text-white/50">
                                    {getPlayerClub(playerName)}
                                  </div>
                                  {getPlayerFixtureText(getPlayerClub(playerName)) ? (
                                    <div className="mt-0.5 text-xs text-white/65">
                                      {getPlayerFixtureText(getPlayerClub(playerName))}
                                    </div>
                                  ) : null}
                                </div>

                                <div className="flex flex-wrap gap-2">
                                  <button
                                    type="button"
                                    onClick={() => handleMoveOnFieldUp(position, index)}
                                    disabled={!canEditSelectedCoach || index === 0}
                                    className="rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-[11px] font-semibold text-white/80 hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
                                  >
                                    Up
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleMoveOnFieldDown(position, index)}
                                    disabled={
                                      !canEditSelectedCoach ||
                                      index === onFieldSelected.length - 1
                                    }
                                    className="rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-[11px] font-semibold text-white/80 hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
                                  >
                                    Down
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleRemovePlayer(position, "onField", playerName)
                                    }
                                    disabled={!canEditSelectedCoach}
                                    className="rounded-lg border border-rose-500/20 bg-rose-500/10 px-2 py-1 text-[11px] font-semibold text-rose-100 hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-40"
                                  >
                                    Remove
                                  </button>
                                </div>
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    </div>

                    <div>
                      <div className="mb-2 text-sm font-semibold uppercase tracking-wide text-amber-200">
                        Emergencies
                      </div>

                      <div className="space-y-2">
                        {emergenciesSelected.length === 0 ? (
                          <div className="rounded-xl border border-dashed border-white/10 bg-black/20 px-3 py-3 text-xs text-white/40">
                            No emergencies selected yet.
                          </div>
                        ) : (
                          emergenciesSelected.map((playerName, index) => (
                            <div
                              key={`em-${position}-${playerName}-${index}`}
                              className="rounded-xl border border-white/10 bg-black/30 p-3"
                            >
                              <div className="flex items-start justify-between gap-3">
                                <div>
                                  <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-white/90">
                                    <span>
                                      {index + 1}. {playerName}
                                    </span>
                                    <PlayerStatusBadge
                                      status={getSelectedPlayerStatus(playerName)}
                                      tooltip={getSelectedPlayerStatusTooltip(playerName)}
                                    />
                                  </div>
                                  <div className="mt-1 text-xs text-white/50">
                                    {getPlayerClub(playerName)}
                                  </div>
                                  {getPlayerFixtureText(getPlayerClub(playerName)) ? (
                                    <div className="mt-0.5 text-xs text-white/65">
                                      {getPlayerFixtureText(getPlayerClub(playerName))}
                                    </div>
                                  ) : null}
                                </div>

                                <div className="flex flex-wrap gap-2">
                                  <button
                                    type="button"
                                    onClick={() => handleMoveEmergencyUp(position, index)}
                                    disabled={!canEditSelectedCoach || index === 0}
                                    className="rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-[11px] font-semibold text-white/80 hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
                                  >
                                    Up
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleMoveEmergencyDown(position, index)}
                                    disabled={
                                      !canEditSelectedCoach ||
                                      index === emergenciesSelected.length - 1
                                    }
                                    className="rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-[11px] font-semibold text-white/80 hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
                                  >
                                    Down
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleRemovePlayer(position, "emergencies", playerName)
                                    }
                                    disabled={!canEditSelectedCoach}
                                    className="rounded-lg border border-rose-500/20 bg-rose-500/10 px-2 py-1 text-[11px] font-semibold text-rose-100 hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-40"
                                  >
                                    Remove
                                  </button>
                                </div>
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="mt-4">
                    <div className="mb-2 text-sm font-semibold uppercase tracking-wide text-white/60">
                      Available Players
                    </div>

                    <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                      {availablePlayers.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-white/10 bg-black/20 px-3 py-3 text-xs text-white/40">
                          No players available for this position.
                        </div>
                      ) : (
                        availablePlayers.map((player) => (
                          <div
                            key={`${position}-${player.name}`}
                            className="rounded-xl border border-white/10 bg-black/30 p-3"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div>
                                <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-white/90">
                                  <span>
                                    {player.number}. {player.name}
                                  </span>
                                  <PlayerStatusBadge
                                    status={getSelectedPlayerStatus(player.name)}
                                    tooltip={getSelectedPlayerStatusTooltip(player.name)}
                                  />
                                </div>
                                <div className="mt-1 text-xs text-white/50">{player.club}</div>
                                {getPlayerFixtureText(player.club) ? (
                                  <div className="mt-0.5 text-xs text-white/65">
                                    {getPlayerFixtureText(player.club)}
                                  </div>
                                ) : null}
                              </div>

                              <div className="flex flex-wrap gap-2">
                                {onFieldSelected.length < onFieldRequired ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleAddPlayer(position, "onField", player.name)
                                    }
                                    disabled={!canEditSelectedCoach}
                                    className="rounded-lg border border-violet-500/20 bg-violet-500/10 px-2 py-1 text-[11px] font-semibold text-violet-100 hover:bg-violet-500/20 disabled:cursor-not-allowed disabled:opacity-40"
                                  >
                                    Add On-Field
                                  </button>
                                ) : null}

                                {emergencyLimit > 0 ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleAddPlayer(position, "emergencies", player.name)
                                    }
                                    disabled={
                                      !canEditSelectedCoach ||
                                      emergenciesSelected.length >= emergencyLimit
                                    }
                                    className="rounded-lg border border-amber-500/20 bg-amber-500/10 px-2 py-1 text-[11px] font-semibold text-amber-100 hover:bg-amber-500/20 disabled:cursor-not-allowed disabled:opacity-40"
                                  >
                                    Add Emergency
                                  </button>
                                ) : null}
                              </div>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="rounded-2xl border border-white/10 bg-white/5 p-6">
          <div className="mb-4">
            <h2 className="text-2xl font-bold">Selected Team Snapshot</h2>
            <p className="mt-1 text-sm text-white/70">
              Quick view of your current saved selections by position.
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {POSITIONS.map((position) => (
              <div
                key={`snapshot-${position}`}
                className="rounded-xl border border-white/10 bg-black/20 p-4"
              >
                <div className="mb-2 text-lg font-semibold">{position}</div>

                <div className="mb-3">
                  <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-violet-200">
                    On-Field
                  </div>
                  {teamState[position].onField.length === 0 ? (
                    <div className="text-xs text-white/40">None selected</div>
                  ) : (
                    <div className="space-y-1">
                      {teamState[position].onField.map((playerName, index) => (
                        <div
                          key={`snapshot-on-${position}-${playerName}-${index}`}
                          className="rounded-lg bg-black/20 px-2 py-1 text-xs text-white/85"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span>
                              {playerName}{" "}
                              {getPlayerClub(playerName) ? `• ${getPlayerClub(playerName)}` : ""}
                            </span>
                            <PlayerStatusBadge
                              status={getSelectedPlayerStatus(playerName)}
                              tooltip={getSelectedPlayerStatusTooltip(playerName)}
                            />
                          </div>
                          {getPlayerFixtureText(getPlayerClub(playerName)) ? (
                            <div className="mt-0.5 text-[11px] text-white/60">
                              {getPlayerFixtureText(getPlayerClub(playerName))}
                            </div>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-amber-200">
                    Emergencies
                  </div>
                  {teamState[position].emergencies.length === 0 ? (
                    <div className="text-xs text-white/40">None selected</div>
                  ) : (
                    <div className="space-y-1">
                      {teamState[position].emergencies.map((playerName, index) => (
                        <div
                          key={`snapshot-em-${position}-${playerName}-${index}`}
                          className="rounded-lg bg-black/20 px-2 py-1 text-xs text-white/85"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span>
                              {index + 1}. {playerName}{" "}
                              {getPlayerClub(playerName) ? `• ${getPlayerClub(playerName)}` : ""}
                            </span>
                            <PlayerStatusBadge
                              status={getSelectedPlayerStatus(playerName)}
                              tooltip={getSelectedPlayerStatusTooltip(playerName)}
                            />
                          </div>
                          {getPlayerFixtureText(getPlayerClub(playerName)) ? (
                            <div className="mt-0.5 text-[11px] text-white/60">
                              {getPlayerFixtureText(getPlayerClub(playerName))}
                            </div>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
