#!/usr/bin/env node
/**
 * Renders true-to-life, full-color SVG terminal screenshots directly from
 * ThrydApp's real ScreenBuffer (Catppuccin Mocha TrueColor RGB cells) across
 * all four supported coding CLIs: Claude Code, Pi, OpenCode, and agy.
 *
 * Usage:
 *   pnpm run screenshots
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseAgyJsonl } from "../packages/adapter-agy/dist/index.js";
import { parseClaudeJsonl } from "../packages/adapter-claude/dist/index.js";
import { parseOpenCodeJsonl } from "../packages/adapter-opencode/dist/index.js";
import { parsePiJsonl } from "../packages/adapter-pi/dist/index.js";
import { DEFAULT_CONFIG, groupEvents } from "../packages/core/dist/index.js";
import { ThrydApp, parseKeyEvents } from "../packages/tui/dist/index.js";

function sendKeys(app, seq) {
  for (const ev of parseKeyEvents(seq)) {
    app.handleKey(ev);
  }
}

// Force full 24-bit TrueColor rendering (Catppuccin Mocha) regardless of non-TTY shell env
process.env.COLORTERM = "truecolor";
process.env.NO_COLOR = "";

const ROOT = process.cwd();
const OUT_DIR = join(ROOT, "docs", "assets");
mkdirSync(OUT_DIR, { recursive: true });

const BASE_BG = "#1e1e2e";
const CHROME_BG = "#181825";
const BORDER_COLOR = "#313244";
const BASE_FG = "#cdd6f4";

function escapeXml(str) {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function parseStyleKey(styleKey) {
  let fg = BASE_FG;
  let bg = null;
  let bold = false;
  let dim = false;
  let inverse = false;

  if (!styleKey) return { fg, bg, bold, dim };

  if (styleKey.includes("\x1b[1m")) bold = true;
  if (styleKey.includes("\x1b[2m")) dim = true;
  if (styleKey.includes("\x1b[7m")) inverse = true;

  const fgMatch = styleKey.match(/\[38;2;(\d+);(\d+);(\d+)m/);
  if (fgMatch) {
    fg = `rgb(${fgMatch[1]},${fgMatch[2]},${fgMatch[3]})`;
  }
  const bgMatch = styleKey.match(/\[48;2;(\d+);(\d+);(\d+)m/);
  if (bgMatch) {
    bg = `rgb(${bgMatch[1]},${bgMatch[2]},${bgMatch[3]})`;
  }

  if (inverse) {
    const tmp = fg;
    fg = bg ?? BASE_BG;
    bg = tmp;
  }

  return { fg, bg, bold, dim };
}

function renderBufferGroup(buf, opts) {
  const {
    offsetX = 0,
    offsetY = 0,
    title = "thryd",
    badgeText = "",
    badgeColor = "#89b4fa",
    fontSize = 13,
    charW = 7.8,
    lineH = 19,
    padX = 16,
    padY = 12,
    chromeH = 34,
  } = opts;

  const innerW = Math.ceil(buf.width * charW) + padX * 2;
  const innerH = buf.height * lineH + padY * 2;
  const totalW = innerW;
  const totalH = chromeH + innerH;

  const parts = [];
  parts.push(`<g transform="translate(${offsetX},${offsetY})">`);
  // Window container
  parts.push(
    `<rect x="0" y="0" width="${totalW}" height="${totalH}" rx="12" fill="${BASE_BG}" stroke="${BORDER_COLOR}" stroke-width="1.5"/>`,
  );
  // Title bar chrome
  parts.push(
    `<path d="M12,0 H${totalW - 12} Q${totalW},0 ${totalW},12 V${chromeH} H0 V12 Q0,0 12,0 Z" fill="${CHROME_BG}"/>`,
  );
  parts.push(
    `<line x1="0" y1="${chromeH}" x2="${totalW}" y2="${chromeH}" stroke="${BORDER_COLOR}" stroke-width="1"/>`,
  );
  // Traffic lights
  parts.push(`<circle cx="18" cy="${chromeH / 2}" r="5.5" fill="#f38ba8"/>`);
  parts.push(`<circle cx="36" cy="${chromeH / 2}" r="5.5" fill="#f9e2af"/>`);
  parts.push(`<circle cx="54" cy="${chromeH / 2}" r="5.5" fill="#a6e3a1"/>`);
  // Centered title
  parts.push(
    `<text x="${totalW / 2}" y="${chromeH / 2 + 4}" text-anchor="middle" fill="#a6adc8" font-family="JetBrains Mono, Cascadia Code, Fira Code, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" font-size="12" font-weight="600">${escapeXml(title)}</text>`,
  );
  // Optional backend pill on top right
  if (badgeText) {
    const pillW = Math.max(66, badgeText.length * 7.5 + 18);
    const pillX = totalW - pillW - 12;
    parts.push(
      `<rect x="${pillX}" y="${chromeH / 2 - 10}" width="${pillW}" height="20" rx="10" fill="#313244" stroke="${badgeColor}" stroke-width="1"/>`,
    );
    parts.push(
      `<text x="${pillX + pillW / 2}" y="${chromeH / 2 + 4}" text-anchor="middle" fill="${badgeColor}" font-family="JetBrains Mono, Cascadia Code, Fira Code, ui-monospace, monospace" font-size="11" font-weight="700">${escapeXml(badgeText)}</text>`,
    );
  }

  // Render cells row by row, coalescing runs with identical styleKey
  const bgRects = [];
  const textRuns = [];
  for (let y = 0; y < buf.height; y++) {
    let x = 0;
    while (x < buf.width) {
      const cell = buf.getCell(x, y);
      const styleKey = cell?.styleKey ?? "";
      let runText = cell?.ch ?? " ";
      const startX = x;
      x++;
      while (x < buf.width && (buf.getCell(x, y)?.styleKey ?? "") === styleKey) {
        runText += buf.getCell(x, y)?.ch ?? " ";
        x++;
      }

      const style = parseStyleKey(styleKey);
      const rx = (padX + startX * charW).toFixed(1);
      const ry = chromeH + padY + y * lineH;

      if (style.bg) {
        const rw = ((x - startX) * charW + 0.6).toFixed(1);
        bgRects.push(
          `<rect x="${rx}" y="${ry}" width="${rw}" height="${lineH}" fill="${style.bg}"/>`,
        );
      }

      if (runText.trim().length > 0) {
        const attrs = [`x="${rx}"`, `y="${ry + fontSize + 1}"`, `fill="${style.fg}"`];
        if (style.bold) attrs.push('font-weight="700"');
        if (style.dim) attrs.push('opacity="0.72"');
        textRuns.push(`<text ${attrs.join(" ")} xml:space="preserve">${escapeXml(runText)}</text>`);
      }
    }
  }

  parts.push(...bgRects);
  parts.push(
    `<g font-family="JetBrains Mono, Cascadia Code, Fira Code, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" font-size="${fontSize}">`,
  );
  parts.push(...textRuns);
  parts.push("</g>");
  parts.push("</g>");

  return { svg: parts.join("\n"), width: totalW, height: totalH };
}

function wrapSingleSvg(rendered, pad = 12) {
  const w = rendered.width + pad * 2;
  const h = rendered.height + pad * 2;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img">`,
    `<g transform="translate(${pad},${pad})">`,
    rendered.svg,
    "</g>",
    "</svg>",
    "",
  ].join("\n");
}

const FIXED_NOW = Date.parse("2026-12-07T10:02:30Z");

// 1. Hero screenshot — Real Claude multi-turn transcript (Turn 1 collapsed + pinned, Turn 2 expanded!)
{
  const raw = readFileSync(join(ROOT, "fixtures", "real-claude-session.jsonl"), "utf8");
  const session = groupEvents(parseClaudeJsonl(raw), { backend: "claude" });
  const app = new ThrydApp({
    initialSession: session,
    config: structuredClone(DEFAULT_CONFIG),
    readOnly: false,
    backend: {
      sendPrompt: () => undefined,
      interrupt: () => undefined,
      close: () => undefined,
    },
    gitInfo: { isRepo: true, branch: "main", dirty: true },
    availableSessions: [
      {
        sessionID: "s1",
        title: "Fix auth race",
        cwd: "/repo",
        backend: "claude",
        updatedAt: FIXED_NOW,
      },
      {
        sessionID: "s2",
        title: "Add rate limiter",
        cwd: "/repo",
        backend: "claude",
        updatedAt: FIXED_NOW - 60000,
      },
      {
        sessionID: "s3",
        title: "Migrate SQLite",
        cwd: "/repo",
        backend: "claude",
        updatedAt: FIXED_NOW - 120000,
      },
    ],
    nowMs: FIXED_NOW,
  });
  app.renderToBuffer(104, 30);
  // Jump to top, move to Turn 2 sub-thread and expand it so both collapsed & expanded states show!
  sendKeys(app, "gg");
  sendKeys(app, "J");
  sendKeys(app, "j");
  sendKeys(app, "\r");
  const buf = app.renderToBuffer(104, 30);
  const rendered = renderBufferGroup(buf, {
    title: "thryd — collapsible conversation view (collapsed + expanded + ★ pins)",
    badgeText: "claude",
    badgeColor: "#89b4fa",
  });
  writeFileSync(join(OUT_DIR, "hero-thread.svg"), wrapSingleSvg(rendered), "utf8");
  console.log("Generated docs/assets/hero-thread.svg");
}

// 2. Deep regex search screenshot — `/refreshPromise` auto-expands collapsed step!
{
  const raw = readFileSync(join(ROOT, "fixtures", "sample-session.jsonl"), "utf8");
  const session = groupEvents(parseClaudeJsonl(raw), { backend: "claude" });
  const app = new ThrydApp({
    initialSession: session,
    config: structuredClone(DEFAULT_CONFIG),
    readOnly: true,
    gitInfo: { isRepo: true, branch: "feat/auth-lock", dirty: true },
    nowMs: Date.parse("2026-12-07T10:01:00Z"),
  });
  app.renderToBuffer(94, 21);
  sendKeys(app, "/refreshPromise\r");
  const buf = app.renderToBuffer(94, 21);
  const rendered = renderBufferGroup(buf, {
    title: "thryd — deep regex search (/refreshPromise) with auto-expand",
    badgeText: "SEARCH",
    badgeColor: "#f9e2af",
  });
  writeFileSync(join(OUT_DIR, "search-hit.svg"), wrapSingleSvg(rendered), "utf8");
  console.log("Generated docs/assets/search-hit.svg");
}

// 3. Inline Permission Approval Card screenshot
{
  const raw = readFileSync(join(ROOT, "fixtures", "sample-session.jsonl"), "utf8");
  const session = groupEvents(parseClaudeJsonl(raw), { backend: "claude" });
  const app = new ThrydApp({
    initialSession: session,
    config: structuredClone(DEFAULT_CONFIG),
    readOnly: false,
    gitInfo: { isRepo: true, branch: "main", dirty: true },
    nowMs: Date.parse("2026-12-07T10:01:30Z"),
  });
  app.pushEvent({
    type: "PermissionAsk",
    turnID: session.turns[0].id,
    stepID: "perm-bash-1",
    tool: "Bash",
    input: { command: "git push origin main --force-with-lease" },
    requestID: "req-42",
  });
  const buf = app.renderToBuffer(94, 22);
  const rendered = renderBufferGroup(buf, {
    title: "thryd — inline permission approval card ([y] [a] [n] [d])",
    badgeText: "APPROVAL",
    badgeColor: "#f38ba8",
  });
  writeFileSync(join(OUT_DIR, "approval-card.svg"), wrapSingleSvg(rendered), "utf8");
  console.log("Generated docs/assets/approval-card.svg");
}

// 4. Design Journey dedicated view screenshot — full-canvas un-spun decision timeline
{
  const raw = readFileSync(join(ROOT, "fixtures", "real-claude-session.jsonl"), "utf8");
  const session = groupEvents(parseClaudeJsonl(raw), { backend: "claude" });
  const app = new ThrydApp({
    initialSession: session,
    config: structuredClone(DEFAULT_CONFIG),
    readOnly: false,
    backend: {
      sendPrompt: () => undefined,
      interrupt: () => undefined,
      close: () => undefined,
    },
    availableSessions: [
      {
        sessionID: "s1",
        title: "Fix auth race",
        cwd: "/repo",
        backend: "claude",
        updatedAt: FIXED_NOW,
      },
      {
        sessionID: "s2",
        title: "Add rate limiter",
        cwd: "/repo",
        backend: "claude",
        updatedAt: FIXED_NOW - 60000,
      },
      {
        sessionID: "s3",
        title: "Migrate SQLite",
        cwd: "/repo",
        backend: "claude",
        updatedAt: FIXED_NOW - 120000,
      },
    ],
    gitInfo: { isRepo: true, branch: "main", dirty: true },
    nowMs: FIXED_NOW,
  });
  app.renderToBuffer(104, 24);
  sendKeys(app, "\x1bj"); // Alt+J opens dedicated Design Journey view
  const buf = app.renderToBuffer(104, 24);
  const rendered = renderBufferGroup(buf, {
    title: "thryd — dedicated Design Journey view (un-spun timeline · notes · PR export)",
    badgeText: "JOURNEY",
    badgeColor: "#cba6f7",
  });
  writeFileSync(join(OUT_DIR, "design-journey.svg"), wrapSingleSvg(rendered), "utf8");
  console.log("Generated docs/assets/design-journey.svg");
}

// 4. All 4 Coding CLIs Showcase (2x2 TrueColor grid: Claude Code, Pi, OpenCode, agy)
{
  const cards = [
    {
      fixture: "sample-session.jsonl",
      parser: parseClaudeJsonl,
      backend: "claude",
      title: "thryd --backend claude",
      badgeText: "Claude Code",
      badgeColor: "#89b4fa",
      branch: "main",
      now: "2026-12-07T10:01:00Z",
    },
    {
      fixture: "pi-session.jsonl",
      parser: parsePiJsonl,
      backend: "pi",
      title: "thryd --backend pi",
      badgeText: "Pi Agent",
      badgeColor: "#a6e3a1",
      branch: "feat/fetch",
      now: "2026-12-07T10:01:00Z",
    },
    {
      fixture: "opencode-session.jsonl",
      parser: parseOpenCodeJsonl,
      backend: "opencode",
      title: "thryd --backend opencode",
      badgeText: "OpenCode",
      badgeColor: "#fab387",
      branch: "fix/port",
      now: "2026-12-07T10:01:00Z",
    },
    {
      fixture: "agy-session.jsonl",
      parser: parseAgyJsonl,
      backend: "agy",
      title: "thryd --backend agy",
      badgeText: "Antigravity (agy)",
      badgeColor: "#cba6f7",
      branch: "fix/retry",
      now: "2026-12-08T10:01:00Z",
    },
  ];

  const cols = 74;
  const rows = 17;
  const gap = 16;
  const pad = 12;

  const panels = cards.map((c, idx) => {
    const raw = readFileSync(join(ROOT, "fixtures", c.fixture), "utf8");
    const session = groupEvents(c.parser(raw), { backend: c.backend });
    const app = new ThrydApp({
      initialSession: session,
      config: structuredClone(DEFAULT_CONFIG),
      readOnly: true,
      keepOpen: true,
      gitInfo: { isRepo: true, branch: c.branch, dirty: idx % 2 === 0 },
      nowMs: Date.parse(c.now),
    });
    app.renderToBuffer(cols, rows);
    sendKeys(app, "gg");
    const buf = app.renderToBuffer(cols, rows);
    return { meta: c, buf };
  });

  // Compute grid geometry using first panel
  const sampleDims = renderBufferGroup(panels[0].buf, {
    title: panels[0].meta.title,
    fontSize: 11.5,
    charW: 6.9,
    lineH: 17,
    padX: 12,
    padY: 10,
    chromeH: 30,
  });

  const gridW = pad * 2 + sampleDims.width * 2 + gap;
  const gridH = pad * 2 + sampleDims.height * 2 + gap;

  const svgGroups = panels.map((p, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const ox = pad + col * (sampleDims.width + gap);
    const oy = pad + row * (sampleDims.height + gap);
    return renderBufferGroup(p.buf, {
      offsetX: ox,
      offsetY: oy,
      title: p.meta.title,
      badgeText: p.meta.badgeText,
      badgeColor: p.meta.badgeColor,
      fontSize: 11.5,
      charW: 6.9,
      lineH: 17,
      padX: 12,
      padY: 10,
      chromeH: 30,
    }).svg;
  });

  const gridSvg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${gridW}" height="${gridH}" viewBox="0 0 ${gridW} ${gridH}" role="img">`,
    ...svgGroups,
    "</svg>",
    "",
  ].join("\n");

  writeFileSync(join(OUT_DIR, "backends-showcase.svg"), gridSvg, "utf8");
  console.log("Generated docs/assets/backends-showcase.svg");
}

// 6. Session Insights view screenshot — deterministic post-session retro (Alt+I)
{
  const raw = readFileSync(join(ROOT, "fixtures", "real-claude-session.jsonl"), "utf8");
  const events = parseClaudeJsonl(raw);
  // Add realistic recurring unpinned bash command + frontier model + context spike so
  // Insights showcases context alerts, 1-key [a] watchlist rule, and model-tier coaching.
  events.push(
    {
      type: "UserPrompt",
      turnID: "t-4",
      text: "Check the local redis container and verify healthcheck",
      timestamp: "2026-12-07T10:02:05Z",
    },
    {
      type: "ToolCall",
      turnID: "t-4",
      stepID: "s-t4-1",
      tool: "Bash",
      input: { command: "docker compose ps" },
      timestamp: "2026-12-07T10:02:06Z",
    },
    {
      type: "ToolResult",
      turnID: "t-4",
      stepID: "s-t4-1",
      output: "redis  Up 12 minutes (healthy)",
      isError: false,
      timestamp: "2026-12-07T10:02:08Z",
    },
    {
      type: "ToolCall",
      turnID: "t-4",
      stepID: "s-t4-2",
      tool: "Bash",
      input: { command: "docker compose ps" },
      timestamp: "2026-12-07T10:02:09Z",
    },
    {
      type: "ToolResult",
      turnID: "t-4",
      stepID: "s-t4-2",
      output: "redis  Up 12 minutes (healthy)",
      isError: false,
      timestamp: "2026-12-07T10:02:11Z",
    },
    {
      type: "ToolCall",
      turnID: "t-4",
      stepID: "s-t4-3",
      tool: "Bash",
      input: { command: "docker compose ps" },
      timestamp: "2026-12-07T10:02:12Z",
    },
    {
      type: "ToolResult",
      turnID: "t-4",
      stepID: "s-t4-3",
      output: "redis  Up 12 minutes (healthy)",
      isError: false,
      timestamp: "2026-12-07T10:02:14Z",
    },
    {
      type: "TurnCompleted",
      turnID: "t-4",
      usage: { inputTokens: 52_000, outputTokens: 280, cacheRead: 12_000 },
      durationMs: 9000,
      timestamp: "2026-12-07T10:02:15Z",
    },
  );
  const session = groupEvents(events, { backend: "claude" });
  session.model = "claude-opus-4-6";
  const app = new ThrydApp({
    initialSession: session,
    config: structuredClone(DEFAULT_CONFIG),
    readOnly: false,
    backend: {
      sendPrompt: () => undefined,
      interrupt: () => undefined,
      close: () => undefined,
    },
    gitInfo: { isRepo: true, branch: "main", dirty: true },
    nowMs: FIXED_NOW,
  });
  app.renderToBuffer(98, 27);
  sendKeys(app, "\x1bi"); // Alt+I opens Session Insights
  const buf = app.renderToBuffer(98, 27);
  const rendered = renderBufferGroup(buf, {
    title: "thryd — Session Insights (Alt+I · zero-token coaching & 1-key [a] rules)",
    badgeText: "INSIGHTS",
    badgeColor: "#a6e3a1",
  });
  writeFileSync(join(OUT_DIR, "session-insights.svg"), wrapSingleSvg(rendered), "utf8");
  console.log("Generated docs/assets/session-insights.svg");
}

// 7. Human-Friendly Preferences view screenshot — 6 plain-English categories (Alt+P)
{
  const raw = readFileSync(join(ROOT, "fixtures", "sample-session.jsonl"), "utf8");
  const session = groupEvents(parseClaudeJsonl(raw), { backend: "claude" });
  const cfg = structuredClone(DEFAULT_CONFIG);
  cfg.permissions = [
    { name: "Category: readonly", category: "readonly", action: "allow" },
    { name: "Category: tests", category: "tests", action: "allow" },
    { name: "Category: builds", category: "builds", action: "ask" },
    { name: "Category: edits", category: "edits", action: "ask" },
    { name: "Category: sensitive", category: "sensitive", action: "ask" },
    { name: "Category: destructive", category: "destructive", action: "deny" },
  ];
  const app = new ThrydApp({
    initialSession: session,
    config: cfg,
    configPath: "~/.config/thryd/config.toml",
    readOnly: false,
    backend: {
      sendPrompt: () => undefined,
      interrupt: () => undefined,
      close: () => undefined,
    },
    gitInfo: { isRepo: true, branch: "main", dirty: true },
    nowMs: FIXED_NOW,
  });
  app.renderToBuffer(98, 27);
  sendKeys(app, "\x1bp"); // Alt+P opens Human-Friendly Preferences
  const buf = app.renderToBuffer(98, 27);
  const rendered = renderBufferGroup(buf, {
    title: "thryd — Human-Friendly Preferences (Alt+P · Auto-Allow / Ask / Block)",
    badgeText: "PREFS",
    badgeColor: "#f9e2af",
  });
  writeFileSync(join(OUT_DIR, "preferences-view.svg"), wrapSingleSvg(rendered), "utf8");
  console.log("Generated docs/assets/preferences-view.svg");
}
