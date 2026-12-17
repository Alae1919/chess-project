# Ops journal

A log of what was done and measured, newest first. Numbers come from the real server, written down when they were
measured.

## Phase 4: alert rules as code

The game day found that the rules running in Grafana Cloud were not the ones in `monitoring/alerts.yml` (some had been made
by hand). Now the file is what runs, and it is tested before it gets there:

- **Unit tests** (`monitoring/alerts.test.yml`, `promtool test rules`): ten scenarios, starting with the three drills the rules can see (backend, database, Alloy). Each says which
  alert fires and when, and which must stay silent (`BackendDown` when Alloy stops, `MetricsMissing` when the backend
  stops, `DatabasePoolWaiting` while `PostgresDown` fires). Checked to fail when a rule goes back to its old form.
- **CI** (job *Alert rules*): `promtool check rules`, the tests, and `mimirtool rules check`, on every push and pull request.
- **Deploy** (job *Sync alert rules to Grafana Cloud*): `mimirtool rules sync --namespaces=alerts` after each deploy, with
  the token in the `GRAFANA_RULER_*` secrets of the `production` environment. Only the namespace `alerts` is touched.
- Two decisions from the postmortem, taken: `MetricsMissing` waits 5 minutes instead of 10 (about 10 minutes blind after
  Alloy stops instead of 16), and `DatabasePoolWaiting` stays silent while `PostgresDown` fires (one failure, one email).

Status (2026-12-17): written and tested in CI. To finish on the Grafana side: the secrets, a first sync, deleting the
copies made by hand, and the drills still open in the postmortem (home check, runbook link in an email).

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
