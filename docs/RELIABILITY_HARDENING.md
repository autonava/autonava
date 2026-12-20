# Stage 3 — Reliability & CI Hardening

**Target:** Establish measurable reliability gates before the AutoNava Alpha release.

**Baseline:** `develop` at `3a0461624e914d400705eb5ab72323dbcda535f7` (CI run #54 passed on attempt 2).

This document is the Stage 3 execution plan. It does not declare the framework production-ready or claim that the checks below have already passed.

## Release principle

A green CI run proves that the current test suite passed once in the CI environment. Alpha readiness requires repeatable lifecycle behavior, deterministic failures, regression coverage for adverse conditions, and clear diagnostics.

No Playwright, Cypress, Selenium, Puppeteer, or equivalent browser-automation framework may be introduced as a runtime or test dependency. AutoNava continues to use its own TypeScript implementation over Chromium CDP and DOM APIs.

## Workstreams and acceptance criteria

### 3.1 CDP transport lifecycle

- [ ] Add bounded connection establishment and deterministic connection failure handling.
- [ ] Ensure every pending CDP command settles exactly once on response, timeout, socket error, or socket close.
- [ ] Handle synchronous WebSocket send failures without leaking pending entries or timers.
- [ ] Ensure event-listener exceptions cannot break message dispatch for unrelated listeners.
- [ ] Make close idempotent and verify pending commands reject promptly on shutdown.

**Exit gate:** Automated tests cover connect failure, command timeout, malformed messages, socket close with pending commands, send failure, and repeated close.

### 3.2 Chromium process and profile lifecycle

- [ ] Verify cleanup after executable-not-found, startup timeout, early process exit, and CDP connection failure.
- [ ] Verify repeated launch/close cycles do not leave Chromium child processes or temporary profiles behind.
- [ ] Verify shutdown escalates from graceful termination to forced termination within a bounded period.
- [ ] Preserve useful startup diagnostics without exposing secrets or unbounded stderr output.

**Exit gate:** Failure-path tests prove the child process is stopped and temporary profile is removed for every failed startup path.

### 3.3 Browser, tab, and execution-context stability

- [ ] Exercise navigation during locator and input operations.
- [ ] Exercise tab switching and closing while commands are pending.
- [ ] Validate execution-context invalidation and refresh after navigation, reload, and target changes.
- [ ] Verify popup timeout, popup adoption, and popup closure do not leave listeners, timers, or stale sessions.
- [ ] Ensure browser close remains safe after partial initialization and repeated calls.

**Exit gate:** Lifecycle regression tests pass repeatedly with no leaked listeners, stale-session use, or unhandled promise rejections.

### 3.4 Locator and interaction reliability

- [ ] Test elements replaced between locate and action (stale-node scenarios).
- [ ] Test hidden, disabled, detached, overlapping, and ambiguous elements.
- [ ] Verify click/type/clear/press report actionable errors rather than false success.
- [ ] Expand accessible-name and dynamic-DOM regression cases while documenting the supported ARIA subset.
- [ ] Add focused coverage for open Shadow DOM boundaries and unsupported closed-root behavior.

**Exit gate:** Each supported locator/action contract has positive, negative, and ambiguity coverage.

### 3.5 CI and release integrity

- [ ] Keep GitHub Actions on supported Node 24 action runtimes and Node.js 22 for the AutoNava runtime.
- [ ] Pin third-party actions to reviewed immutable commit SHAs where practical, with version comments for maintainability.
- [ ] Add deterministic CI checks for the new failure-path tests.
- [ ] Verify package contents, declarations, exports, and clean consumer installation.
- [ ] Keep alpha/beta publishing separate from ordinary CI; never publish from an unreviewed pull request.
- [ ] Capture actionable failure evidence without uploading secrets, browser profiles, or sensitive page data.

**Exit gate:** A clean CI run executes the full regression suite and package validation; a clean consumer project can install and import the package.

## Definition of Done for Stage 3

Stage 3 is complete only when:

1. All workstream exit gates above are met or explicitly documented as deferred with an accepted risk.
2. The full CI suite passes on the current `develop` head.
3. The full suite passes in at least three consecutive clean CI runs (not reruns of the same failed setup attempt).
4. No known blocker or critical/high-severity reliability defect remains open.
5. Release notes, known limitations, and Alpha acceptance criteria are reviewed.

## Execution order

1. CDP transport lifecycle and fault-injection tests.
2. Chromium process/profile cleanup and failure-path tests.
3. Browser/tab/navigation/execution-context lifecycle tests.
4. Locator and interaction edge-case regression tests.
5. CI hardening and clean-consumer package verification.

Work should be delivered as small pull requests targeting `develop`. Do not merge automatically; require maintainer review and explicit approval.

## Alpha follows Stage 3

After Stage 3 exit approval, Stage 4 is **Alpha Release**: freeze the initial feature set, publish a clearly labelled prerelease, verify installation in a clean project, invite a small group of early adopters, and collect structured feedback.

Beta follows Alpha feedback and fixes; it is not a substitute for the Alpha validation cycle.
