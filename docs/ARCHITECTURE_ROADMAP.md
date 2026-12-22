# AutoNava Architecture Roadmap

**Status:** Phase A implementation complete; final Alpha acceptance approval pending  
**Target branch:** `develop`  
**Purpose:** Record accepted architectural recommendations for implementation during Alpha hardening and after Alpha, before the Beta release.

This roadmap captures architectural direction. It does not authorize expanding the Alpha scope or replacing working components without evidence. Existing functionality and regression coverage must be reused and extended rather than duplicated.

## Architecture guardrails

- AutoNava remains an independent TypeScript browser automation framework built on Chromium CDP and native browser/DOM APIs.
- Do not add Playwright, Cypress, Selenium, Puppeteer, or equivalent browser-automation frameworks as runtime or test dependencies.
- Preserve existing public API behavior during internal refactoring. Introduce compatibility facades or deprecation periods for breaking changes.
- Prefer incremental, test-backed changes over broad rewrites.
- Every lifecycle or actionability change must include deterministic regression tests and pass the full CI suite.
- Do not treat future cross-browser support as a reason to weaken or complicate the Chromium implementation prematurely.
- Keep the existing post-Alpha Level 2 Persistent Locator Healing History out of Alpha commitments.

## Phase A — Alpha implementation and release hardening

**Goal:** Complete reliability work needed for a dependable Chromium Alpha. Avoid major public API redesign.

**Implementation status (2026-12-22):** A1 page lifecycle/session safety, A2 actionability reliability, and A3 typed failure semantics are implemented and merged. A4 engineering evidence is recorded in `docs/RELIABILITY_HARDENING.md`; the remaining gate is explicit maintainer approval and the reviewed release promotion.

### A1. Page lifecycle and session safety — implemented (PRs #28–#31 and #35)
- Complete the outstanding lifecycle audit documented in `docs/RELIABILITY_HARDENING.md`.
- Test navigation, reload, tab switching, popup adoption/closure, and target closure during in-flight locator and input operations.
- Verify execution-context invalidation and refresh behavior after navigation and target changes.
- Verify partial page initialization cannot publish a half-ready active page or leak listeners, timers, or stale sessions.
- Keep all page-bound operations gated by transition readiness and reject new transitions after shutdown.
- Add regression coverage for stale results and page-generation changes where needed.

### A2. Actionability reliability — implemented (PR #32)
- Build on the existing Locator Engine and actionability implementation; do not create a parallel engine.
- Progressively add bounded readiness retries for attachment, visibility, non-zero geometry, enabled/editable state, stability, and pointer interception.
- Enforce locator uniqueness according to the documented strictness contract.
- Use configurable operation timeouts and report the last failed readiness condition.
- Retry readiness checks before dispatch. Do not blindly replay an action after dispatch when its outcome may be uncertain or the action may have side effects.
- Cover moving elements, overlays, sticky headers, detachment/replacement, and timeout diagnostics with regression tests.

### A3. Typed failure semantics — implemented (PR #33)
- Introduce a common AutoNava error base and stable machine-readable error codes.
- Add focused error types for timeout, closed target, strict locator violations, actionability, navigation, and protocol failures.
- Preserve original causes and attach relevant structured metadata when available: operation, locator, page URL, elapsed time, target/session identifiers, CDP method, and last actionability state.
- Migrate existing errors incrementally without breaking existing message-based consumers unnecessarily.

### A4. Alpha exit criteria — final acceptance pending
- Complete the unchecked Stage 3 reliability and release gates in `docs/RELIABILITY_HARDENING.md`, or explicitly document and accept any deferred risk.
- Require full CI success and the documented consecutive clean-run evidence on the current `develop` head.
- Verify package contents, clean consumer installation, release workflow safeguards, and known limitations.
- Do not make PageSession, a unified injected runtime, the new public API, or cross-browser support Alpha blockers unless a concrete release-blocking defect requires a narrowly scoped part of that work.

## Phase B — Post-Alpha architecture, before Beta

**Goal:** Reduce architectural coupling and establish maintainable internal boundaries while retaining Chromium as the supported implementation.

### B1. PageSession abstraction
- Introduce an explicit internal PageSession to group target/session identity, execution context, main-frame information, navigation metadata, generation, and page-bound engines.
- Publish/swap the active session only after attach, required CDP domains, execution context, and engine initialization have succeeded.
- Keep session identity stable; update navigation-dependent frame/loader metadata through controlled lifecycle handling rather than pretending all fields are immutable.
- Ensure operations capture and validate the session/generation they started against.
- Preserve the existing NovaBrowser facade while migrating internals.

### B2. Shared injected browser runtime
- Consolidate duplicated DOM utilities currently maintained by locator, input, DOM capture, and recorder scripts.
- Establish a versioned internal runtime with a typed host-facing contract.
- Provide shared capabilities for locator resolution, element description, actionability inspection, and DOM capture.
- Keep capabilities modular; do not create one monolithic script or force recorder-specific behavior into locator code.
- Define installation and reinjection behavior across new documents, navigation, isolated worlds, and target changes.
- Add runtime-level tests and parity tests to prevent behavior drift between consumers.

### B3. CDP typing, observability, and diagnostics
- Replace broad `any` usage in the CDP event surface with types for the protocol methods/events AutoNava uses.
- Add an observable client error channel for listener exceptions, including event name and session context.
- Preserve transport resilience: one listener failure must not prevent other listeners or transport cleanup from running.
- Record optional command diagnostics such as method, session, duration, outcome, and timeout/failure category.
- Prefer focused protocol types for used methods before considering generation of the entire CDP schema.

### B4. Cancellation and timeout model
- Support per-operation timeout configuration where it improves the public contract.
- Propagate cancellation through AutoNava-owned asynchronous work and reject stale results using page generation/session validation.
- Document that timing out a local promise does not necessarily cancel a CDP command already sent.
- Use protocol-specific interruption only where its semantics are understood and safe. Do not treat `Runtime.terminateExecution` as a universal cancellation mechanism.
- Test cancellation, timeout, late responses, cleanup, and subsequent command usability.

### B5. Internal Browser / Context / Page / Locator boundaries
- Refactor responsibilities internally toward Browser, BrowserContext, Page, and Locator ownership.
- Keep NovaBrowser as a compatibility facade during migration.
- Move page-scoped concerns (input, DOM capture, recording, navigation) behind page-oriented internal boundaries.
- Do not expose a new public API until lifecycle semantics, compatibility strategy, and test coverage are established.

## Phase C — Beta framework capabilities

**Goal:** Expand the framework surface only after the internal page/session model is proven.

- Introduce a public Browser / BrowserContext / Page / Locator API with documented compatibility and migration guidance.
- Add isolated browser contexts and parallel page execution only after isolation and concurrency guarantees are tested.
- Establish explicit Frame/iframe ownership and locator scoping.
- Define a narrow BrowserProtocol boundary around operations that genuinely need protocol portability.
- Keep Chromium CDP as the first implementation. Evaluate WebDriver BiDi as a future adapter based on concrete browser-support requirements and protocol capability gaps.
- Do not build speculative adapters or constrain Chromium-only functionality before there is a supported second-browser implementation.

## Cross-cutting acceptance criteria

Every roadmap item must:
1. Have a clear problem statement and measurable acceptance criteria.
2. Include positive, negative, race-condition, and cleanup tests where applicable.
3. Preserve documented API behavior or include an explicit migration plan.
4. Avoid duplicate engines and unnecessary abstractions.
5. Pass TypeScript build, targeted tests, full CI, and package-consumer validation where relevant.
6. Update documentation and known limitations.

## Explicitly deferred work

- Level 2 Persistent Locator Healing History: learn from successful locator recoveries across test executions. This remains post-Alpha work and must not become an Alpha release commitment.
- Cross-browser adapters beyond Chromium: evaluate only as part of Beta capability planning, after the protocol boundary and supported browser requirements are clear.
- Large-scale public API redesign: defer until the internal Browser/Context/Page boundaries are stable.

## Suggested implementation order

1. Finish Alpha lifecycle and release gates.
2. Harden actionability and typed failures as required for Alpha stability.
3. After Alpha, implement PageSession.
4. Consolidate the injected runtime incrementally.
5. Improve CDP typing, diagnostics, and cancellation.
6. Establish internal Browser/Context/Page boundaries while preserving NovaBrowser compatibility.
7. Define Beta public API and evaluate contexts, frames, parallelism, and BiDi against concrete requirements.

**Change control:** This roadmap is a planning record, not a mandate to implement every item immediately. Reassess priorities against Alpha feedback, test evidence, and Beta requirements before each workstream begins.
