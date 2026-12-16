import { QUOTA_CUTOFF, plural, type deskSummaryMetrics } from "./delegationDesk";

export function DeskSummaryStrip({ metrics }: { metrics: ReturnType<typeof deskSummaryMetrics> }) {
  const { local, cloud, free, holders, delegates, interactive, tightest, overrides, waiting, claims } = metrics;
  return (
    <div className="dd-summary" role="group" aria-label="Desk summary">
      <div>
        Confirmed free
        <strong>{free ?? "—"}</strong>
        <span>{local ?? "—"} local · {cloud ?? "—"} cloud</span>
      </div>
      <div>
        Active holders
        <strong>{holders ?? "—"}</strong>
        <div className="dd-legend">
          <span><i className="dd-delegate" />{delegates ?? "—"} {plural(delegates ?? 0, "delegate")}</span>
          <span><i className="dd-interactive" />{interactive ?? "—"} interactive</span>
        </div>
      </div>
      <div>
        Tightest cloud quota
        <strong className={tightest && tightest.window.remaining <= QUOTA_CUTOFF ? "dd-warn" : undefined}>
          {tightest ? `${Math.round(tightest.window.remaining)}%` : "—"}
        </strong>
        <span>{tightest ? `${tightest.provider} · ${tightest.window.name}` : "Unconfirmed"} · {QUOTA_CUTOFF}% threshold</span>
      </div>
      <div>
        Overrides / Queue
        <strong>{overrides ?? "—"} / {waiting ?? "—"}</strong>
        <span>{waiting ?? "—"} waiting · <i className="dd-claim" />{claims ?? "—"} {plural(claims ?? 0, "claim")}</span>
      </div>
    </div>
  );
}
