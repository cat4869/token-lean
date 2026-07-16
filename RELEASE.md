# Release process

Preflight:

```bash
bun run check
bun run test
bun run pack:dry-run
npm publish --dry-run
```

Release:

```bash
git push origin main
git push origin v0.2.0
npm publish
```

Post-release:

```bash
npm view token-lean version
npm view token-lean dist.tarball
```

Run a clean OpenCode smoke test with one foreground task and one same-process blocking background task.
