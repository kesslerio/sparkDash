import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import type { DeskOutcomeBucket, DeskOutcomeRow, DeskOutcomes, DeskTrialArm } from "../../api/types";
import { flush } from "../../testing/render";
import { NOW, fetchDesk, renderDesk, snapshot, click, button } from "./deskTestUtils";

async function renderOutcomes(data: ReturnType<typeof snapshot>) {
  const view = await renderDesk(data);
  click(button(view.container, "Outcomes & c8 Trial"));
  return view;
}

function bucket(extra: Partial<DeskOutcomeBucket> = {}): DeskOutcomeBucket {
  return {
    count: 0,
    scored: 0,
    passes: 0,
    rework: 0,
    failed: 0,
    pass_rate: null,
    median_rework_rounds: null,
    unknown_rounds: 0,
    pending: 0,
    void: 0,
    unscored: 0,
    unobservable: 0,
    unreachable: 0,
    fallback: 0,
    stale: 0,
    ...extra,
  };
}

function outcomeRow(route: string, row: string, extra: Partial<DeskOutcomeBucket> = {}): DeskOutcomeRow {
  return { route, row, ...bucket(extra) };
}

function trialArm(extra: Partial<DeskTrialArm> = {}): DeskTrialArm {
  return {
    tasks: 0,
    passes: 0,
    rework: 0,
    failed: 0,
    pending: 0,
    pass_rate: null,
    median_rework_rounds: null,
    ...extra,
  };
}

function outcomesPayload(extra: Partial<DeskOutcomes> = {}): DeskOutcomes {
  return {
    window_seconds: 14 * 86_400,
    generated_at: NOW(),
    totals: bucket({ count: 10, scored: 8, passes: 6, rework: 1, failed: 1, pass_rate: 0.75, median_rework_rounds: 0, pending: 2 }),
    by_route: [
      outcomeRow("deepseek-john", "c6", { count: 7, scored: 5, passes: 4, rework: 1, failed: 0, pass_rate: 0.8, median_rework_rounds: 0, pending: 2 }),
      outcomeRow("gemini-neon", "c8", { count: 3, scored: 3, passes: 2, rework: 0, failed: 1, pass_rate: 0.6667, median_rework_rounds: 1, pending: 0 }),
    ],
    trial: { state: "none" },
    ...extra,
  };
}

describe("DelegationDeskPage outcomes", () => {
  it("distinguishes a reported empty outcomes window from an omitted one", async () => {
    const { container } = await renderOutcomes(snapshot({ outcomes: outcomesPayload({ totals: bucket(), by_route: [] }) }));
    const pane = container.querySelector('[aria-label="Delegation outcomes"]')!;
    expect(pane.textContent).toContain("No delegations recorded in this window");
    expect(pane.textContent).not.toContain("%");
    expect(pane.querySelector("table")).toBeNull();
  });

  it("hides the outcomes section when the desk omits outcomes", async () => {
    const { container } = await renderOutcomes(snapshot());
    expect(container.querySelector("[aria-label='Delegation outcomes']")).toBeNull();
  });

  it("renders per-route rows with count, passes out of scored, median rework rounds, and pending count", async () => {
    const { container } = await renderOutcomes(snapshot({ outcomes: outcomesPayload() }));
    const section = container.querySelector("[aria-label='Delegation outcomes']");
    expect(section).not.toBeNull();
    expect(section?.querySelector(".dd-sec__meta")?.textContent).toBe("14 d window · 10 delegations");
    expect(section?.querySelector(".dd-trial--none")?.textContent).toBe("c8 trial: not running");

    const rows = [...(section?.querySelectorAll("tbody tr") ?? [])];
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain("deepseek-john");
    expect(rows[0].textContent).toContain("c6");
    expect(rows[0].textContent).toContain("7");
    expect(rows[0].textContent).toContain("4 / 5 (80%)");
    expect(rows[0].textContent).toContain("0");
    expect(rows[0].textContent).toContain("2");

    expect(rows[1].textContent).toContain("gemini-neon");
    expect(rows[1].textContent).toContain("c8");
    expect(rows[1].textContent).toContain("2 / 3 (67%)");
    expect(rows[1].textContent).toContain("1");
  });

  it("shows No scored work yet with pending count and never a percentage for pending-only rows", async () => {
    const data = snapshot({
      outcomes: outcomesPayload({
        totals: bucket({ count: 3, pending: 3 }),
        by_route: [
          outcomeRow("deepseek-qualitycorp", "c7", { count: 3, scored: 0, passes: 0, pass_rate: null, median_rework_rounds: null, pending: 3 }),
        ],
      }),
    });
    const { container } = await renderOutcomes(data);
    const row = container.querySelector("[aria-label='Delegation outcomes'] tbody tr");
    expect(row?.textContent).toContain("deepseek-qualitycorp");
    expect(row?.textContent).toContain("No scored work yet");
    expect(row?.textContent).not.toContain("%");
    const cells = [...(row?.querySelectorAll("td") ?? [])].map((td) => td.textContent);
    expect(cells).toEqual(["deepseek-qualitycorp", "c7", "3", "No scored work yet", "—", "3"]);
  });

  it("renders a running trial with days left, arm counts, medians, and too few to judge under 5 tasks", async () => {
    const data = snapshot({
      outcomes: outcomesPayload({
        trial: {
          state: "running",
          started_at: NOW() - 6 * 86_400,
          alternation_ends_at: NOW() + 6 * 86_400,
          ends_at: NOW() + 8 * 86_400,
          stopped_at: null,
          days_left: 7.5,
          deepseek: trialArm({ tasks: 3, passes: 2, rework: 1, median_rework_rounds: 0, pending: 0 }),
          ladder: trialArm({ tasks: 5, passes: 4, rework: 1, median_rework_rounds: 0.5, pending: 1 }),
          deepseek_skips: 2,
          exempt_or_explicit_c8: 1,
          verdict: null,
          pr: null,
        },
      }),
    });
    const { container } = await renderOutcomes(data);
    const trial = container.querySelector("[aria-label='Delegation outcomes'] .dd-trial");
    expect(trial?.textContent).toContain("Running");
    expect(trial?.textContent).toContain("7.5 days left");
    const arms = [...(trial?.querySelectorAll(".dd-trial__arm") ?? [])];
    expect(arms).toHaveLength(2);
    expect(arms[0].textContent).toContain("DeepSeek");
    expect(arms[0].textContent).toContain("too few to judge");
    expect(arms[0].textContent).toContain("2 / 3");
    expect(arms[0].textContent).toContain("0 rounds");
    expect(arms[1].textContent).toContain("Ladder");
    expect(arms[1].textContent).not.toContain("too few to judge");
    expect(arms[1].textContent).toContain("4 / 5");
    expect(arms[1].textContent).toContain("0.5 rounds");
    expect(trial?.textContent).toContain("2 DeepSeek skips · 1 exempt/explicit c8");
  });

  it("renders frozen as good verdict with reason and safe roster PR link", async () => {
    const ds = trialArm({ tasks: 6, passes: 5, rework: 1, pass_rate: 5 / 6, median_rework_rounds: 0 });
    const lad = trialArm({ tasks: 6, passes: 5, rework: 1, pass_rate: 5 / 6, median_rework_rounds: 0 });
    const data = snapshot({
      outcomes: outcomesPayload({
        trial: {
          state: "frozen",
          started_at: NOW() - 14 * 86_400,
          alternation_ends_at: NOW() - 2 * 86_400,
          ends_at: NOW(),
          stopped_at: null,
          days_left: 0,
          deepseek: ds,
          ladder: lad,
          deepseek_skips: 0,
          exempt_or_explicit_c8: 0,
          verdict: { result: "as good", frozen_at: NOW(), deepseek: ds, ladder: lad },
          pr: { number: 701, url: "https://github.com/kesslerio/ai-dotfiles/pull/701" },
        },
      }),
    });
    const { container } = await renderOutcomes(data);
    const trial = container.querySelector("[aria-label='Delegation outcomes'] .dd-trial");
    expect(trial?.querySelector(".tag--good")?.textContent).toBe("as good");
    expect(trial?.querySelector(".dd-trial__reason")?.textContent).toContain("DeepSeek 5/6 passes");
    expect(trial?.querySelector(".dd-trial__reason")?.textContent).toContain("Ladder 5/6 passes");
    const link = trial?.querySelector("a.dd-link");
    expect(link?.getAttribute("href")).toBe("https://github.com/kesslerio/ai-dotfiles/pull/701");
    expect(link?.textContent).toContain("View roster PR #701");
  });

  it("drops an unsafe roster PR URL on a frozen as good verdict", async () => {
    const ds = trialArm({ tasks: 6, passes: 6, pass_rate: 1, median_rework_rounds: 0 });
    const lad = trialArm({ tasks: 6, passes: 5, pass_rate: 5 / 6, median_rework_rounds: 0 });
    const data = snapshot({
      outcomes: outcomesPayload({
        trial: {
          state: "frozen",
          started_at: NOW() - 14 * 86_400,
          alternation_ends_at: NOW() - 2 * 86_400,
          ends_at: NOW(),
          stopped_at: null,
          days_left: 0,
          deepseek: ds,
          ladder: lad,
          deepseek_skips: 0,
          exempt_or_explicit_c8: 0,
          verdict: { result: "as good", frozen_at: NOW(), deepseek: ds, ladder: lad },
          pr: { number: 701, url: "javascript:alert(1)" },
        },
      }),
    });
    const { container } = await renderOutcomes(data);
    const trial = container.querySelector("[aria-label='Delegation outcomes'] .dd-trial");
    expect(trial?.querySelector(".tag--good")?.textContent).toBe("as good");
    expect(trial?.querySelector("a")).toBeNull();
  });

  it("renders frozen worse verdict with reason and no PR link", async () => {
    const ds = trialArm({ tasks: 6, passes: 2, failed: 4, pass_rate: 2 / 6, median_rework_rounds: 1 });
    const lad = trialArm({ tasks: 6, passes: 5, rework: 1, pass_rate: 5 / 6, median_rework_rounds: 0 });
    const data = snapshot({
      outcomes: outcomesPayload({
        trial: {
          state: "frozen",
          started_at: NOW() - 14 * 86_400,
          alternation_ends_at: NOW() - 2 * 86_400,
          ends_at: NOW(),
          stopped_at: null,
          days_left: 0,
          deepseek: ds,
          ladder: lad,
          deepseek_skips: 0,
          exempt_or_explicit_c8: 0,
          verdict: { result: "worse", frozen_at: NOW(), deepseek: ds, ladder: lad },
          pr: null,
        },
      }),
    });
    const { container } = await renderOutcomes(data);
    const trial = container.querySelector("[aria-label='Delegation outcomes'] .dd-trial");
    expect(trial?.querySelector(".tag--bad")?.textContent).toBe("worse");
    expect(trial?.querySelector(".dd-trial__reason")?.textContent).toContain("DeepSeek 2/6 passes");
    expect(trial?.querySelector(".dd-trial__reason")?.textContent).toContain("lower pass rate");
    expect(trial?.querySelector("a")).toBeNull();
  });

  it("renders frozen inconclusive verdict with reason and no PR link", async () => {
    const ds = trialArm({ tasks: 3, passes: 3, pass_rate: 1, median_rework_rounds: 0 });
    const lad = trialArm({ tasks: 4, passes: 3, rework: 1, pass_rate: 0.75, median_rework_rounds: 0 });
    const data = snapshot({
      outcomes: outcomesPayload({
        trial: {
          state: "frozen",
          started_at: NOW() - 14 * 86_400,
          alternation_ends_at: NOW() - 2 * 86_400,
          ends_at: NOW(),
          stopped_at: null,
          days_left: 0,
          deepseek: ds,
          ladder: lad,
          deepseek_skips: 0,
          exempt_or_explicit_c8: 0,
          verdict: { result: "inconclusive", frozen_at: NOW(), deepseek: ds, ladder: lad },
          pr: null,
        },
      }),
    });
    const { container } = await renderOutcomes(data);
    const trial = container.querySelector("[aria-label='Delegation outcomes'] .dd-trial");
    expect(trial?.querySelector(".tag--warn")?.textContent).toBe("inconclusive");
    expect(trial?.querySelector(".dd-trial__reason")?.textContent).toContain("DeepSeek 3/3 passes");
    expect(trial?.querySelector(".dd-trial__reason")?.textContent).toContain("Ladder 3/4 passes");
    expect(trial?.querySelector(".dd-trial__reason")?.textContent).toContain("fewer than 5 tasks");
    expect(trial?.querySelector("a")).toBeNull();
  });

  it("keeps the last good outcomes reading on screen when a later poll fails", async () => {
    vi.useFakeTimers();
    try {
      const { container } = await renderOutcomes(snapshot({ outcomes: outcomesPayload() }));
      expect(container.querySelector("[aria-label='Delegation outcomes']")?.textContent).toContain("deepseek-john");
      fetchDesk.mockRejectedValue(new Error("Can't reach the delegation desk: timed out after 3 s"));
      await act(async () => { vi.advanceTimersByTime(10_000); });
      await flush();
      expect(container.querySelector(".dd-status .tag--bad")?.textContent).toBe("Unreachable");
      expect(container.querySelector("[aria-label='Delegation outcomes']")?.textContent).toContain("deepseek-john");
      expect(container.querySelector("[aria-label='Delegation outcomes']")?.textContent).toContain("4 / 5 (80%)");
    } finally {
      vi.useRealTimers();
    }
  });
});
