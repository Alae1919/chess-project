# Ops journal

A log of what was done and measured, newest first. Numbers come from the real server, written down when they were
measured.

## Phase 3: game-day drills

Break one component of the production stack on purpose (backend, nginx, database, Alloy) and write down what fired, when,
and how long recovery took. The phase is done when every drill fires the alert it should and no other. The times and the
analysis are in [postmortems/2026-10-19-game-day.md](postmortems/2026-10-19-game-day.md).

Status (2026-10-19): phase 3 done. All four drills were run and timed. Three fired exactly the expected alerts; in drill 2
the home check never alerted because alerting was off for it (fixed). The postmortem's actions list the follow-ups.

## Phase 3: set-up notes

- Grafana Cloud has no UI to import `alerts.yml`: it is loaded with `mimirtool rules load` (step 8 of
  [monitoring.md](../monitoring.md)). The first attempt failed with "requested resource not found" because the address
  was Alloy's push URL (`.../api/prom/push`); `mimirtool` wants the bare host.
- Rules loaded by `mimirtool` go to the stack's Alertmanager; contact points belong to one Alertmanager each.
- Added `runbook_url` to every alert, two alerts (`BackendDown`, `PostgresDown`), and a runbook:
  [runbook.md](runbook.md).
- Rollback is documented and was tried on a scratch repository (detached checkout of the good commit, then the deploy's
  `git merge --ff-only` from there), not yet on the real server: [DEPLOY.md](../DEPLOY.md#roll-back).
