export interface UpdateCheckResult {
  status: "update-available" | "up-to-date" | "error";
  currentVersion: string;
  latestVersion?: string;
  upgradeCommand: string;
  message: string;
}

export interface UpdateCheckOptions {
  packageName?: string;
  registryUrl?: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

function parseSemver(raw: string): [number, number, number] | null {
  const cleaned = raw.trim().replace(/^v/i, "").split("-")[0] ?? "";
  const parts = cleaned.split(".");
  if (parts.length < 3) return null;
  const nums = parts.slice(0, 3).map((p) => Number.parseInt(p, 10));
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null;
  return [nums[0]!, nums[1]!, nums[2]!];
}

/** Return >0 if `a` > `b`, <0 if `a` < `b`, 0 if equal (ignores pre-release suffix cleanly). */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return a.localeCompare(b);
  for (let i = 0; i < 3; i++) {
    if (pa[i]! !== pb[i]!) return pa[i]! - pb[i]!;
  }
  return 0;
}

/**
 * Explicit, user-triggered npm update check (NEVER called automatically in the background).
 * Sends zero identifying headers or telemetry.
 */
export async function checkForUpdates(
  currentVersion: string,
  options: UpdateCheckOptions = {},
): Promise<UpdateCheckResult> {
  const pkg = options.packageName ?? "thryd-cli";
  const upgradeCommand = `npm install -g ${pkg}@latest`;
  const url = options.registryUrl ?? `https://registry.npmjs.org/${encodeURIComponent(pkg)}/latest`;
  const fetchImpl = options.fetchFn ?? globalThis.fetch;

  if (typeof fetchImpl !== "function") {
    return {
      status: "error",
      currentVersion,
      upgradeCommand,
      message: "Update check unavailable in this Node runtime.",
    };
  }

  try {
    const res = await fetchImpl(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(options.timeoutMs ?? 4000),
    });
    if (!res.ok) {
      return {
        status: "error",
        currentVersion,
        upgradeCommand,
        message: `Could not check updates (HTTP ${res.status}).`,
      };
    }
    const body = (await res.json()) as { version?: unknown };
    const latestVersion = typeof body.version === "string" ? body.version.trim() : "";
    if (!latestVersion) {
      return {
        status: "error",
        currentVersion,
        upgradeCommand,
        message: "Registry returned an unexpected version payload.",
      };
    }
    if (compareSemver(latestVersion, currentVersion) > 0) {
      return {
        status: "update-available",
        currentVersion,
        latestVersion,
        upgradeCommand,
        message: `Update available: v${currentVersion} -> v${latestVersion} — run: ${upgradeCommand}`,
      };
    }
    return {
      status: "up-to-date",
      currentVersion,
      latestVersion,
      upgradeCommand,
      message: `thryd v${currentVersion} is up to date (latest: v${latestVersion}).`,
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return {
      status: "error",
      currentVersion,
      upgradeCommand,
      message: `Update check failed (${detail}).`,
    };
  }
}
