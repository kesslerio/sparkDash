import { useEffect, useRef, useState } from "react";
import {
  ApiError,
  fetchDelegationDesk,
  makeDeskOverridePermanent,
  removeDeskOverride,
  setDeskOverride,
} from "../../api/client";
import type { DelegationDeskStatus, DeskOverride, DeskRoute } from "../../api/types";
import { OVERRIDE_HOURS, prIsOpen, rosterBudget, routeName, withOverride } from "./delegationDesk";

export const POLL_MS = 10_000;

export interface WriteState {
  pending?: number;
  error?: string;
  opening?: boolean;
  prError?: string;
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));
const trimStop = (text: string) => text.replace(/[.\s]+$/, "");

export interface EditActions {
  step: (route: DeskRoute, next: number) => void;
  remove: (route: DeskRoute) => void;
  openPr: (route: DeskRoute) => void;
}

export function useDelegationDesk(unitNames: Record<string, string>) {
  const [data, setData] = useState<DelegationDeskStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastGoodMs, setLastGoodMs] = useState<number | null>(null);
  const [io, setIo] = useState<Record<string, WriteState>>({});
  const [announcement, setAnnouncement] = useState("");
  const reload = useRef<() => void>(() => {});
  // A status read that started before the latest acknowledged write is dropped,
  // so a slow poll can't put the pre-write budget back on screen.
  const acknowledgedWrites = useRef(0);
  // Routes with a write waiting on the desk. One write per route at a time, so two answers
  // can never land out of order and leave the screen showing the older one.
  const writing = useRef(new Set<string>());

  useEffect(() => {
    let cancelled = false;
    let started = 0;
    let applied = 0;
    const load = () => {
      const id = ++started;
      const writesBefore = acknowledgedWrites.current;
      const current = () => !cancelled && id > applied && writesBefore === acknowledgedWrites.current;
      return fetchDelegationDesk()
        .then((next) => {
          if (!current()) return;
          applied = id;
          setData(next);
          setError(null);
          setLastGoodMs(Date.now());
        })
        .catch((err) => {
          if (!current()) return;
          applied = id;
          setError(message(err) || "Desk unreachable");
        });
    };
    reload.current = () => { void load(); };
    void load();
    const timer = window.setInterval(load, POLL_MS);
    return () => { cancelled = true; reload.current = () => {}; window.clearInterval(timer); };
  }, []);

  const track = (key: string, state: WriteState | null) =>
    setIo((all) => {
      const next = { ...all };
      if (state) next[key] = state;
      else delete next[key];
      return next;
    });
  const editable = data?.canEdit === true && !error;
  const begin = ({ key, budget }: DeskRoute, state: WriteState) => {
    if (!editable || budget == null || writing.current.has(key)) return false;
    writing.current.add(key);
    track(key, state);
    return true;
  };
  const settle = (key: string, state: WriteState | null) => {
    writing.current.delete(key);
    track(key, state);
  };
  /** True when the write may have reached the desk before its answer was lost. */
  const outcomeUnknown = (err: unknown) => err instanceof ApiError && err.status === 504;

  const refreshAfterWrite = () => {
    acknowledgedWrites.current += 1;
    reload.current();
  };

  /** Shows the desk's acknowledged answer, then re-reads status so every other field catches up. */
  const acknowledge = (route: DeskRoute, override: DeskOverride | null, text: string) => {
    setData((d) => (d ? withOverride(d, route.key, override) : d));
    settle(route.key, null);
    setAnnouncement(text);
    refreshAfterWrite();
  };
  const failWrite = (key: string, state: WriteState, text: string, unknown: boolean) => {
    settle(key, state);
    setAnnouncement(text);
    if (unknown) refreshAfterWrite();
  };
  const refuse = (route: DeskRoute, err: unknown) => {
    const unknown = outcomeUnknown(err);
    const text = unknown
      ? `${trimStop(message(err))}. Showing the desk's current value.`
      : `${trimStop(message(err))}. ${routeName(route, unitNames)} stays at ${route.budget}.`;
    failWrite(route.key, { error: text }, text, unknown);
  };

  const actions: EditActions = {
    step: (route, next) => {
      const name = routeName(route, unitNames);
      const override = data?.overrides?.[route.key];
      const roster = override?.roster ?? rosterBudget(route);
      if (prIsOpen(override) || roster == null || next < 0 || next > 2 * roster) return;
      if (!begin(route, { pending: next })) return;
      setDeskOverride(route.key, next)
        .then((result) => acknowledge(
          route,
          result.override,
          !result.override ? `${name} back to roster budget ${next}`
            : next === 0 ? `${name} paused for ${OVERRIDE_HOURS} hours`
              : `${name} budget ${next} for ${OVERRIDE_HOURS} hours`
        ))
        .catch((err) => refuse(route, err));
    },
    remove: (route) => {
      const name = routeName(route, unitNames);
      const override = data?.overrides?.[route.key];
      // A PR locks budget changes, but explicit removal leaves the PR itself open.
      if (!override || !begin(route, { pending: override.roster })) return;
      removeDeskOverride(route.key)
        .then(() => acknowledge(
          route,
          null,
          prIsOpen(override) ? `${name} override removed; the PR stays open` : `${name} back to roster budget ${override.roster}`
        ))
        .catch((err) => refuse(route, err));
    },
    openPr: (route) => {
      const name = routeName(route, unitNames);
      const current = data?.overrides?.[route.key];
      if (!current || prIsOpen(current) || !begin(route, { opening: true })) return;
      makeDeskOverridePermanent(route.key)
        .then((result) => {
          const override = { ...result.override, pr: result.override.pr ?? { ...result.pr, state: "open" } };
          acknowledge(route, override, `PR #${override.pr.number} opened for ${name}; the override holds until it merges`);
        })
        .catch((err) => {
          const unknown = outcomeUnknown(err);
          const prError = unknown
            ? `Couldn't confirm the PR: ${trimStop(message(err))}. Showing the desk's current state.`
            : `Couldn't open the PR: ${trimStop(message(err))}. The override still expires on time.`;
          failWrite(route.key, { prError }, prError, unknown);
        });
    },
  };

  return { data, error, lastGoodMs, io, actions, announcement, editable };
}
