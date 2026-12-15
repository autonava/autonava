# Changelog

All notable AutoNava changes are documented here.

## [Unreleased]

### Added
- Main-frame navigation waiting for document commits, DOM content readiness and load completion.
- Same-document SPA route change detection for hash and History API navigation.
- Native Chromium tab listing, creation, switching and closing APIs.
- Safe replacement-tab creation when closing the last active tab.

### Fixed
- Make URL wait polling deterministic for global and sticky regular expressions without mutating caller-owned expressions.

## [Unreleased]

### Added
- Main-frame navigation waiting for document commits, DOM content readiness and load completion.
- Same-document SPA route change detection for hash and History API navigation.

### Fixed
- Make URL wait polling deterministic for global and sticky regular expressions without mutating caller-owned expressions.

## [Unreleased]

### Fixed
- Automatically detect Google Chrome in standard Windows installation locations when no executable path override is configured.
- Show actionable setup guidance if Chrome is not found on Windows.

### Tests
- Cover Windows Program Files, Program Files (x86), LocalAppData, explicit executable overrides and environment variable precedence.

## [Unreleased]

### Fixed
- Make URL wait polling deterministic for global and sticky regular expressions without mutating caller-owned expressions.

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
- The npm package has not yet been published.
