# copilot-sentinel

Port of `claude-sentinel` to GitHub Copilot hooks.

The hook inserts a `TODO: Manual review needed. Please delete this line after review.` comment into each covered file that the agent writes. The hook blocks commits and staging while such lines remain. Only a person removes the lines.

## Files

- `hooks/copilot-sentinel.ts` - the hook entry. Argument `pre` or `post`.
- `hooks/gate-status.ts` - the gate report that replaces the `commit_gate_status` tool.
- `hooks/node-io.ts` - the Node implementation of the `Host` seam.
- All other `hooks/*.ts` files - pure modules copied from `claude-sentinel`. `host.ts` uses `Buffer` base64 because Node 24.14 lacks `Uint8Array.fromBase64`.
- `skills/commit-gate-status/` - the skill that runs the gate report.

## Install

1. Install Node 24 or later and Git for Windows.
2. Copy `hooks.example.json` to `~/.copilot/hooks/sentinel.json`. Change the paths to the clone.
3. Copy `sentinel.example.json` to `~/.copilot/sentinel.json`. It holds the `fileTypes` and `commitWrapper` options.
4. Copy `skills/commit-gate-status` to `~/.copilot/skills/`.

## Behavior

| Hook | Tool | Action |
| --- | --- | --- |
| `preToolUse` | edit | Denies an edit that removes a sentinel line. |
| `preToolUse` | shell | Denies hook bypasses, git plumbing, shared staging, `git add` of sentinel files, and `git commit` with sentinel files staged. Records a snapshot of dirty files. |
| `postToolUse` | edit, create | Inserts a sentinel line if the file is in a git working tree and is not ignored. |
| `postToolUse` | shell | Inserts sentinel lines into files that the command changed. Un-stages staged files that carry a sentinel. |

## Gaps against claude-sentinel

- Copilot cannot rewrite tool input. The hook inserts lines after the tool runs, not before.
- No `commit_gate_status` tool exists. The skill replaces it.
- No generated `pre-commit` hook, no baseline, and no rollback of moved refs. Commits from a terminal outside Copilot are not gated.
- The snapshot is stored per session. Parallel shell calls in one session can overwrite it.
