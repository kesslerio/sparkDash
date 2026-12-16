import type {
  DeskModelActivity,
  DeskModelUse,
  DelegationDeskStatus,
  DeskOverride,
  DeskQuotaWindow,
  DeskRoute,
  DeskSignal,
} from "../../api/types";

/** How long a budget override lasts at the desk before it expires. */
export const OVERRIDE_HOURS = 4;
/** The desk treats a cloud route as full below this percent left on any window. */
export const QUOTA_CUTOFF = 10;

export const plural = (n: number, one: string, many = `${one}s`) => (n === 1 ? one : many);

const finite = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

/** "3h 05m", "2d 4h", "12m"; "now" once it has passed. */
export function timeLeft(seconds: number): string {
  if (seconds <= 0) return "now";
  const d = Math.floor(seconds / 86_400);
  const h = Math.floor((seconds % 86_400) / 3_600);
  const m = Math.floor((seconds % 3_600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${String(m).padStart(2, "0")}m`;
  return `${Math.max(m, 1)}m`;
}

export function ago(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds)) return "age unknown";
  if (seconds < 60) return `${Math.round(seconds)} s ago`;
  return `${Math.round(seconds / 60)} min ago`;
}

/** "now", "14m ago", "3h ago", "2d ago": short enough for a narrow column. */
export function since(seconds: number): string {
  if (seconds < 60) return "now";
  if (seconds < 3_600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3_600)}h ago`;
  return `${Math.floor(seconds / 86_400)}d ago`;
}

export function lastUse(entry: { running: number; last_seen: number | null }, nowSec: number): string {
  if (entry.running) return `${entry.running} running`;
  return entry.last_seen != null ? since(nowSec - entry.last_seen) : "not used";
}

/** The model id without its endpoint prefix: "qualitycorp-oq/DeepSeek-V4" → "DeepSeek-V4". */
function shortModel(model: string): string {
  const slash = model.lastIndexOf("/");
  return slash >= 0 ? model.slice(slash + 1) : model;
}

/**
 * Local means a machine sparkDash measures. A route the desk reads saturation for but
 * maps to no unit (a hosted subscription such as OpenCode Go, or Terra) is cloud.
 * An older desk sends no `unit` field at all, and its saturation routes stay local.
 */
function isLocal(route: DeskRoute): boolean {
  return route.signal?.kind === "saturation" && route.signal.unit !== null;
}

const SHARED_ALLOWANCE = new Set(["Codex", "Claude", "Antigravity", "Cursor"]);

export const ROUTE_GROUPS = ["Local Machines", "Shared Cloud Pools", "Independent"] as const;
export type RouteGroup = (typeof ROUTE_GROUPS)[number];

function routeGroup(route: DeskRoute): RouteGroup {
  if (isLocal(route)) return "Local Machines";
  return SHARED_ALLOWANCE.has(route.provider) || route.shared_pool ? "Shared Cloud Pools" : "Independent";
}

export function matchesRouteQuery(reading: Pick<DeskReading, "route" | "name">, query: string) {
  const { route, name } = reading;
  return [route.key, route.name, name, route.provider, route.model, ...(route.models ?? [])]
    .join(" ").toLowerCase().includes(query.trim().toLowerCase());
}

/** Resolve the shared quota before filtering. A search may hide the route carrying it. */
function allowances(routes: DeskRoute[]) {
  const groups = new Map<string, DeskRoute[]>();
  for (const route of routes) {
    const key = route.shared_pool ? `pool:${route.shared_pool}`
      : routeGroup(route) === "Shared Cloud Pools" ? `provider:${route.provider}` : `route:${route.key}`;
    const group = groups.get(key) ?? [];
    group.push(route);
    groups.set(key, group);
  }
  return [...groups.values()].map((routes) => ({
    routes,
    quotaRoute: routes.find((r) => r.signal?.kind === "quota" || Object.values(r.signals ?? {}).some((s) => s.kind === "quota")) ?? routes[0],
  }));
}

export function routeName(route: DeskRoute, unitNames: Record<string, string> = {}): string {
  const unit = route.signal?.unit;
  if (isLocal(route) && unit) return unitNames[unit] ?? unit;
  return isLocal(route) ? route.key : route.model;
}

/** A roster name like "DeepSeek V4.1, QualityCorp": the model is before the comma, the machine after it. */
function splitLocalName(name: string): { title: string; sub: string } | null {
  const parts = name.split(",");
  if (parts.length !== 2) return null;
  const model = parts[0].trim();
  const machine = parts[1].trim();
  return model && machine ? { title: machine, sub: model } : null;
}

/**
 * A local column's heading: the desk's roster name split into the machine and
 * model parts. An older desk omits the name, so fall back to the unit name and
 * the dispatch model id as before.
 */
export function localHeading(route: DeskRoute, unitNames: Record<string, string> = {}): { title: string; sub: string } {
  const name = typeof route.name === "string" ? route.name.trim() : "";
  return splitLocalName(name) ?? { title: routeName(route, unitNames), sub: shortModel(route.model) };
}

/**
 * A cloud column's heading: the desk's roster name. An older desk omits it, so
 * fall back to the model id as before. The subtitle stays the provider.
 */
export function cloudHeading(route: DeskRoute): { title: string; sub: string } {
  const name = typeof route.name === "string" ? route.name.trim() : "";
  // "DeepSeek V4.1, OpenCode Go" is a model on a named service, like a local machine.
  return splitLocalName(name) ?? { title: name || route.model, sub: route.provider };
}

export function rosterBudget(route: DeskRoute): number | null {
  return route.roster_budget !== undefined ? route.roster_budget : route.budget;
}

export interface LocalReading {
  state: string;
  age: number | null;
  /** null = the source did not report it. */
  running: number | null;
  waiting: number | null;
  kvPercent: number | null;
  /** The desk has a current sparkDash reading for this unit. */
  confirmed: boolean;
}

function fromDetail(detail: string, pattern: RegExp): number | null {
  const match = pattern.exec(detail);
  return match ? finite(Number(match[1])) : null;
}

/** Read a saturation signal without inventing values: anything unreported stays null. */
export function localReading(signal: DeskSignal | null | undefined): LocalReading {
  const state = signal?.state ?? "no-signal";
  const detail = signal?.detail ?? "";
  const live = state !== "no-signal";
  // A current desk reports the gauges directly. Only an older desk, which has
  // no structured fields at all, keeps them in the detail text. A null gauge
  // stays null: never fall back to a stale number on the other path.
  const waiting = signal?.waiting !== undefined
    ? finite(signal?.waiting)
    : fromDetail(detail, /\bwaiting (\d+(?:\.\d+)?)/) ?? fromDetail(detail, /(\d+(?:\.\d+)?) requests waiting/);
  const kv = signal?.kv_cache !== undefined
    ? finite(signal?.kv_cache)
    : fromDetail(detail, /KV cache (\d+(?:\.\d+)?)/);
  return {
    state,
    age: finite(signal?.age),
    running: live ? finite(signal?.running) : null,
    waiting: live ? waiting : null,
    kvPercent: live && kv != null ? Math.round(kv * 100) : null,
    confirmed: state === "room" || state === "saturated",
  };
}

export type Tone = "free" | "muted" | "warn";

export interface Verdict {
  tone: Tone;
  text: string;
}

/**
 * One line on what the desk will do with the next request for this route.
 * `state` is the route's signal state; `confirmed` is false when no live reading backs it.
 */
export function slotVerdict(load: number, budget: number, reading: { state: string; confirmed: boolean; running: number | null }): Verdict {
  const free = budget - load;
  if (budget === 0) return { tone: "muted", text: "Paused · running work continues, new work skips it" };
  if (reading.state === "unavailable") return { tone: "muted", text: "Server down · new work skips it" };
  if (load > budget) return { tone: "warn", text: `${load - budget} over budget · running work continues` };
  if (reading.state === "saturated") return { tone: "warn", text: "Requests queuing · new work goes to the next route" };
  if (reading.state === "full") return { tone: "warn", text: `Under ${QUOTA_CUTOFF}% quota left · new work goes to the next route` };
  if (!reading.confirmed) {
    return free > 0
      ? { tone: "muted", text: `${free} ${plural(free, "slot")} by budget · no live data to confirm` }
      : { tone: "muted", text: "Budget full · no live data" };
  }
  if (free > 0) return { tone: "free", text: `${free} delegate ${plural(free, "slot")} free` };
  if (reading.running === 0) return { tone: "muted", text: "Budget full · runtime idle" };
  return { tone: "muted", text: "Budget full" };
}

/** A cloud route's verdict: the slot verdict when it has a budget, otherwise only what its quota says. */
export function cloudVerdict(route: DeskRoute, quotaState: string): Verdict | null {
  if (route.budget != null) {
    return slotVerdict(route.load, route.budget, { state: quotaState, confirmed: quotaState !== "no-signal", running: null });
  }
  if (quotaState === "full") return { tone: "warn", text: `Under ${QUOTA_CUTOFF}% left · treated as full` };
  if (quotaState === "no-signal") return { tone: "muted", text: "No quota reading · not checked before dispatch" };
  return null;
}

/** Windows still current at `nowSec`. A window without a reset time is kept as reported. */
function current(windows: DeskQuotaWindow[] | undefined, nowSec: number): DeskQuotaWindow[] {
  return (windows ?? []).filter(
    (w) => finite(w.remaining) != null && (w.resets_at == null || w.resets_at > nowSec)
  );
}

const lowest = (windows: DeskQuotaWindow[]) => Math.min(...windows.map((w) => w.remaining));

export interface HubQuota {
  kind: "hub";
  state: string;
  age: number | null;
  /** The account window with the least left, shown up front. */
  tightest: { account: string; window: DeskQuotaWindow } | null;
  accounts: { account: string; usable: boolean; reason: string | null; windows: DeskQuotaWindow[] }[];
}

export interface HostQuota {
  kind: "hosts";
  state: string;
  /** Youngest reading across hosts. */
  age: number | null;
  windows: DeskQuotaWindow[];
  hostCount: number;
  /** Set when hosts report different quota: each host's lowest window. */
  disagreement: { host: string; lowest: number }[] | null;
}

export type QuotaView = HubQuota | HostQuota | { kind: "none"; state: string };

export function quotaView(route: DeskRoute, nowSec: number): QuotaView {
  const hub = route.signal;
  if (hub?.kind === "quota" && Array.isArray(hub.accounts)) {
    const accounts = hub.accounts.map((a) => ({
      account: a.account, usable: a.usable, reason: a.reason, windows: current(a.windows, nowSec),
    }));
    let tightest: HubQuota["tightest"] = null;
    for (const a of accounts) {
      if (!a.usable) continue;
      for (const w of a.windows) if (!tightest || w.remaining < tightest.window.remaining) tightest = { account: a.account, window: w };
    }
    return { kind: "hub", state: hub.state, age: finite(hub.age), tightest, accounts };
  }
  const perHost = Object.entries(route.signals ?? {})
    .map(([host, signal]) => ({ host, signal, windows: current(signal.windows, nowSec) }));
  const reporting = perHost.filter((h) => h.windows.length > 0);
  if (!reporting.length) {
    // A hub signal with no account list, or no host reading at all.
    return { kind: "none", state: hub?.state ?? "no-signal" };
  }
  const shape = (windows: DeskQuotaWindow[]) =>
    JSON.stringify([...windows].sort((a, b) => a.name.localeCompare(b.name)).map((w) => [w.name, Math.round(w.remaining)]));
  const agree = reporting.every((h) => shape(h.windows) === shape(reporting[0].windows));
  // Each window shows the lowest any host reports for it, so no host's tighter reading is hidden.
  const lowestByName = new Map<string, DeskQuotaWindow>();
  for (const h of reporting) {
    for (const w of h.windows) {
      const seen = lowestByName.get(w.name);
      if (!seen || w.remaining < seen.remaining) lowestByName.set(w.name, w);
    }
  }
  const ages = reporting.map((h) => finite(h.signal.age)).filter((a): a is number => a != null);
  return {
    kind: "hosts",
    state: perHost.some((h) => h.signal.state === "full") ? "full"
      : reporting.some((h) => h.signal.state === "room") ? "room" : reporting[0].signal.state,
    age: ages.length ? Math.min(...ages) : null,
    windows: [...lowestByName.values()],
    hostCount: reporting.length,
    disagreement: agree ? null : reporting.map((h) => ({ host: h.host, lowest: Math.round(lowest(h.windows)) })),
  };
}

export const windowName = (name: string) => (name === "5h" ? "5-hour" : name === "weekly" ? "Weekly" : name);

export function prIsOpen(override: DeskOverride | undefined): boolean {
  return Boolean(override?.pr && (override.pr.state ?? "open") === "open");
}

/** A PR link is only rendered for a plain https URL. */
export function safePrUrl(url: string | undefined): string | null {
  if (typeof url !== "string" || !/^https:\/\/[^\s"<>\\]+$/.test(url)) return null;
  try {
    const parsed = new URL(url);
    return parsed.hostname && !parsed.username && !parsed.password ? url : null;
  } catch {
    return null;
  }
}

/** The status with one route's override replaced by the desk's acknowledged answer. */
export function withOverride(
  data: DelegationDeskStatus,
  key: string,
  override: DeskOverride | null
): DelegationDeskStatus {
  const overrides = { ...(data.overrides ?? {}) };
  if (override) overrides[key] = override;
  else delete overrides[key];
  return {
    ...data,
    overrides,
    routes: data.routes.map((route) =>
      route.key === key ? { ...route, budget: override?.budget ?? data.overrides?.[key]?.roster ?? rosterBudget(route) } : route
    ),
  };
}

/** "claude-fable-5-2" → "Fable 5.2", "gpt-6.1-sol" → "GPT-6.1 Sol", "gemini-4-hydrogen" → "Gemini 4 Hydrogen". */
export function modelName(model: string): string {
  const title = (word: string) => `${word[0].toUpperCase()}${word.slice(1)}`;
  const claude = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(model);
  if (claude) return `${title(claude[1])} ${claude[2]}${claude[3] ? `.${claude[3]}` : ""}`;
  const gpt = /^gpt-(\d[\d.]*)-([a-z]+)$/.exec(model);
  if (gpt) return `GPT-${gpt[1]} ${title(gpt[2])}`;
  const gemini = /^gemini-(\d[\d.]*)-([a-z-]+)$/.exec(model);
  if (gemini) return `Gemini ${gemini[1]} ${gemini[2].split("-").map(title).join(" ")}`;
  return model;
}

/** Which activity source counts a provider's models; none for a provider no source reads. */
const ACTIVITY_SOURCE: Record<string, "hub" | "hosts"> = { Claude: "hub", Codex: "hosts", Antigravity: "hosts" };

function sourceReady(activity: DeskModelActivity, provider: string): { ok: boolean; detail: string } {
  const kind = ACTIVITY_SOURCE[provider];
  const sources = Object.entries(activity.sources ?? {}).filter(([name]) =>
    kind === "hub" ? name === "hub" : name.startsWith("host:"));
  const ok = sources.some(([, s]) => s.state === "ok");
  return { ok, detail: sources.map(([name, s]) => `${name}: ${s.detail}`).join("; ") || "no source reported" };
}

export type RouteActivity =
  | { state: "ok"; use: Omit<DeskModelUse, "provider" | "sources"> }
  | { state: "no-signal"; detail: string };

/** A route's own models summed; null for a provider no activity source reads (local Pi routes). */
export function routeActivity(route: DeskRoute, activity: DeskModelActivity | null | undefined): RouteActivity | null {
  if (!activity || !ACTIVITY_SOURCE[route.provider]) return null;
  const ready = sourceReady(activity, route.provider);
  if (!ready.ok) return { state: "no-signal", detail: ready.detail };
  const use = { running: 0, peak_5m: null as number | null, requests_24h: 0, last_seen: null as number | null };
  for (const model of route.models ?? [route.model]) {
    const entry = activity.models?.[model];
    if (!entry || entry.provider !== route.provider) continue;
    use.running += entry.running ?? 0;
    use.requests_24h += entry.requests_24h ?? 0;
    // Peaks of several ids are not additive in time; the larger is the honest floor.
    if (entry.peak_5m != null) use.peak_5m = Math.max(use.peak_5m ?? 0, entry.peak_5m);
    if (entry.last_seen != null) use.last_seen = Math.max(use.last_seen ?? 0, entry.last_seen);
  }
  return { state: "ok", use };
}

export interface OtherModel extends DeskModelUse {
  model: string;
  name: string;
}

/** Models in use that no route lists, most recently used first. */
export function otherModels(routes: DeskRoute[], activity: DeskModelActivity | null | undefined): OtherModel[] {
  if (!activity) return [];
  const claimed = new Set(routes.flatMap((r) => r.models ?? [r.model]));
  return Object.entries(activity.models ?? {})
    .filter(([model]) => !claimed.has(model))
    .map(([model, entry]) => ({ ...entry, model, name: modelName(model) }))
    .sort((a, b) => (b.running - a.running) || ((b.last_seen ?? 0) - (a.last_seen ?? 0)));
}

/** Sources that are not reading, by name, for the section header. */
export function quietSources(activity: DeskModelActivity | null | undefined): string[] {
  return Object.entries(activity?.sources ?? {})
    .filter(([, s]) => s.state !== "ok")
    .map(([name]) => name.replace(/^host:/, ""));
}

/** Off-route models drawing on one provider's allowance; the rest go to Other models. */
export function allowanceModels(provider: string, others: OtherModel[]): OtherModel[] {
  return SHARED_ALLOWANCE.has(provider) ? others.filter((o) => o.provider === provider) : [];
}

function tightestWindow(quota: QuotaView) {
  if (quota.kind === "hub") return quota.tightest?.window ?? null;
  if (quota.kind === "none") return null;
  return quota.windows.reduce((a, b) => a.remaining < b.remaining ? a : b);
}

export function deskReadings(data: DelegationDeskStatus, nowSec: number, unitNames: Record<string, string>, elapsed: number) {
  const routes = data.routes ?? [];
  const pools = allowances(routes.filter((r) => !isLocal(r)));
  const poolByRoute = new Map<DeskRoute, {
    routes: DeskRoute[];
    quota: QuotaView;
    window: DeskQuotaWindow | null;
    shared: { held: number; limit: number } | null;
  }>();
  for (const pool of pools) {
    const quota = quotaView(pool.quotaRoute, nowSec);
    const window = tightestWindow(quota);
    const limit = pool.routes.find((r) => r.pool_limit != null)?.pool_limit;
    const held = pool.routes.reduce((sum, r) => sum + (r.load ?? NaN), 0);
    const shared = limit != null && Number.isFinite(held) ? { held, limit } : null;
    const entry = { routes: pool.routes, quota, window, shared };
    for (const r of pool.routes) poolByRoute.set(r, entry);
  }
  const claimsByRoute = new Map<string, NonNullable<DelegationDeskStatus["claims"]>>();
  for (const claim of data.claims ?? []) {
    const list = claimsByRoute.get(claim.route) ?? [];
    list.push(claim);
    claimsByRoute.set(claim.route, list);
  }
  return routes.map((route) => {
    const machine = isLocal(route) ? localReading(route.signal) : null;
    const pool = machine ? null : poolByRoute.get(route) ?? null;
    const quota: QuotaView = machine ? { kind: "none", state: machine.state } : (pool?.quota ?? quotaView(route, nowSec));
    const window = machine ? null : (pool?.window ?? tightestWindow(quota));
    const peers = pool?.routes ?? [route];
    const shared = pool?.shared ?? null;
    const disagreement = quota.kind === "hosts" && quota.disagreement != null;
    const state = machine?.state ?? quota.state;
    const low = window != null && window.remaining < QUOTA_CUTOFF;
    const full = route.budget != null && route.load >= route.budget;
    const saturated = state === "saturated" || (machine?.waiting ?? 0) > 0 || (route.signal?.kv_cache ?? 0) >= .95;
    const confirmed = machine ? machine.confirmed : shared != null || (window != null && (state === "room" || state === "full"));
    const label = route.budget === 0 ? "Paused (new work)"
      : state === "unavailable" ? "Down"
      : window?.remaining === 0 ? "Quota exhausted"
      : low || state === "full" ? "Low quota"
      : saturated ? "Saturated"
      : full || (shared && shared.held >= shared.limit) ? "Full"
      : disagreement ? "Disagreement"
      : !confirmed || !Number.isFinite(route.load) ? "Unconfirmed"
      : shared ? "Shared room" : "Room";
    const available = label === "Room" || label === "Shared room";
    const free = route.budget == null || !confirmed || !Number.isFinite(route.load) ? null
      : available ? Math.max(0, route.budget - route.load) : 0;
    const age = machine ? machine.age : quota.kind === "none" ? finite(route.signal?.age) : quota.age;
    const verdict = !Number.isFinite(route.load) || shared ? null : machine
      ? route.budget != null && slotVerdict(route.load, route.budget, machine)
      : cloudVerdict(route, state);
    return {
      route, machine, peers, quota, window, shared, disagreement, label, available, free,
      name: routeName(route, unitNames),
      group: routeGroup(route), override: data.overrides?.[route.key],
      heading: machine ? localHeading(route, unitNames) : cloudHeading(route),
      age: age == null ? null : age + elapsed,
      explanation: verdict && (!available && verdict.tone === "free" ? null : verdict.text),
      claims: claimsByRoute.get(route.key) ?? [],
      stale: route.live?.some((d) => data.hosts?.[d.host]?.state === "stale"),
    };
  });
}

export type DeskReading = ReturnType<typeof deskReadings>[number];

export function routeNeedsAttention(reading: DeskReading) {
  return !reading.available || Boolean(reading.override || reading.stale);
}

/** Free capacity is a lower bound. The route load already includes claims. */
export function deskSummaryMetrics(data: DelegationDeskStatus, rows: DeskReading[]) {
  let local: number | null = null;
  let cloud: number | null = null;
  let tightest: { provider: string; window: DeskQuotaWindow } | null = null;
  const poolRoom = new Map<DeskRoute[], number>();
  for (const { route, machine, window, free, shared, peers } of rows) {
    if (!machine && window && (!tightest || window.remaining < tightest.window.remaining)) {
      tightest = { provider: route.provider, window };
    }
    if (free == null) continue;
    if (machine) local = (local ?? 0) + free;
    else if (shared) {
      const left = poolRoom.get(peers) ?? Math.max(0, shared.limit - shared.held);
      cloud = (cloud ?? 0) + Math.min(free, left);
      poolRoom.set(peers, Math.max(0, left - free));
    } else cloud = (cloud ?? 0) + free;
  }
  const live = rows.every(({ route }) => Array.isArray(route.live)) ? rows.flatMap(({ route }) => route.live) : null;
  const interactive = live?.filter((d) => d.kind === "interactive").length;
  return {
    local, cloud, tightest, free: local == null && cloud == null ? null : (local ?? 0) + (cloud ?? 0),
    holders: live?.length, interactive, delegates: live && interactive != null ? live.length - interactive : null,
    overrides: data.overrides && Object.keys(data.overrides).length, waiting: data.waiting?.length, claims: data.claims?.length,
  };
}
