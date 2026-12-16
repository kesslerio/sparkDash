import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { DelegationDeskPage } from "./DelegationDeskPage";
import { modelName } from "./delegationDesk";
import { OverviewPage } from "../OverviewPage/OverviewPage";
import { makeSpark } from "../../testing/fixtures";
import { flush, render } from "../../testing/render";
import {
  fetchDesk, NOW, UNITS, local, quotaSignal, snapshot, use, activity, button, click, renderDesk, row, detail,
} from "./deskTestUtils";

describe("Route ledger", () => {
  it("groups and filters rows, searches across names, providers and model IDs, and keeps totals stable", async () => {
    const data = snapshot();
    data.routes.push({ ...data.routes[4], key: "independent", provider: "Private", name: "Remote", signals: null });
    const { container } = await renderDesk(data);
    const groups = () => [...container.querySelectorAll("tbody")].map((el) => el.getAttribute("aria-label"));
    expect(groups()).toEqual(["Local Machines", "Shared Cloud Pools", "Independent"]);
    const summary = () => [...container.querySelectorAll('[aria-label="Desk summary"] strong')].map((el) => el.textContent);
    expect(summary()).toEqual(["4", "2", "15%", "0 / 0"]);
    click(button(container, /^Local /));
    expect(groups()).toEqual(["Local Machines"]);
    click(button(container, /^Cloud /));
    expect(groups()).toEqual(["Shared Cloud Pools", "Independent"]);
    click(button(container, /^Needs attention/));
    expect(container.querySelectorAll(".dd-route")).toHaveLength(3);
    click(button(container, /^All /));
    const input = container.querySelector("input")!;
    for (const query of [" john ", "COdex", "claude-opus-5-5", "deepseek-john", "missing"]) {
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, query);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(container.querySelectorAll(".dd-route")).toHaveLength(query === "missing" ? 0 : 1);
    }
    expect(container.textContent).toContain("No matching routes");
    expect(summary()).toEqual(["4", "2", "15%", "0 / 0"]);
  });

  it("expands a single inline detail and moves focus and selection with arrow keys", async () => {
    const { container } = await renderDesk();
    const john = row(container, "deepseek-john");
    click(john);
    expect(john.querySelector("button")?.getAttribute("aria-expanded")).toBe("true");
    expect(john.nextElementSibling?.textContent).toContain("Live holders");
    click(row(container, "sol").querySelector("button")!);
    expect(john.querySelector("button")?.getAttribute("aria-expanded")).toBe("false");
    click(row(container, "sol"));
    expect(container.querySelector(".dd-detail")).toBeNull();
    const tabs = [...container.querySelectorAll<HTMLButtonElement>('[role="tablist"] button')];
    for (const [i, key] of ["ArrowRight", "ArrowLeft"].entries()) {
      act(() => tabs[i].dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));
      expect(document.activeElement).toBe(tabs[1 - i]);
      expect(tabs[1 - i].getAttribute("aria-selected")).toBe("true");
      expect(container.querySelector('[role="tabpanel"]:not([hidden])')?.textContent).toContain(i ? "Confirmed free" : "not reported outcomes");
    }
  });

  it("caps shared capacity and counts claims only once, separate from active sessions", async () => {
    const base = { ...snapshot().routes[4], provider: "Cursor", shared_pool: "cursor", pool_limit: 6, signals: null, budget: 6 };
    const routes = [{ ...base, load: 1 }, { ...base, key: "other", load: 0 }];
    const { container } = await renderDesk(snapshot({ routes, claims: [{ id: "a", host: "john", route: "sol" }] }));
    expect([...container.querySelectorAll(".dd-summary strong")].map((s) => s.textContent)).toEqual(["5", "0", "—", "0 / 0"]);
    expect(container.querySelectorAll(".dd-slots .dd-claim")).toHaveLength(1);
    expect(detail(container, "sol").textContent).toContain("Claimed slot");
  });
});

describe("DelegationDeskPage reading", () => {
  it("shows each local route's delegates and budget, requests, KV cache, age and verdict", async () => {
    const { container } = await renderDesk();
    const qc = detail(container, "deepseek-qualitycorp");
    expect(row(container, "deepseek-qualitycorp").textContent).toContain("DeepSeek V4.1");
    expect(row(container, "deepseek-qualitycorp").textContent).toContain("2 / 2");
    expect(row(container, "deepseek-qualitycorp").querySelectorAll(".dd-slots i.is-held")).toHaveLength(2);
    expect(qc.textContent).toContain("0 running");
    expect(qc.textContent).toContain("KV cachenot reported");
    expect(qc.textContent).toContain("Budget full · runtime idle");
    expect(qc.textContent).toContain("sparkDash · 9 s ago");
    const john = detail(container, "deepseek-john");
    expect(john.textContent).toContain("1 running");
    expect(john.textContent).toContain("36%");
    expect(john.textContent).toContain("3 delegate slots free");
    expect(container.querySelector(".dd-summary")?.textContent).toContain("3 local · 1 cloud");
  });

  it("keeps roster names, providers and model IDs in desk order within groups", async () => {
    const { container } = await renderDesk();
    const titles = [...container.querySelectorAll(".dd-route button")].map((b) => b.textContent);
    expect(titles).toEqual(["DeepSeek V4.1, QualityCorp", "DeepSeek V4.1, John", "Qwen 3.8 27B, mama", "Gemini 3.8 Flash", "GPT-6.1 Sol", "Opus 5.5"]);
    const providers = [...container.querySelectorAll(".dd-ident span")].map((s) => s.textContent);
    expect(providers).toEqual(["Pi", "Pi", "Pi", "Antigravity", "Codex", "Claude"]);
    expect(row(container, "sol").querySelector("code")?.textContent).toBe("gpt-6.1-sol");
  });


  it("reads waiting and KV cache from the structured gauges, not the detail text", async () => {
    const data = snapshot();
    data.routes[1] = local("deepseek-john", "john", { budget: 6, load: 3 }, { detail: "waiting 4, KV cache 0.7", running: 5, waiting: 2, kv_cache: 0.42 });
    const { container } = await renderDesk(data);
    const john = detail(container, "deepseek-john");
    expect(john.textContent).toContain("5 running · 2 waiting");
    expect(john.textContent).toContain("42%");
    expect(john.textContent).not.toContain("70%");
  });

  it("keeps a null structured gauge as not reported and does not parse the detail", async () => {
    const data = snapshot();
    data.routes[1] = local("deepseek-john", "john", { budget: 6, load: 3 }, { detail: "waiting 4, KV cache 0.7", running: 5, waiting: null, kv_cache: null });
    const { container } = await renderDesk(data);
    const john = detail(container, "deepseek-john");
    expect(john.textContent).toContain("5 running");
    expect(john.textContent).not.toContain("4 waiting");
    expect(john.textContent).not.toContain("70%");
    expect(john.textContent).toContain("KV cache");
    expect(john.textContent).toContain("not reported");
  });

  it("an older desk keeps the unit and model titles and its detail readings", async () => {
    const data = snapshot();
    for (const route of data.routes) {
      delete route.name;
      if (route.signal) {
        delete route.signal.waiting;
        delete route.signal.kv_cache;
      }
    }
    const { container } = await renderDesk(data);
    expect(row(container, "deepseek-qualitycorp").textContent).toContain("DeepSeek-V4.1-Flash, QualityCorp");
    expect(row(container, "deepseek-john").textContent).toContain("DeepSeek-V4.1-Flash, John");
    expect(row(container, "gemini-flash").textContent).toContain("gemini-3.8-flash");
    expect(row(container, "opus").textContent).toContain("claude-opus-5-5");
    expect(detail(container, "deepseek-john").textContent).toContain("36%");
  });

  it("renders an unreported counter as not reported, never 0", async () => {
    const data = snapshot();
    data.routes[1] = local("deepseek-john", "john", { budget: 6, load: 1 }, { running: null, detail: "no waiting or KV-cache gauge", state: "no-signal" });
    const { container } = await renderDesk(data);
    const john = detail(container, "deepseek-john");
    expect(john.textContent).toContain("Requestsnot reported");
    expect(john.textContent).not.toContain("0 running");
    expect(row(container, "deepseek-john").textContent).toContain("Unconfirmed");
  });

  it("does not count a route with no live data as free capacity", async () => {
    const data = snapshot();
    data.routes[1] = local("deepseek-john", "john", { budget: 6, load: 1 }, { state: "no-signal", detail: "sparkDash reading is stale", running: null, age: 94 });
    const { container } = await renderDesk(data);
    expect(container.querySelector(".dd-summary")?.textContent).toContain("0 local · 1 cloud");
    expect(detail(container, "deepseek-john").textContent).toContain("5 slots by budget · no live data to confirm");
  });

  it("says when hosts disagree on quota and shows the lowest reading", async () => {
    const data = snapshot();
    const gemini = data.routes[3];
    gemini.signals = { "MK-MacBook-Pro-5": quotaSignal(8, "full"), zeppola: quotaSignal(12), theshop: quotaSignal(8, "full") };
    const { container } = await renderDesk(data);
    const col = detail(container, "gemini-flash");
    expect(col.textContent).toContain("Hosts disagree: MK-MacBook-Pro-5 8% · zeppola 12% · theshop 8%. Showing the lowest.");
    expect(col.textContent).toContain("Weekly8% left");
    expect(row(container, "gemini-flash").textContent).toContain("Low quota");
    expect(col.textContent).toContain("Under 10% left · treated as full");
  });

  it("shows each window's lowest reading when hosts disagree on different windows", async () => {
    const data = snapshot();
    const reading = (weekly: number, fiveHour: number) => ({
      ...quotaSignal(weekly),
      windows: [{ name: "weekly", remaining: weekly, resets_at: NOW() + 86_400 }, { name: "5h", remaining: fiveHour, resets_at: NOW() + 3_600 }],
    });
    data.routes[3].signals = { zeppola: reading(8, 90), theshop: reading(20, 12) };
    const { container } = await renderDesk(data);
    const col = detail(container, "gemini-flash");
    expect(col.textContent).toContain("Weekly8% left");
    expect(col.textContent).toContain("5-hour12% left");
    expect(col.textContent).not.toContain("90% left");
    expect(col.textContent).toContain("lowest of 2 hosts");
  });

  it("keeps the last reading on screen, without budget controls, when a later poll fails", async () => {
    vi.useFakeTimers();
    try {
      const { container } = await renderDesk();
      expect(detail(container, "deepseek-qualitycorp").querySelector(".dd-stepper")).not.toBeNull();
      fetchDesk.mockRejectedValue(new Error("Can't reach the delegation desk: timed out after 3 s"));
      await act(async () => { vi.advanceTimersByTime(10_000); });
      await flush();
      expect(container.querySelector(".dd-roster")).not.toBeNull();
      expect(row(container, "deepseek-qualitycorp").textContent).toContain("2 / 2");
      expect(container.querySelector(".dd-status .tag--bad")?.textContent).toBe("Unreachable");
      expect(container.querySelector(".dd-note--bad")?.textContent).toContain("timed out after 3 s");
      expect(container.querySelector(".dd-note--bad")?.textContent).toContain("last good reading");
      expect(container.querySelector(".dd-detail")?.textContent).toContain("sparkDash · 19 s ago");
      expect(container.querySelector(".dd-stepper")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("agreeing hosts show one reading; Opus shows its tightest account window with the rest disclosed", async () => {
    const { container } = await renderDesk();
    expect(detail(container, "gemini-flash").textContent).toContain("3 hosts agree");
    const opus = detail(container, "opus");
    const visible = opus.querySelector(".dd-q");
    expect(visible?.textContent).toContain("account 2 weekly25% left");
    expect(opus.querySelector("details summary")?.textContent).toBe("All 2 accounts");
    expect(opus.querySelectorAll("details .dd-q")).toHaveLength(4);
    expect(row(container, "opus").textContent).toContain("0 · quota only");
  });

  it("shows each cloud route's activity, from the hub for Claude and the hosts for Codex", async () => {
    const base = snapshot();
    fetchDesk.mockResolvedValue({
      ...base,
      // The hub quota read failed: activity comes from another source and still shows.
      routes: base.routes.map((r) => (r.key === "opus"
        ? { ...r, signal: { kind: "quota" as const, source: "hub", age: null, state: "no-signal", detail: "no hub reading" } }
        : r)),
      model_activity: activity({
        "claude-opus-5-5": use("Claude", 3, 3698, NOW(), 4, ["hub"]),
        "gpt-6.1-sol": use("Codex", 0, 2204, NOW() - 20 * 60, null, ["host:MK-MacBook-Pro-5", "host:zeppola"]),
      }),
    });
    const { container } = render(<DelegationDeskPage unitNames={UNITS} />);
    await flush();
    const opus = detail(container, "opus");
    expect(opus.querySelector(".dd-activity")?.textContent).toBe("Activity3 runningpeak 4 in 5 min · 3698 calls in 24 h");
    // Display only: three Opus requests on the hub never take a delegate slot.
    expect(row(container, "opus").textContent).toContain("0 · quota only");
    expect(detail(container, "sol").querySelector(".dd-activity")?.textContent)
      .toBe("Activity0 running2204 calls in 24 h · last 20m ago");
    // A route no activity source reads (local Pi) gets no row at all.
    expect(detail(container, "deepseek-qualitycorp").querySelector(".dd-activity")).toBeNull();
  });

  it("sums a route's model ids, keeping the larger peak", async () => {
    const base = snapshot();
    fetchDesk.mockResolvedValue({
      ...base,
      routes: base.routes.map((r) => (r.key === "opus" ? { ...r, models: ["claude-opus-5-5", "claude-opus-5-5-20261101"] } : r)),
      model_activity: activity({
        "claude-opus-5-5": use("Claude", 1, 10, NOW(), 2, ["hub"]),
        "claude-opus-5-5-20261101": use("Claude", 2, 5, NOW(), 3, ["hub"]),
      }),
    });
    const { container } = render(<DelegationDeskPage unitNames={UNITS} />);
    await flush();
    expect(detail(container, "opus").querySelector(".dd-activity")?.textContent)
      .toBe("Activity3 runningpeak 3 in 5 min · 15 calls in 24 h");
    // Nothing off-route: no Other models section at all.
    expect(container.querySelector("[aria-label='Other models']")).toBeNull();
  });

  it("lists an off-route model inside the allowance it draws on, running first, then most recent", async () => {
    fetchDesk.mockResolvedValue(snapshot({
      model_activity: activity({
        "claude-opus-5-5": use("Claude", 0, 1, NOW(), 0, ["hub"]),
        "claude-sonnet-5-5": use("Claude", 0, 25, NOW() - 8 * 3_600, 0, ["hub"]),
        "claude-fable-5-2": use("Claude", 1, 64, NOW() - 3_600, 1, ["hub"]),
        "claude-haiku-5-5": use("Claude", 0, 8, NOW() - 20 * 60, 0, ["hub"]),
        "gpt-5.6-luna": use("Codex", 0, 197, NOW() - 2 * 86_400, null, ["host:zeppola"]),
      }),
    }));
    const { container } = render(<DelegationDeskPage unitNames={UNITS} />);
    await flush();
    expect(detail(container, "opus").querySelector(".dd-also")?.textContent)
      .toBe("Also on this allowance: Fable 5.2 · 64 calls · 1 running; Haiku 5.5 · 8 calls · 20m ago; Sonnet 5.5 · 25 calls · 8h ago");
    expect(detail(container, "sol").querySelector(".dd-also")?.textContent)
      .toBe("Also on this allowance: GPT-5.6 Luna · 197 calls · 2d ago");
    expect(detail(container, "gemini-flash").querySelector(".dd-also")).toBeNull();
    expect(container.querySelector("[aria-label='Other models']")).toBeNull();
  });

  it("keeps Other models for a model whose provider has no column", async () => {
    fetchDesk.mockResolvedValue(snapshot({
      model_activity: activity({ "kimi-k3": use("Moonshot", 0, 12, NOW() - 600, null, ["host:zeppola"]) }),
    }));
    const { container } = render(<DelegationDeskPage unitNames={UNITS} />);
    await flush();
    const rows = [...container.querySelectorAll("[aria-label='Other models'] .dd-others .dd-row")].map((r) => r.textContent);
    expect(rows).toEqual(["kimi-k3 Moonshot12 · 10m ago"]);
  });

  it("keeps distinct rows and uses the shared quota even when only one route reports it", async () => {
    const base = snapshot();
    fetchDesk.mockResolvedValue({
      ...base,
      routes: [
        ...base.routes,
        {
          key: "terra", name: "GPT-6.1 Terra", provider: "Codex", model: "gpt-6.1-terra", budget: 2, roster_budget: 2, load: 1,
          live: [{ id: "t1", title: "[c5 test] Terra job", host: "zeppola", source: "t3:~/.t3" }],
          // The desk reads saturation for Terra but maps it to no sparkDash unit.
          signal: { kind: "saturation", unit: null, age: null, state: "no-signal", detail: "no sparkDash unit mapped", waiting: null, kv_cache: null },
          signals: null,
        },
        {
          key: "deepseek-opencode-go", name: "DeepSeek V4.1, OpenCode Go", provider: "Pi", model: "opencode-go/deepseek-v4.1-flash", budget: 1, roster_budget: 1, load: 0, live: [],
          signal: { kind: "saturation", unit: null, age: null, state: "no-signal", detail: "no sparkDash unit mapped", waiting: null, kv_cache: null },
          signals: null,
        },
      ],
    });
    const { container } = render(<DelegationDeskPage unitNames={UNITS} />);
    await flush();
    const localGroup = container.querySelector("[aria-label='Local Machines']");
    expect(localGroup?.textContent).not.toContain("Terra");
    expect(localGroup?.textContent).not.toContain("OpenCode Go");
    const codex = [...container.querySelectorAll(".dd-route")].filter((r) => r.querySelector(".dd-ident span")?.textContent === "Codex");
    expect(codex.map((r) => r.querySelector("button")?.textContent)).toEqual(["GPT-6.1 Sol", "GPT-6.1 Terra"]);
    expect(codex[1].textContent).toContain("1 / 2");
    expect(codex[1].querySelectorAll(".dd-slots i.is-held")).toHaveLength(1);
    expect(codex.every((r) => r.textContent?.includes("87%"))).toBe(true);
    const terra = detail(container, "terra");
    expect(terra.querySelectorAll(".dd-q")).toHaveLength(1);
    expect(terra.textContent).toContain("Shared by GPT-6.1 Sol and GPT-6.1 Terra");
    expect(terra.textContent).toContain("Weekly87% left");
    expect(container.querySelector("tbody:last-child")?.getAttribute("aria-label")).toBe("Independent");
    expect(row(container, "deepseek-opencode-go").textContent).toContain("DeepSeek V4.1, OpenCode Go");
  });

  it("gives each route on a shared allowance its own budget stepper", async () => {
    const base = snapshot();
    fetchDesk.mockResolvedValue({
      ...base,
      routes: [...base.routes, {
        key: "terra", name: "GPT-6.1 Terra", provider: "Codex", model: "gpt-6.1-terra", budget: 2, roster_budget: 2, load: 0, live: [],
        signal: { kind: "saturation", unit: null, age: null, state: "no-signal", detail: "no sparkDash unit mapped", waiting: null, kv_cache: null },
        signals: null,
      }],
    });
    const { container } = render(<DelegationDeskPage unitNames={UNITS} />);
    await flush();
    expect(detail(container, "sol").querySelector(".dd-stepper")?.getAttribute("aria-label")).toBe("gpt-6.1-sol delegate budget");
    expect(detail(container, "terra").querySelector(".dd-stepper")?.getAttribute("aria-label")).toBe("gpt-6.1-terra delegate budget");
  });

  it("shows a Claude model with its own route in the shared pool, not as an off-route model", async () => {
    const base = snapshot();
    fetchDesk.mockResolvedValue({
      ...base,
      routes: [...base.routes, {
        key: "fable", name: "Fable 5.2", provider: "Claude", model: "claude-fable-5-2", models: ["claude-fable-5-2"],
        budget: 1, roster_budget: 1, load: 0, live: [], signal: null, signals: null,
      }],
      model_activity: activity({ "claude-fable-5-2": use("Claude", 2, 64, NOW(), 2, ["hub"]) }),
    });
    const { container } = render(<DelegationDeskPage unitNames={UNITS} />);
    await flush();
    const claude = detail(container, "fable");
    expect(claude.querySelector(".dd-activity")?.textContent).toBe("Activity2 runningpeak 2 in 5 min · 64 calls in 24 h");
    expect(detail(container, "opus").querySelector(".dd-activity")?.textContent).toBe("Activity0 running0 calls in 24 h");
    expect(claude.querySelector(".dd-also")).toBeNull();
  });

  it("shows a source it has no reading from as not reported, never 0, and names it", async () => {
    fetchDesk.mockResolvedValue(snapshot({
      model_activity: {
        state: "ok",
        models: { "gpt-6.1-sol": use("Codex", 1, 9, NOW(), null, ["host:zeppola"]) },
        sources: {
          hub: { state: "no-signal", detail: "hub log reading is stale", age: 400 },
          "host:zeppola": { state: "ok", detail: "Codex and Antigravity sessions", age: 10 },
          "host:theshop": { state: "no-signal", detail: "host not reporting", age: 200 },
        },
      },
    }));
    const { container } = render(<DelegationDeskPage unitNames={UNITS} />);
    await flush();
    const opus = detail(container, "opus").querySelector(".dd-activity");
    expect(opus?.textContent).toBe("Activitynot reported");
    expect(opus?.getAttribute("title")).toBe("hub: hub log reading is stale");
    expect(detail(container, "sol").querySelector(".dd-activity")?.textContent).toContain("1 running");
    expect(container.querySelector(".dd-footer .dd-warn")?.textContent)
      .toBe("Activity: hub, theshop not reporting");
  });

  it("an older desk without model activity shows no activity at all", async () => {
    const { container } = await renderDesk();
    expect(container.querySelector(".dd-activity")).toBeNull();
    expect(container.querySelector("[aria-label='Other models']")).toBeNull();
  });

  it("looks different when the desk is unreachable than when it is empty", async () => {
    fetchDesk.mockRejectedValue(new Error("Can't reach the delegation desk: timed out after 3 s"));
    const down = render(<DelegationDeskPage />);
    await flush();
    expect(down.container.querySelector(".tag--bad")?.textContent).toBe("Unreachable");
    expect(down.container.textContent).toContain("timed out after 3 s");
    expect(down.container.textContent).toContain("Agents fail open");
    expect(down.container.querySelector(".dd-roster")).toBeNull();

    const empty = await renderDesk(snapshot({ routes: [] }));
    expect(empty.container.querySelector(".tag--bad")).toBeNull();
    expect(empty.container.textContent).toContain("The desk lists no routes.");
  });

  it("splits delegates and interactive threads and counts both toward the budget", async () => {
    const data = snapshot();
    const sol = data.routes[4];
    sol.load = 3;
    sol.budget = 5;
    sol.roster_budget = 5;
    sol.live = [
      { id: "owner", title: "Android v1", host: "MK-MacBook-Pro-5", source: "t3:~/.t3", kind: "interactive" },
      { id: "fork", title: "Google Ads Audience Issue Status", host: "MK-MacBook-Pro-5", source: "t3:~/.t3", kind: "interactive", parent: "root" },
      { id: "worker", title: "Desk worker", host: "MK-MacBook-Pro-5", source: "t3:~/.t3", kind: "delegate", parent: "root" },
    ];
    const { container } = await renderDesk(data);
    const solColumn = detail(container, "sol");
    // The count stays on one line; the split sits beneath it.
    expect(row(container, "sol").textContent).toContain("3 / 5");
    expect(solColumn.textContent).toContain("1 delegate + 2 interactive");
    expect(row(container, "sol").querySelectorAll(".dd-slots i.is-held")).toHaveLength(3);
    expect(row(container, "sol").querySelectorAll(".dd-slots i.dd-interactive")).toHaveLength(2);
    const rows = [...solColumn.querySelectorAll(".dd-list li")];
    expect(rows.some((row) => row.textContent?.includes("Android v1") && row.textContent?.includes("interactive"))).toBe(true);
    expect(rows.some((row) => row.textContent?.includes("Desktop worker") || row.textContent?.includes("Desk worker"))).toBe(true);
  });

  it("shows interactive threads alone without claiming a delegate count", async () => {
    const data = snapshot();
    const sol = data.routes[4];
    sol.load = 2;
    sol.budget = 5;
    sol.roster_budget = 5;
    sol.live = [
      { id: "owner", title: "Owner session", host: "MK-MacBook-Pro-5", source: "t3:~/.t3", kind: "interactive" },
      { id: "fork", title: "Owner fork", host: "MK-MacBook-Pro-5", source: "t3:~/.t3", kind: "interactive", parent: "root" },
    ];
    const { container } = await renderDesk(data);
    expect(row(container, "sol").textContent).toContain("2 / 5");
    expect(detail(container, "sol").textContent).toContain("0 delegates + 2 interactive");
  });

  it("flags a stale host in the header and on its delegates", async () => {
    const data = snapshot();
    data.hosts["MK-MacBook-Pro-5"] = { age: 214, state: "stale" };
    const { container } = await renderDesk(data);
    expect(container.querySelector(".dd-status .tag--warn")?.textContent).toBe("MK-MacBook-Pro-5 not reporting");
    const holder = detail(container, "deepseek-qualitycorp").querySelector("li");
    expect(holder?.className).toBe("is-stale");
    expect(holder?.textContent).toContain("host not reporting");
  });

  it("truncates a long title and keeps the full title reachable", async () => {
    const long = "shapey-history-redesign-empty-state-and-a-much-longer-title-than-usual-to-test-truncation";
    const data = snapshot({ waiting: [{ host: "zeppola", title: long }] });
    data.routes[1].live = [{ id: "fm", title: long, host: "zeppola", source: "firstmate:/x" }];
    const { container } = await renderDesk(data);
    const holder = detail(container, "deepseek-john").querySelector(".dd-list .dd-trunc");
    expect(holder?.getAttribute("title")).toBe(long);
    expect(holder?.className).toContain("dd-trunc");
    expect(detail(container, "deepseek-john").textContent).toContain("zeppola · Firstmate");
    expect(container.querySelector(".dd-waits summary")?.textContent).toBe("1 request waiting for a delegate slot");
    expect(container.querySelector(".dd-waits .dd-trunc")?.getAttribute("title")).toBe(long);
  });

  it("treats exactly 10% remaining quota as Room and strictly below 10% as Low quota", async () => {
    const withQuota = (pct: number) => snapshot({
      routes: [
        {
          key: "codex-main", provider: "Codex", model: "gpt-6.3-astra", budget: 2, load: 1, live: [],
          signals: { zeppola: { kind: "quota", state: "room", age: 5, detail: "", windows: [{ name: "weekly", remaining: pct, resets_at: NOW() + 3600 }] } },
        },
      ],
    });
    const atTen = await renderDesk(withQuota(10));
    expect(row(atTen.container, "codex-main").querySelector(".dd-pill")?.textContent).toBe("Room");
    expect(atTen.container.querySelector(".dd-summary .dd-warn")).toBeNull();
    act(() => atTen.root.unmount());

    const belowTen = await renderDesk(withQuota(9));
    expect(row(belowTen.container, "codex-main").querySelector(".dd-pill")?.textContent).toBe("Low quota");
    expect(belowTen.container.querySelector(".dd-summary .dd-warn")?.textContent).toBe("9%");
  });

  it("keeps the ticking last-good-reading age outside the unreachable status live region", async () => {
    vi.useFakeTimers();
    try {
      const { container } = await renderDesk();
      fetchDesk.mockRejectedValueOnce(new Error("desk offline"));
      await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
      const liveRegion = container.querySelector('.dd-note--bad [role="status"]');
      expect(liveRegion?.textContent).toContain("desk offline");
      expect(liveRegion?.textContent).not.toMatch(/Showing the last good reading/);
      expect(container.querySelector(".dd-note--bad")?.textContent).toMatch(/Showing the last good reading/);
    } finally {
      vi.useRealTimers();
    }
  });
});


it("never mounts or polls the desk on Overview", async () => {
  const { container } = render(<OverviewPage sparks={[makeSpark()]} showFleetEnergy={false} showLlmTokenTotals={false} showActivityFeed={false} />);
  await flush();
  expect(container.querySelector(".ov-side")).toBeNull();
  expect(container.textContent).not.toMatch(/delegation desk/i);
  expect(fetchDesk).not.toHaveBeenCalled();
});

describe("modelName", () => {
  it.each([
    ["claude-fable-5-2", "Fable 5.2"],
    ["claude-sonnet-5", "Sonnet 5"],
    ["claude-haiku-5-5-20261001", "Haiku 5.5"],
    ["gpt-6.1-sol", "GPT-6.1 Sol"],
    ["gpt-5.6-luna", "GPT-5.6 Luna"],
    ["gemini-4-hydrogen", "Gemini 4 Hydrogen"],
    ["gemini-3.8-flash-lite", "Gemini 3.8 Flash Lite"],
    ["qualitycorp-oq/DeepSeek-V4.1-Flash", "qualitycorp-oq/DeepSeek-V4.1-Flash"],
  ])("%s → %s", (model, name) => {
    expect(modelName(model)).toBe(name);
  });
});
