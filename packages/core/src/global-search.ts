import { closeSync, existsSync, openSync, readSync, statSync } from "node:fs";
import { compileSafeRegex } from "./config.js";
import { redactText } from "./redact.js";
import type { BackendName } from "./types.js";

export interface GlobalSearchSource {
  sessionID: string;
  title: string;
  backend: BackendName;
  path: string;
  updatedAt: number;
}

export interface GlobalSearchHit {
  sessionID: string;
  sessionTitle: string;
  backend: BackendName;
  path: string;
  updatedAt: number;
  lineNumber: number;
  snippet: string;
}

export interface GlobalSearchOptions {
  maxHits?: number;
  maxHitsPerSession?: number;
  maxBytesPerFile?: number;
  /** Redact secrets in displayed snippets using config.redact.patterns. */
  redactPatterns?: readonly string[];
}

function extractReadableLine(rawLine: string): string {
  const trimmed = rawLine.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("{")) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      const parts: string[] = [];
      const visit = (val: unknown, depth: number): void => {
        if (depth > 4 || parts.length > 12) return;
        if (typeof val === "string") {
          const clean = val.replace(/\s+/g, " ").trim();
          if (
            clean.length >= 3 &&
            !clean.startsWith("toolu_") &&
            !/^[0-9a-f-]{32,}$/i.test(clean)
          ) {
            parts.push(clean);
          }
        } else if (Array.isArray(val)) {
          for (const item of val) visit(item, depth + 1);
        } else if (val && typeof val === "object") {
          for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
            if (
              k === "uuid" ||
              k === "parentUuid" ||
              k === "sessionId" ||
              k === "timestamp" ||
              k === "id" ||
              k === "tool_use_id" ||
              k === "signature"
            ) {
              continue;
            }
            visit(v, depth + 1);
          }
        }
      };
      visit(obj, 0);
      if (parts.length > 0) return parts.join(" · ");
    } catch {
      // fall back to raw text
    }
  }
  return trimmed.replace(/\s+/g, " ");
}

function makeSnippet(text: string, matchIndex: number, matchLen: number, maxLen = 110): string {
  const half = Math.floor((maxLen - Math.min(matchLen, 30)) / 2);
  const start = Math.max(0, matchIndex - half);
  const end = Math.min(text.length, start + maxLen);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < text.length ? "…" : "";
  return `${prefix}${text.slice(start, end)}${suffix}`;
}

/**
 * Search across all local CLI session transcripts read-only (zero LLM calls).
 * Uses ReDoS-guarded regex compilation with plain-substring fallback, JSON-escaped Windows
 * path matching, snippet secret redaction, accurate line-number offsets, and strict byte/hit caps.
 */
export function searchSessionFiles(
  sources: readonly GlobalSearchSource[],
  query: string,
  options: GlobalSearchOptions = {},
): GlobalSearchHit[] {
  const q = query.trim();
  if (!q) return [];
  const maxHits = options.maxHits ?? 80;
  const maxHitsPerSession = options.maxHitsPerSession ?? 5;
  const maxBytesPerFile = options.maxBytesPerFile ?? 2 * 1024 * 1024;
  const MAX_LINE_SCAN_CHARS = 16_384;

  const regex = compileSafeRegex(q, "i");
  const lowerQ = q.toLowerCase();
  const escapedLowerQ = lowerQ.replace(/\\/g, "\\\\");
  const sorted = [...sources].sort((a, b) => b.updatedAt - a.updatedAt);
  const hits: GlobalSearchHit[] = [];

  for (const src of sorted) {
    if (hits.length >= maxHits) break;
    if (!src.path || !existsSync(src.path)) continue;

    let raw = "";
    let lineOffset = 0;
    try {
      const st = statSync(src.path);
      if (!st.isFile() || st.size === 0) continue;
      const toRead = Math.min(st.size, maxBytesPerFile);
      const startOffset = Math.max(0, st.size - toRead);
      const fd = openSync(src.path, "r");
      try {
        if (startOffset > 0) {
          // Count newlines in skipped prefix in 64 KB chunks so reported line numbers stay accurate
          const chunkBuf = Buffer.allocUnsafe(65_536);
          let pos = 0;
          while (pos < startOffset) {
            const n = readSync(fd, chunkBuf, 0, Math.min(chunkBuf.length, startOffset - pos), pos);
            if (n <= 0) break;
            for (let k = 0; k < n; k++) {
              if (chunkBuf[k] === 0x0a) lineOffset++;
            }
            pos += n;
          }
        }
        const buf = Buffer.allocUnsafe(toRead);
        const bytesRead = readSync(fd, buf, 0, toRead, startOffset);
        raw = buf.subarray(0, bytesRead).toString("utf8");
      } finally {
        closeSync(fd);
      }
    } catch {
      continue;
    }

    const lines = raw.split(/\r?\n/);
    let sessionHits = 0;
    for (let i = 0; i < lines.length; i++) {
      if (hits.length >= maxHits || sessionHits >= maxHitsPerSession) break;
      const rawLine = lines[i]!;
      const line =
        rawLine.length > MAX_LINE_SCAN_CHARS ? rawLine.slice(0, MAX_LINE_SCAN_CHARS) : rawLine;
      // Fast pre-check before JSON extraction (handles JSON-escaped Windows backslashes too!)
      const lowerLine = line.toLowerCase();
      if (
        !lowerLine.includes(lowerQ) &&
        !(escapedLowerQ !== lowerQ && lowerLine.includes(escapedLowerQ))
      ) {
        if (regex) {
          regex.lastIndex = 0;
          if (!regex.test(line)) continue;
        } else {
          continue;
        }
      }

      const readableRaw = extractReadableLine(line);
      if (!readableRaw) continue;
      const readable =
        readableRaw.length > MAX_LINE_SCAN_CHARS
          ? readableRaw.slice(0, MAX_LINE_SCAN_CHARS)
          : readableRaw;

      let matchIndex = -1;
      let matchLen = q.length;
      if (regex) {
        regex.lastIndex = 0;
        const m = regex.exec(readable);
        if (m) {
          matchIndex = m.index;
          matchLen = m[0]?.length ?? q.length;
        }
      }
      if (matchIndex === -1) {
        matchIndex = readable.toLowerCase().indexOf(lowerQ);
        if (matchIndex === -1) continue;
        matchLen = q.length;
      }

      const rawSnippet = makeSnippet(readable, matchIndex, matchLen);
      const safeSnippet = redactText(rawSnippet, { patterns: options.redactPatterns });

      hits.push({
        sessionID: src.sessionID,
        sessionTitle: src.title || src.sessionID,
        backend: src.backend,
        path: src.path,
        updatedAt: src.updatedAt,
        lineNumber: lineOffset + i + 1,
        snippet: safeSnippet,
      });
      sessionHits++;
    }
  }

  return hits;
}
