# token-lean

`token-lean` is an OpenCode plugin for reducing avoidable token overhead in OpenCode + Oh My OpenAgent (OMO) workflows.

It focuses on safe, recoverable cleanup:

- deduplicate repeated OMO verification/orchestrator reminders inside parent context;
- persistently clean completed `task` / `background_output` parent Parts through OpenCode Part update APIs;
- distill large background results only when the parent output can be reconstructed exactly from the child session;
- compress built-in tool descriptions while preserving tool schemas and capability keywords.

The plugin is intentionally conservative: if it cannot prove a transformation is safe, it keeps the original output.

## Compatibility

Validated locally with:

- OpenCode `1.18.2`
- `oh-my-openagent@4.18.2`
- Bun `1.3.14`

Expected support floor:

- OpenCode `>=1.17.15`
- OMO `>=4.16.3`

After upgrading OpenCode or OMO, rerun the verification suite and at least one real foreground/background sentinel check before relying on the plugin in long-running workflows.

## Installation

Install the package:

```bash
npm install token-lean
```

Then add the plugin entry to your OpenCode config. During local development, a direct file URL is the most explicit form:

```json
{
  "plugin": [
    "file:///absolute/path/to/token-lean/src/index.ts"
  ]
}
```

If your OpenCode setup resolves npm package names directly from the `plugin` array, use:

```json
{
  "plugin": [
    "token-lean"
  ]
}
```

Keep the local file URL form when developing or testing unreleased changes.

## Safety model

`token-lean` does not patch OpenCode's SQLite database directly.

Runtime writes go through OpenCode's plugin client:

1. public `client.part.update`, when available;
2. injected raw SDK `client._client.patch`, for older plugin facades.

The child session remains the recovery source. Parent Part output receives a marker like:

```text
[result compressed by token-lean, full session: ses_...]
```

Background distillation is strict:

- the parent `background_output` must be above configured size thresholds;
- child session messages must be available;
- the flattened parent body must match child chunks exactly;
- only assistant text is kept in the parent Part;
- reasoning/tool output remains recoverable in the child session.

If any condition fails, the plugin leaves the output unchanged.

If an older or partially compressed parent output already has the `token-lean` marker but still contains OMO metadata/resume wrappers, later event or message transforms self-heal that output without adding a duplicate marker.

## Configuration

Create `config.json` beside the plugin:

```json
{
  "reminderDedup": true,
  "resultCompression": true,
  "backgroundResultDistillation": true,
  "backgroundDistillMinChars": 10000,
  "backgroundDistillMinSavings": 2000,
  "runtimeProbe": false,
  "toolDescriptionCompress": true
}
```

Flags:

| Flag | Purpose |
|---|---|
| `reminderDedup` | Replace repeated OMO reminder blocks with a compact actionable summary after first occurrence. |
| `resultCompression` | Persistently clean completed task/background parent Part output. |
| `backgroundResultDistillation` | Enable strict large background result distillation. |
| `backgroundDistillMinChars` | Minimum parent output size before attempting background distillation. |
| `backgroundDistillMinSavings` | Minimum required savings before writing distilled background output. |
| `runtimeProbe` | Write diagnostic JSONL entries to the system temp directory. Keep disabled by default. |
| `toolDescriptionCompress` | Compress built-in OpenCode tool descriptions while preserving schemas. |

## OpenCode config

Example plugin entry:

```json
{
  "plugin": [
    "file:///absolute/path/to/token-lean/src/index.ts"
  ]
}
```

## Verification

Run the local suite:

```bash
bun run check
bun run test
bun run pack:dry-run
```

Replay real OpenCode history without mutating the DB:

```bash
OPENCODE_DB_PATH="$HOME/.local/share/opencode/opencode.db" bun test/historical-replay.ts
```

Replay one target Part:

```bash
OPENCODE_DB_PATH="$HOME/.local/share/opencode/opencode.db" TARGET_PART_ID="prt_..." bun test/current-e2e-replay.ts
```

The public test suite includes sanitized OMO formatter fixtures for:

- foreground `task` metadata/resume cleanup;
- small background output below the distillation threshold;
- large reconstructable background output;
- mismatch background output that must fail open.

### Real OpenCode / OMO runtime gate

For real runtime validation, use both:

1. foreground/background/parent-view sentinel checks in the OpenCode TUI;
2. CLI same-process blocking background checks, where the background task is launched and read with `background_output(..., block=true)` inside the same `opencode run` process.

Do not treat cross-process `bg_...` retrieval as a plugin guarantee. On OpenCode `1.18.2` + OMO `4.18.2`, `background_output(bg_...)` can return `Task not found` after the launching `opencode run` process exits, even when `token-lean` result compression and background distillation are disabled and the child session completed successfully. This is a CLI/headless background task handle lifecycle limitation, not a `token-lean` compression invariant.

## Measured replay

On one maintainer replay snapshot:

- `background_output` completed parts: 142
- `distilled`: 69
- replay saved chars: 675,117
- eligible savings: 30.15%
- changed-output savings: 43.24%
- largest single sample: `51,505 -> 4,328 chars`

These are replay measurements, not universal promises. Savings vary with OMO formatter behavior, task size, child-session reconstructability, tokenizer, and whether later turns actually include the optimized Part.

## Development status

Current status: `v0.2.0`.

Release engineering status:

- package metadata, CI, license, changelog, sanitized fixtures, and dry-run packaging are prepared;
- package-name availability and publish permissions should be checked before each release;
- real OpenCode foreground/background/parent-view E2E gates passed on OpenCode `1.18.2` + OMO `4.18.2`.

## Publishing checklist

Before a public npm release:

```bash
bun run check
bun run test
bun run pack:dry-run
npm publish --dry-run
```

The package is designed to publish TypeScript source directly because OpenCode plugin loading runs in a Bun-capable environment. If that runtime assumption changes, add a build step and publish compiled output instead.
