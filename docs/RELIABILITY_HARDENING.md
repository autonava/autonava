# Stage 3 — Reliability & CI Exit Criteria

**Purpose:** Track evidence required before AutoNava Alpha release approval.

**Current baseline:** `develop` at `94e9df4862efb0dafe8b8d465a2ce913ac5346e4` (the latest full-CI-verified develop commit before this documentation-only update).
**Latest verified CI:** Run [#199](https://github.com/autonava/autonava/actions/runs/50955952987) passed on this commit.
**Status:** All Stage 3 workstreams and technical gates are complete. Stage 3/Alpha acceptance remains subject to explicit maintainer approval and release promotion.

## Architecture guardrail

AutoNava remains an independent TypeScript browser automation framework built on Chromium CDP and DOM APIs. Do not introduce Playwright, Cypress, Selenium, Puppeteer, or equivalent browser-automation frameworks as runtime or test dependencies.

## Workstream evidence

### 3.1 CDP transport lifecycle
- [x] CDP client lifecycle regression suite is part of CI.
- [x] Cover connection factory failure, connection error, close-before-open, and bounded connection timeout with failed-socket cleanup.
- [x] Cover command timeout, malformed messages, socket close with pending commands, synchronous send failure, listener exceptions, duplicate responses, and idempotent close notification.
- [x] Verify pending-command cleanup and exactly-once rejection across 25 repeated post-connect transport-error/reconnect cycles; verify stale close events cannot affect a replacement socket.

**Exit gate:** The listed failure paths are covered by deterministic tests and pass in CI.

### 3.2 Chromium process and profile lifecycle
- [x] Chromium launcher resolution and browser lifecycle regression suites are part of CI.
- [x] Cover executable-not-found, startup timeout, early process exit, CDP connection failure, repeated launch/close, and SIGTERM-to-SIGKILL forced shutdown.
- [x] Assert temporary profile and child-process cleanup for missing executable, startup timeout, early exit, CDP connection failure, and forced shutdown.

**Exit gate:** Failure-path tests prove bounded shutdown and cleanup.

### 3.3 Browser, tab, navigation, and execution-context stability
- [x] Browser lifecycle, tab management, popup detection/lifecycle, navigation waits, and navigation event correlation suites are part of CI.
- [x] Audit navigation during in-flight locator/input operations and execution-context invalidation/refresh after navigation, reload, and target changes (PRs #28–#30).
- [x] Detect external active-target detach, fail in-flight/subsequent page and input operations with a typed target-closed error, and allow recovery by switching to another live target (follow-up PR #35; PR CI #190 and post-merge CI #191 passed).
- [x] Confirm popup adoption/closure and partial initialization do not leak listeners, timers, or stale sessions; failed target activation preserves the prior usable page (PRs #30–#31).

**Exit gate:** Lifecycle tests pass repeatedly without stale-session use, leaked listeners, or unhandled promise rejections.

### 3.4 Locator and interaction reliability
- [x] Locator Engine 2.0 regression tests are in CI.
- [x] Actionability regression tests cover hidden, disabled, read-only, detached, moving, obscured by overlays/sticky headers, editable, and supported open Shadow DOM cases.
- [x] Locator Review Agent tests run in CI.
- [x] Locator Self-Healing Engine tests run in CI.
- [x] Audit stale-node replacement, ambiguous matches, accessible-name support boundaries, and closed Shadow DOM limitations against the documented public contract; bounded actionability retries and no-replay-after-dispatch are covered (PR #32).

**Exit gate:** Every supported locator/action contract has positive, negative, and ambiguity coverage, with unsupported behavior documented.

### Alpha API error contract
- [x] Public typed error classes expose stable machine-readable codes for timeout, browser/target closed, strict locator, actionability, navigation, protocol, evaluation and validation failures (PR #33).
- [x] Errors preserve causes and structured diagnostic metadata; typed-error tests run in CI without recording typed input values.

### 3.5 CI and release integrity
- [x] CI builds TypeScript and runs the Chromium regression suites.
- [x] CI validates a clean consumer installation from the packed npm tarball.
- [x] CI verifies package contents and public API import.
- [x] Pin every GitHub Action to an immutable commit SHA and restrict failure artifacts to the local synthetic replay report (PR #34; PR CI #188 and post-merge CI #189 passed).
- [x] Verify release publishing is tag-only, requires a commit on `main` and an independently approved merged PR, and uses npm OIDC trusted publishing (PR #34; PR CI #188 and post-merge CI #189 passed).

**Exit gate:** Full CI and clean-consumer package validation pass; release workflow safeguards are reviewed.

## Stage 3 Definition of Done

Stage 3 may be approved only when all of the following are evidenced:

1. Every workstream exit gate is met, or a specific deferral has an explicitly accepted risk.
2. Full CI passes on the current `develop` head.
3. Three consecutive clean CI runs pass on `develop` (not retries of a failed run). Current evidence: **10 consecutive clean develop runs** — [#164](https://github.com/autonava/autonava/actions/runs/50942928950), [#167](https://github.com/autonava/autonava/actions/runs/50947658399), [#172](https://github.com/autonava/autonava/actions/runs/50948399963), [#175](https://github.com/autonava/autonava/actions/runs/50949062656), [#184](https://github.com/autonava/autonava/actions/runs/50950476336), [#186](https://github.com/autonava/autonava/actions/runs/50951622257), [#189](https://github.com/autonava/autonava/actions/runs/50952314120), [#191](https://github.com/autonava/autonava/actions/runs/50952957413), [ #197](https://github.com/autonava/autonava/actions/runs/50955293496), and [#199](https://github.com/autonava/autonava/actions/runs/50955952987) passed on their respective develop commits.
4. No known blocker or critical/high-severity reliability defect remains open.
5. Release notes, known limitations, and Alpha acceptance criteria are reviewed.
6. Maintainer explicitly approves the Stage 3 exit.

## Next execution order

1. Review the final open-issue list, known limitations, package contents and Alpha release notes.
2. Verify the npm registry's published `0.5.0-alpha.1` version and dist-tags; `develop` now prepares `0.5.0-alpha.2`.
3. Obtain explicit maintainer approval for Stage 3 exit and the Alpha release candidate.
4. Promote the reviewed release commit to `main`; the tag workflow independently requires a merged PR with final-head approval.
5. Push `v0.5.0-alpha.2` only after the main-branch release PR is approved and merged.

## Post-Alpha backlog

Persistent Locator Healing History (Level 2), which learns from successful locator recoveries across test executions, remains post-Alpha work and is not a Stage 3 or Alpha blocker.
