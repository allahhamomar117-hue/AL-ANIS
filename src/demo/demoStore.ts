import type { AuthUser } from "../lib/api/types";
import { todayLocal } from "../lib/format/date";
import { createInitialDemoData, toDemoUser, type DemoData, type DemoRole } from "./mockData";

const STORAGE_KEY = "anis.demo";
const DATA_VERSION = 7;

interface DemoSnapshot {
  dataVersion: number;
  seedDate: string;
  isDemoMode: boolean;
  demoRole: DemoRole;
  data: DemoData | null;
}

const inactive: DemoSnapshot = {
  dataVersion: DATA_VERSION,
  seedDate: "",
  isDemoMode: false,
  demoRole: "ADMIN",
  data: null,
};
const listeners = new Set<() => void>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isDemoData(value: unknown): value is DemoData {
  if (!isRecord(value)) return false;
  return (
    [
      "students",
      "halaqat",
      "attendanceSessions",
      "pointTransactions",
      "assignments",
      "recitations",
      "awqaf",
      "staff",
      "tribes",
      "badges",
      "tribeBadges",
      "tribeStudents",
      "tribeLogs",
      "fajrAttendance",
    ].every((key) => Array.isArray(value[key])) &&
    isRecord(value.tribeFlagSettings) &&
    isRecord(value.mosque) &&
    isRecord(value.mosqueSettings) &&
    Number.isInteger(value.lastPointId)
  );
}

function freshSnapshot(demoRole: DemoRole): DemoSnapshot {
  return {
    dataVersion: DATA_VERSION,
    seedDate: todayLocal(),
    isDemoMode: true,
    demoRole,
    data: createInitialDemoData(),
  };
}

function readStoredSnapshot(): DemoSnapshot {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    if (!isRecord(stored) || stored.isDemoMode !== true) return inactive;
    const role = stored.demoRole;
    const demoRole = role === "TEACHER" || role === "SUPERVISOR" ? role : "ADMIN";
    // A returning visitor should see today's activities, including after an upgrade.
    if (stored.dataVersion !== DATA_VERSION || stored.seedDate !== todayLocal() || !isDemoData(stored.data)) {
      return freshSnapshot(demoRole);
    }
    return { dataVersion: DATA_VERSION, seedDate: stored.seedDate, isDemoMode: true, demoRole, data: stored.data };
  } catch {
    return inactive;
  }
}

let snapshot = readStoredSnapshot();

function publish(next: DemoSnapshot): void {
  snapshot = next;
  try {
    if (snapshot.isDemoMode) localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Private browsing or a full storage quota: keep the current session usable.
  }
  listeners.forEach((listener) => listener());
}

export function getDemoSnapshot(): DemoSnapshot {
  return snapshot;
}

export function getDemoData(): DemoData {
  if (!snapshot.data) throw new Error("Demo mode is not active.");
  return snapshot.data;
}

export function subscribeDemoStore(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function isDemoMode(): boolean {
  return snapshot.isDemoMode;
}

export function getDemoUser(): AuthUser | null {
  return snapshot.data ? toDemoUser(snapshot.demoRole, snapshot.data) : null;
}

export function activateDemoMode(role: DemoRole = "ADMIN"): void {
  publish(snapshot.data && snapshot.seedDate === todayLocal() ? { ...snapshot, demoRole: role } : freshSnapshot(role));
}

export function setDemoRole(role: DemoRole): void {
  if (snapshot.isDemoMode) publish({ ...snapshot, demoRole: role });
}

export function updateDemoData<T>(update: (data: DemoData) => T): T {
  const data = structuredClone(getDemoData());
  const result = update(data);
  publish({ ...snapshot, data });
  return result;
}

export function resetDemoData(): void {
  if (snapshot.isDemoMode) publish(freshSnapshot(snapshot.demoRole));
}

export function exitDemoMode(): void {
  if (snapshot.isDemoMode) {
    publish(inactive);
    return;
  }
  // Regular logout also clears the legacy session keys.
  try {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem("anis.token");
  } catch {
    // Storage may be unavailable.
  }
}

export function initializeDemoFromUrl(): void {
  if (typeof window === "undefined") return;
  // Keep a separately opened student board in sync with the staff tab.
  window.addEventListener("storage", (event) => {
    if (event.key !== STORAGE_KEY || !event.newValue || !snapshot.isDemoMode) return;
    const next = readStoredSnapshot();
    if (!next.data) return;
    snapshot = { ...next, demoRole: snapshot.demoRole };
    listeners.forEach((listener) => listener());
  });
  const url = new URL(window.location.href);
  if (url.searchParams.get("demo") !== "true") return;
  activateDemoMode("ADMIN");
  url.searchParams.delete("demo");
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
}

export { type DemoRole } from "./mockData";
