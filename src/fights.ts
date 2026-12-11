import type { DeadlockApi } from "./deadlock";
import type { Env } from "./types";

/**
 * Fights: who you hit, who hit you, with what, plus healing and crowd control, per stored game.
 * Source: deadlock-api's damage matrix (`/v1/matches/metadata?include_player_damage_matrix=true`), end-of-match totals,
 * one entry per (stat_type, source, dealer_slot, target_slot). Slot 0 = not a player (troopers, guardians, bosses, camps).
 * Damage is listed twice, under a group (Bullet / Ability / Melee / Misc / UnknownAbility) and under the specific
 * ability/weapon/item; groups give the totals, specific sources give "your damage comes from".
 * The cron fills a few matches per run (newest first), so a new game gets its fight summary within ~10 minutes and
 * 90 days of history backfills over a day or so. One summary covers every squad player in that match.
 */
type DM = { dealer_slot: number; target_slot: number; source: string; stat_type: string; value: number };
type BP = { account_id: number; hero_id: number; player_slot: number; team: string | number; damage_matrix?: DM[] };
type BM = { match_id: number; players?: BP[] };
export type Fight = {
  gun: number; ability: number; melee: number; misc: number; // your hero damage to enemy heroes by kind
  dealt: Record<string, number>;   // enemy hero id → damage you dealt them
  taken: number; taken_npc: number; // damage you took from enemy heroes / from everything else
  from: Record<string, number>;    // enemy hero id → damage they dealt you
  heal_self: number; heal_team: number; cc: number; cc_taken: number; // healing done; crowd control in ms
  src: Record<string, number>;     // top specific sources of your hero damage (class name → damage)
};
const GROUP: Record<string, keyof Pick<Fight, "gun" | "ability" | "melee" | "misc">> = { Bullet: "gun", Ability: "ability", UnknownAbility: "ability", Melee: "melee", Misc: "misc" };
const teamNo = (t: string | number) => (typeof t === "number" ? t : t === "Team1" ? 1 : 0);
const BATCH = 6, DAYS = 90, NONE = '{"none":1}';

/** One match → a Fight for every listed account that played in it. */
export function summarize(m: BM, wanted: Set<number>): Map<number, Fight> {
  const players = m.players ?? [], bySlot = new Map(players.map((p) => [p.player_slot, p]));
  const entries = players.flatMap((p) => p.damage_matrix ?? []);
  const out = new Map<number, Fight>();
  if (!entries.length) return out;
  for (const me of players) {
    if (!wanted.has(me.account_id)) continue;
    const s = me.player_slot, team = teamNo(me.team);
    const enemy = (slot: number) => { const p = bySlot.get(slot); return p && teamNo(p.team) !== team ? p : null; };
    const f: Fight = { gun: 0, ability: 0, melee: 0, misc: 0, dealt: {}, taken: 0, taken_npc: 0, from: {}, heal_self: 0, heal_team: 0, cc: 0, cc_taken: 0, src: {} };
    const src: Record<string, number> = {};
    for (const e of entries) {
      const v = e.value || 0; if (!v) continue;
      if (e.stat_type === "damage") {
        const g = GROUP[e.source];
        if (g) {
          if (e.dealer_slot === s) { const t = enemy(e.target_slot); if (t) { f[g] += v; f.dealt[t.hero_id] = (f.dealt[t.hero_id] || 0) + v; } }
          else if (e.target_slot === s) { const d = enemy(e.dealer_slot); if (d) { f.taken += v; f.from[d.hero_id] = (f.from[d.hero_id] || 0) + v; } else if (!bySlot.has(e.dealer_slot)) f.taken_npc += v; }
        } else if (e.dealer_slot === s && enemy(e.target_slot)) { const k = e.source.replace(/_crit$/, ""); src[k] = (src[k] || 0) + v; }
      } else if (e.stat_type === "healing" && e.dealer_slot === s) {
        if (e.target_slot === s) f.heal_self += v; else if (bySlot.has(e.target_slot) && !enemy(e.target_slot)) f.heal_team += v;
      } else if (e.stat_type === "crowd_control") {
        if (e.dealer_slot === s && enemy(e.target_slot)) f.cc += v; else if (e.target_slot === s && enemy(e.dealer_slot)) f.cc_taken += v;
      }
    }
    f.src = Object.fromEntries(Object.entries(src).sort((a, b) => b[1] - a[1]).slice(0, 8));
    out.set(me.account_id, f);
  }
  return out;
}

/** Fill fight summaries for a few stored games that don't have one yet. Returns how many games got one. */
export async function fightSync(env: Env, api: DeadlockApi): Promise<{ filled: number; none: number }> {
  const now = Math.floor(Date.now() / 1000);
  // Skip games from the last 15 minutes: deadlock-api may still be parsing them.
  const { results } = await env.DB.prepare("SELECT match_id, MIN(start_time) st FROM player_matches WHERE fight IS NULL AND start_time > ? AND start_time < ? GROUP BY match_id ORDER BY st DESC LIMIT ?")
    .bind(now - DAYS * 86400, now - 900, BATCH).all<{ match_id: number; st: number }>();
  if (!results.length) return { filled: 0, none: 0 };
  const matches = await api.get<BM[]>("/v1/matches/metadata", { match_ids: results.map((r) => r.match_id).join(","), include_player_info: "true", include_player_damage_matrix: "true", limit: results.length }, 0);
  const { results: tracked } = await env.DB.prepare("SELECT account_id FROM players").all<{ account_id: number }>();
  const wanted = new Set(tracked.map((t) => t.account_id));
  const set = env.DB.prepare("UPDATE player_matches SET fight=? WHERE account_id=? AND match_id=?");
  const none = env.DB.prepare(`UPDATE player_matches SET fight='${NONE}' WHERE match_id=? AND fight IS NULL`);
  const stmts: D1PreparedStatement[] = []; let filled = 0, empty = 0;
  const got = new Set<number>();
  for (const m of matches ?? []) {
    got.add(m.match_id);
    const sums = summarize(m, wanted);
    for (const [acc, f] of sums) { stmts.push(set.bind(JSON.stringify(f), acc, m.match_id)); filled++; }
    stmts.push(none.bind(m.match_id)); // squad rows the match had no data for
    if (!sums.size) empty++;
  }
  // Not returned at all: deadlock-api has no full record. Give it two days, then stop asking.
  for (const r of results) if (!got.has(r.match_id) && r.st < now - 2 * 86400) { stmts.push(none.bind(r.match_id)); empty++; }
  if (stmts.length) await env.DB.batch(stmts);
  return { filled, none: empty };
}
