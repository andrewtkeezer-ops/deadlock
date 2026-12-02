import type { Env } from "./types";

/**
 * Pause tracking. While a player is paused, every sync path (match history, squad feed, uploader notify) puts their new
 * games in held_matches instead of player_matches, so the leaderboard, profiles, duos, recaps, achievements and Discord
 * never see them. Resume releases them all into player_matches and the stats catch up; nothing is lost.
 * A game counts as "during the pause" when it ends after Pause was pressed, so a game in progress when you press it is
 * held too. Pauses end by themselves after PAUSE_HOURS. Once a player is resumed, nothing of theirs is held any more (a late-arriving game just goes straight in).
 */
/** The only accounts that can see or use Pause tracking (wrangler.jsonc PAUSE_ACCOUNT_IDS). Everyone else never sees a sign of it. */
export const pauseCrew = (env: Env): Set<number> => new Set((env.PAUSE_ACCOUNT_IDS ?? "").split(",").map((x) => Number(x.trim())).filter(Boolean));

/** A pause ends on its own this long after it started; its held games are then released like a Resume. */
export const PAUSE_HOURS = 6;
/** Close pauses older than PAUSE_HOURS (ended at the 6-hour mark). Cheap; called before anything reads pauses. */
export async function expirePauses(env: Env) {
  await env.DB.prepare(`UPDATE sync_pauses SET ended_at = started_at + ${PAUSE_HOURS * 3600} WHERE ended_at IS NULL AND started_at + ${PAUSE_HOURS * 3600} <= unixepoch()`).run().catch(() => {});
}

export type Active = Map<number, number>; // account_id → paused since

/** Pauses running right now. */
export async function activePauseMap(env: Env): Promise<Active> {
  await expirePauses(env);
  const { results } = await env.DB.prepare("SELECT account_id, MIN(started_at) since FROM sync_pauses WHERE ended_at IS NULL GROUP BY account_id")
    .all<{ account_id: number; since: number }>().catch(() => ({ results: [] as { account_id: number; since: number }[] }));
  return new Map(results.map((r) => [r.account_id, r.since]));
}

/** Should this game be held back right now? */
export function isHeld(active: Active, accountId: number, start: number, durationS: number | null | undefined): boolean {
  const since = active.get(accountId); if (since == null) return false;
  return start + Math.max(0, durationS ?? 0) > since;
}

export type HeldRow = { account_id: number; match_id: number; start_time: number; source: "history" | "feed"; vals: unknown[]; hero_damage?: number | null };
const COLS = "account_id, match_id, hero_id, start_time, duration_s, won, team, kills, deaths, assists, net_worth, last_hits, denies, hero_level, match_mode, game_mode, raw";

/** Park games found during a pause. The match-history copy (it has the ranked fields) replaces a feed copy; damage is kept from either. */
export async function holdRows(env: Env, rows: HeldRow[]) {
  if (!rows.length) return;
  const stmt = env.DB.prepare(`INSERT INTO held_matches(account_id, match_id, start_time, source, vals, hero_damage) VALUES (?,?,?,?,?,?)
    ON CONFLICT(account_id, match_id) DO UPDATE SET
      vals = CASE WHEN excluded.source='history' THEN excluded.vals ELSE held_matches.vals END,
      source = CASE WHEN excluded.source='history' THEN 'history' ELSE held_matches.source END,
      hero_damage = COALESCE(held_matches.hero_damage, excluded.hero_damage)`);
  const batch = rows.map((r) => stmt.bind(r.account_id, r.match_id, r.start_time, r.source, JSON.stringify(r.vals), r.hero_damage ?? null));
  for (let i = 0; i < batch.length; i += 50) await env.DB.batch(batch.slice(i, i + 50));
}

/** Release held games of everyone who isn't paused any more. Returns how many games went in. */
export async function releaseHeld(env: Env): Promise<number> {
  await expirePauses(env);
  const { results } = await env.DB.prepare(`SELECT account_id, match_id, source, vals, hero_damage FROM held_matches
      WHERE account_id NOT IN (SELECT account_id FROM sync_pauses WHERE ended_at IS NULL)`)
    .all<{ account_id: number; match_id: number; source: string; vals: string; hero_damage: number | null }>().catch(() => ({ results: [] as never[] }));
  if (!results.length) return 0;
  const ins = env.DB.prepare(`INSERT OR IGNORE INTO player_matches (${COLS}, source) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const dmg = env.DB.prepare("UPDATE player_matches SET hero_damage=? WHERE account_id=? AND match_id=? AND hero_damage IS NULL");
  const del = env.DB.prepare("DELETE FROM held_matches WHERE account_id=? AND match_id=?");
  const batch = results.flatMap((r) => [ins.bind(...(JSON.parse(r.vals) as unknown[]), r.source), ...(r.hero_damage != null ? [dmg.bind(r.hero_damage, r.account_id, r.match_id)] : []), del.bind(r.account_id, r.match_id)]);
  for (let i = 0; i < batch.length; i += 60) await env.DB.batch(batch.slice(i, i + 60));
  return results.length;
}

/** For the UI: who is paused, since when, and how many games are waiting. */
export async function activePauses(env: Env) {
  await expirePauses(env);
  const { results } = await env.DB.prepare(`SELECT s.account_id, MIN(s.started_at) since, s.paused_by by,
      (SELECT COUNT(*) FROM held_matches h WHERE h.account_id=s.account_id) held
      FROM sync_pauses s WHERE s.ended_at IS NULL GROUP BY s.account_id`)
    .all<{ account_id: number; since: number; by: string | null; held: number }>().catch(() => ({ results: [] as { account_id: number; since: number; by: string | null; held: number }[] }));
  return results;
}
