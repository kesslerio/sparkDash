import type { DeskTrialArm, DeskTrialVerdict, DeskTrialVerdictResult } from "../../api/types";
import { plural } from "./delegationDesk";

/** Minimum tasks per arm before a c8 trial arm is large enough to judge. */
export const TRIAL_MIN_PER_ARM = 5;

/** Compact label for the outcomes aggregation window, e.g. "14 d" or "24 h". */
export function outcomeWindowLabel(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  if (seconds % 86_400 === 0) return `${seconds / 86_400} d`;
  if (seconds % 3_600 === 0) return `${seconds / 3_600} h`;
  if (seconds % 60 === 0) return `${seconds / 60} m`;
  return `${Math.round(seconds)} s`;
}

/** Format a median rework rounds value without trailing ".0", or "—" when unavailable. */
export function formatRounds(rounds: number | null | undefined): string {
  const n = rounds;
  if (n == null || !Number.isFinite(n)) return "—";
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(1)));
}

/** Format remaining trial days, e.g. "6.5 days left", "1 day left", "0 days left". */
export function formatDaysLeft(days: number): string {
  if (!Number.isFinite(days)) return "Days left unknown";
  const clamped = Math.max(0, days);
  const rounded = Number(clamped.toFixed(1));
  return `${rounded} ${plural(rounded, "day")} left`;
}

/** Tag modifier for a frozen trial verdict. */
export function trialVerdictTone(result: DeskTrialVerdictResult): "good" | "bad" | "warn" {
  if (result === "as good") return "good";
  if (result === "worse") return "bad";
  return "warn";
}

function armSummary(name: string, arm: DeskTrialArm, includeMedian: boolean): string {
  const base = `${name} ${arm.passes}/${arm.tasks} ${plural(arm.passes, "pass", "passes")}`;
  if (!includeMedian || arm.median_rework_rounds == null) return base;
  const med = formatRounds(arm.median_rework_rounds);
  return `${base} (median ${med} ${plural(arm.median_rework_rounds, "round")})`;
}

/** One-line reason derived from a frozen trial verdict's arm counts. */
export function trialVerdictReason(verdict: DeskTrialVerdict): string {
  const { deepseek: ds, ladder: lad, result } = verdict;
  if (result === "inconclusive") {
    return `${armSummary("DeepSeek", ds, false)} vs ${armSummary("Ladder", lad, false)} — fewer than ${TRIAL_MIN_PER_ARM} tasks in an arm.`;
  }
  if (result === "as good") {
    return `${armSummary("DeepSeek", ds, true)} matched or beat ${armSummary("Ladder", lad, true)}.`;
  }
  const dsRate = ds.pass_rate ?? 0;
  const ladRate = lad.pass_rate ?? 0;
  const why = dsRate < ladRate ? "lower pass rate" : "higher rework rounds";
  return `${armSummary("DeepSeek", ds, true)} vs ${armSummary("Ladder", lad, true)} — ${why}; c8 stays on the ladder.`;
}
