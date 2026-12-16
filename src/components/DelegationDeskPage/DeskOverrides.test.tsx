import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import type { DelegationDeskStatus, DeskOverride, DeskRoute } from "../../api/types";
import { ApiError } from "../../api/client";
import { flush } from "../../testing/render";
import {
  fetchDesk, putOverride, deleteOverride, openPr, local, snapshot, override, button, click,
  deferred, renderDesk, detail, row,
} from "./deskTestUtils";

describe("DelegationDeskPage edit mode", () => {
  it("has no edit mode when the server holds no admin token", async () => {
    const { container } = await renderDesk(snapshot({ canEdit: false }));
    expect(container.textContent).not.toContain("Adjust budgets");
    expect(detail(container, "deepseek-qualitycorp").querySelector(".dd-stepper")).toBeNull();
  });

  it("only enters edit mode when a budgeted row expands, then explains the rules", async () => {
    const { container } = await renderDesk();
    expect(container.querySelector(".dd-stepper")).toBeNull();
    const qc = detail(container, "deepseek-qualitycorp");
    expect(qc.textContent).toContain("Roster 2. A change applies now for 4 h, up to 4. 0 pauses new delegations.");
    // Quota-only routes have no budget to change.
    expect(detail(container, "opus").querySelector(".dd-stepper")).toBeNull();
    expect(detail(container, "sol").querySelector(".dd-stepper")).not.toBeNull();
  });

  it("shows Saving… and the new value only after the desk acknowledges", async () => {
    const { container } = await renderDesk();
    const ack = deferred<{ override: DeskOverride | null }>();
    putOverride.mockReturnValue(ack.promise);
    click(button(detail(container, "deepseek-qualitycorp"), "Raise QualityCorp budget to 3"));
    expect(putOverride).toHaveBeenCalledWith("deepseek-qualitycorp", 3);
    let qc = detail(container, "deepseek-qualitycorp");
    expect(qc.textContent).toContain("Saving QualityCorp at 3…");
    expect(row(container, "deepseek-qualitycorp").textContent).toContain("2 / 2");

    const after = snapshot({ overrides: { "deepseek-qualitycorp": override() } });
    after.routes[0].budget = 3;
    fetchDesk.mockResolvedValue(after);
    await act(async () => ack.resolve({ override: override() }));
    await flush();
    qc = detail(container, "deepseek-qualitycorp");
    expect(qc.textContent).not.toContain("Saving");
    expect(row(container, "deepseek-qualitycorp").textContent).toContain("2 / 3");
    expect(qc.textContent).toContain("Override 2 → 3 · 3h 59m left");
    expect(container.querySelector(".tag--acc")?.textContent).toBe("1 override active");
  });

  it("ignores a status read that started before an acknowledged write", async () => {
    vi.useFakeTimers();
    try {
      const { container } = await renderDesk();
      // The 10 s poll starts and is still waiting on the desk when the write is acknowledged.
      const slowPoll = deferred<DelegationDeskStatus>();
      fetchDesk.mockReturnValueOnce(slowPoll.promise);
      act(() => { vi.advanceTimersByTime(10_000); });
      putOverride.mockResolvedValue({ override: override() });
      const after = snapshot({ overrides: { "deepseek-qualitycorp": override() } });
      after.routes[0].budget = 3;
      fetchDesk.mockResolvedValue(after);
      click(button(detail(container, "deepseek-qualitycorp"), "Raise QualityCorp budget to 3"));
      await flush();
      await act(async () => slowPoll.resolve(snapshot()));
      await flush();
      expect(row(container, "deepseek-qualitycorp").textContent).toContain("2 / 3");
    } finally {
      vi.useRealTimers();
    }
  });

  it("allows one write per route at a time", async () => {
    const data = snapshot({ overrides: { "deepseek-qualitycorp": override() } });
    data.routes[0].budget = 3;
    const { container } = await renderDesk(data);
    putOverride.mockReturnValue(deferred<{ override: DeskOverride | null }>().promise);
    click(button(detail(container, "deepseek-qualitycorp"), "Raise QualityCorp budget to 4"));
    const qc = detail(container, "deepseek-qualitycorp");
    expect(button(qc, "Remove override").getAttribute("aria-disabled")).toBe("true");
    click(button(qc, "Remove override"));
    click(button(qc, "Make permanent…"));
    click(button(qc, /^Lower QualityCorp/));
    await flush();
    expect(deleteOverride).not.toHaveBeenCalled();
    expect(putOverride).toHaveBeenCalledTimes(1);
    expect(detail(container, "deepseek-qualitycorp").textContent).not.toContain("in delegation.md?");
  });

  it("does not claim a write the desk may have applied left the budget unchanged", async () => {
    const { container } = await renderDesk();
    putOverride.mockRejectedValue(new ApiError("The delegation desk did not answer (timed out after 5 s), so the change may or may not have applied", 504));
    const reads = fetchDesk.mock.calls.length;
    click(button(detail(container, "deepseek-qualitycorp"), "Raise QualityCorp budget to 3"));
    await flush();
    const alert = detail(container, "deepseek-qualitycorp").querySelector("[role=alert]")?.textContent ?? "";
    expect(alert).toContain("may or may not have applied. Showing the desk's current value.");
    expect(alert).not.toContain("stays at");
    expect(fetchDesk.mock.calls.length).toBe(reads + 1);
  });

  it("returns focus to the pressed button when the desk refuses a change at the limit", async () => {
    const data = snapshot();
    data.routes[2] = local("qwen-mama", "mama", { budget: 1, roster_budget: 1, load: 0 });
    const { container } = await renderDesk(data);
    const ack = deferred<{ override: DeskOverride | null }>();
    putOverride.mockReturnValue(ack.promise);
    click(button(detail(container, "qwen-mama"), "Raise mama budget to 2"));
    // A browser drops focus to the body when a focused button becomes disabled; jsdom keeps it,
    // so move focus to the body the way the browser would.
    act(() => {
      const elsewhere = document.createElement("input");
      document.body.append(elsewhere);
      elsewhere.focus();
      elsewhere.remove();
    });
    expect(document.activeElement).toBe(document.body);
    await act(async () => ack.reject(new Error("The delegation desk refused the change (HTTP 400)")));
    await flush();
    expect(document.activeElement).toBe(button(detail(container, "qwen-mama"), /^Raise mama/));
  });

  it("shows a refused write's error and keeps the old value", async () => {
    const { container } = await renderDesk();
    putOverride.mockRejectedValue(new Error("The delegation desk refused sparkDash's admin token"));
    click(button(detail(container, "deepseek-qualitycorp"), "Raise QualityCorp budget to 3"));
    await flush();
    const qc = detail(container, "deepseek-qualitycorp");
    expect(qc.querySelector("[role=alert]")?.textContent).toBe("The delegation desk refused sparkDash's admin token. QualityCorp stays at 2.");
    expect(qc.querySelector(".dd-stepper output")?.textContent).toBe("2");
    expect(row(container, "deepseek-qualitycorp").textContent).toContain("2 / 2");
  });

  it("locks the stepper while a PR is open, and can remove the override with the PR left open", async () => {
    const held = override({ expires_at: null, pr: { number: 731, url: "https://github.com/o/r/pull/731", state: "open" } });
    const data = snapshot({ overrides: { "deepseek-qualitycorp": held } });
    data.routes[0].budget = 3;
    const { container } = await renderDesk(data);
    const qc = detail(container, "deepseek-qualitycorp");
    expect(button(qc, /^Lower QualityCorp/).disabled).toBe(true);
    expect(button(qc, /^Raise QualityCorp/).disabled).toBe(true);
    expect(qc.textContent).toContain("Locked while the PR is open.");
    expect(qc.textContent).toContain("Override 2 → 3 · held for PR #731");
    expect(qc.querySelector("a")?.getAttribute("href")).toBe("https://github.com/o/r/pull/731");

    deleteOverride.mockResolvedValue({ removed: true });
    fetchDesk.mockResolvedValue(snapshot());
    click(button(qc, "Remove override (PR stays open)"));
    await flush();
    expect(deleteOverride).toHaveBeenCalledWith("deepseek-qualitycorp");
    expect(detail(container, "deepseek-qualitycorp").textContent).toContain("Roster 2.");
  });

  it("confirms Make permanent inline, naming the file and the login, then holds the override for the PR", async () => {
    const data = snapshot({ overrides: { "deepseek-qualitycorp": override() } });
    data.routes[0].budget = 3;
    const { container } = await renderDesk(data);
    click(button(detail(container, "deepseek-qualitycorp"), "Make permanent…"));
    const qc = detail(container, "deepseek-qualitycorp");
    expect(qc.textContent).toContain("Change QualityCorp from 2 to 3 in delegation.md?");
    expect(qc.textContent).toContain("using the desk's GitHub login");
    const held = override({ expires_at: null, pr: { number: 732, url: "https://github.com/o/r/pull/732", state: "open" } });
    openPr.mockResolvedValue({ override: held, pr: { number: 732, url: "https://github.com/o/r/pull/732" } });
    const after = snapshot({ overrides: { "deepseek-qualitycorp": held } });
    after.routes[0].budget = 3;
    fetchDesk.mockResolvedValue(after);
    click(button(qc, "Open PR"));
    await flush();
    expect(openPr).toHaveBeenCalledWith("deepseek-qualitycorp");
    expect(detail(container, "deepseek-qualitycorp").textContent).toContain("held for PR #732");
  });

  it("renders a desk status that omits hosts and a route's live list", async () => {
    const data = snapshot();
    delete (data as Partial<DelegationDeskStatus>).hosts;
    delete (data.routes[0] as Partial<DeskRoute>).live;
    const { container } = await renderDesk(data);
    expect(container.textContent).toContain("Delegation Desk");
    expect(container.textContent).toContain("No hosts reporting");
    expect(detail(container, "deepseek-qualitycorp").textContent).toContain("Holder details not reported");
  });

  it("closes the inline Make permanent confirmation with Escape", async () => {
    const data = snapshot({ overrides: { "deepseek-qualitycorp": override() } });
    data.routes[0].budget = 3;
    const { container } = await renderDesk(data);
    click(button(detail(container, "deepseek-qualitycorp"), "Make permanent…"));
    expect(detail(container, "deepseek-qualitycorp").textContent).toContain("Change QualityCorp from 2 to 3");
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    await flush();
    expect(detail(container, "deepseek-qualitycorp").textContent).not.toContain("Change QualityCorp from 2 to 3");
    expect(document.activeElement).toBe(button(container, "Make permanent…"));
    expect(openPr).not.toHaveBeenCalled();
  });

  it("refreshes an uncertain PR and never links a non-HTTPS PR", async () => {
    const data = snapshot({ overrides: { "deepseek-qualitycorp": override() } });
    data.routes[0].budget = 3;
    const { container } = await renderDesk(data);
    const qc = detail(container, "deepseek-qualitycorp");
    openPr.mockRejectedValue(new ApiError("Timed out", 504));
    const refreshed = deferred<DelegationDeskStatus>();
    fetchDesk.mockReturnValueOnce(refreshed.promise);
    click(button(qc, "Make permanent…"));
    click(button(qc, "Open PR"));
    await flush();
    expect(qc.querySelector('[role="alert"]')?.textContent).toContain("Couldn't confirm the PR");
    expect(fetchDesk).toHaveBeenCalledTimes(2);
    const held = override({ pr: { number: 99, url: "http://example.com/pr/99" }, expires_at: null });
    await act(async () => refreshed.resolve({ ...data, overrides: { "deepseek-qualitycorp": held } }));
    expect(qc.textContent).toContain("Expiry suspended");
    expect(qc.querySelector("a")).toBeNull();
    expect(button(qc, /^Raise/).disabled).toBe(true);
  });

  it("does not refresh after leaving the desk during a write", async () => {
    const { container, root } = await renderDesk();
    const ack = deferred<{ override: DeskOverride | null }>();
    putOverride.mockReturnValue(ack.promise);
    click(button(detail(container, "deepseek-qualitycorp"), /^Raise/));
    act(() => root.render(null));
    await act(async () => ack.resolve({ override: override() }));
    expect(fetchDesk).toHaveBeenCalledTimes(1);
  });

  it("disables the stepper at 0 and at twice the roster, moving focus to the other button", async () => {
    const data = snapshot();
    data.routes[2] = local("qwen-mama", "mama", { budget: 1, roster_budget: 1, load: 0 });
    const { container } = await renderDesk(data);

    const deskAt = (budget: number) => {
      const next = snapshot();
      next.routes[2] = local("qwen-mama", "mama", { budget, roster_budget: 1, load: 0 });
      if (budget !== 1) next.overrides = { "qwen-mama": override({ budget, roster: 1 }) };
      fetchDesk.mockResolvedValue(next);
      putOverride.mockResolvedValue({ override: budget === 1 ? null : override({ budget, roster: 1 }) });
    };
    deskAt(0);
    click(button(detail(container, "qwen-mama"), "Lower mama budget to 0"));
    await flush();
    let mama = detail(container, "qwen-mama");
    expect(button(mama, /^Lower mama/).disabled).toBe(true);
    expect(document.activeElement).toBe(button(mama, /^Raise mama/));
    expect(mama.textContent).toContain("Paused · running work continues, new work skips it");

    deskAt(1);
    click(button(mama, "Raise mama budget to 1"));
    await flush();
    deskAt(2);
    click(button(detail(container, "qwen-mama"), "Raise mama budget to 2"));
    await flush();
    mama = detail(container, "qwen-mama");
    expect(button(mama, /^Raise mama/).disabled).toBe(true);
    expect(document.activeElement).toBe(button(mama, /^Lower mama/));
  });
});
