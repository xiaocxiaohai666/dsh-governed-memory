# dsh-governed-memory

Adds a candidate → local approval → append-only ledger → approved-memory projection workflow to DeepSeek Harness.

- Sidebar entry: **记忆审批 (Memory approval)** with a pending-count badge.
- No password, passkey, WebAuthn, or browser authorization: opening the local approval page is enough to decide.
- Tools: `governed_memory_propose`, `governed_memory_search`, `governed_memory_get`.
- All approval decisions are recorded in `events.jsonl` with a hash chain and single-use review tickets.
- Configure `directory`, `workspaces`, and optionally `nativeGlobalProjectionRoot` and `pathGuard` in the bundle config; see README.
