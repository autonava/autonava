# Contributing to AutoNava

Thank you for considering a contribution.

## Development setup

- Node.js 22+
- npm
- Chromium

```bash
git clone https://github.com/autonava/autonava.git
cd autonava
npm install
npm run build
npm test
```

Set `CHROMIUM_PATH` to your Chromium executable if it is not available on PATH.

## Project principles

- Keep the core implementation independent of Playwright, Cypress, Selenium and Puppeteer.
- Use native browser protocols and DOM interfaces.
- Keep protocol transport, browser lifecycle, locator resolution, actions, recording and replay separate.
- Prefer deterministic behavior and explicit errors to silent locator guessing.
- Redact credentials and other sensitive values from recorder output and test artifacts.

## Pull requests

1. Open an issue for substantial changes before implementation.
2. Keep changes focused and include tests.
3. Run `npm run build` and `npm test`.
4. Document browser-specific behavior and known limitations.
5. Do not include cookies, credentials, customer data or private application URLs in fixtures.

All contributions are subject to the MIT license in this repository.
