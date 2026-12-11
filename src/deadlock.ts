import type { Env } from "./types";

/**
 * Thin client for api.deadlock-api.com with:
 *  - KV caching (so 10 friends refreshing pages never hits the upstream twice for the same query)
 *  - Retry-After handling: the API load-sheds with 503 when busy; we honour it instead of hammering
 *  - optional API key (free; doubles the per-key limit to 400 req/min and gives queue priority)
 *
 * Rate limits (from the OpenAPI description): 200/min per IP, 400/min per key, 2000/min global.
 * Our Worker is a single caller, so the only real risk is uncached parallel bursts — hence cache first.
 */
/**
 * Response cache on Cloudflare's Cache API instead of KV: KV's free tier allows only 1,000 writes/day account-wide
 * and every cache miss cost two. The Cache API has no operation limits (it is per data centre, which is fine for a
 * friend group in one region). Keys are synthetic URLs on an internal host.
 */
const CACHE_HOST = "https://cache.soulscribe.internal/";
/** In-isolate counters for the Admin usage panel (reset whenever Cloudflare recycles the Worker — a rough gauge, not billing). */
export const METRICS = { started: Date.now(), cache_hits: 0, cache_misses: 0, upstream_calls: 0, upstream_busy: 0, upstream_errors: 0, stale_served: 0 };
async function cacheGet<T>(key: string): Promise<T | null> {
  try { const res = await caches.default.match(new Request(CACHE_HOST + encodeURIComponent(key))); if (res) METRICS.cache_hits++; else METRICS.cache_misses++; return res ? ((await res.json()) as T) : null; } catch { return null; }
}
async function cachePut(key: string, body: string, ttl: number): Promise<void> {
  try { await caches.default.put(new Request(CACHE_HOST + encodeURIComponent(key)), new Response(body, { headers: { "content-type": "application/json", "cache-control": `public, max-age=${Math.max(60, ttl)}` } })); } catch { /* cache is best-effort */ }
}

export class DeadlockApi {
  constructor(private env: Env) {}

  private headers(): HeadersInit {
    const h: Record<string, string> = { accept: "application/json", "user-agent": "deadlock-squad/0.1 (cloudflare worker)" };
    if (this.env.DEADLOCK_API_KEY) h["X-API-Key"] = this.env.DEADLOCK_API_KEY;
    return h;
  }

  /**
   * GET with KV cache. ttl in seconds.
   * - `*_unix_timestamp` filters are rounded down to the hour so "last 14 days" is the same cache key for an hour.
   * - A stale copy is kept for 7 days and served when upstream is busy (503/429), instead of waiting on Retry-After.
   */
  async get<T>(path: string, query: Record<string, string | number | undefined> = {}, ttl = 300): Promise<T> {
    const url = new URL(path, this.env.DEADLOCK_API);
    for (const [k, v] of Object.entries(query)) {
      if (v === undefined || v === "") continue;
      url.searchParams.set(k, k.endsWith("unix_timestamp") ? String(Math.floor(Number(v) / 3600) * 3600) : String(v));
    }
    const key = `api:${url.pathname}${url.search}`;
    const staleKey = `stale:${key}`;

    if (ttl > 0) {
      const hit = await cacheGet<T>(key);
      if (hit !== null) return hit;
    }

    try {
      const data = await this.fetchWithRetry<T>(url.toString());
      if (ttl > 0) {
        const body = JSON.stringify(data);
        await Promise.all([cachePut(key, body, ttl), cachePut(staleKey, body, 7 * 86400)]);
      }
      return data;
    } catch (e) {
      if (ttl > 0 && e instanceof ApiError && (e.status === 503 || e.status === 429)) {
        const stale = await cacheGet<T>(staleKey); if (stale !== null) METRICS.stale_served++;
        if (stale !== null) { console.warn("serving stale for", key); return stale; }
      }
      throw e;
    }
  }

  /**
   * Static assets (heroes, items). Same host as the API (`/v1/assets/...`), cached for a day.
   * `trim` lets us drop tooltip/description bulk before caching — the full item list is several MB.
   */
  async asset<T>(path: string, trim?: (raw: unknown) => T, ttl = 86400): Promise<T> {
    const key = `asset:v6:${path}`;
    const hit = await cacheGet<T>(key);
    if (hit !== null) return hit;
    const raw = await this.fetchWithRetry<unknown>(new URL(path, this.env.DEADLOCK_API).toString());
    const data = trim ? trim(raw) : (raw as T);
    await cachePut(key, JSON.stringify(data), ttl);
    return data;
  }

  private async fetchWithRetry<T>(url: string, attempt = 0): Promise<T> {
    METRICS.upstream_calls++;
    const res = await fetch(url, { headers: this.headers() });
    if (res.status === 503 || res.status === 429) {
      METRICS.upstream_busy++;
      // deadlock-api sheds load with 503/429 and often says retry-after 0; back off 1s, 2s, 4s instead of hammering it.
      const hinted = Number(res.headers.get("retry-after") ?? "0");
      const wait = Math.max(hinted, 2 ** attempt);
      if (attempt >= 3 || wait > 8) throw new ApiError(res.status, `deadlock-api is busy right now (will retry on the next sync)`);
      await new Promise((r) => setTimeout(r, wait * 1000));
      return this.fetchWithRetry<T>(url, attempt + 1);
    }
    if (!res.ok) { METRICS.upstream_errors++; } if (!res.ok) throw new ApiError(res.status, `${res.status} ${res.statusText} for ${url}: ${(await res.text()).slice(0, 300)}`);
    return (await res.json()) as T;
  }

  // ---- convenience wrappers (paths from the public OpenAPI spec) ----
  matchHistory(accountId: number) {
    return this.get<import("./types").MatchHistoryRow[]>(`/v1/players/${accountId}/match-history`, {}, 600);
  }
  /** Rank from each player's latest ranked match (`/v1/players/rank`, which replaced the removed `/v1/players/mmr`).
   *  Mapped to the old MMR row shape: `rank` = badge (tier*10 + subrank), `player_score` = badge as one number, 1-66.
   *  Players with no ranked result (badge 0) are left out, as the old endpoint did. */
  async mmr(accountIds: number[]) {
    const rows = await this.get<import("./types").RankRow[]>(`/v1/players/rank`, { account_ids: accountIds.join(",") }, 1800);
    return rows.filter((r) => r.badge > 0).map((r): import("./types").MmrRow => ({ account_id: r.account_id, match_id: r.last_match?.match_id, start_time: r.last_match?.start_time,
      rank: r.badge, player_score: (r.rank - 1) * 6 + r.subrank, division: r.rank, division_tier: r.subrank }));
  }
  matchMetadata(matchId: number) {
    return this.get<unknown>(`/v1/matches/${matchId}/metadata`, {}, 0); // stored in D1 instead
  }
  leaderboard(region: "Europe" | "Asia" | "NAmerica" | "SAmerica" | "Oceania" = "NAmerica") {
    return this.get<unknown>(`/v1/leaderboard/${region}`, {}, 3600);
  }
  heroStats(q: Record<string, string | number | undefined> = {}) {
    return this.get<HeroStat[]>(`/v1/analytics/hero-stats`, q, 6 * 3600);
  }
  heroCounterStats(q: Record<string, string | number | undefined> = {}) {
    return this.get<HeroCounterStat[]>(`/v1/analytics/hero-counter-stats`, q, 12 * 3600);
  }
  heroSynergyStats(q: Record<string, string | number | undefined> = {}) {
    return this.get<HeroSynergyStat[]>(`/v1/analytics/hero-synergy-stats`, q, 12 * 3600);
  }
  itemStats(q: Record<string, string | number | undefined> = {}) {
    // hero_id / account_id are deprecated on item-stats (2026-12); the plural forms give identical results.
    const { hero_id, account_id, ...rest } = q;
    return this.get<ItemStat[]>(`/v1/analytics/item-stats`, { ...rest, hero_ids: rest.hero_ids ?? hero_id, account_ids: rest.account_ids ?? account_id }, 6 * 3600);
  }
  killDeathStats(q: Record<string, string | number | undefined> = {}) {
    return this.get<KillDeathStat[]>(`/v1/analytics/kill-death-stats`, q, 12 * 3600);
  }
  /** Which of these matches deadlock-api has full stats for (i.e. someone's uploader caught them). Cheap bulk lookup, 10-minute cache. */
  async matchesWithStats(ids: number[]): Promise<Set<number>> {
    if (!ids.length) return new Set();
    const rows = await this.get<{ match_id: number }[]>(`/v1/matches/metadata`, { match_ids: ids.join(","), include_info: "true", limit: ids.length }, 600);
    return new Set(rows.map((r) => r.match_id));
  }
  /** Whether the player's match uploader has been seen recently. */
  ingestStatus(accountId: number) {
    return this.get<{ account_id: number; active: boolean; last_upload_at: string | null; window_days: number }>(`/v1/players/${accountId}/ingest-status`, {}, 300);
  }
  steamSearch(q: string, limit = 10) {
    return this.get<SteamProfile[]>(`/v1/players/steam-search`, { search_query: q, limit }, 300);
  }
  steamProfiles(accountIds: number[]) {
    return this.get<SteamProfile[]>(`/v1/players/steam`, { account_ids: accountIds.join(",") }, 3600);
  }
  heroes() {
    return this.asset<HeroAsset[]>(`/v1/assets/heroes`, (raw) =>
      (raw as RawHero[]).map((h) => ({ id: h.id, name: h.name, class_name: h.class_name, player_selectable: h.player_selectable, disabled: h.disabled,
        in_development: h.in_development, tags: h.tags ?? [], complexity: h.complexity, hero_type: h.hero_type, gun_tag: h.gun_tag, color: h.colors?.style_hex,
        description: { role: h.description?.role, playstyle: h.description?.playstyle, lore: h.description?.lore },
        // Unreleased heroes (Nurse Harrow) ship without icon/card art; fall back to the top-bar portrait / vote sticker so nothing renders as a broken image.
        images: { icon: h.images?.icon_image_small ?? h.images?.vote_sticker_webp ?? h.images?.top_bar_vertical_image_webp, card: h.images?.icon_hero_card ?? h.images?.top_bar_vertical_image_webp ?? h.images?.vote_sticker_webp, minimap: h.images?.minimap_image_webp ?? h.images?.icon_image_small,
          gloat: h.images?.hero_card_gloat, critical: h.images?.hero_card_critical, vertical: h.images?.top_bar_vertical_image_webp,
          background: h.images?.background_image_webp ?? h.images?.background_image, name: h.images?.name_image } })));
  }
  /** The hero's gun: numbers the DPS calculator needs, plus the per-level bullet-damage upgrade and which levels grant it. */
  async heroWeapon(heroId: number) {
    const raw = await this.asset<RawHero & { items?: Record<string, string>; standard_level_up_upgrades?: Record<string, number>; level_info?: Record<string, { use_standard_upgrade?: boolean; required_gold?: number }> }>(`/v1/assets/heroes/${heroId}`, undefined, 86400);
    const cls = raw.items?.weapon_primary; if (!cls) return null;
    type W = { id: number; class_name: string; name?: string; image_webp?: string; image?: string; weapon_info?: Record<string, number | string | boolean | unknown> };
    const weapons = await this.asset<W[]>(`/v1/assets/items?type=weapon`, (r) => (r as W[]).map((w) => ({ id: w.id, class_name: w.class_name, name: w.name, image_webp: w.image_webp, image: w.image, weapon_info: w.weapon_info })), 86400);
    const w = weapons.find((x) => x.class_name === cls); if (!w?.weapon_info) return null;
    const wi = w.weapon_info as Record<string, number>; const pick = (k: string) => (typeof wi[k] === "number" ? wi[k] : 0);
    const lv = raw.level_info ?? {}; const upgradeLevels = Object.entries(lv).filter(([, v]) => v?.use_standard_upgrade).map(([k]) => Number(k)).sort((a, b) => a - b);
    const ss = (raw as unknown as { starting_stats?: Record<string, { value: number }> }).starting_stats ?? {};
    return { class_name: cls, name: w.name, image: w.image_webp ?? w.image,
      bullet_damage: pick("bullet_damage"), bullets: pick("bullets") || 1, burst: pick("burst_shot_count") || 1, cycle_time: pick("cycle_time"), intra_burst: pick("intra_burst_cycle_time"), clip_size: pick("clip_size"), reload_duration: pick("reload_duration"),
      falloff: { start: pick("damage_falloff_start_range"), end: pick("damage_falloff_end_range"), end_scale: pick("damage_falloff_end_scale") || 0 }, range: pick("range"), crit: pick("crit_bonus_start") || 1,
      dps_listed: pick("damage_per_second"), sustained_listed: pick("damage_per_second_with_reload"),
      bullet_damage_per_upgrade: raw.standard_level_up_upgrades?.MODIFIER_VALUE_BASE_BULLET_DAMAGE_FROM_LEVEL ?? 0, upgrade_levels: upgradeLevels, max_level: Math.max(1, ...Object.keys(lv).map(Number)),
      max_health: ss.max_health?.value ?? 0, health_per_upgrade: raw.standard_level_up_upgrades?.MODIFIER_VALUE_BASE_HEALTH_FROM_LEVEL ?? 0, melee_light: ss.light_melee_damage?.value ?? 0, melee_heavy: ss.heavy_melee_damage?.value ?? 0 };
  }
  /** Items that used to be in the shop (removed, reworked or disabled): id → name/image, so old builds can say what they referenced. */
  retiredItems() {
    return this.asset<{ id: number; name: string; image?: string }[]>(`/v1/assets/items?type=upgrade`, (raw) =>
      (raw as RawItem[]).filter((i) => !(i.shopable && !i.disabled)).map((i) => ({ id: i.id, name: i.name, image: i.shop_image_webp ?? i.image_webp ?? i.image })), 86400);
  }
  /** A hero's four signature abilities with icon, description, upgrade tiers and key numbers. */
  async heroAbilities(heroId: number) {
    const raw = await this.asset<RawHero & { items?: Record<string, string> }>(`/v1/assets/heroes/${heroId}`, undefined, 86400);
    const slots = ["signature1", "signature2", "signature3", "signature4"] as const;
    const out = await Promise.all(slots.map(async (slot, i) => {
      const cls = raw.items?.[slot]; if (!cls) return null;
      const a = await this.asset<RawAbility>(`/v1/assets/items/${cls}`, undefined, 86400).catch(() => null); if (!a) return null;
      const num = (k: string) => { const v = a.properties?.[k]?.value; const n = typeof v === "string" ? parseFloat(v) : Number(v); return Number.isFinite(n) && n !== 0 ? n : undefined; };
      return { id: a.id, slot: i + 1, key: i === 3 ? "ultimate" : `${i + 1}`, name: a.name, type: a.ability_type, image: a.image_webp ?? a.image,
        description: a.description?.desc, quip: a.description?.quip, tiers: [a.description?.t1_desc, a.description?.t2_desc, a.description?.t3_desc].filter(Boolean),
        cooldown: num("AbilityCooldown"), duration: num("AbilityDuration"), range: num("AbilityCastRange"), charges: num("AbilityCharges"), radius: num("Radius"),
        upgrades: (a.upgrades ?? []).map((u) => u.property_upgrades?.map((pu) => `${pu.name} ${typeof pu.bonus === "number" && pu.bonus > 0 ? "+" : ""}${pu.bonus}`) ?? []) };
    }));
    return out.filter(Boolean);
  }
  /** Ranks, game colours, fonts and the official map, trimmed for the front end. */
  uiAssets() {
    return this.asset<UiAssets>(`/v1/assets/map`, undefined, 86400).then(async (map) => {
      const [ranks, colors, fonts, accolades] = await Promise.all([this.asset<RawRank[]>(`/v1/assets/ranks`), this.asset<Record<string, { red: number; green: number; blue: number }>>(`/v1/assets/colors`), this.asset<Record<string, string>>(`/v1/assets/fonts`), this.asset<{ id: number; flavor_name?: string; class_name: string; description?: string; tracked_stat_name?: string }[]>(`/v1/assets/accolades`, undefined, 86400).catch(() => [])]);
      return {
        ranks: ranks.map((r) => ({ tier: r.tier, name: r.name, color: r.color, large: r.images?.large_webp ?? r.images?.large, small: Array.from({ length: 6 }, (_, i) => r.images?.[`small_subrank${i + 1}_webp`] ?? r.images?.[`small_subrank${i + 1}`]), badge: Array.from({ length: 6 }, (_, i) => r.images?.[`subrank${i + 1}_webp`] ?? r.images?.[`subrank${i + 1}`]) })),
        accolades: accolades.map((a) => ({ id: a.id, name: a.flavor_name || a.class_name, stat: a.tracked_stat_name, desc: (a.description ?? "").replace(/<[^>]+>/g, "").replace(/\{g:[^}]*\}/g, "{v}").replace(/\{stat_value, plural, one\{([^}]*)\} other\{([^}]*)\}\}/g, "$2") })),
        colors: Object.fromEntries(Object.entries(colors).map(([k, v]) => [k, `rgb(${v.red},${v.green},${v.blue})`])),
        fonts: Object.fromEntries(Object.entries(fonts).filter(([k]) => k.startsWith("radiance") || k.startsWith("reaver"))),
        map: { radius: map.radius, images: map.images, objectives: map.objective_positions, camps: (map.neutral_camps ?? []).map((c) => ({ name: c.name, kind: c.kind, left: c.left_relative, top: c.top_relative, icon: c.icon })) },
      };
    });
  }
  /** Shop items only, with `properties` flattened to {key: number}. */
  items() {
    return this.asset<ItemAsset[]>(`/v1/assets/items`, (raw) =>
      (raw as RawItem[])
        .filter((i) => i.type === "upgrade" && i.shopable && !i.disabled)
        .map((i) => ({ id: i.id, name: i.name, class_name: i.class_name, type: i.type, item_slot_type: i.item_slot_type, item_tier: i.item_tier, cost: i.cost,
          shopable: i.shopable, disabled: i.disabled, image: i.shop_image_webp ?? i.image_webp ?? i.image, is_active_item: i.is_active_item,
          heroes: i.heroes ?? [], activation: i.activation, component_items: i.component_items ?? [],
          description: i.description?.desc ?? i.description?.active ?? i.description?.passive ?? undefined,
          // Labelled stats the in-game tooltip shows, e.g. { label: "Weapon Damage", value: "+14%" }
          stats: Object.entries(i.properties ?? {}).filter(([, v]) => v?.label && parseFloat(String(v?.value ?? "0")))
            .map(([k, v]) => ({ key: k, label: String(v!.label), value: `${parseFloat(String(v!.value)) > 0 && !String(v!.value).startsWith("-") ? "+" : ""}${v!.value}${v!.postfix ?? ""}`, elevated: (i.tooltip_sections ?? []).some((t) => t.section_attributes?.some((a) => a.elevated_properties?.includes(k))) })),
          properties: Object.fromEntries(Object.entries(i.properties ?? {}).map(([k, v]) => [k, parseFloat(String(v?.value ?? "0")) || 0]).filter(([, n]) => n !== 0)) })));
  }
}

/** Steam avatar URLs come in 32/64/184px variants; always use the 184px "_full" one. */
export const bigAvatar = (u?: string | null): string | null => (u ? u.replace(/_(medium|full)\.jpg$/, ".jpg").replace(/\.jpg$/, "_full.jpg") : null);

export class ApiError extends Error {
  constructor(public status: number, msg: string) {
    super(msg);
  }
}

export type SteamProfile = { account_id: number; personaname: string; profileurl: string; avatar: string; avatarmedium?: string; avatarfull?: string;
  realname?: string | null; countrycode?: string | null; matches_played_last_30d?: number | null; friends?: { account_id: number; friend_since: string }[] };

// Loose upstream shapes — only the fields we rely on. Everything else is passed through.
export type HeroStat = { hero_id: number; wins: number; losses: number; matches: number; players?: number; [k: string]: unknown };
// /v1/analytics/hero-counter-stats rows
export type HeroCounterStat = { hero_id: number; enemy_hero_id: number; wins: number; matches_played: number; [k: string]: unknown };
// /v1/analytics/hero-synergy-stats rows
export type HeroSynergyStat = { hero_id1: number; hero_id2: number; wins: number; matches_played: number; [k: string]: unknown };
export type ItemStat = { item_id: number; wins: number; losses: number; matches: number; players?: number; [k: string]: unknown };
// World coordinates on a 128-unit grid (roughly -10k..+11k), not a 0..127 raster.
export type KillDeathStat = { position_x: number; position_y: number; kills: number; deaths: number; killer_team: number };
type RawHero = { id: number; name: string; class_name: string; player_selectable?: boolean; disabled?: boolean; in_development?: boolean; tags?: string[]; complexity?: number;
  hero_type?: string; gun_tag?: string; colors?: { style_hex?: string }; description?: { role?: string; playstyle?: string; lore?: string }; images?: Record<string, string | undefined> };
export type HeroAsset = { id: number; name: string; class_name: string; player_selectable?: boolean; disabled?: boolean; in_development?: boolean; tags: string[]; complexity?: number;
  hero_type?: string; gun_tag?: string; color?: string; description: { role?: string; playstyle?: string; lore?: string }; images: Record<string, string | undefined> };
type RawAbility = { id: number; name: string; ability_type?: string; image?: string; image_webp?: string; properties?: Record<string, { value?: number | string } | undefined>;
  description?: { desc?: string; quip?: string; t1_desc?: string; t2_desc?: string; t3_desc?: string }; upgrades?: { property_upgrades?: { name: string; bonus: number | string }[] }[] };
type RawRank = { tier: number; name: string; color: string; images?: Record<string, string | undefined> };
export type UiAssets = {
  radius: number; images: Record<string, string>; objective_positions: Record<string, { left_relative: number; top_relative: number }>;
  neutral_camps?: { name: string; kind: string; left_relative: number; top_relative: number; icon?: string }[];
  ranks?: unknown; colors?: unknown; fonts?: unknown; map?: unknown; accolades?: unknown;
};
type RawItem = { id: number; name: string; class_name: string; type: string; item_slot_type?: "weapon" | "vitality" | "spirit"; item_tier?: number; cost?: number;
  shopable?: boolean; disabled?: boolean; is_active_item?: boolean; heroes?: number[]; image?: string; image_webp?: string; shop_image_webp?: string;
  activation?: string; component_items?: string[]; description?: { desc?: string; active?: string; passive?: string };
  tooltip_sections?: { section_type?: string; section_attributes?: { properties?: string[]; elevated_properties?: string[] }[] }[];
  properties?: Record<string, { value?: number | string; label?: string; postfix?: string } | undefined> };
export type ItemAsset = Omit<RawItem, "properties" | "description" | "tooltip_sections"> & { properties: Record<string, number>; description?: string;
  stats: { key: string; label: string; value: string; elevated: boolean }[] };
