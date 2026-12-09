import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { BackendName } from "./types.js";

export interface MarkTarget {
  turnIndex: number;
  turnID: string;
  stepID?: string;
}

export interface ThrydState {
  lastBackend?: BackendName;
  promptHistory: string[];
  marksBySession: Record<string, Record<string, MarkTarget>>;
  annotationsBySession: Record<string, Record<string, string>>;
}

export function getDefaultStatePath(): string {
  const xdgState = process.env.XDG_STATE_HOME;
  if (xdgState) return join(xdgState, "thryd", "state.json");
  if (process.platform === "win32" && process.env.LOCALAPPDATA) {
    return join(process.env.LOCALAPPDATA, "thryd", "state.json");
  }
  return join(homedir(), ".local", "state", "thryd", "state.json");
}

export function loadState(statePath = getDefaultStatePath()): ThrydState {
  if (!existsSync(statePath)) {
    return { promptHistory: [], marksBySession: {}, annotationsBySession: {} };
  }
  try {
    const raw = JSON.parse(readFileSync(statePath, "utf8")) as Partial<ThrydState>;
    return {
      lastBackend: raw.lastBackend,
      promptHistory: Array.isArray(raw.promptHistory)
        ? raw.promptHistory.filter((x): x is string => typeof x === "string")
        : [],
      marksBySession:
        raw.marksBySession && typeof raw.marksBySession === "object" ? raw.marksBySession : {},
      annotationsBySession:
        raw.annotationsBySession && typeof raw.annotationsBySession === "object"
          ? raw.annotationsBySession
          : {},
    };
  } catch {
    return { promptHistory: [], marksBySession: {}, annotationsBySession: {} };
  }
}

export function saveState(state: ThrydState, statePath = getDefaultStatePath()): void {
  try {
    const dir = dirname(statePath);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmpPath = `${statePath}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmpPath, JSON.stringify(state, null, 2), { encoding: "utf8", mode: 0o600 });
    renameSync(tmpPath, statePath);
  } catch {
    // Non-fatal if state dir is read-only or restricted
  }
}
