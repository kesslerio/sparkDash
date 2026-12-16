import { Fragment, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { DelegationDeskStatus, DeskHost } from "../../api/types";
import { ChevronDownIcon, ChevronRightIcon, SearchIcon } from "../ui/icons";
import { DeskOutcomesView } from "./DeskOutcomesView";
import { DeskRouteDetail, lastUse } from "./DeskRouteDetail";
import { DeskSummaryStrip } from "./DeskSummaryStrip";
import { POLL_MS, useDelegationDesk, type EditActions, type WriteState } from "./useDelegationDesk";
import {
  QUOTA_CUTOFF, ago, deskReadings, deskSummaryMetrics, matchesRouteQuery, otherModels, plural, prIsOpen,
  quietSources, routeName, routeNeedsAttention, timeLeft, type DeskReading, type OtherModel,
} from "./delegationDesk";

/** Off-route models whose provider has no shared allowance. Hidden when there are none. */
function OtherModels({ data, others, nowSec }: { data: DelegationDeskStatus; others: OtherModel[]; nowSec: number }) {
  const activity = data.model_activity;
  if (!activity || (activity.state === "ok" && !others.length)) return null;
  return (
    <section className="dd-sec" aria-label="Other models">
      <div className="dd-sec__head">
        <h3>Other models</h3>
        <span className="dd-sec__meta">
          Not on a route · 24 h
        </span>
      </div>
      {activity.state !== "ok" ? (
        <p className="dd-sub dd-unknown" role="status">Not reported</p>
      ) : (
        <div className="dd-others">
          {others.map((other) => (
            <div
              key={other.model}
              className="dd-row"
              title={`${other.model} · ${other.provider} · ${other.requests_24h} ${plural(other.requests_24h, "call")} in 24 h`}
            >
              <span className="dd-k dd-trunc">{other.name} <span className="dd-of">{other.provider}</span></span>
              <span className="dd-v dd-num">{other.requests_24h} · {lastUse(other, nowSec)}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function HostsTag({ hosts = {} }: { hosts?: Record<string, DeskHost> }) {
  const entries = Object.entries(hosts);
  const missing = entries.filter(([, h]) => h.state !== "fresh").map(([name]) => name);
  if (!entries.length) return <span className="tag tag--warn">No hosts reporting</span>;
  if (!missing.length) return <span className="tag">{entries.length}/{entries.length} hosts reporting</span>;
  return <span className="tag tag--warn">{missing.join(", ")} not reporting</span>;
}

function Waiting({ data }: { data: DelegationDeskStatus }) {
  const waiting = data.waiting ?? [];
  if (!waiting.length) return null;
  return (
    <details className="dd-disclosure dd-waits">
      <summary><ChevronDownIcon />{waiting.length} {plural(waiting.length, "request")} waiting for a delegate slot</summary>
      <ul className="dd-list">
        {waiting.map((w, i) => (
          <li key={`${w.host}-${i}`}>
            <span className="dd-trunc" title={w.title || "Untitled request"}>{w.title || "Untitled request"}</span>
            <span className="dd-sub">{w.host}{w.skipped?.length ? ` · skipped ${w.skipped.join(", ")}` : ""}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

function Slots({ reading, nowSec }: { reading: DeskReading; nowSec: number }) {
  const { route, claims, override, shared } = reading;
  const { load, budget } = route;
  const kinds = [...(route.live ?? []).map((d) => d.kind ?? "delegate"), ...claims.map(() => "claim")];
  const count = budget == null || !Number.isFinite(load) ? 0 : Math.max(load, budget);
  const locked = prIsOpen(override);
  return (
    <>
      <span className="dd-num">{load ?? "—"}{budget == null ? " · quota only" : ` / ${budget}`}</span>
      {shared && <span className="dd-sub"> · {Math.max(0, shared.limit - shared.held)} shared free</span>}
      {count > 0 && (
        <div className="dd-slots" aria-hidden="true">
          {Array.from({ length: count }, (_, i) => (
            <i key={i} className={i < load ? `is-held dd-${kinds[i] ?? "unknown-slot"}` : undefined} />
          ))}
        </div>
      )}
      {override && <span className="dd-expiry">{locked ? "PR locked · expiry suspended"
        : override.expires_at == null ? "Override · no expiry" : `Override · ${timeLeft(override.expires_at - nowSec)} left`}</span>}
    </>
  );
}

function QuotaCell({ reading, nowSec }: { reading: DeskReading; nowSec: number }) {
  const { machine, window, shared, route } = reading;
  if (machine) return (
    <>
      Host queue · {machine.waiting ?? "—"}
      <div className="dd-sub">KV {machine.kvPercent == null ? "—" : `${machine.kvPercent}%`}</div>
    </>
  );
  if (!window) return shared ? <>{route.provider} · {shared.held} / {shared.limit}<div className="dd-sub">Quota unconfirmed</div></> : <>—</>;
  const pct = Math.round(window.remaining);
  return (
    <>
      <div className={window.remaining <= QUOTA_CUTOFF ? "dd-warn" : "dd-good"}>
        <b>{pct}%</b>
        <span className="dd-qbar" aria-hidden="true"><i style={{ width: `${Math.max(0, Math.min(pct, 100))}%` }} /><b /></span>
      </div>
      <div className="dd-sub">{window.name}{window.resets_at != null && ` · resets in ${timeLeft(window.resets_at - nowSec)}`}</div>
    </>
  );
}

const groups = ["Local Machines", "Shared Cloud Pools", "Independent"] as const;

function Ledger({ rows, data, nowSec, unitNames, others, editable, io, actions }: {
  rows: DeskReading[];
  data: DelegationDeskStatus;
  nowSec: number;
  unitNames: Record<string, string>;
  others: OtherModel[];
  editable: boolean;
  io: Record<string, WriteState>;
  actions: EditActions;
}) {
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const matching = rows.filter(({ route }) => matchesRouteQuery(route, query, unitNames));
  const filters = {
    All: matching,
    Local: matching.filter((r) => r.machine),
    Cloud: matching.filter((r) => !r.machine),
    "Needs attention": matching.filter(routeNeedsAttention),
  };
  const [filter, setFilter] = useState<keyof typeof filters>("All");
  const visible = filters[filter];
  return (
    <>
      <div className="dd-tools">
        <div className="dd-filters" role="group" aria-label="Filter routes">
          {(Object.keys(filters) as (keyof typeof filters)[]).map((key) => (
            <button type="button" key={key} aria-pressed={filter === key} onClick={() => {
              setFilter(key);
              setExpanded(null);
            }}>{key} <span className="dd-num">{filters[key].length}</span></button>
          ))}
        </div>
        <label className="dd-search">
          <SearchIcon />
          <input type="search" value={query} placeholder="Search route, provider or model" aria-label="Search route, provider or model"
            aria-controls="dd-matches" onChange={(event) => {
              setQuery(event.target.value);
              setExpanded(null);
            }} />
        </label>
      </div>
      <span className="sr-only" role="status">{visible.length} matching routes</span>
      <div id="dd-matches" className="dd-table-wrap">
        {visible.length ? (
          <table className="dd-roster" aria-label="Route comparison">
            <colgroup><col /><col /><col /><col /><col /></colgroup>
            <thead>
              <tr>
                {["Route / Provider / Model", "Verdict", "Held / Budget", "Tightest quota", "Source age"].map((title) =>
                  <th key={title} scope="col">{title}</th>)}
              </tr>
            </thead>
            {groups.map((group) => {
              const members = visible.filter((r) => r.group === group);
              if (!members.length) return null;
              return (
                <tbody key={group} aria-label={group}>
                  <tr className="dd-group"><th scope="rowgroup" colSpan={5}>{group} · {members.length}</th></tr>
                  {members.map((row) => {
                    const { route, machine, heading, label, available, age } = row;
                    const open = expanded === route.key;
                    const tone = available ? "dd-good" : label === "Unconfirmed" || route.budget === 0 ? "" : "dd-warn";
                    const name = route.name || (machine ? `${heading.sub}, ${heading.title}` : heading.title);
                    return (
                      <Fragment key={route.key}>
                        <tr className={`dd-route${open ? " is-selected" : ""}`} data-row={route.key}
                          onClick={() => setExpanded(open ? null : route.key)}>
                          <td>
                            <button type="button" aria-expanded={open} aria-controls={open ? "dd-details" : undefined}>
                              <ChevronRightIcon /><span>{name}</span>
                            </button>
                            <div className="dd-ident">
                              <span>{route.provider}</span>
                              <code className="dd-trunc" title={route.model}>{route.model}</code>
                            </div>
                          </td>
                          <td>
                            <span className={`dd-pill ${tone}`}>{label}</span>
                            {row.disagreement && <div className="dd-sub">Hosts disagree</div>}
                          </td>
                          <td data-label="Held / Budget"><Slots reading={row} nowSec={nowSec} /></td>
                          <td data-label={machine ? "Machine" : "Tightest quota"}><QuotaCell reading={row} nowSec={nowSec} /></td>
                          <td className="dd-num" data-label="Source age">{age == null ? "—" : ago(age).replace(" ago", "")}</td>
                        </tr>
                        {open && (
                          <tr id="dd-details">
                            <td colSpan={5}>
                              <DeskRouteDetail reading={row} name={routeName(route, unitNames)} data={data} others={others}
                                editable={editable} io={io[route.key] ?? {}} actions={actions} nowSec={nowSec} />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              );
            })}
          </table>
        ) : <p className="dd-empty" role="status">{rows.length ? "No matching routes. Clear the search or change the filter." : "The desk lists no routes."}</p>}
      </div>
    </>
  );
}

const tabs = ["Live Roster", "Outcomes & c8 Trial"];

export function DelegationDeskPage({ unitNames = {} }: { unitNames?: Record<string, string> }) {
  const { t } = useTranslation("shell");
  const { data, error, lastGoodMs, io, actions, announcement, editable } = useDelegationDesk(unitNames);
  const [tab, setTab] = useState(0);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!error) return;
    const timer = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(timer);
  }, [error]);

  const now = Date.now();
  const elapsed = lastGoodMs == null ? 0 : (now - lastGoodMs) / 1000;
  // Keep expired windows in a retained snapshot, not a mix of live and stale readings.
  const nowSec = (error ? lastGoodMs ?? now : now) / 1000;
  const rows = data ? deskReadings(data, nowSec, unitNames, Math.floor(elapsed)) : [];
  const metrics = data && deskSummaryMetrics(data, rows);
  const others = otherModels(data?.routes ?? [], data?.model_activity);
  const pooled = new Set(rows.filter((r) => r.group === "Shared Cloud Pools").map((r) => r.route.provider));
  const quiet = quietSources(data?.model_activity);
  return (
    <div className="dd-page">
      <header className="dd-header">
        <h1>{t("nav.delegationDesk")}</h1>
        <div className="dd-status">
          {data && <span>{rows.length} {plural(rows.length, "route")}</span>}
          {metrics?.overrides ? <span className="tag tag--acc">{metrics.overrides} {plural(metrics.overrides, "override")} active</span> : null}
          {error ? <span className="tag tag--bad">Unreachable</span> : data && <HostsTag hosts={data.hosts} />}
          {data && !editable && <span>Read only</span>}
        </div>
      </header>
      {error && (
        <div className="dd-note dd-note--bad" role="status">
          <strong>{error}</strong>
          <p>{data ? `Showing the last good reading from ${ago(elapsed)}.` : "No reading yet."} Retrying every {POLL_MS / 1000} s.</p>
          <p>Agents fail open and dispatch without desk checks. Editing is disabled until the desk reconnects.</p>
        </div>
      )}
      {!data && !error && <p role="status">Loading the delegation desk…</p>}
      {data && metrics && (
        <>
          <Waiting data={data} />
          <div role="tablist" className="dd-tabs" aria-label="Route report">
            {tabs.map((title, i) => (
              <button key={title} id={`dd-tab-${i}`} type="button" role="tab" aria-selected={tab === i}
                aria-controls={`dd-panel-${i}`} tabIndex={tab === i ? 0 : -1} onClick={() => setTab(i)}
                onKeyDown={(event) => {
                  const next = event.key === "Home" ? 0 : event.key === "End" ? 1
                    : ["ArrowLeft", "ArrowRight"].includes(event.key) ? 1 - i : null;
                  if (next == null) return;
                  event.preventDefault();
                  setTab(next);
                  document.getElementById(`dd-tab-${next}`)?.focus();
                }}>{title}</button>
            ))}
          </div>
          <section id="dd-panel-0" role="tabpanel" aria-labelledby="dd-tab-0" hidden={tab !== 0}>
            <DeskSummaryStrip metrics={metrics} />
            <Ledger rows={rows} data={data} nowSec={nowSec} unitNames={unitNames}
              editable={editable && tab === 0} io={io} actions={actions} others={others} />
            <footer className="dd-footer">
              <p>Unconfirmed signals do not block dispatch. Model activity is separate from held slots.</p>
              {quiet.length > 0 && <p className="dd-warn">Activity: {quiet.join(", ")} not reporting</p>}
              <OtherModels data={data} others={others.filter((model) => !pooled.has(model.provider))} nowSec={nowSec} />
            </footer>
          </section>
          <section id="dd-panel-1" role="tabpanel" aria-labelledby="dd-tab-1" hidden={tab !== 1} tabIndex={0}>
            {tab === 1 && <DeskOutcomesView outcomes={data.outcomes} />}
          </section>
        </>
      )}
      <div className="sr-only" aria-live="polite" aria-atomic="true">{announcement}</div>
    </div>
  );
}
