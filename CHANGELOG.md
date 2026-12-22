# Changelog

All notable AutoNava changes are documented here.

## [Unreleased]

## [0.5.0-alpha.2] - 2026-12-22

### Added
- Stable typed AutoNava errors with machine-readable codes and diagnostic metadata.
- Bounded actionability readiness waits and per-action timeout options for click, type and clear.
- Main-frame navigation waiting for document commits, DOM content readiness and load completion.
- Same-document SPA route change detection for hash and History API navigation.
- Native Chromium tab listing, creation, switching and closing APIs.
- Automatic popup detection and optional adoption using Chromium target opener relationships.

### Fixed
- Recover invalidated execution contexts after navigation and reload; serialize concurrent recovery and clean page-context listeners on shutdown.
- Detect externally detached active targets, reject in-flight and subsequent page/input operations with a typed target-closed error, and allow switching to another live page.
- Preserve the previous active page session when destination tab activation fails during initialization.
- Retry transient locator readiness conditions only before action dispatch; never replay a potentially dispatched click.
- Make URL wait polling deterministic for global and sticky regular expressions without mutating caller-owned expressions.
- Automatically detect Google Chrome in standard Windows installation locations when no executable path override is configured.
- Show actionable setup guidance if Chrome is not found on Windows.

### Tests
- Cover typed error codes, causes and diagnostic metadata.
- Cover delayed actionability readiness, moving geometry, overlay and sticky-header interception, stale-node replacement and closed Shadow DOM boundaries.
- Cover Windows Chrome path discovery and environment variable precedence.
- Cover document/SPA navigation, browser tab lifecycle, popup detection, external target detach and failure-safe page activation.
- Cover immutable CI action pins, sanitized failure artifacts, reviewed release tags and clean consumer package installation.

## [0.5.0-alpha.1] - 2026-12-15

### Added
- Native Chromium launcher and CDP WebSocket client.
- DOM locator engine for XPath, CSS, IDs, names, classes, text and common attributes.
- DOM capture with element metadata and ranked locator candidates.
- Native mouse and keyboard interactions.
- Browser interaction recorder with JSON workflow export.
- Workflow validation and replay engine.
- HTML execution reports and failure screenshots.
- Experimental open Shadow DOM traversal and DOM wait conditions.
- GitHub Actions CI for build, recorder, replay and DOM smoke tests.

### Notes
- This is an experimental alpha, not a stable release.
- Chromium is the only supported browser in this release.
- Firefox, Safari, recursive iframe automation, closed Shadow DOM and production-grade accessibility-name computation are not implemented.
- The initial public npm package is `0.5.0-alpha.1`; this release contains the subsequent reliability hardening.
