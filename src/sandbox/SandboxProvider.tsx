"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { baselineOverlay, computeSandbox, prepareSandbox } from "./compute";
import { defaultForecast, type CapitalPlan, type ForecastPlan } from "@/lib/planning";
import { activeKey, isDemoYear, isPresetId, parseOverlay, storageKey, yearKey } from "./overlay";
import { presetForYear } from "./years";
import { SOLVED_OVERLAYS } from "./presets";
import { defaultYear, demoYears, presetIds, type DemoYear, type PresetId, type SandboxOverlayState as Overlay } from "./types";

type State = {
  id: PresetId;
  years: Partial<Record<PresetId, DemoYear>>;
  overlays: Record<string, Overlay | undefined>;
  ready: boolean;
  resetVersion: number;
  write?: string;
};
const clean = baselineOverlay();
const slots = presetIds.flatMap(id => demoYears.map(year => ({ id, year, key: storageKey(id, year) })));

function currentKey(state: State) {
  return storageKey(state.id, state.years[state.id]);
}

function readOverlay({ id, year, key }: typeof slots[number]) {
  const raw = localStorage.getItem(key);
  if (raw === null) return undefined;
  try { return parseOverlay(id, JSON.parse(raw), year); }
  catch { return null; }
}

function useController(isDemo: boolean) {
  const [state, setState] = useState<State>({ id: "sample-ev", years: {}, overlays: {}, ready: false, resetVersion: 0 });
  const [storageError, setStorageError] = useState(false);

  useEffect(() => {
    if (!isDemo) return;
    const overlays: State["overlays"] = {};
    const years: State["years"] = {};
    let active: string | null = null;
    try {
      active = localStorage.getItem(activeKey);
      for (const id of presetIds) {
        const year = localStorage.getItem(yearKey(id));
        if (isDemoYear(year)) years[id] = year;
      }
      for (const slot of slots) {
        const saved = readOverlay(slot);
        if (saved) overlays[slot.key] = saved;
      }
    } catch { queueMicrotask(() => setStorageError(true)); }
    let mounted = true;
    queueMicrotask(() => {
      if (mounted) setState({ id: isPresetId(active) ? active : "sample-ev", years, overlays, ready: true, resetVersion: 0 });
    });

    function sync(event: StorageEvent) {
      // Tabs can compare different years. Only synchronize matching simulation data.
      for (const slot of slots) {
        const { key } = slot;
        if (event.key !== key && event.key !== null) continue;
        let next: Overlay | undefined | null;
        try {
          if (event.storageArea !== localStorage) return;
          next = readOverlay(slot);
        } catch { continue; }
        if (next === null) continue;
        setState(s => ({
          ...s, write: s.write === key ? undefined : s.write,
          resetVersion: key === currentKey(s) && !next ? s.resetVersion + 1 : s.resetVersion,
          overlays: { ...s.overlays, [key]: next },
        }));
      }
    }
    window.addEventListener("storage", sync);
    return () => { mounted = false; window.removeEventListener("storage", sync); };
  }, [isDemo]);

  useEffect(() => {
    if (!isDemo || !state.ready || !state.write) return;
    const key = state.write;
    try {
      const value = state.overlays[key];
      if (value) localStorage.setItem(key, JSON.stringify(value));
      else localStorage.removeItem(key);
    } catch { queueMicrotask(() => setStorageError(true)); }
  }, [isDemo, state]);

  const activePresetId = state.id;
  const year = state.years[activePresetId] ?? defaultYear;
  const preset = presetForYear(activePresetId, year);
  const overlay = state.overlays[currentKey(state)] ?? clean;
  const prepared = useMemo(() => prepareSandbox(preset, overlay.projectDecisions), [preset, overlay.projectDecisions]);
  const computed = useMemo(() => computeSandbox(preset, overlay, prepared), [preset, overlay, prepared]);
  const { workspace, isSolved } = computed;

  function change(edit: (previous: Overlay) => Overlay | undefined, reset = false) {
    if (!isDemo) return;
    setState(s => {
      const key = currentKey(s);
      return {
        ...s, write: key, resetVersion: reset ? s.resetVersion + 1 : s.resetVersion,
        overlays: { ...s.overlays, [key]: edit(s.overlays[key] ?? clean) },
      };
    });
  }

  function switchYear(next: string) {
    if (!isDemo || !isDemoYear(next) || next === year) return;
    try { localStorage.setItem(yearKey(activePresetId), next); } catch { setStorageError(true); }
    setState(s => ({
      ...s, write: undefined, years: { ...s.years, [s.id]: next }, resetVersion: s.resetVersion + 1,
    }));
  }

  function switchPreset(id: PresetId) {
    if (!isDemo || !isPresetId(id)) return;
    try { localStorage.setItem(activeKey, id); } catch { setStorageError(true); }
    setState(s => ({ ...s, id, write: undefined, resetVersion: s.resetVersion + 1 }));
  }

  function updateSurvivalControls(partial: Partial<Overlay["survivalControls"]>) {
    change(s => ({ ...s, survivalControls: { ...s.survivalControls, ...partial } }));
  }

  function setProjectDecision(id: string, decision: Overlay["projectDecisions"][string]) {
    if (!preset.projects.some(row => row.id === id)) return;
    change(s => {
      const projectDecisions = { ...s.projectDecisions, [id]: decision };
      const hasExit = preset.projects.some(p => (projectDecisions[p.id] ?? p.decision) === "exit");
      return { ...s, projectDecisions, debtControls: hasExit ? s.debtControls : { ...s.debtControls, applyFreedCash: false } };
    });
  }

  function updateDebtControls(partial: Partial<Overlay["debtControls"]>) {
    change(s => ({ ...s, debtControls: { ...s.debtControls, ...partial } }));
  }

  function updateCapitalPlan(capitalPlan: CapitalPlan) {
    change(s => ({ ...s, capitalPlan }));
  }

  function updateForecast(partial: Partial<ForecastPlan>) {
    change(s => ({ ...s, forecast: { ...defaultForecast, ...s.forecast, ...partial } }));
  }

  function saveSandboxScenario(name: string) {
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 80 || overlay.savedScenarios.length >= 100) return false;
    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    change(s => ({ ...s, savedScenarios: [{ id, name: trimmed, createdAt, controls: s.debtControls }, ...s.savedScenarios] }));
    return true;
  }

  function applySolvedTurnaround() {
    change(s => ({
      ...SOLVED_OVERLAYS[activePresetId], capitalPlan: s.capitalPlan,
      // The solved plan is measured on the confirmed schedule. Keep only the chosen horizon.
      forecast: s.forecast && { ...defaultForecast, horizon: s.forecast.horizon }, savedScenarios: s.savedScenarios, missionDismissed: s.missionDismissed,
    }), true);
  }

  function resetSandbox() { change(() => undefined, true); }
  function dismissMission() { change(s => ({ ...s, missionDismissed: true })); }

  return {
    isDemo, activePresetId, switchPreset, year, years: state.years, switchYear, preset, workspace, computed, overlay, isSolved, resetVersion: state.resetVersion,
    overlays: state.overlays, storageError, updateSurvivalControls, setProjectDecision, updateDebtControls,
    updateCapitalPlan, updateForecast, saveSandboxScenario, applySolvedTurnaround, resetSandbox, dismissMission,
  };
}

const Context = createContext<ReturnType<typeof useController> | null>(null);

export function SandboxProvider({ isDemo, children }: { isDemo: boolean; children: ReactNode }) {
  const value = useController(isDemo);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useSandbox() {
  const sandbox = useContext(Context);
  if (!sandbox) throw new Error("SandboxProvider missing from application layout");
  return sandbox;
}

export type { SandboxOverlayState, ComputedSandboxState, CompanyWorkspaceDTO, SavedScenarioDTO, PresetId } from "./types";
