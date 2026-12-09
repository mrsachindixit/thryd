import { homedir } from "node:os";
import { DEFAULT_CONFIG, compileSafeRegex } from "./config.js";

export interface RedactOptions {
  projectRoot?: string;
  patterns?: readonly string[];
}

function normalizePathPrefix(p: string): string {
  return p.replace(/\\/g, "/").replace(/\/+$/, "");
}

function isInsideProjectRoot(candidate: string, normalizedRoot: string): boolean {
  const norm = normalizePathPrefix(candidate);
  const lowerCand = norm.toLowerCase();
  const lowerRoot = normalizedRoot.toLowerCase();
  return lowerCand === lowerRoot || lowerCand.startsWith(`${lowerRoot}/`);
}

/**
 * Redact secrets matching configured patterns (or strong built-in defaults) and
 * mask file paths outside `projectRoot` (plus home-directory prefixes).
 */
export function redactText(text: string, options: RedactOptions = {}): string {
  if (!text) return text;
  let result = text;

  const home = normalizePathPrefix(homedir());
  const root = options.projectRoot ? normalizePathPrefix(options.projectRoot) : "";

  // 1. Mask external Windows drive paths outside projectRoot
  result = result.replace(/\b([A-Za-z]:[\\/][^\s"'`<>|)\]},;]+)/g, (match) => {
    if (root && isInsideProjectRoot(match, root)) {
      const rel = normalizePathPrefix(match).slice(root.length).replace(/^\/+/, "");
      return rel || ".";
    }
    return "<REDACTED_PATH>";
  });

  // 2. Mask external POSIX absolute filesystem paths outside projectRoot
  result = result.replace(
    /(?<![A-Za-z0-9._:/-])(\/(?:Users|home|etc|var|opt|tmp|root|workspace|mnt|Volumes|private|srv|usr|proc|sys|dev|Applications|data|snap)(?:\/[^\s"'`<>|)\]},;]+)*)/g,
    (match) => {
      if (root && isInsideProjectRoot(match, root)) {
        const rel = normalizePathPrefix(match).slice(root.length).replace(/^\/+/, "");
        return rel || ".";
      }
      return "<REDACTED_PATH>";
    },
  );

  // 3. Replace remaining home-directory prefixes (both slash styles) if home wasn't already masked
  if (home && (!root || !isInsideProjectRoot(home, root))) {
    const escapedPosix = home.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    result = result.replace(new RegExp(escapedPosix, "gi"), "~");
    const winHome = home.replace(/\//g, "\\");
    if (winHome !== home) {
      const escapedWin = winHome.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      result = result.replace(new RegExp(escapedWin, "gi"), "~");
    }
  }

  // 4. Scrub secrets using caller patterns or strong built-in defaults
  const patterns = options.patterns ?? DEFAULT_CONFIG.redact.patterns;
  for (const pat of patterns) {
    const re = compileSafeRegex(pat, "g");
    if (!re) continue;
    result = result.replace(re, "[REDACTED]");
  }

  return result;
}
