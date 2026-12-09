import { formatStepSummary } from "./grouper.js";
import { redactText } from "./redact.js";
import type { StepNode, ThreadSession, ThreadTurn } from "./types.js";

export interface ExportOptions {
  turns?: readonly ThreadTurn[];
  redact?: boolean;
  projectRoot?: string;
  redactPatterns?: readonly string[];
  title?: string;
}

function maybeRedact(text: string, opts: ExportOptions): string {
  if (!opts.redact) return text;
  return redactText(text, {
    projectRoot: opts.projectRoot,
    patterns: opts.redactPatterns,
  });
}

function renderStepMd(step: StepNode, opts: ExportOptions, depth = 0): string {
  const indent = "  ".repeat(depth);
  const pin = step.pinned ? "★ " : "";
  const status = step.isError ? " (error)" : "";
  const lines: string[] = [`${indent}- ${pin}**${maybeRedact(step.title, opts)}**${status}`];

  if (step.output) {
    const out = maybeRedact(step.output.trim(), opts);
    if (out) {
      lines.push(`${indent}  \`\`\`\n${out}\n${indent}  \`\`\``);
    }
  }

  for (const child of step.children) {
    lines.push(renderStepMd(child, opts, depth + 1));
  }
  return lines.join("\n");
}

/** Export turns to GitHub-Flavored Markdown with collapsible `<details>` sub-threads. */
export function exportMarkdown(session: ThreadSession, opts: ExportOptions = {}): string {
  const turns = opts.turns ?? session.turns;
  const title = opts.title ?? `thryd session (${session.backend} · ${session.sessionID})`;
  const sections: string[] = [`# ${maybeRedact(title, opts)}`, ""];

  for (let i = 0; i < turns.length; i++) {
    const turn = turns[i]!;
    sections.push(`<a id="turn-${turn.index + 1}"></a>`);
    sections.push(`## Turn ${i + 1} (${turn.status})`);
    sections.push("");
    sections.push(`**@you:** ${maybeRedact(turn.prompt, opts)}`);
    sections.push("");

    if (turn.steps.length > 0) {
      const summary = formatStepSummary(turn);
      sections.push("<details>");
      sections.push(`<summary>${maybeRedact(summary, opts)}</summary>`);
      sections.push("");
      for (const step of turn.steps) {
        sections.push(renderStepMd(step, opts));
      }
      sections.push("");
      sections.push("</details>");
      sections.push("");
    }

    if (turn.reply) {
      sections.push(`**@${session.backend}:**`);
      sections.push("");
      sections.push(maybeRedact(turn.reply, opts));
      sections.push("");
    }

    if (turn.errorMessage) {
      sections.push(`> Error: ${maybeRedact(turn.errorMessage, opts)}`);
      sections.push("");
    }

    sections.push("---");
    sections.push("");
  }

  return sections.join("\n");
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderStepHtml(step: StepNode, opts: ExportOptions): string {
  const pinClass = step.pinned ? " pinned" : "";
  const errClass = step.isError ? " error" : "";
  const out = step.output
    ? `<pre><code>${escapeHtml(maybeRedact(step.output, opts))}</code></pre>`
    : "";
  const children =
    step.children.length > 0
      ? `<div class="children">${step.children.map((c) => renderStepHtml(c, opts)).join("")}</div>`
      : "";
  return `<div class="step${pinClass}${errClass}"><div class="step-title">${step.pinned ? "★ " : ""}${escapeHtml(maybeRedact(step.title, opts))}</div>${out}${children}</div>`;
}

/** Export turns to a standalone single-file HTML page (zero external assets). */
export function exportHtml(session: ThreadSession, opts: ExportOptions = {}): string {
  const turns = opts.turns ?? session.turns;
  const title = escapeHtml(maybeRedact(opts.title ?? `thryd — ${session.sessionID}`, opts));

  const body = turns
    .map((turn, idx) => {
      const stepsHtml =
        turn.steps.length > 0
          ? `<details class="subthread"><summary>${escapeHtml(
              maybeRedact(formatStepSummary(turn), opts),
            )}</summary>${turn.steps.map((s) => renderStepHtml(s, opts)).join("")}</details>`
          : "";
      const replyHtml = turn.reply
        ? `<div class="reply"><div class="author">@${escapeHtml(session.backend)}</div><pre class="prose">${escapeHtml(
            maybeRedact(turn.reply, opts),
          )}</pre></div>`
        : "";
      const errorHtml = turn.errorMessage
        ? `<div class="error-banner">${escapeHtml(maybeRedact(turn.errorMessage, opts))}</div>`
        : "";

      return `<article class="turn"><header class="prompt"><span class="author">@you · Turn ${
        idx + 1
      }</span><pre class="prose">${escapeHtml(
        maybeRedact(turn.prompt, opts),
      )}</pre></header>${stepsHtml}${replyHtml}${errorHtml}</article>`;
    })
    .join("\n");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title}</title>
<style>
  :root { color-scheme: dark light; --bg: #181825; --card: #1e1e2e; --border: #313244; --fg: #cdd6f4; --muted: #a6adc8; --accent: #89b4fa; --pin: #a6e3a1; --err: #f38ba8; }
  @media (prefers-color-scheme: light) { :root { --bg: #f5f5f7; --card: #ffffff; --border: #d8dee9; --fg: #1f2328; --muted: #57606a; --accent: #0969da; --pin: #1a7f37; --err: #cf222e; } }
  body { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; background: var(--bg); color: var(--fg); margin: 0; padding: 24px; line-height: 1.5; }
  main { max-width: 960px; margin: 0 auto; }
  h1 { font-size: 1.1rem; color: var(--accent); margin-bottom: 16px; }
  .turn { background: var(--card); border: 1px solid var(--border); border-radius: 8px; padding: 16px; margin-bottom: 16px; }
  .author { font-weight: 700; color: var(--accent); display: block; margin-bottom: 4px; }
  .prose { white-space: pre-wrap; margin: 0; font-family: inherit; }
  .subthread { border-left: 2px solid var(--border); margin: 12px 0; padding-left: 12px; }
  .subthread summary { cursor: pointer; color: var(--muted); font-weight: 600; }
  .step { margin: 8px 0; padding: 8px; border-left: 2px solid var(--border); }
  .step.pinned { border-left-color: var(--pin); }
  .step.error { border-left-color: var(--err); }
  .step-title { font-weight: 600; }
  .step pre { background: rgba(0,0,0,0.2); padding: 8px; border-radius: 4px; overflow-x: auto; font-size: 0.85rem; }
  .children { margin-left: 16px; }
  .reply { border-left: 2px solid var(--accent); padding-left: 12px; margin-top: 8px; }
  .error-banner { color: var(--err); margin-top: 8px; font-weight: 600; }
</style>
</head>
<body>
<main>
<h1>${title}</h1>
${body}
</main>
</body>
</html>`;
}
