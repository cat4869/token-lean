# Release process

## Preflight

Run:

```bash
bun run check
bun run test
bun run pack:dry-run
npm publish --dry-run
```

Verify:

- package name is available on npm;
- `npm whoami` returns the intended publisher account;
- `git status --short` is clean;
- release commit uses a public-safe author email;
- tag matches `package.json` version.

## GitHub release

For `0.2.0`, the planned public repository is:

```text
https://github.com/cat4869/token-lean
```

Push:

```bash
git push origin main
git push origin v0.2.0
```

Wait for CI to pass before publishing to npm.

## npm release

After npm login:

```bash
npm publish
```

For the first release, verify:

```bash
npm view token-lean version
npm view token-lean dist.tarball
```

## Post-release smoke

In a clean OpenCode environment:

1. install `token-lean`;
2. add it to OpenCode plugin config;
3. run a foreground task sentinel;
4. run a same-process blocking background sentinel;
5. confirm parent output has no residual OMO metadata/resume wrappers and remains recoverable through child session markers.
