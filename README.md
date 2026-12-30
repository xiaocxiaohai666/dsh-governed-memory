# dsh-governed-memory

A governed long-term memory layer for [DeepSeek Harness](https://github.com/deepseek-ai) (DSH `0.4.0-rc.1`). It does not replace the upstream memory plugin: it adds **candidate proposals**, a **local approval page**, an **append-only hash-chained audit ledger**, and **approved-memory projection** into the upstream Markdown store.

## Why

- The model can propose stable preferences for long-term memory, but a proposal is **not** approved memory.
- Approval happens on a dedicated **Memory approval** page inside the DSH sidebar (`sidebar.panellist`), with no password, passkey, WebAuthn, or browser authorization flow.
- Ordinary conversations keep their existing permission preset; memory approval is independent of tool permissions.
- Every decision is recorded in `events.jsonl` with a hash chain, proposal digest, single-use review ticket, and replay guard.

## Install

Install the package into your DSH profile as a bundle (for example via `link:` during development or from a checked-out copy):

```json
{
  "dependencies": {
    "dsh-governed-memory": "link:/path/to/dsh-governed-memory"
  }
}
```

Add a config row to `cordis.patch.yml` (replace the paths with your own; **never commit real local paths**):

```yaml
- id: dsh-governed-memory
  config:
    directory: "<YOUR_GOVERNANCE_DIR>"
    nativeMode: true
    ownerPanel: true
    projectContext: true
    nativeGlobalProjectionRoot: "<YOUR_UPSTREAM_MEMORY_GLOBAL_DIR>"
    workspaces:
      - id: main
        root: "<YOUR_WORKSPACE_ROOT>"
    pathGuard:
      userHome: "<YOUR_HOME>"
      protectedWritePaths:
        - "<YOUR_GOVERNANCE_DIR>"
        - "<YOUR_UPSTREAM_MEMORY_ROOT>"
```

Restart DSH. A **记忆审批 (Memory approval)** entry appears in the sidebar panel list next to the other panels, with a pending-count badge.

## Tools

| Tool | Role |
|---|---|
| `governed_memory_propose` | Root agent submits a candidate preference (scope `global` or current `project`). Never writes approved memory. |
| `governed_memory_search` | Search approved global and current-workspace memories. |
| `governed_memory_get` | Read one approved memory by ID. |

No model-facing tool can approve or reject a proposal.

## Approval page

Open **记忆审批** from the sidebar, review each candidate's title, body, scope, sources, and SHA-256 digest, then click **批准写入 (Approve)** or **拒绝 (Reject)**.

The local routes `/api/governed-memory/owner-ui/{status,review,decision}` are registered with `auth: 'anonymous'` by design: **opening the page is sufficient to decide**. There is no identity, cookie, or origin verification on these routes.

**Security boundary:** this is a convenience trust model for a single-user local machine, not a cryptographic proof of human presence and not a sandbox against a same-account malicious process. Do not expose the DSH local HTTP port to untrusted networks or share the machine with untrusted users.

## Ledger and projection

- `events.jsonl` is an append-only, hash-chained journal (`propose` and `owner_local_click_decide`). Do not edit or delete it.
- A stale `writer.lock` older than two minutes is recovered automatically after verifying the journal chain.
- Approved global entries are projected to `<nativeGlobalProjectionRoot>/user/governed-<id>.md` and appended to `index.md` (idempotently, never overwriting a differing existing page). Upstream memory plugins with a session-pinned boot snapshot may need a new session to pick up the refreshed index.

## Path guard

`pathGuard` denies structured file tools (`write`, `edit`, `apply_patch`, `read`, `grep`, `glob`, `str_replace_editor`) from touching configured protected paths, and performs a conservative literal-path check on shell commands. Shell commands can encode paths, so this guard is a speed bump, not hard confinement; use OS-level controls for strong isolation.

## Desensitization notice

This public package contains **no** machine-specific migration baselines, hash pins, local absolute paths, credentials, ledger data, or conversation content. Local migration baselines must stay outside a public release.

## License

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](https://github.com/the-shop/mitnc/blob/v1.1/versions/MITNC-1.0/LICENSE)

Licensed under **MIT + NO CLAUDE License (MITNC-1.0)** — see [LICENSE](LICENSE). This is a source-available license (not OSI open source): MIT-style rights for everyone except the Excluded Parties defined in Section 2.
