# Preparing an AutoNava npm release

See [NPM_PUBLISHING.md](NPM_PUBLISHING.md) for the complete first-publication, trusted-publishing, verification and user-distribution procedure.

## Before the first publish

1. Confirm `autonava-core` is available on npm and that the publishing account is the intended long-term owner.
2. Review package contents with `npm pack --dry-run`.
3. Run `npm test` and confirm all Chromium smoke tests pass.
4. Review README, changelog, license, security policy and known limitations.
5. Sign in to npm, verify `npm whoami`, and enable interactive two-factor authentication for writes.
6. Use the initial human-driven publish to create the npm package. Do not create the GitHub trusted-publisher configuration before the package exists.

## First alpha publication

From the repository root, after the package-name check and all tests:

```bash
npm login
npm whoami
npm pack --dry-run
npm publish --tag alpha
```

The current package is unscoped (`autonava-core`), so npm makes it public by default. The alpha dist-tag avoids making a prerelease the default `latest` version.

## Subsequent releases

After the first publication, configure npm Trusted Publishing for GitHub Actions:

- GitHub owner: `autonava`
- Repository: `autonava`
- Workflow filename: `publish.yml`
- Allowed operation: `npm publish`
- Environment: leave blank unless the workflow is deliberately updated to use one.

The `.github/workflows/publish.yml` workflow validates the pushed `v*` tag against `package.json`, installs Chromium, runs tests, inspects the npm package contents and publishes using OIDC.

For each subsequent release, increment `package.json` to a never-before-published version, update `CHANGELOG.md`, merge the change to `main`, then push a matching tag. Example:

```bash
git tag v0.5.0-alpha.2
git push origin v0.5.0-alpha.2
```

The workflow uses `alpha`, `beta` or `rc` as the npm dist-tag for prereleases and `latest` for stable versions.

## GitHub release and announcement

After the npm publish workflow succeeds, create a GitHub release for the same tag, mark prereleases as pre-release, and use `RELEASE_NOTES.md` as the starting point. Verify installation in a clean consumer project before sharing the npm package page.

Never reuse a published npm version. Never commit or share npm passwords, one-time codes or access tokens.
