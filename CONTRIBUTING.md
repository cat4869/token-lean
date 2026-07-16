# Contributing

Run the local gates before sending changes:

```bash
bun run check
bun run test
bun run pack:dry-run
```

Keep changes conservative:

- preserve child-session recoverability;
- never mutate OpenCode SQLite data directly;
- fail open when output cannot be reconstructed exactly;
- keep feature flags independent;
- use sanitized fixtures, not private OpenCode DB exports.
