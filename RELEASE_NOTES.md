# AutoNava v0.5.0-alpha.1

**Status:** Pre-release candidate  
**Target browser:** Chromium  
**Runtime:** Node.js 22+  
**License:** MIT

## Highlights

- Native CDP transport and Chromium process lifecycle.
- XPath/CSS/ID/name/text locator support.
- DOM metadata capture and candidate locator generation.
- Native mouse and keyboard actions.
- Interaction recording to JSON.
- JSON workflow validation and replay.
- HTML execution reporting.
- Experimental open Shadow DOM traversal and wait conditions.

## Verification

The GitHub Actions workflow completed successfully on commit `9a1da72b1a27f01f7a51e9a20e172961e415cb3b`:
- TypeScript build.
- Recorder smoke test.
- Workflow replay smoke test.
- DOM and wait-condition smoke test.

## Known limitations

- Chromium only.
- No Firefox or Safari adapters.
- No recursive iframe automation or closed Shadow DOM support.
- Accessible-name computation is not fully WAI-ARIA compliant.
- No formal security audit.

## Installation

The npm package has not yet been published. Build from the source repository:

```bash
git clone https://github.com/autonava/autonava.git
cd autonava
npm install
npm run build
npm test
```

Do not use this alpha for production workloads involving credentials, financial transactions or regulated data.
