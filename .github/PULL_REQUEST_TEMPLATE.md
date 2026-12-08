## Summary

<!-- Briefly describe what this PR changes and why. -->

## Affected Packages

- [ ] `@thryd/core`
- [ ] `@thryd/adapter-claude`
- [ ] `@thryd/adapter-pi`
- [ ] `@thryd/adapter-opencode`
- [ ] `@thryd/tui`
- [ ] `thryd` (`packages/cli`)
- [ ] `pi-thryd`
- [ ] `opencode-thryd`
- [ ] Docs / CI / Tooling

## Verification Checklist

- [ ] `pnpm run lint` passes (Biome + dependency boundaries + hygiene guard)
- [ ] `pnpm run typecheck` passes
- [ ] `pnpm run build` passes
- [ ] `pnpm run test` passes (all unit & golden snapshot tests, zero live LLM calls)
- [ ] No private paths, credentials, or `.local/` files included
