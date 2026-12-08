import { homedir } from "node:os";
import { compileSafeRegex } from "./config.js";

export interface RedactOptions {
  projectRoot?: string;
  patterns?: readonly string[];
}

/**
 * Redact secrets matching configured patterns and file paths outside projectRoot.
 */
export function redactText(text: string, options: RedactOptions = {}): string {
  if (!text) return text;
  let result = text;

  const home = homedir().replace(/\\/g, "/");
  const root = options.projectRoot?.replace(/\\/g, "/");

  if (home && (!root || !home.startsWith(root))) {
    const escapedHome = home.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    result = result.replace(new RegExp(escapedHome, "gi"), "~");
  }

  for (const pat of options.patterns ?? []) {
    const re = compileSafeRegex(pat, "g");
    if (!re) continue;
    result = result.replace(re, "[REDACTED]");
  }

  return result;
}
