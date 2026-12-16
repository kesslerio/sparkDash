import type { DeskOutcomeRow, DeskOutcomes, DeskTrialArm, DeskTrialSummary } from "../../api/types";
import { ExternalLinkIcon } from "../ui/icons";
import { plural, safePrUrl } from "./delegationDesk";
import {
  TRIAL_MIN_PER_ARM, formatDaysLeft, formatRounds, outcomeWindowLabel, trialVerdictReason, trialVerdictTone,
} from "./deskOutcomes";

function TrialArmCard({ name, arm }: { name: string; arm: DeskTrialArm }) {
  const thin = arm.tasks < TRIAL_MIN_PER_ARM;
  return (
    <div className="dd-trial__arm">
      <div className="dd-name">
        <b>{name}</b>
        {thin ? <span className="dd-verdict dd-verdict--muted">too few to judge</span> : null}
      </div>
      <div className="dd-row">
        <span className="dd-k">Passes</span>
        <span className="dd-v dd-num">{arm.passes} / {arm.tasks}</span>
      </div>
      <div className="dd-row">
        <span className="dd-k">Median rework</span>
        <span className="dd-v dd-num">
          {arm.median_rework_rounds != null
            ? `${formatRounds(arm.median_rework_rounds)} ${plural(arm.median_rework_rounds, "round")}`
            : <span className="dd-unknown">—</span>}
        </span>
      </div>
      {arm.pending > 0 ? (
        <div className="dd-row">
          <span className="dd-k">Pending</span>
          <span className="dd-v dd-num">{arm.pending}</span>
        </div>
      ) : null}
      <p className="dd-sub">{arm.rework ?? "—"} rework · {arm.failed ?? "—"} failed</p>
      {Object.entries(arm.by_route ?? {}).map(([route, split]) => (
        <p key={route} className="dd-sub">{route} · {split.passes}/{split.tasks} passed</p>
      ))}
    </div>
  );
}

function TrialBlock({ trial }: { trial: DeskTrialSummary }) {
  if (trial.state === "none") {
    return (
      <div className="dd-trial dd-trial--none">
        <span className="dd-sub">c8 trial: not running</span>
      </div>
    );
  }
  const verdict = trial.state === "frozen" ? trial.verdict : null;
  const prHref = verdict?.result === "as good" ? safePrUrl(trial.pr?.url) : null;
  const [tagClass, tagLabel] = verdict
    ? [`tag tag--${trialVerdictTone(verdict.result)}`, verdict.result]
    : {
        scoring: ["tag tag--info", "Scoring"],
        stopped: ["tag", "Stopped"],
        running: ["tag tag--acc", "Running"],
        frozen: ["tag", "Verdict not reported"],
      }[trial.state];
  const rightMeta = trial.state === "frozen" ? "Frozen" : trial.state === "stopped" ? "Ended early" : formatDaysLeft(trial.days_left);
  const footnotes = [
    trial.deepseek_skips > 0 ? `${trial.deepseek_skips} DeepSeek ${plural(trial.deepseek_skips, "skip")}` : null,
    trial.exempt_or_explicit_c8 > 0 ? `${trial.exempt_or_explicit_c8} exempt/explicit c8` : null,
  ].filter(Boolean);
  return (
    <div className="dd-trial">
      <div className="dd-trial__head">
        <div className="dd-trial__left">
          <span className="dd-trial__title">c8 trial</span>
          <span className={tagClass}>{tagLabel}</span>
        </div>
        <span className="dd-sub dd-num">{rightMeta}</span>
      </div>
      <div className="dd-trial__arms">
        <TrialArmCard name="DeepSeek" arm={verdict?.deepseek ?? trial.deepseek} />
        <TrialArmCard name="Ladder" arm={verdict?.ladder ?? trial.ladder} />
      </div>
      {footnotes.length ? <span className="dd-sub dd-num">{footnotes.join(" · ")}</span> : null}
      {verdict && <p className="dd-trial__reason">{trialVerdictReason(verdict)}</p>}
      {prHref && trial.pr && (
        <a className="dd-link" href={prHref} target="_blank" rel="noopener noreferrer">
          View roster PR #{trial.pr.number} <ExternalLinkIcon />
        </a>
      )}
    </div>
  );
}

function OutcomesTable({ rows }: { rows: DeskOutcomeRow[] }) {
  if (!rows.length) {
    return <p className="dd-sub">No delegations recorded in this window.</p>;
  }
  return (
    <div className="dd-table-wrap">
      <table className="dd-outcomes-table" aria-label="Route outcomes">
        <thead>
          <tr>
            <th scope="col">Route</th>
            <th scope="col">Row</th>
            <th scope="col" className="dd-num">Count</th>
            <th scope="col" className="dd-num">Passed</th>
            <th scope="col" className="dd-num">Median rework</th>
            <th scope="col" className="dd-num">Pending</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.route}:${r.row}`}>
              <td className="dd-trunc" title={r.route}>{r.route}</td>
              <td data-label="Row"><span className="dd-of">{r.row}</span></td>
              <td data-label="Count" className="dd-num">{r.count}</td>
              <td data-label="Passed" className="dd-num">
                {r.scored > 0 ? (
                  <>
                    {r.passes} / {r.scored}
                    {r.pass_rate != null ? <span className="dd-of"> ({Math.round(r.pass_rate * 100)}%)</span> : null}
                  </>
                ) : (
                  <span className="dd-unknown">No scored work yet</span>
                )}
              </td>
              <td data-label="Median rework" className="dd-num">
                {r.median_rework_rounds != null ? (
                  <>
                    {formatRounds(r.median_rework_rounds)}
                    {r.unknown_rounds > 0 ? (
                      <span className="dd-of" title={`${r.unknown_rounds} with unknown rounds`}> (+{r.unknown_rounds}?)</span>
                    ) : null}
                  </>
                ) : (
                  <span className="dd-unknown">—</span>
                )}
              </td>
              <td data-label="Pending" className="dd-num">{r.pending ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function DeskOutcomesView({ outcomes }: { outcomes: DeskOutcomes | null | undefined }) {
  if (!outcomes) return <p className="dd-empty">This desk has not reported outcomes.</p>;
  const win = outcomeWindowLabel(outcomes.window_seconds);
  const totals = outcomes.totals;
  const meta = [
    win ? `${win} window` : null,
    totals?.count > 0 ? `${totals.count} ${plural(totals.count, "delegation")}` : null,
  ].filter(Boolean).join(" · ");
  return (
    <section className="dd-sec" aria-label="Delegation outcomes">
      <div className="dd-sec__head">
        <h3>Outcomes</h3>
        {meta ? <span className="dd-sec__meta dd-num">{meta}</span> : null}
      </div>
      {totals && <p>
        {totals.scored ?? "—"} scored · {totals.passes ?? "—"} passed · {totals.rework ?? "—"} rework · {totals.failed ?? "—"} failed
        {totals.scored > 0 && totals.pass_rate != null ? ` · ${Math.round(totals.pass_rate * 100)}% pass rate` : ""}
      </p>}
      {outcomes.trial && <TrialBlock trial={outcomes.trial} />}
      <OutcomesTable rows={outcomes.by_route ?? []} />
    </section>
  );
}
