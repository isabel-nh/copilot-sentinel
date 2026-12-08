---
name: commit-gate-status
description: Unstage staged files that still carry a manual-review sentinel line, then report STAGED, SENTINELS and GATES blocks. Use before every commit.
---

Run this command with the repository path as the argument:

```
node C:/git/isabel-nh/copilot-sentinel/hooks/gate-status.ts <repo>
```

- If `GATE=BLOCKED`, the listed files carry sentinel lines and are now un-staged. Do not commit them. Report the list to the user.
- If `GATE=EMPTY`, nothing is staged.
- If `GATE=CLEAR`, the commit can proceed.
- If the output starts with `ABORT`, report it to the user. Do not bypass the gate.
