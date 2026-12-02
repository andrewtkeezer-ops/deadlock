import type { Env } from "./types";

/**
 * Pause tracking. A pause is a time window per player; any game of theirs that overlaps a window is skipped by every
 * sync path (match history, squad feed, uploader notify). Overlap, not start time, so pressing Pause mid-game still
 * drops that game, and pressing Resume mid-game drops the one in progress too.
 * Pauses end on their own after AUTO_HOURS so a forgotten one can't hide a week of games.
 */
export const AUTO_HOURS = 12;
export type PauseWindow = { account_id: number; started_at: number; ended_at: number };

/** Every pause window, grouped by player (the table stays tiny: one row per pause pressed). */
export async function pauseWindows(env: Env): Promise<Map<number, PauseWindow[]>> {
  const { results } = await env.DB.prepare("SELECT account_id, started_at, ended_at FROM sync_pauses").all<PauseWindow>().catch(() => ({ results: [] as PauseWindow[] }));
  const by = new Map<number, PauseWindow[]>();
  for (const w of results) by.set(w.account_id, [...(by.get(w.account_id) ?? []), w]);
  return by;
}

/** Did this game happen while the player was paused? */
export function wasPaused(windows: Map<number, PauseWindow[]>, accountId: number, start: number, durationS: number | null | undefined): boolean {
  const list = windows.get(accountId); if (!list) return false;
  const end = start + Math.max(0, durationS ?? 0);
  return list.some((w) => start < w.ended_at && end > w.started_at);
}

/** Pauses running right now: account_id → { until, by }. */
export async function activePauses(env: Env): Promise<{ account_id: number; started_at: number; until: number; by: string | null }[]> {
  const { results } = await env.DB.prepare("SELECT account_id, MIN(started_at) started_at, MAX(ended_at) until, paused_by by FROM sync_pauses WHERE started_at<=unixepoch() AND ended_at>unixepoch() GROUP BY account_id")
    .all<{ account_id: number; started_at: number; until: number; by: string | null }>().catch(() => ({ results: [] as { account_id: number; started_at: number; until: number; by: string | null }[] }));
  return results;
}
