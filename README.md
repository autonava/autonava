# AutoNava

**A new way to automate the web.**

[![CI](https://github.com/autonava/autonava/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/autonava/autonava/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

AutoNava is an experimental, open-source browser automation engine developed independently on native browser protocols and DOM technologies.

## Principles

- Independent implementation: no Playwright, Cypress, Selenium or Puppeteer dependency.
- Native browser communication through a TypeScript CDP client over WebSocket.
- DOM-first automation using XPath, CSS, IDs, attributes and DOM metadata.
- Portable JSON workflows for recording and replaying supported browser interactions.
- Open development: issues, design discussions and contributions are welcome.

## Status

**Latest published pre-release: 0.5.0-alpha.1.** The `0.5.0-alpha.2` source candidate, including additional lifecycle, locator, error and release hardening, is merged into `main`; npm publication is pending the independent release approval and trusted-publisher workflow. Until that workflow succeeds, install the published `alpha.1` package. Chromium is the first target. AutoNava is not production-ready and has not completed a security audit or broad compatibility testing. APIs may change.

## Capabilities in this alpha

- Launch and control a local Chromium process.
- Navigate pages and communicate with Chromium through a native CDP client.
- Find elements by CSS, XPath, ID, name, class, text, test ID, ARIA label, placeholder and attributes.
- Click, type, clear, press keys, scroll, select options and submit HTML forms.
- Capture DOM metadata and candidate locators.
- Record selected user interactions to JSON and replay supported workflow actions.
- Generate HTML execution reports.
- Experimental traversal of open Shadow DOM roots.
- Wait for element presence, visibility, enabled state, text and URL.
- Wait for main-frame document navigation and same-document SPA route changes.
- Create, list, switch between and close Chromium tabs through native CDP targets.

## Install from npm

The currently indexed public package is `autonava-core@0.5.0-alpha.1`. Install that exact published version with:

```bash
npm install autonava-core@0.5.0-alpha.1
```

The `0.5.0-alpha.2` source is merged into `main` but is not published to npm yet. It is not installable from the public registry until the release workflow completes successfully. Verify the registry version and dist-tags with `npm view autonava-core versions --json` and `npm view autonava-core dist-tags --json` before selecting a release.

AutoNava requires Node.js 22 or newer and a local Chromium installation. See [NPM_PUBLISHING.md](NPM_PUBLISHING.md) for publishing status, installation verification and release instructions.

## Requirements

- Node.js 22 or newer (uses Node's built-in WebSocket API).
- Google Chrome or Chromium installed locally.
- npm.

On Windows, AutoNava automatically checks the standard Google Chrome locations under Program Files and LocalAppData. For a custom Chromium build or a non-standard installation, set `CHROMIUM_PATH` or pass `executablePath` to `AutoNavaBrowser.launch()`.

## Build and test from source

```bash
git clone https://github.com/autonava/autonava.git
cd autonava
npm install
npm run build
npm test
```

Set `CHROMIUM_PATH` if Chromium is not available on your PATH.

## Quick example from a source checkout

```ts
import { AutoNavaBrowser } from '../src/index.js';

const browser = await AutoNavaBrowser.launch({ headless: false });
try {
  await browser.open('https://example.com');
  await browser.waitForVisible({ type: 'css', value: 'h1' });

  // Arm the navigation listener before clicking a link that changes the page.
  const navigation = browser.waitForNavigation({ waitUntil: 'load', timeoutMs: 15000 });
  await browser.click({ type: 'css', value: 'a.next' });
  await navigation;
  console.log(await browser.getText({ type: 'css', value: 'h1' }));
} finally {
  await browser.close();
}
```

The package import is:

```ts
import { AutoNavaBrowser } from 'autonava-core';
```

## Actionability and interaction timeouts

Before clicking, typing or clearing, AutoNava waits for a unique target to be attached, visible, enabled/editable and geometrically stable. Clicks also wait for pointer interception to clear. The default readiness timeout is 3 seconds; override it per action:

```ts
await browser.click({ type: 'id', value: 'save' }, { timeoutMs: 5000 });
await browser.type({ type: 'id', value: 'email' }, 'qa@example.com', { timeoutMs: 2000 });
```

Readiness checks may be retried before an action is dispatched. AutoNava does not automatically replay a click or typing operation after dispatch begins, because the result may be uncertain and replaying could duplicate a side effect.

## Error handling

AutoNava exposes stable error classes and machine-readable `code` values so callers can distinguish timeouts, closed browser targets, strict-locator failures, actionability failures, navigation failures, protocol failures and invalid options.

```ts
import { AutoNavaTimeoutError } from 'autonava-core';

try {
  await browser.click({ type: 'id', value: 'save' }, { timeoutMs: 2000 });
} catch (error) {
  if (error instanceof AutoNavaTimeoutError) {
    console.error(error.code, error.details.lastActionabilityState);
  }
  throw error;
}
```

Error metadata is diagnostic context (operation, locator, target/session, timeout and last readiness condition); it does not include typed input values.

## Tab management

AutoNava can manage multiple Chromium tabs. The browser API controls one active tab at a time; switching tabs updates the active CDP session and locator engines.

```ts
const firstTab = browser.activePageId();
const secondTab = await browser.newPage('https://example.com');
console.log(await browser.listPages());

await browser.switchPage(firstTab);
await browser.switchPage(secondTab);
await browser.closePage(secondTab);
```

Closing the last active tab creates a replacement blank tab so the AutoNava browser connection remains usable. Stop an active recording before switching or closing its tab.

## Popup detection

AutoNava can detect a popup created by the active page and optionally adopt it as the active tab. Register the waiter **before** the click or script action that opens the popup.

```ts
const popupPromise = browser.waitForPopup({ timeoutMs: 10000 });
await browser.click({ type: 'id', value: 'open-report' });
const popup = await popupPromise;

console.log(popup.url);
console.log(await browser.getText({ type: 'css', value: 'h1' }));
```

By default, `waitForPopup()` switches AutoNava to the new page and accepts only targets whose Chromium opener ID matches the active page. Use `{ switchTo: false }` to observe the popup without changing the active tab.

Some Chromium versions or popup configurations may omit opener metadata (including `noopener` cases). To detect those targets, pass `{ allowUnverified: true }`. This is intentionally opt-in: when multiple pages are created concurrently, AutoNava cannot prove which opener-less target is the popup and may adopt an unrelated page.

## Record and replay

```bash
npm run build
npm run record
```

Interact with the opened Chromium window and stop the recorder with Ctrl+C. New recordings are saved as `autonava-recording.json`. Replay with:

```bash
AUTONAVA_HEADLESS=true npm run replay -- ./autonava-recording.json
```

## CI verification

Every push to `main` or `develop`, and pull request targeting `main`, `develop` or `stage3/**`, runs:
- TypeScript compilation and Chromium executable validation.
- Recorder, replay, navigation, tab and popup lifecycle regression tests.
- Execution-context recovery, external target-detach and atomic page-activation tests.
- Locator actionability, typed-error and release-workflow integrity tests.
- Clean consumer installation and npm package packing.

See [GitHub Actions](https://github.com/autonava/autonava/actions).

## Known limitations

- Chromium only; Firefox and Safari adapters are not implemented.
- Deep locator support is experimental and limited to open Shadow DOM roots in the current document. Closed roots and recursive iframe automation are not supported.
- Accessible-name metadata is an approximation, not a complete WAI-ARIA accessible-name implementation. Role/name matching supports common labels, `aria-label` and `aria-labelledby` patterns, but not every naming rule or hidden-reference edge case.
- Download management, isolated browser contexts and recursive iframe automation are not implemented yet.
- Popup detection verifies the Chromium opener relationship by default. The opt-in `allowUnverified: true` mode can detect targets without opener metadata (including some `noopener` cases), but may confuse an unrelated concurrently-created page with the popup.
- Navigation and execution-context lifecycle need more stress testing on complex single-page applications.
- The project has not completed a security audit or broad cross-site compatibility suite.

## Project structure

```text
src/
  browser/      Chromium lifecycle and public browser API
  cdp/          Native CDP WebSocket client
  dom/          Locator and DOM capture engines
  input/        Native CDP mouse and keyboard actions
  recorder/     Browser event recorder
  executor/     Workflow validation and replay
  reporting/    HTML execution reports
examples/       Quickstart, inspect, capture, record and replay
tests/          Recorder, replay and DOM smoke tests
```

## Contributing and security

Read [CONTRIBUTING.md](CONTRIBUTING.md), follow [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md), and see [SECURITY.md](SECURITY.md). Do not submit credentials, session cookies or customer data in issues or test fixtures.

## License

MIT. See [LICENSE](LICENSE).

## Website

[https://autonava.in](https://autonava.in)
