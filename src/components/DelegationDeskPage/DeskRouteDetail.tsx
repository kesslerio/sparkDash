import { useEffect, useRef, useState } from "react";
import type { DelegationDeskStatus, DeskClaim, DeskHost, DeskOverride, DeskQuotaWindow, DeskRoute } from "../../api/types";
import { ChevronDownIcon, ExternalLinkIcon, MinusIcon, PlusIcon } from "../ui/icons";
import {
  OVERRIDE_HOURS, QUOTA_CUTOFF, ago, allowanceModels, cloudHeading, plural, prIsOpen,
  rosterBudget, routeActivity, safePrUrl, timeLeft, windowName, type OtherModel, type RouteActivity,
} from "./delegationDesk";
import type { DeskReading } from "./delegationDesk";
import type { EditActions, WriteState } from "./useDelegationDesk";

function Stepper({ name, value, max, busy, locked, onStep }: {
  name: string;
  value: number;
  max: number;
  busy: boolean;
  locked: boolean;
  onStep: (next: number) => void;
}) {
  const minus = useRef<HTMLButtonElement>(null);
  const plus = useRef<HTMLButtonElement>(null);
  const lastStep = useRef<-1 | 1 | null>(null);

  // A button that reaches its limit becomes disabled and loses focus; hand focus to the other one.
  useEffect(() => {
    if (busy || lastStep.current == null) return;
    const pressed = lastStep.current === -1 ? minus.current : plus.current;
    const other = lastStep.current === -1 ? plus.current : minus.current;
    lastStep.current = null;
    const focusLost = document.activeElement === pressed || document.activeElement === document.body;
    if (!focusLost) return;
    // A refused write re-enables the pressed button; a successful one may have disabled it.
    if (pressed && !pressed.disabled) pressed.focus();
    else if (other && !other.disabled) other.focus();
  }, [busy, value]);

  const step = (delta: -1 | 1) => {
    if (busy || locked) return;
    lastStep.current = delta;
    onStep(value + delta);
  };
  return (
    <div className={`dd-stepper${busy ? " is-busy" : ""}`} role="group" aria-label={`${name} delegate budget`}>
      <button
        ref={minus}
        type="button"
        aria-label={`Lower ${name} budget to ${Math.max(value - 1, 0)}`}
        aria-disabled={busy || undefined}
        disabled={locked || value <= 0}
        onClick={() => step(-1)}
      >
        <MinusIcon />
      </button>
      <output className="dd-num" aria-live="off">{value}</output>
      <button
        ref={plus}
        type="button"
        aria-label={`Raise ${name} budget to ${value + 1}`}
        aria-disabled={busy || undefined}
        disabled={locked || value >= max}
        onClick={() => step(1)}
      >
        <PlusIcon />
      </button>
    </div>
  );
}

function OverridePanel({ route, name, override, io, busy, actions, nowSec }: {
  route: DeskRoute;
  name: string;
  override: DeskOverride;
  io: WriteState;
  /** A write for this route is waiting on the desk: every action waits with it. */
  busy: boolean;
  actions: EditActions;
  nowSec: number;
}) {
  const waiting = busy || undefined;
  const [confirming, setConfirming] = useState(false);
  const permanent = useRef<HTMLButtonElement>(null);
  const open = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const cancel = () => {
    restoreFocus.current = true;
    setConfirming(false);
  };
  useEffect(() => {
    if (!confirming) {
      if (restoreFocus.current) permanent.current?.focus();
      restoreFocus.current = false;
      return;
    }
    open.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") cancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirming]);
  if (confirming && !busy && !prIsOpen(override)) {
    return (
      <div className="dd-ovr dd-confirm" role="group" aria-label="Confirm budget proposal">
        <p>Change {name} from {override.roster} to {override.budget} in <code>delegation.md</code>?</p>
        <span className="dd-when">
          Opens a PR on ai-dotfiles using the desk&apos;s GitHub login. Until it merges, the override keeps running and no longer expires.
        </span>
        <div className="dd-btns">
          <button ref={open} className="btn btn--sm btn--primary" type="button" onClick={() => {
            setConfirming(false);
            actions.openPr(route);
          }}>Open PR</button>
          <button className="btn btn--sm btn--ghost" type="button" onClick={cancel}>Cancel</button>
        </div>
      </div>
    );
  }
  if (io.opening) {
    return <div className="dd-ovr"><span className="dd-pending" role="status">Opening the PR…</span></div>;
  }
  if (prIsOpen(override) && override.pr) {
    const href = safePrUrl(override.pr.url);
    return (
      <div className="dd-ovr">
        <span className="dd-what">Override {override.roster} → {override.budget} · held for PR #{override.pr.number}</span>
        <span className="dd-when">If the PR closes without merging, the override ends and {name} returns to {override.roster}.</span>
        <div className="dd-acts">
          {href ? (
            <a className="dd-link" href={href} target="_blank" rel="noopener noreferrer">
              View PR #{override.pr.number} <ExternalLinkIcon />
            </a>
          ) : null}
          <button className="dd-link" type="button" aria-disabled={waiting} onClick={() => actions.remove(route)}>Remove override (PR stays open)</button>
        </div>
      </div>
    );
  }
  const left = override.expires_at != null ? `${timeLeft(override.expires_at - nowSec)} left` : "no expiry";
  return (
    <div className="dd-ovr">
      <span className="dd-what">Override {override.roster} → {override.budget} · {left}</span>
      {io.prError ? <span className="dd-err" role="alert">{io.prError}</span> : null}
      <div className="dd-acts">
        <button className="dd-link" type="button" aria-disabled={waiting} onClick={() => actions.remove(route)}>Remove override</button>
        <button ref={permanent} className="dd-link" type="button" aria-disabled={waiting} onClick={() => !busy && setConfirming(true)}>Make permanent…</button>
      </div>
    </div>
  );
}

function EditBlock({ route, name, override, io, actions, nowSec }: {
  route: DeskRoute;
  name: string;
  override?: DeskOverride;
  io: WriteState;
  actions: EditActions;
  nowSec: number;
}) {
  const roster = override?.roster ?? rosterBudget(route);
  if (roster == null || route.budget == null) return null;
  const max = roster * 2;
  const busy = io.pending !== undefined || Boolean(io.opening);
  const locked = prIsOpen(override);
  const shown = io.pending ?? route.budget ?? roster;
  let status = null;
  if (io.pending !== undefined) status = <span className="dd-pending" role="status">Saving {name} at {io.pending}…</span>;
  else if (io.error) status = <span className="dd-err" role="alert">{io.error}</span>;
  else if (locked) status = <span className="dd-hint">Locked while the PR is open. Expiry suspended. Remove the override to change it again.</span>;
  else if (!override) {
    status = (
      <span className="dd-hint">
        Roster {roster}. A change applies now for {OVERRIDE_HOURS} h, up to {max}. 0 pauses new delegations.
      </span>
    );
  }
  return (
    <div className="dd-edit">
      <div className="dd-budget">
        <span className="dd-budget__k">Budget · {OVERRIDE_HOURS}h override</span>
        <Stepper
          name={name}
          value={shown}
          max={max}
          busy={busy}
          locked={locked}
          onStep={(next) => actions.step(route, next)}
        />
      </div>
      {status}
      {override ? (
        <OverridePanel key={`${override.set_at}:${override.budget}:${locked}:${busy}`} route={route} name={name} override={override} io={io} busy={busy} actions={actions} nowSec={nowSec} />
      ) : null}
    </div>
  );
}

function Holders({ route, claims, hosts = {} }: { route: DeskRoute; claims: DeskClaim[]; hosts?: Record<string, DeskHost> }) {
  const rows = [
    ...(route.live ?? []).map((d) => ({
      id: d.id,
      title: d.title || d.id,
      host: d.host,
      via: d.source?.startsWith("firstmate") ? "Firstmate" : "T3",
      interactive: d.kind === "interactive",
      stale: hosts[d.host]?.state === "stale",
    })),
    ...claims.map((c) => ({
      id: `claim:${c.id}`, title: c.title || "Claimed slot", host: c.host, via: "starting", interactive: false, stale: hosts[c.host]?.state === "stale",
    })),
  ];
  if (!rows.length) return <p className="dd-sub">{route.load ? "Holder details not reported" : "No active holders"}</p>;
  return (
    <ul className="dd-list">
        {rows.map((row) => (
          <li key={row.id} className={row.stale ? "is-stale" : undefined}>
            <span className="dd-trunc" title={row.title}>{row.title}</span>
            <span className="dd-sub">{row.host} · {row.via}{row.interactive ? " · interactive" : ""}{row.stale ? " · host not reporting" : ""}</span>
          </li>
        ))}
    </ul>
  );
}

function QuotaBar({ label, window: w, nowSec }: { label: string; window: DeskQuotaWindow; nowSec: number }) {
  const pct = Math.min(100, Math.max(0, Math.round(w.remaining)));
  const tone = pct < QUOTA_CUTOFF ? "is-low" : pct < 30 ? "is-mid" : undefined;
  const reset = w.resets_at != null ? `resets in ${timeLeft(w.resets_at - nowSec)}` : null;
  return (
    <div className="dd-q">
      <div className="dd-row">
        <span className="dd-k">{label}</span>
        <span className="dd-v dd-num">{pct}% left</span>
      </div>
      <div className="dd-qbar" role="img" aria-label={`${label}: ${pct}% left${reset ? `, ${reset}` : ""}`}>
        <i className={tone} style={{ width: `${pct}%` }} />
        <b />
      </div>
      {reset ? <span className="dd-sub">{reset}</span> : null}
    </div>
  );
}

/** "now", "14m ago", "3h ago", "2d ago": short enough for a narrow column. */
function since(seconds: number): string {
  if (seconds < 60) return "now";
  if (seconds < 3_600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3_600)}h ago`;
  return `${Math.floor(seconds / 86_400)}d ago`;
}

export function lastUse(entry: { running: number; last_seen: number | null }, nowSec: number): string {
  if (entry.running) return `${entry.running} running`;
  return entry.last_seen != null ? since(nowSec - entry.last_seen) : "not used";
}

/**
 * What the route's models are doing, read from the hub log (Claude) or each host's
 * sessions (Codex, Antigravity): native subagents and sessions outside T3 included.
 * Display only; the desk never counts it against a slot.
 */
function ActivityRow({ activity, nowSec }: { activity: RouteActivity; nowSec: number }) {
  if (activity.state !== "ok") {
    return (
      <div className="dd-activity" title={activity.detail}>
        <div className="dd-row">
          <span className="dd-k">Activity</span>
          <span className="dd-v dd-unknown">not reported</span>
        </div>
      </div>
    );
  }
  const use = activity.use;
  const peak = use.peak_5m != null ? `peak ${use.peak_5m} in 5 min · ` : "";
  return (
    <div className="dd-activity">
      <div className="dd-row">
        <span className="dd-k">Activity</span>
        <span className="dd-v dd-num">{use.running} running</span>
      </div>
      <span className="dd-sub">
        {peak}{use.requests_24h} {plural(use.requests_24h, "call")} in 24 h
        {!use.running && use.last_seen != null ? ` · last ${since(nowSec - use.last_seen)}` : ""}
      </span>
    </div>
  );
}

function QuotaBlock({ reading, nowSec }: { reading: DeskReading; nowSec: number }) {
  const { quota, route, age } = reading;
  if (quota.kind === "hub") {
    return (
      <>
        {quota.tightest ? (
          <QuotaBar label={`${quota.tightest.account} ${windowName(quota.tightest.window.name).toLowerCase()}`} window={quota.tightest.window} nowSec={nowSec} />
        ) : (
          <div className="dd-row"><span className="dd-k">Quota</span><span className="dd-v dd-unknown">not reported</span></div>
        )}
        <details className="dd-disclosure">
          <summary><ChevronDownIcon />All {quota.accounts.length} {plural(quota.accounts.length, "account")}</summary>
          <div className="dd-list">
            {quota.accounts.map((account) => (
              account.usable && account.windows.length ? account.windows.map((w) => (
                <QuotaBar key={`${account.account}-${w.name}`} label={`${account.account} ${windowName(w.name).toLowerCase()}`} window={w} nowSec={nowSec} />
              )) : (
                <div key={account.account} className="dd-row">
                  <span className="dd-k">{account.account}</span>
                  <span className="dd-v dd-unknown">{account.usable ? "not reported" : account.reason || "not usable"}</span>
                </div>
              )
            ))}
          </div>
        </details>
        <span className="dd-sub">{route.provider} hub · {ago(age)}</span>
      </>
    );
  }
  if (quota.kind === "hosts") {
    const from = quota.hostCount === 1 ? "1 host"
      : quota.disagreement ? `lowest of ${quota.hostCount} hosts` : `${quota.hostCount} hosts agree`;
    return (
      <>
        {quota.windows.map((w) => <QuotaBar key={w.name} label={windowName(w.name)} window={w} nowSec={nowSec} />)}
        {quota.disagreement ? (
          <span className="dd-verdict dd-verdict--warn">
            Hosts disagree: {quota.disagreement.map((r) => `${r.host} ${r.lowest}%`).join(" · ")}. Showing the lowest.
          </span>
        ) : null}
        <span className="dd-sub">{from} · {ago(age)}</span>
      </>
    );
  }
  return <div className="dd-row"><span className="dd-k">Quota</span><span className="dd-v dd-unknown">not reported</span></div>;
}

export function DeskRouteDetail({ reading, data, name, nowSec, others, editable, io, actions }: {
  reading: DeskReading;
  data: DelegationDeskStatus;
  name: string;
  nowSec: number;
  others: OtherModel[];
  editable: boolean;
  io: WriteState;
  actions: EditActions;
}) {
  const { route, machine, peers, shared, claims, override, explanation } = reading;
  const activity = routeActivity(route, data.model_activity);
  const also = allowanceModels(route.provider, others);
  const interactive = route.live?.filter((d) => d.kind === "interactive").length;
  const delegates = route.live && route.live.length - interactive;
  return (
    <div className="dd-detail">
      <div className="dd-columns">
        <section>
          <h3>Live holders · {route.load ?? "—"}</h3>
          {interactive > 0 && <p className="dd-sub">{delegates} {plural(delegates, "delegate")} + {interactive} interactive</p>}
          <Holders route={route} claims={claims} hosts={data.hosts} />
        </section>
        <section>
          <h3>{machine ? `Machine · ${name}` : "Host & allowance"}</h3>
          {machine ? (
            <>
              <div className="dd-row"><span>Requests</span>
                <span>{machine.running == null ? "not reported" : `${machine.running} running`}
                  {machine.waiting != null && ` · ${machine.waiting} waiting`}</span>
              </div>
              <div className="dd-row"><span>KV cache</span><span>{machine.kvPercent == null ? "not reported" : `${machine.kvPercent}%`}</span></div>
              <span className="dd-sub">sparkDash · {ago(reading.age)}</span>
            </>
          ) : (
            <>
              {shared && <p>{route.provider} pool · {shared.held} / {shared.limit} held</p>}
              {peers.length > 1 && <p className="dd-sub">Shared by {peers.map((r) => cloudHeading(r).title).join(" and ")}</p>}
              <QuotaBlock reading={reading} nowSec={nowSec} />
            </>
          )}
          {explanation && <p className="dd-sub">{explanation}</p>}
        </section>
        <section>
          <h3>Model activity</h3>
          <p className="dd-sub">{route.provider} · <code>{route.key}</code></p>
          <code>{(route.models ?? [route.model]).join(", ")}</code>
          {activity ? <ActivityRow activity={activity} nowSec={nowSec} /> : <p className="dd-sub">No matching activity feed.</p>}
          {also.length > 0 && (
            <p className="dd-sub dd-also">Also on this allowance: {also.map((o) =>
              `${o.name} · ${o.requests_24h} ${plural(o.requests_24h, "call")} · ${lastUse(o, nowSec)}`).join("; ")}</p>
          )}
        </section>
      </div>
      {editable && route.budget != null && (
        <EditBlock route={route} name={name} override={override} io={io} actions={actions} nowSec={nowSec} />
      )}
    </div>
  );
}
