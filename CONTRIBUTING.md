# Contributing

Thanks for improving `token-lean`.

## Development setup

Use Bun and run the local gates before sending changes:

```bash
bun run check
bun run test
bun run pack:dry-run
```

## Design constraints

`token-lean` must stay conservative:

- preserve child-session recoverability;
- never directly mutate OpenCode SQLite data;
- fail open when formatter output cannot be reconstructed exactly;
- avoid compressing MCP/plugin tool descriptions;
- keep feature flags independent.

## Test expectations

Add or update sanitized fixtures for OMO formatter behavior. Do not commit private OpenCode DB exports or local session data.

Useful fixture classes:

- foreground `task` envelope cleanup;
- small background output below threshold;
- large reconstructable background output;
- mismatch background output that must fail open.

For real runtime validation, use OpenCode/OMO sentinel checks and document exact OpenCode, OMO, Bun, and plugin versions.
