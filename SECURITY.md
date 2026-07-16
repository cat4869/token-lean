# Security policy

## Supported versions

Security fixes are expected to target the latest published `0.x` release.

## Reporting a vulnerability

Before the public GitHub repository exists, report issues directly to the maintainer.

After publication, use GitHub Security Advisories for private vulnerability reports when available, or open a minimal public issue if the report does not expose sensitive information.

## Security model

`token-lean` is intentionally conservative:

- it does not read, write, or store API keys, tokens, cookies, or credentials;
- it does not patch OpenCode's SQLite database directly;
- persistent runtime changes go through OpenCode plugin Part update APIs;
- child sessions remain the recovery source for compressed parent output;
- unsafe or non-reconstructable transformations fail open and keep the original output.

Do not include real secrets or private OpenCode database excerpts in public issues. Use sanitized fixtures when reporting formatter or compression bugs.
