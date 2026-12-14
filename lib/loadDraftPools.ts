import type { SupabaseClient } from "@supabase/supabase-js";
import type { Pools } from "./draftImport.ts";

export async function loadDraftPools(db: SupabaseClient, environment: string, year: number): Promise<Pools | null> {
  if (year < 2027) return null;
  const { data, error } = await db.from("season_draft_rosters").select("pools")
    .eq("environment", environment).eq("season_year",year).maybeSingle();
  if (environment === "preview" && error?.code === "PGRST205") return null;
  if (error) throw Error("Could not load draft squads. Refresh before continuing.");
  if (!data) return null;
  if (!data.pools || Object.keys(data.pools).length !== 8) throw Error("Incomplete draft squads.");
  return data.pools;
}