# Preparing an AutoNava npm alpha release

This document describes the manual release checklist. A release or npm publication is not performed automatically by this repository.

## Before publishing

1. Confirm the exact package name is available and controlled by the AutoNava maintainers.
2. Review the package contents with `npm pack --dry-run`.
3. Run CI and confirm all Chromium smoke tests pass.
4. Review README, changelog, license, security policy and known limitations.
5. Confirm the npm organization/account has 2FA and appropriate maintainer access.
6. Verify the intended npm provenance/trusted-publishing configuration.

## Publish

After confirming npm package ownership and authentication:

```bash
npm pack --dry-run
npm publish --access public --tag alpha
```

The package version is maintained in `package.json`. Never reuse an already-published version.

## GitHub release

Create a GitHub pre-release using tag `v0.5.0-alpha.1`, target branch `main`, and the release notes in `RELEASE_NOTES.md`. Attach the npm tarball only after it has been built and inspected.

## After publishing

- Verify the package page and installation from a clean Node.js 22 project.
- Confirm package contents, exports and TypeScript declarations.
- Announce the release as experimental alpha, not production-ready.
