# Security policy

Use GitHub Security Advisories for private vulnerability reports when available.

`token-lean` does not read, store, or write secrets. It does not patch OpenCode's SQLite database directly; runtime changes go through OpenCode plugin Part update APIs and fail open when unsafe.

Do not include secrets, credentials, or private OpenCode database excerpts in public issues.
