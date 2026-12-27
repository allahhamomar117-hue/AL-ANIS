import type { AuthUser } from "../lib/api/types";
import { todayLocal } from "../lib/format/date";
import { createInitialDemoData, toDemoUser, type DemoData, type DemoRole } from "./mockData";

interface DemoSnapshot {
  seedDate: string;
  isDemoMode: boolean;
  demoRole: DemoRole;
  data: DemoData | null;
}

const inactive: DemoSnapshot = {
  seedDate: "",
  isDemoMode: false,
  demoRole: "ADMIN",
  data: null,
};
const listeners = new Set<() => void>();

function freshSnapshot(demoRole: DemoRole): DemoSnapshot {
  return {
    seedDate: todayLocal(),
    isDemoMode: true,
    demoRole,
    data: createInitialDemoData(),
  };
}

let snapshot = inactive;

function publish(next: DemoSnapshot): void {
  snapshot = next;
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
  publish(snapshot.isDemoMode ? { ...snapshot, demoRole: role } : freshSnapshot(role));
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
  try {
    localStorage.removeItem("anis.token");
  } catch {
    // Storage may be unavailable.
  }
}

export function initializeDemoFromUrl(): void {
  if (typeof window === "undefined") return;
  const match = window.location.pathname.match(/^\/demo\/(en|ar)(?:\/|$)/);
  if (!match) return;
  const lang = match[1];
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
  activateDemoMode("ADMIN");
}

export { type DemoRole } from "./mockData";
