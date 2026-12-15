# AutoNava

**A new way to automate the web.**

AutoNava is an experimental, open-source browser automation engine developed independently on native browser protocols and DOM technologies.

## Principles

- Independent implementation: no Playwright, Cypress, Selenium or Puppeteer dependency.
- Native browser communication through a TypeScript CDP client over WebSocket.
- DOM-first automation using XPath, CSS, IDs, attributes and DOM metadata.
- Portable JSON workflows for recording and replaying supported browser interactions.
- Open development: issues, design discussions and contributions are welcome.

## Status

**Experimental alpha.** Chromium is the first target. AutoNava is not production-ready and has not completed a security audit or broad compatibility testing. APIs may change.

## Capabilities in the current development build

- Launch and control a local Chromium process.
- Navigate pages and communicate with Chromium through a native CDP client.
- Find elements by CSS, XPath, ID, name, class, text, test ID, ARIA label, placeholder and attributes.
- Click, type, clear, press keys, scroll and select options.
- Capture DOM metadata and candidate locators.
- Record selected user interactions to JSON and replay supported workflow actions.
- Generate HTML execution reports.
- Experimental traversal of open Shadow DOM roots.
- Wait for element presence, visibility, enabled state, text and URL.

## Requirements

- Node.js 22 or newer (uses Node's built-in WebSocket API).
- Chromium installed locally.
- npm.

## Build from source

```bash
git clone https://github.com/autonava/autonava.git
cd autonava
npm install
npm run build
npm run test:all
```

Set `CHROMIUM_PATH` if Chromium is not available on your PATH.

## Quick example

```ts
import { AutoNavaBrowser } from 'autonava-core';

const browser = await AutoNavaBrowser.launch({ headless: false });
try {
  await browser.open('https://example.com');
  await browser.waitForVisible({ type: 'css', value: 'h1' });
  console.log(await browser.getText({ type: 'css', value: 'h1' }));
} finally {
  await browser.close();
}
```

## Record and replay

```bash
npm run build
npm run record
```

Interact with the opened Chromium window and stop the recorder with Ctrl+C. New recordings are saved as `autonava-recording.json`. Replay with:

```bash
AUTONAVA_HEADLESS=true npm run replay -- ./autonava-recording.json
```

## Known limitations

- Chromium only; Firefox and Safari adapters are not implemented.
- Deep locator support is experimental and limited to open Shadow DOM roots in the current document. Closed roots and recursive iframe automation are not supported.
- Accessible-name metadata is an approximation, not a complete WAI-ARIA accessible-name implementation.
- Popup, download, tab, browser-context and frame lifecycle management need further work.
- Navigation and execution-context lifecycle need more stress testing on complex single-page applications.
- The project has not completed a security audit or broad cross-site compatibility test suite.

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
website/        Static project landing page
```

## Contributing and security

Read [CONTRIBUTING.md](CONTRIBUTING.md), follow [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md), and see [SECURITY.md](SECURITY.md). Do not submit credentials, session cookies or customer data in issues or test fixtures.

## License

MIT. See [LICENSE](LICENSE).

## Website

https://autonava.in
