import { act } from "react";
import { beforeEach, vi } from "vitest";
import { DelegationDeskPage } from "./DelegationDeskPage";
import { flush, render } from "../../testing/render";
import type {
  DelegationDeskStatus,
  DeskModelActivity,
  DeskModelUse,
  DeskOverride,
  DeskRoute,
} from "../../api/types";

import * as client from "../../api/client";

const fetchDesk = vi.fn<typeof client.fetchDelegationDesk>();
const putOverride = vi.fn<typeof client.setDeskOverride>();
const deleteOverride = vi.fn<typeof client.removeDeskOverride>();
const openPr = vi.fn<typeof client.makeDeskOverridePermanent>();

const NOW = () => Math.floor(Date.now() / 1000);
const UNITS = { qualitycorp: "QualityCorp", john: "John", mama: "mama" };
const LOCAL_NAMES: Record<string, string> = {
  qualitycorp: "DeepSeek V4.1, QualityCorp",
  john: "DeepSeek V4.1, John",
  mama: "Qwen 3.8 27B, mama",
};

function local(key: string, unit: string, extra: Partial<DeskRoute> = {}, signal: Partial<NonNullable<DeskRoute["signal"]>> = {}): DeskRoute {
  return {
    key, name: LOCAL_NAMES[unit], provider: "Pi", model: `${unit}-oq/DeepSeek-V4.1-Flash`, budget: 2, roster_budget: 2, load: 0, live: [],
    signal: { kind: "saturation", unit, age: 8.7, state: "room", detail: "waiting 0, KV cache 0.355732", running: 1, waiting: 0, kv_cache: 0.355732, ...signal },
    signals: null,
    ...extra,
  };
}

function quotaSignal(remaining: number, state = "room") {
  return {
    kind: "quota" as const, source: "agy", age: 136, state, detail: "",
    windows: [{ name: "weekly", remaining, resets_at: NOW() + 3 * 86_400 }, { name: "5h", remaining: 71, resets_at: NOW() + 3_600 }],
  };
}

function snapshot(overrides: Partial<DelegationDeskStatus> = {}): DelegationDeskStatus {
  return {
    version: "v1",
    canEdit: true,
    routes: [
      local("deepseek-qualitycorp", "qualitycorp", {
        load: 2,
        live: [
          { id: "a", title: "[c4 mechanical-ui] QC: finish walkthrough fixes", host: "MK-MacBook-Pro-5", source: "t3:~/.t3" },
          { id: "b", title: "[c5 test] QC: skill wrapper tests", host: "MK-MacBook-Pro-5", source: "t3:~/.t3" },
        ],
      }, { detail: "waiting 0, KV cache n/a", running: 0, kv_cache: null }),
      local("deepseek-john", "john", { budget: 6, roster_budget: 6, load: 3 }),
      local("qwen-mama", "mama", { budget: 1, roster_budget: 1, load: 1 }, { detail: "waiting 0, KV cache n/a", running: 0, kv_cache: null }),
      {
        key: "gemini-flash", name: "Gemini 3.8 Flash", provider: "Antigravity", model: "gemini-3.8-flash", budget: null, roster_budget: null, load: 0, live: [],
        signal: null,
        signals: { "MK-MacBook-Pro-5": quotaSignal(15), zeppola: quotaSignal(15), theshop: quotaSignal(15) },
      },
      {
        key: "sol", name: "GPT-6.1 Sol", provider: "Codex", model: "gpt-6.1-sol", budget: 4, roster_budget: 4, load: 3, live: [],
        signal: null,
        signals: { zeppola: { kind: "quota", source: "codex", age: 143, state: "room", windows: [{ name: "weekly", remaining: 87, resets_at: NOW() + 5 * 86_400 }] } },
      },
      {
        key: "opus", name: "Opus 5.5", provider: "Claude", model: "claude-opus-5-5", budget: null, roster_budget: null, load: 0, live: [],
        signal: {
          kind: "quota", source: "hub", age: 28.7, state: "room", detail: "2 of 2 hub accounts have room",
          accounts: [
            { account: "account 1", usable: true, reason: null, windows: [{ name: "5h", remaining: 38, resets_at: NOW() + 1_800 }, { name: "weekly", remaining: 53, resets_at: NOW() + 4 * 86_400 }] },
            { account: "account 2", usable: true, reason: null, windows: [{ name: "5h", remaining: 88, resets_at: NOW() + 7_200 }, { name: "weekly", remaining: 25, resets_at: NOW() + 3 * 86_400 }] },
          ],
        },
        signals: null,
      },
    ],
    hosts: {
      "MK-MacBook-Pro-5": { age: 10, state: "fresh" },
      zeppola: { age: 27, state: "fresh" },
      theshop: { age: 7, state: "fresh" },
    },
    claims: [],
    waiting: [],
    overrides: {},
    ...overrides,
  };
}

function use(provider: string, running: number, requests: number, lastSeen: number | null, peak: number | null, sources: string[]): DeskModelUse {
  return { provider, running, peak_5m: peak, requests_24h: requests, last_seen: lastSeen, sources };
}

function activity(models: Record<string, DeskModelUse>): DeskModelActivity {
  return {
    state: "ok",
    models,
    sources: {
      hub: { state: "ok", detail: "Claude requests the hub served", age: 12 },
      "host:MK-MacBook-Pro-5": { state: "ok", detail: "Codex and Antigravity sessions", age: 8 },
      "host:zeppola": { state: "ok", detail: "Codex and Antigravity sessions", age: 9 },
    },
  };
}

function override(extra: Partial<DeskOverride> = {}): DeskOverride {
  return { budget: 3, roster: 2, expires_at: NOW() + 4 * 3_600 - 30, pr: null, set_at: NOW(), ...extra };
}

export function row(container: HTMLElement, key: string) {
  const route = container.querySelector<HTMLElement>(`[data-row="${key}"]`);
  if (!route) throw new Error(`Missing route ${key}`);
  return route;
}

export function detail(container: HTMLElement, key: string) {
  const toggle = row(container, key).querySelector("button")!;
  if (toggle.getAttribute("aria-expanded") !== "true") click(toggle);
  return container.querySelector<HTMLElement>(".dd-detail")!;
}

function button(root: ParentNode, label: string | RegExp): HTMLButtonElement {
  const match = [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => {
    const text = b.getAttribute("aria-label") ?? b.textContent ?? "";
    return typeof label === "string" ? text === label : label.test(text);
  });
  if (!match) throw new Error(`no button ${label}`);
  return match;
}

function click(el: HTMLElement) {
  act(() => {
    el.focus();
    el.click();
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: Error) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

async function renderDesk(data: DelegationDeskStatus = snapshot()) {
  fetchDesk.mockResolvedValue(data);
  const view = render(<DelegationDeskPage unitNames={UNITS} />);
  await flush();
  return view;
}

beforeEach(() => {
  vi.spyOn(client, "fetchDelegationDesk").mockImplementation(fetchDesk.mockReset());
  vi.spyOn(client, "setDeskOverride").mockImplementation(putOverride.mockReset());
  vi.spyOn(client, "removeDeskOverride").mockImplementation(deleteOverride.mockReset());
  vi.spyOn(client, "makeDeskOverridePermanent").mockImplementation(openPr.mockReset());
});

export {
  fetchDesk, putOverride, deleteOverride, openPr, NOW, UNITS, local, quotaSignal, snapshot,
  use, activity, override, button, click, deferred, renderDesk,
};
