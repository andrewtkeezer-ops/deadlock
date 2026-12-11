// Shared helpers. No framework, no build step.
import { start as gameStart } from "/js/game.js";
export const api = async (path, opts = {}) => {
  const res = await fetch(`/api${path}`, { headers: { "content-type": "application/json", ...(opts.headers || {}) }, ...opts,
    body: opts.body && typeof opts.body !== "string" ? JSON.stringify(opts.body) : opts.body });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || data.error || res.statusText);
  return data;
};
export const $ = (s, el = document) => el.querySelector(s);
// Let replaceChildren/append/prepend take arrays (and skip null/false), same as h() — a bare array otherwise renders as "[object HTMLDivElement]".
for (const m of ["replaceChildren", "append", "prepend"]) { const o = Element.prototype[m]; Element.prototype[m] = function (...a) { return o.apply(this, a.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false)); }; }
export const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) k === "class" ? (el.className = v) : k.startsWith("on") ? el.addEventListener(k.slice(2), v) : v !== undefined && v !== null && el.setAttribute(k, v);
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) el.append(k instanceof Node ? k : document.createTextNode(k));
  return el;
};
export const pct = (x) => (x == null || Number.isNaN(x) ? "–" : (x * 100).toFixed(1) + "%");
export const ago = (ts) => { if (!ts) return "never"; const s = Date.now() / 1000 - ts; return s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : ((d) => (d < 60 ? `${d}d ago` : d < 365 ? `${Math.round(d / 30)}mo ago` : `${Math.floor(d / 365)}y ago`))(Math.round(s / 86400)); };
/** Where one of my builds stands with the game. `seen` = when my Soul Scribe uploader last asked for builds (unix seconds) or null. */
export function syncState(b, seen) {
  if (!b.sync_wanted) return b.ingame_build_id ? { key: "linked", label: "In game", detail: `Linked to in-game build #${b.ingame_build_id}. Changes you make here stay here until you turn on syncing.` } : { key: "off", label: "Not in game", detail: "Only on Soul Scribe so far." };
  if (b.sync_error) return { key: "err", label: "Sync failed", detail: `Last attempt failed: ${b.sync_error}` };
  if (b.synced_at && (b.updated_at || 0) <= b.synced_at) return { key: "ok", label: "In game \u2713", detail: `In your Deadlock build menu as build #${b.ingame_build_id ?? "?"}, in step since ${ago(b.synced_at)}. Saved changes are sent automatically.` };
  if (seen && Date.now() / 1000 - seen < 3 * 86400) return { key: "wait", label: "Queued", detail: `Queued. Your uploader sends it the next time it runs with Deadlock closed (it last checked in ${ago(seen)}).` };
  return { key: "nouploader", label: "Waiting for uploader", detail: `Queued, but no Soul Scribe uploader has checked in for your account${seen ? ` since ${ago(seen)}` : ""}. Only the Soul Scribe uploader can put builds into the game; the standard match uploader can't.` };
}
export const syncVerb = (b) => (b.sync_wanted ? "Stop syncing" : b.ingame_build_id ? "Sync changes to game" : "Send to game");
/** Shrink an element's text until it fits on one line inside its own box, and re-fit whenever that box changes width (rotation, fonts loading).
 *  Below `min` px it stops shrinking and lets the text wrap instead. */
export function fitText(el, { min = 14, slack = .95 } = {}) {
  let lastW = -1;
  const fit = (force) => { const w = el.clientWidth; if (!w || (!force && w === lastW)) return; lastW = w;
    el.style.whiteSpace = "nowrap"; el.style.overflowWrap = ""; el.style.fontSize = "";
    const cs = getComputedStyle(el), pad = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight), avail = (w - pad) * slack, need = el.scrollWidth - pad; if (need <= avail) return;
    const size = parseFloat(cs.fontSize) * avail / need;
    if (size >= min) el.style.fontSize = `${size.toFixed(1)}px`; else { el.style.fontSize = `${min}px`; el.style.whiteSpace = "normal"; el.style.overflowWrap = "anywhere"; } };
  requestAnimationFrame(() => fit(true)); document.fonts?.ready.then(() => fit(true));
  if ("ResizeObserver" in window) new ResizeObserver(() => fit(false)).observe(el);
  return el;
}
export const dur = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
export const fmt = (n) => (n == null ? "–" : Math.round(n).toLocaleString());

// ---- cached reference data ----
let heroCache, assetCache, itemCache, meCache;
export async function heroes() { return (heroCache ??= await api("/heroes")); }
export async function hero(id) { return (await heroes()).find((x) => x.id === id); }
export async function heroName(id) { return (await hero(id))?.name ?? `#${id}`; }
export async function assets() { return (assetCache ??= await api("/assets")); }
export async function items() { return (itemCache ??= await api("/library/items")); }
export async function me() { return (meCache ??= await Promise.all([api("/me"), api("/auth/steam/me")]).then(([m, s]) => ({ ...m, account_id: m.account_id ?? s.account_id }))); }

/** Rank badge <img> for a deadlock-api `rank` value (tier*10 + subrank), or a placeholder span. */
export async function rankBadge(rank, size = "small") {
  const a = await assets(); if (!rank) return h("span", { class: "muted" }, "unranked");
  const tier = Math.floor(rank / 10), sub = rank % 10; const r = a.ranks.find((x) => x.tier === tier);
  const src = r ? (size === "large" ? (r.badge?.[sub - 1] || r.large) : (r.small?.[sub - 1] || r.large)) : null;
  const label = r ? `${r.name} ${sub || ""}`.trim() : `Rank ${rank}`;
  return src ? h("img", { src, alt: label, title: label, class: "rank " + size }) : h("span", {}, label);
}
export function heroIcon(hx, size = 28) { const ini = (hx?.name ?? "?").split(/\s+/).map((w) => w[0]).join("").slice(0, 2); return hx?.images?.icon ? h("img", { src: hx.images.icon, alt: hx.name, title: hx.name, width: size, height: size, class: "hicon", onerror: (e) => e.target.replaceWith(h("span", { class: "hicon ini", title: hx.name, style: `width:${size}px;height:${size}px;font-size:${Math.round(size * .38)}px` }, ini)) }) : h("span", { class: "hicon ini", title: hx?.name, style: `width:${size}px;height:${size}px;font-size:${Math.round(size * .38)}px` }, ini); }
export function itemImg(it, size = 26) { return it?.image ? withTip(h("img", { src: it.image, alt: it.name, width: size, height: size, class: "iimg " + (it.slot || "") }), it) : null; }

// ---- item tooltip (in-game style) ----
let tipEl;
export function itemTooltip(it) {
  const card = h("div", { class: "itip " + (it.slot || "") }, h("div", { class: "t" }, it.image ? h("img", { src: it.image, alt: "" }) : "", h("div", {}, h("b", {}, it.name), h("div", { class: "muted" }, `${(it.slot || "").toUpperCase()} · TIER ${it.tier ?? "?"} · ${(it.cost || 0).toLocaleString()} souls`))),
    it.activation && it.activation !== "passive" ? h("div", { class: "act" }, it.activation.toUpperCase()) : "",
    h("div", { class: "stats" }, ...(it.stats || []).map((st) => h("div", { class: "st" + (st.elevated ? " big" : "") }, h("span", { class: "v" }, st.value), " ", h("span", {}, st.label)))),
    it.description ? h("div", { class: "desc" }, stripHtml(it.description)) : "",
    it.components?.length ? h("div", { class: "muted", style: "font-size:11px;margin-top:6px" }, "Upgrades from " + it.components.map((c) => c.replace(/^upgrade_/, "").replace(/_/g, " ")).join(", ")) : "");
  return card;
}
export const stripHtml = (t) => { const d = document.createElement("div"); d.innerHTML = (t || "").replace(/<(?!\/?span)[^>]*>/g, ""); return d; };
export function abilityTooltip(a) {
  return h("div", { class: "itip atip" }, h("div", { class: "t" }, a.image ? h("img", { src: a.image, alt: "" }) : "", h("div", {}, h("b", {}, a.name), h("div", { class: "muted" }, a.key === "ultimate" ? "ULTIMATE" : `ABILITY ${a.key}`))),
    h("div", { class: "nums" }, a.cooldown ? h("span", {}, "⟳ ", h("b", {}, `${a.cooldown}s`), " cooldown") : "", a.duration ? h("span", {}, "⏱ ", h("b", {}, `${a.duration}s`)) : "", a.range ? h("span", {}, "↔ ", h("b", {}, `${a.range}m`)) : "", a.charges ? h("span", {}, "×", h("b", {}, String(a.charges)), " charges") : ""),
    a.description ? h("div", { class: "desc" }, stripHtml(a.description)) : "",
    ...(a.tiers || []).map((t, i) => h("div", { class: "tier" }, h("b", {}, `T${i + 1}`), stripHtml(t))));
}
/** Attach a tooltip built by `build()` to any element: hover with a mouse, tap on touch screens (tap elsewhere to dismiss).
 *  Elements inside [data-notip] keep their tap for their own action (e.g. the shop grid, where a tap opens the item). */
const HOVERLESS = matchMedia("(hover: none)");
function killTip() { tipEl?.remove(); tipEl = null; }
export function withTipBuilder(el, build) {
  const show = () => { killTip(); tipEl = build(); tipEl.style.position = "fixed"; document.body.append(tipEl); };
  const place = (e) => { if (!tipEl) return; const w = tipEl.offsetWidth, hgt = tipEl.offsetHeight; let x = e.clientX + 16, y = e.clientY + 16; if (x + w > innerWidth - 8) x = e.clientX - w - 16; if (y + hgt > innerHeight - 8) y = innerHeight - hgt - 8; tipEl.style.left = Math.max(8, x) + "px"; tipEl.style.top = Math.max(8, y) + "px"; };
  el.addEventListener("mouseenter", (e) => { if (HOVERLESS.matches) return; show(); place(e); });
  el.addEventListener("mousemove", (e) => { if (!HOVERLESS.matches) place(e); }); el.addEventListener("mouseleave", () => { if (!HOVERLESS.matches) killTip(); });
  el.addEventListener("click", (e) => { if (!HOVERLESS.matches || el.closest("[data-notip]")) return; const mine = tipEl && tipEl._for === el; killTip(); if (mine) return;
    show(); tipEl._for = el; tipEl.classList.add("tapped"); const r = el.getBoundingClientRect(), w = tipEl.offsetWidth, hgt = tipEl.offsetHeight;
    tipEl.style.left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 8)) + "px"; tipEl.style.top = (r.bottom + 10 + hgt > innerHeight - 70 && r.top - hgt - 10 > 8 ? r.top - hgt - 10 : r.bottom + 10) + "px";
    setTimeout(() => { const off = (ev) => { if (ev.target === el) return; killTip(); document.removeEventListener("pointerdown", off, true); removeEventListener("scroll", off, true); }; document.addEventListener("pointerdown", off, true); addEventListener("scroll", off, { capture: true, passive: true }); }, 0); });
  return el;
}
/** Plain-English explainer for jargon. Hover on desktop, tap on phones. */
export const GLOSSARY = {
  MMR: ["MMR · rank as a number", "Your Deadlock rank turned into one number, from 1 (Initiate 1) to 66 (Eternus 6). There are 11 ranks with 6 steps each, so +1 means one step up. It comes from your latest ranked match. Valve's real matchmaking rating is hidden and isn't shown here."],
};
export function term(label, key = label) {
  const [title, body] = GLOSSARY[key] || [label, ""];
  const el = h("span", { class: "term", tabindex: "0", "aria-label": `${label}: ${body}` }, label);
  withTipBuilder(el, () => h("div", { class: "itip ttip" }, h("b", {}, title), h("div", { class: "desc" }, body)));
  // touch: the tap opens the tip (withTipBuilder) instead of following a parent link
  el.addEventListener("click", (e) => { if (HOVERLESS.matches) { e.preventDefault(); e.stopPropagation(); } });
  return el;
}
/** Glass modal. Returns the wrapper; closes on backdrop click or Esc, keeps Tab inside, and hands focus back afterwards. */
export function modal(title, body) {
  const prev = document.activeElement;
  const close = () => { wrap.remove(); document.removeEventListener("keydown", onKey); if (!document.querySelector(".modal-wrap")) document.documentElement.classList.remove("locked"); prev?.focus?.({ preventScroll: true }); };
  const onKey = (e) => { if (e.key === "Escape") return close(); if (e.key !== "Tab") return; const f = [...wrap.querySelectorAll("a[href],button,input,select,textarea,[tabindex]:not([tabindex='-1'])")].filter((x) => x.offsetParent); if (!f.length) return;
    const first = f[0], last = f[f.length - 1]; if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); } };
  const x = h("button", { class: "close", type: "button", "aria-label": "Close", onclick: close }, "×");
  const wrap = h("div", { class: "modal-wrap", onclick: (e) => { if (e.target === wrap) close(); } }, h("div", { class: "modal", role: "dialog", "aria-modal": "true", "aria-label": title }, h("div", { class: "mh" }, h("h2", {}, title), x), h("div", { class: "mb" }, body)));
  document.body.append(wrap); document.documentElement.classList.add("locked"); document.addEventListener("keydown", onKey); x.focus({ preventScroll: true }); wrap.close = close; return wrap;
}
/** Attach the in-game item tooltip to any element. */
export function withTip(el, it) { return it ? withTipBuilder(el, () => itemTooltip(it)) : el; }
/** Make a whole table row (or card) open `href`: click anywhere that isn't already a link, or focus it and press Enter. */
export function rowLink(el, href) {
  el.classList.add("rowlink"); el.tabIndex = 0; el.setAttribute("role", "link");
  const go = (e) => { if (e.target.closest("a,button,.term,input,select")) return; if (e.ctrlKey || e.metaKey) return void window.open(href, "_blank"); visit(href); };
  el.addEventListener("click", go); el.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target === el) go(e); }); return el;
}
/** Navigate like a clicked link (so the page transition plays). */
export function visit(href) { const a = h("a", { href, style: "display:none" }); document.body.append(a); a.click(); a.remove(); }
/** "← Back" link: returns to where the visitor came from when that was this site, otherwise to `href`. */
export function crumb(label, href) {
  let same = false; try { same = !!document.referrer && new URL(document.referrer).origin === location.origin && history.length > 1; } catch {}
  return h("a", { class: "crumb", href, onclick: (e) => { if (same && !e.ctrlKey && !e.metaKey) { e.preventDefault(); e.stopPropagation(); history.back(); } } }, h("span", { "aria-hidden": "true" }, "←"), same ? "Back" : label);
}

// ---- pickers ----
/** Hero picker button + popover grid. opts: { heroes, value (id|0), any ("Any hero" label or false), onChange(id) } */
export function heroPicker(opts) {
  const { heroes: hs, any = "Any hero", onChange } = opts; let value = opts.value || 0; let pop = null;
  const btn = h("button", { class: "pk-btn", type: "button" }); const wrap = h("div", { class: "pk" }, btn);
  const paint = () => { const x = hs.find((y) => y.id === value); btn.replaceChildren(x?.images?.icon ? h("img", { src: x.images.icon, alt: "" }) : h("span", { style: "width:24px;height:24px;border-radius:5px;background:rgba(255,255,255,.08);display:inline-block" }), h("span", {}, x ? x.name : any || "Pick a hero"), h("span", { class: "car" }, "▼")); };
  const close = () => { pop?.remove(); pop = null; document.removeEventListener("mousedown", onDoc); window.removeEventListener("scroll", place, true); window.removeEventListener("resize", place); };
  const onDoc = (e) => { if (!wrap.contains(e.target) && !pop?.contains(e.target)) close(); };
  // The popup lives on <body> with fixed positioning so no card, filter or animation above it in the tree can trap it underneath.
  const place = () => { if (!pop) return; const r = btn.getBoundingClientRect(); const w = Math.min(560, innerWidth * 0.92); const left = Math.max(8, Math.min(r.left, innerWidth - w - 8)); const below = innerHeight - r.bottom - 12; pop.style.left = left + "px"; pop.style.width = w + "px"; if (below < 260 && r.top > below) { pop.style.top = ""; pop.style.bottom = (innerHeight - r.top + 6) + "px"; pop.style.maxHeight = (r.top - 16) + "px"; } else { pop.style.bottom = ""; pop.style.top = (r.bottom + 6) + "px"; pop.style.maxHeight = below + "px"; } };
  const open = () => { if (pop) return close(); const q = h("input", { type: "text", placeholder: "Type a hero name…" }); const grid = h("div", { class: "pk-grid" });
    const draw = () => { const f = q.value.toLowerCase(); grid.replaceChildren(any ? h("button", { class: "chipb pk-any" + (value ? "" : " on"), type: "button", onclick: () => pick(0) }, any) : "", ...hs.filter((x) => !f || x.name.toLowerCase().includes(f)).map((x) => h("div", { class: "pk-h" + (x.id === value ? " on" : ""), title: x.name, onclick: () => pick(x.id) }, h("img", { src: x.images?.card || x.images?.icon, alt: x.name, loading: "lazy" }), h("span", {}, x.name)))); };
    q.oninput = draw; q.onkeydown = (e) => { if (e.key === "Escape") close(); if (e.key === "Enter") { const first = hs.find((x) => x.name.toLowerCase().includes(q.value.toLowerCase())); if (first) pick(first.id); } };
    pop = h("div", { class: "pk-pop", style: "position:fixed;overflow:auto" }, q, grid); document.body.append(pop); place(); draw(); q.focus(); document.addEventListener("mousedown", onDoc); window.addEventListener("scroll", place, true); window.addEventListener("resize", place); };
  const pick = (id) => { value = id; paint(); close(); onChange?.(id); };
  btn.onclick = open; paint(); wrap.value = () => value; wrap.set = (id) => { value = id; paint(); }; return wrap;
}
/** Search input with suggestions. opts: { placeholder, suggest(q) → [{label, icon?, kind, onPick}], onInput(q) } */
export function suggestInput(opts) {
  const input = h("input", { type: "text", placeholder: opts.placeholder || "Search…", autocomplete: "off" }); const wrap = h("div", { class: "sg" }, h("span", { class: "ico" }, "⌕"), input); let list = null, idx = -1, rows = [];
  const close = () => { list?.remove(); list = null; idx = -1; window.removeEventListener("scroll", place, true); };
  const place = () => { if (!list) return; const r = input.getBoundingClientRect(); const w = Math.max(r.width, 260); list.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + "px"; list.style.top = (r.bottom + 6) + "px"; list.style.minWidth = r.width + "px"; list.style.maxHeight = Math.max(160, innerHeight - r.bottom - 20) + "px"; };
  const draw = () => { const q = input.value.trim(); rows = q ? (opts.suggest(q) || []).slice(0, 12) : []; close(); if (!rows.length) return;
    list = h("div", { class: "sg-list" }, ...rows.map((r, i) => h("div", { class: "sg-row" + (i === idx ? " on" : ""), onmousedown: (e) => { e.preventDefault(); r.onPick(); close(); } }, r.icon ? h("img", { src: r.icon, alt: "" }) : h("span", { style: "width:26px" }), h("span", {}, r.label), h("span", { class: "k " + (r.kind === "stat" ? "stat" : "") }, r.kind)))); document.body.append(list); place(); window.addEventListener("scroll", place, true); };
  input.oninput = () => { opts.onInput?.(input.value); draw(); };
  input.onkeydown = (e) => { if (!list) return; if (e.key === "ArrowDown") { idx = Math.min(rows.length - 1, idx + 1); draw(); e.preventDefault(); } else if (e.key === "ArrowUp") { idx = Math.max(0, idx - 1); draw(); e.preventDefault(); } else if (e.key === "Enter" && idx >= 0) { rows[idx].onPick(); close(); e.preventDefault(); } else if (e.key === "Escape") close(); };
  input.onblur = () => setTimeout(close, 120); input.onfocus = draw;
  wrap.input = input; wrap.value = () => input.value; wrap.set = (v) => { input.value = v; opts.onInput?.(v); }; return wrap;
}

// ---- page chrome: atmosphere + left rail ----
const ICONS = {
  news: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h13v14H6a2 2 0 0 1-2-2V5z"/><path d="M17 9h3v8a2 2 0 0 1-2 2"/><path d="M8 9h5M8 13h5M8 17h3"/></svg>',
  trophy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4z"/><path d="M7 6H4a3 3 0 0 0 3 5M17 6h3a3 3 0 0 1-3 5"/></svg>',
  hero: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7c0-2 3-4 8-4s8 2 8 4v6c0 4-4 8-8 8s-8-4-8-8V7z"/><path d="M8 11c1 1 2 1 3 0M13 11c1 1 2 1 3 0M9 16c2 1 4 1 6 0"/></svg>',
  swords: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21l6-6M21 3l-9 9M14 5l5 5M5 14l5 5M3 3l9 9M19 21l-6-6M10 5L5 10M19 14l-5 5"/></svg>',
  map: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 3v18M3 12h18M6 6l12 12M18 6L6 18"/></svg>',
  book: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4h7a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H4V4zM20 4h-7a3 3 0 0 0-3 3v13a2 2 0 0 1 2-2h8V4z"/></svg>',
  bag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 8h14l-1 12H6L5 8z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/></svg>',
  gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
  out: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10 17l5-5-5-5M15 12H3"/><path d="M12 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-6"/></svg>',
  crew: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14.2c3 .2 5 2.5 5 5.8"/></svg>',
  find: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>',
  more: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
  shield: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z"/><path d="M9 12l2 2 4-4"/></svg>',
};
export function shell(active) {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  // Moving between pages of the site: skip the rail/atmosphere entrance so the frame feels persistent (view transitions morph the content).
  let warm = false; try { warm = sessionStorage.getItem("ss.warm") === "1"; sessionStorage.setItem("ss.warm", "1"); } catch {} if (warm) document.documentElement.classList.add("warm");
  if (!document.querySelector(".atmo")) {
    document.body.prepend(h("div", { class: "atmo" }, h("div", { class: "base" }), h("div", { class: "beams" }, h("i", { class: "main" }), h("i", { class: "trail" })), h("div", { class: "fog" }), h("div", { class: "grain" }), h("div", { class: "mark" }), h("div", { class: "vig" })));
    const page = h("div", { class: "page" }); const mains = [...document.body.querySelectorAll(":scope > main")]; mains.forEach((m) => { if (active !== "/heroes.html") m.classList.add("stagger"); page.append(m); }); document.body.append(page);
  }
  try { gameStart(); } catch (e) { console.warn("game layer skipped", e); document.documentElement.classList.remove("booting"); }
  const links = [["/", "Leaderboard", "trophy"], ["/squad.html", "Squad", "crew"], ["/heroes.html", "Heroes", "hero"], ["/counters.html", "Draft", "swords"], ["/heatmap.html", "Map", "map"], ["/library.html", "Builds", "book"], ["/items.html", "Items", "bag"], ["/patches.html", "Patches", "news"], ["/setup.html", "Setup", "gear"]];
  let ix = 0;
  // Phones show four destinations in the bottom bar and the rest in a "More" sheet; a nine-icon strip isn't navigation.
  const PRI = new Set(["/", "/heroes.html", "/counters.html", "/library.html"]);
  const mk = ([href, label, ic]) => { const a = h("a", { href, class: (href === active ? "active " : "") + (PRI.has(href) ? "pri" : "sec") }); if (href === active) a.setAttribute("aria-current", "page"); a.innerHTML = `<span class="ix">${String(++ix).padStart(2, "0")}</span><span class="ic">${ICONS[ic]}</span><span class="lb">${label}</span>`; return a; };
  const pill = h("span", { class: "pill" });
  const nav = h("nav", { "aria-label": "Main" }, pill, ...links.map(mk));
  const who = h("div", { class: "who" });
  const MAC = /Mac|iPhone|iPad/.test(navigator.platform || "");
  const findBtn = h("button", { class: "rail-find", type: "button", title: "Search heroes, players, items and pages", onclick: () => openPalette() }); findBtn.innerHTML = `<span class="ic">${ICONS.find}</span><span class="lb">Search</span><kbd>${MAC ? "⌘" : "Ctrl "}K</kbd>`;
  const moreBtn = h("button", { class: "rail-more", type: "button", "aria-haspopup": "dialog", "aria-expanded": "false", onclick: () => sheet() }); moreBtn.innerHTML = `<span class="ic">${ICONS.more}</span><span class="lb">More</span>`;
  const railTour = h("div", { class: "rail-tour" });
  const rail = h("aside", { class: "rail" }, h("a", { class: "brand", href: "/", title: "Soul Scribe" }, h("img", { class: "mark", src: "/img/icon.png", alt: "" }), h("img", { class: "word", src: "/img/logo.webp", alt: "Soul Scribe" })), findBtn, nav, moreBtn, railTour, who);
  document.body.prepend(rail);
  pageHeader();
  const syncMore = () => moreBtn.classList.toggle("active", !!nav.querySelector("a.sec.active")); syncMore();
  // The phone "More" sheet: profile, search, every page that isn't in the bar, the tour and sign out.
  let tourMod = null;
  function sheet(open) {
    let sh = document.querySelector(".navsheet"); open ??= !sh;
    if (!open) { if (sh) { sh.classList.add("out"); setTimeout(() => sh.remove(), 240); } moreBtn.setAttribute("aria-expanded", "false"); document.documentElement.classList.remove("locked"); return; }
    if (sh) return;
    const copy = (a) => { const c = a.cloneNode(true); c.querySelectorAll(".rp").forEach((x) => x.remove()); return c; };
    const prof = who.querySelector("a"), out = rail.querySelector("a.out"), tb = tourMod?.tourButton?.();
    if (tb) tb.addEventListener("click", () => sheet(false), true);
    sh = h("div", { class: "navsheet", role: "dialog", "aria-modal": "true", "aria-label": "More pages", onclick: (e) => { if (e.target === sh) sheet(false); } },
      h("div", { class: "ns-card" }, h("i", { class: "ns-grab", "aria-hidden": "true" }),
        prof ? h("div", { class: "ns-who" }, copy(prof)) : "",
        h("button", { class: "ns-find", type: "button", onclick: () => { sheet(false); openPalette(); } }, h("span", { class: "ic", "aria-hidden": "true" }, "⌕"), "Search heroes, players, items"),
        h("div", { class: "ns-grid" }, [...nav.querySelectorAll("a.sec")].map(copy)),
        h("div", { class: "ns-foot" }, tb || "", out ? copy(out) : "")));
    document.body.append(sh); moreBtn.setAttribute("aria-expanded", "true"); document.documentElement.classList.add("locked");
  }
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && document.querySelector(".navsheet")) return sheet(false);
    const typing = e.target.closest?.("input,textarea,select,[contenteditable]");
    if ((e.key === "k" || e.key === "K") && (e.ctrlKey || e.metaKey) && !e.altKey) { e.preventDefault(); openPalette(); }
    else if (e.key === "/" && !typing && !e.ctrlKey && !e.metaKey && !e.altKey && !document.querySelector("[data-slash]")) { e.preventDefault(); openPalette(); }
  });
  // "Take a tour" — in the page header when there is one, otherwise in the rail (and the phone sheet). Never automatic, never floating over content.
  import("/js/tour.js").then((t) => { tourMod = t; const b = t.tourButton(); if (!b) return; const top = document.querySelector(".ph .ph-top"); if (top) top.append(b); else railTour.append(b); }).catch(() => {});
  import("/js/fx.js").then((fx) => fx.polish()).catch((e) => console.warn("polish layer skipped", e));
  // sliding active pill + hover preview + click ripple
  function movePill(target) { const a = target || nav.querySelector("a.active"); if (!a) { pill.style.opacity = 0; return; } pill.style.top = a.offsetTop + "px"; pill.style.opacity = 1; }
  requestAnimationFrame(() => movePill());
  // (pill used to follow the hovered link; the 0.45s slide left the hovered label unreadable on the cream pill, so it now stays on the active page)
  nav.addEventListener("click", (e) => { const a = e.target.closest("a"); if (!a || reduced) return; const r = a.getBoundingClientRect(), s = Math.max(r.width, r.height); a.append(h("span", { class: "rp", style: `width:${s}px;height:${s}px;left:${e.clientX - r.left - s / 2}px;top:${e.clientY - r.top - s / 2}px` })); });
  me().then(async (m) => {
    if (m.role === "admin") { nav.append(mk(["/admin.html", "Admin", "shield"])); movePill(); syncMore(); }
    if (m.account_id) {
      let p = null; try { p = (await api("/players")).find((x) => x.account_id === m.account_id); } catch {}
      const a = h("a", { href: `/player.html?id=${m.account_id}` }, p?.avatar_url ? h("img", { class: "av", src: p.avatar_url, alt: "" }) : h("span", { class: "av" }), h("span", { class: "nm" }, p?.name ?? "My profile", h("small", {}, "View profile")));
      who.append(a); if (p?.mmr_rank) try { const b = await rankBadge(p.mmr_rank); b.style.height = "26px"; a.querySelector("small").replaceChildren(b, " ", p.mmr_score != null ? String(Math.round(p.mmr_score)) : ""); } catch {}
    } else {
      // Signed in through the Google door (Cloudflare Access) but no Steam account linked yet: show who they are + a link to connect Steam.
      if (m.email || m.signed_in) who.append(h("a", { href: "/setup.html", title: "Connect your Steam account" }, h("span", { class: "av gg" }, "G"), h("span", { class: "nm" }, m.email ?? "Signed in with Google", h("small", {}, m.role === "admin" ? "Admin · connect Steam" : "Connect Steam"))));
      else who.append(h("a", { href: "/api/auth/steam/login", title: "Sign in through Steam" }, h("img", { class: "steam", src: "https://community.cloudflare.steamstatic.com/public/images/signinthroughsteam/sits_small.png", alt: "Sign in through Steam" })));
    }
    if (m.account_id) uploaderNotice();
    if (m.account_id || m.email || m.signed_in) { const out = h("a", { class: "out", href: "/api/auth/google/logout", title: "Sign out" }); out.innerHTML = `<span class="ic">${ICONS.out}</span><span class="lb">Sign out</span>`; who.after(out); }
  }).catch(() => {});
  if (!reduced) alive();
  try { window.__vtReady?.(); } catch {} // js/vt.js: the frame is built, open the iris
}

/** Quick search (Ctrl/⌘ K or "/"): jump to any page, hero, player or item. Loaded on first use. */
export const openPalette = () => import("/js/palette.js").then((m) => m.open()).catch((e) => console.warn("search unavailable", e));

/** Latest official uploader release, via the Worker (cached). */
export const uploaderLatest = () => api("/uploader/latest");
export const uploaderFork = () => api("/uploader/fork");
const ACK = "ss.uploader.ack";
/** "New uploader version" notice. We can't see which version someone has installed, so it shows once per release until
 *  they download it or say they're up to date (remembered per browser). */
async function uploaderNotice() {
  let rel; try { rel = await uploaderFork(); if (!rel?.available) rel = await uploaderLatest(); } catch { return; } if (!rel?.version) return; // our uploader first, the official one until ours has a release
  let ack = null; try { ack = localStorage.getItem(ACK); } catch {}
  if (ack === rel.version || document.querySelector(".upnote") || pageKey() === "/setup.html") return;
  const done = () => { try { localStorage.setItem(ACK, rel.version); } catch {} box.classList.add("gone"); setTimeout(() => box.remove(), 400); };
  const when = new Date(rel.published_at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const box = h("div", { class: "upnote", role: "status" },
    h("span", { class: "lane" }, h("b", {}, "U"), "Uploader"),
    h("strong", {}, `Version ${rel.version} is out`),
    h("p", {}, `Released ${when}. Older versions miss games, so grab it if your status window shows an older number.`),
    h("div", { class: "row" },
      h("a", { class: "btn primary", href: rel.download_url, onclick: () => setTimeout(done, 300) }, "Download update"),
      h("button", { class: "btn ghost", type: "button", onclick: done }, "I'm up to date")),
    h("button", { class: "x", type: "button", title: "Hide", "aria-label": "Hide", onclick: done }, "×"));
  document.body.append(box);
}

/** Sliding segmented switch: [[value, label], …]. The orange thumb glides to the picked option. */
export function segmented(opts, value, onChange, label = "Choose") {
  const thumb = h("span", { class: "thumb", "aria-hidden": "true" });
  const el = h("div", { class: "seg", role: "radiogroup", "aria-label": label }, thumb, ...opts.map(([v, l]) => h("button", { type: "button", role: "radio", "data-k": String(v) }, l)));
  const move = () => { const b = el.querySelector(`[data-k="${CSS.escape(String(value))}"]`) || el.querySelector("button"); el.querySelectorAll("button").forEach((x) => x.setAttribute("aria-checked", String(x === b))); if (!b.offsetWidth) return; thumb.style.width = b.offsetWidth + "px"; thumb.style.transform = `translateX(${b.offsetLeft}px)`; };
  el.addEventListener("click", (e) => { const b = e.target.closest("button[data-k]"); if (!b || b.dataset.k === String(value)) return; value = b.dataset.k; move(); onChange(value); });
  new ResizeObserver(move).observe(el); requestAnimationFrame(move); document.fonts?.ready.then(move);
  el.set = (v) => { value = String(v); move(); }; return el;
}

/** Eyebrow sticker above the page title, in the Deadlock site's postcard voice. Pages with their own hero header (hero.html) opt out with data-ph="off". */
/** Canonical page key: Cloudflare serves /heroes.html as /heroes, so look up by the .html form either way. */
export function pageKey() { const p = location.pathname.replace(/\/+$/, "") || "/"; if (p === "/" || p === "/index" || p === "/index.html") return "/"; return p.endsWith(".html") ? p : p + ".html"; }
const EYEBROWS = { "/": "The squad standings", "/index.html": "The squad standings", "/heroes.html": "Meet the locals", "/counters.html": "Know your enemy", "/heatmap.html": "Where it happens", "/library.html": "The playbook", "/patches.html": "Hot off the press", "/squad.html": "The crew", "/items.html": "The corner shop", "/setup.html": "Get connected", "/admin.html": "Back office", "/player.html": "Squad member", "/match.html": "Match report", "/editor.html": "Build editor", "/builds.html": "Build wizard" };
function pageHeader() {
  const main = document.querySelector("main"); if (!main || main.dataset.ph === "off") return;
  const eyebrow = main.dataset.eyebrow || EYEBROWS[pageKey()]; if (!eyebrow) return;
  const h1 = main.querySelector("h1"); if (!h1 || h1.closest(".ph")) return;
  const wrap = h("div", { class: "ph" }, h("div", { class: "ph-top" }, h("span", { class: "sticker" }, eyebrow)));
  h1.replaceWith(wrap); wrap.append(h1);

}

/** Site-wide "alive" layer: pointer spotlight + tilt on glass, scroll reveals, loading shimmer, cursor halo. (Searchlight beams are pure CSS in .atmo.) */
function alive() {
  const fine = matchMedia("(hover:hover) and (pointer:fine)").matches;
  const SURF = ".card,.sec,.ab,.st,.tile,.hcard,.bc", TILT = ".ab,div.st,.tile"; // span.st = Setup's status pills: no tilt
  if (fine) {
    const halo = h("div", { class: "halo" }); document.body.append(halo);
    let hx = innerWidth / 2, hy = innerHeight / 2, tx = hx, ty = hy;
    let haloRaf = 0; // runs only while the halo is catching up to the cursor, then stops (it used to run every frame forever)
    const haloStep = () => { hx += (tx - hx) * .12; hy += (ty - hy) * .12; halo.style.transform = `translate3d(${hx}px,${hy}px,0)`; haloRaf = Math.abs(tx - hx) + Math.abs(ty - hy) > .5 ? requestAnimationFrame(haloStep) : 0; };
    document.addEventListener("pointermove", (e) => {
      tx = e.clientX; ty = e.clientY; if (!haloRaf) haloRaf = requestAnimationFrame(haloStep);
      const s = e.target.closest?.(SURF); if (s) { const r = s.getBoundingClientRect(); s.style.setProperty("--mx", `${e.clientX - r.left}px`); s.style.setProperty("--my", `${e.clientY - r.top}px`);
        if (s.matches(TILT)) { s.classList.add("tilt", "on"); const dx = (e.clientX - r.left) / r.width - .5, dy = (e.clientY - r.top) / r.height - .5; s.style.transform = `perspective(900px) rotateX(${(-dy * 6).toFixed(2)}deg) rotateY(${(dx * 8).toFixed(2)}deg) translateY(-3px)`; } }
    }, { passive: true });
    document.addEventListener("pointerout", (e) => { const s = e.target.closest?.(TILT); if (s && !s.contains(e.relatedTarget)) { s.classList.remove("on"); s.style.transform = ""; } }, { passive: true });
  }
  // scroll reveal for nested cards (top-level sections already stagger in)
  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }), { rootMargin: "0px 0px -8% 0px", threshold: .08 });
  const watch = (root) => root.querySelectorAll?.(".ab,.st,.tile,.hcard,.card .card").forEach((el, i) => { if (el.classList.contains("rv")) return; el.classList.add("rv"); el.style.transitionDelay = `${Math.min(i, 8) * 45}ms`; io.observe(el); });
  // Loading skeletons: any element whose whole content is the text "Loading…" gets .ld (placeholder rows, see app.css) until real content replaces it.
  const mark = (el) => { if (el.nodeType === 1 && el.childElementCount === 0 && el.textContent.trim() === "Loading…") el.classList.add("ld"); };
  const shimmer = (root) => { mark(root); root.querySelectorAll?.("*").forEach(mark); };
  const mo = new MutationObserver((ms) => ms.forEach((m) => { m.addedNodes.forEach((n) => { if (n.nodeType === 1) { watch(n); shimmer(n); } });
    if (m.type === "childList") { const t = m.target; if (t.classList?.contains("ld")) { if (t.textContent.trim() !== "Loading…") t.classList.remove("ld"); } else mark(t); } }));
  // v11: a result cell that only says Win / Loss becomes a small tag (same sticker language as the page labels)
  const tag = (el) => { if (el.childElementCount) return; const t = el.textContent.trim(); if (t === "Win" || t === "Loss") el.replaceChildren(h("span", { class: "rtag " + (t === "Win" ? "win" : "loss") }, t)); };
  const tags = (root) => { if (root.matches?.("td.win,td.loss")) tag(root); root.querySelectorAll?.("td.win,td.loss").forEach(tag); };
  new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => { if (n.nodeType === 1) tags(n); }))).observe(document.querySelector(".page"), { childList: true, subtree: true });
  const page = document.querySelector(".page"); tags(page); watch(page); shimmer(page); mo.observe(page, { childList: true, subtree: true });
  document.body.append(h("div", { class: "progress" }));
  // numbers tick up the first time they appear (stat tiles, podium, hero header)
  const NUMS = ".tile b:not(.kda b),.stat b,.pd .kv b:not(.kda b),.kv b:not(.kda b),.tile .ratio,.mhead .score .amber,.mhead .score .sapph,.rec b";
  const seen = new WeakSet();
  const nio = new IntersectionObserver((es) => es.forEach((e) => { if (!e.isIntersecting) return; nio.unobserve(e.target); tick(e.target); }), { threshold: .4 });
  function tick(el) { if (seen.has(el)) return; seen.add(el); const m = /^([\d,]*\.?\d+)(%?)$/.exec(el.textContent.trim()); if (!m) return; const to = parseFloat(m[1].replace(/,/g, "")); const dec = (m[1].split(".")[1] || "").length; countUp(el, to, { decimals: dec, suffix: m[2], ms: 900 }); }
  const watchNums = (root) => root.querySelectorAll?.(NUMS).forEach((el) => nio.observe(el));
  watchNums(page); new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => { if (n.nodeType === 1) { if (n.matches?.(NUMS)) nio.observe(n); watchNums(n); } }))).observe(page, { childList: true, subtree: true });
}
/** K / D / A readout: coloured triple over a proportional bar. */
export const kdOf = (k, d) => k / Math.max(1, d);
export const kdaOf = (k, d, a) => (k + a) / Math.max(1, d);
export function kda(k, d, a, { dec = 0, bar = true, size = "" } = {}) {
  const t = Math.max(1, k + d + a), f = (n) => (dec ? n.toFixed(dec) : String(Math.round(n)));
  return h("span", { class: "kda" + (size ? " " + size : "") }, h("span", { class: "t" }, h("b", { class: "k" }, f(k)), h("i", { class: "s" }, "/"), h("b", { class: "d" }, f(d)), h("i", { class: "s" }, "/"), h("b", { class: "a" }, f(a))),
    bar ? h("span", { class: "b" }, h("i", { class: "k", style: `width:${k / t * 100}%` }), h("i", { class: "d", style: `width:${d / t * 100}%` }), h("i", { class: "a", style: `width:${a / t * 100}%` })) : "");
}
/** Coloured ratio (KD, KDA): green when good, cream when even, red when behind. */
export function ratio(v, { good = 1.5, even = 1, dec = 2 } = {}) { const cls = v == null ? "" : v >= good ? "g" : v >= even ? "m" : "p"; return h("b", { class: "ratio " + cls }, v == null ? "–" : v.toFixed(dec)); }
export const KD = { good: 1.5, even: 1 }, KDA = { good: 3, even: 2 };
/** Count-up animation for a number element. */
export function countUp(el, to, { decimals = 0, suffix = "", ms = 700 } = {}) { const start = performance.now(); const from = 0; const step = (t) => { const k = Math.min(1, (t - start) / ms); const v = from + (to - from) * (1 - Math.pow(1 - k, 3)); el.textContent = v.toFixed(decimals).replace(/\B(?=(\d{3})+(?!\d))/g, ",") + suffix; if (k < 1) requestAnimationFrame(step); else { el.classList.remove("tick-done"); void el.offsetWidth; el.classList.add("tick-done"); } }; requestAnimationFrame(step); return el; }
export function showError(el, e) { const msg = String(e?.message || e || "unknown error"); const hint = /signed out|401|unauthori/i.test(msg) ? "Your session may have expired — sign in again." : /503|retry|rate|timeout|upstream/i.test(msg) ? "deadlock-api.com is busy; it usually clears in a few seconds." : /not tracked|404|not found/i.test(msg) ? "That record isn't in the squad database." : "";
  el.replaceChildren(h("div", { class: "card error", style: "display:flex;gap:14px;align-items:center;flex-wrap:wrap" }, h("div", { style: "flex:1" }, h("b", { style: "display:block;font-family:var(--fh)" }, "Something went wrong"), h("span", { class: "muted", style: "font-size:13px" }, msg, hint ? ` — ${hint}` : "")), h("button", { onclick: () => location.reload() }, "Retry"))); }
