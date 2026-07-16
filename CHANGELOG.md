# Changelog

## 0.2.0 - 2026-07-16

- Validate compatibility with OpenCode 1.18.2 and oh-my-openagent 4.18.2.
- Fix replay helper imports to load `distillBackgroundResult` from `src/distillation.ts`.
- Add README, LICENSE, package metadata, package `files`, check scripts, and dry-run pack script.
- Publish npm package under the `@cat4869/token-lean` scope because the unscoped name is blocked by npm similarity protection.
- Add CI workflow, sanitized OMO formatter fixtures, and `npm publish --dry-run` script for public release preparation.
- Move `@opencode-ai/plugin` to peer/dev dependency metadata for cleaner publishing.
- Align documented OpenCode plugin support floor to `@opencode-ai/plugin >=1.17.15`.
- Keep runtime output conservative: all unsafe transformations remain fail-open.
- Change runtime probe path to use the system temp directory instead of a hard-coded `/tmp` path.
- Self-heal previously marked outputs that still contain residual OMO metadata/resume wrappers, without duplicating the recovery marker.

## 0.1.0 - 2026-07-13

- Initial OpenCode plugin.
- Add reminder deduplication, task/background result cleanup, tool description compression, and strict background distillation.
- Add unit coverage for fail-open behavior, config flags, performance, and Part update persistence paths.
