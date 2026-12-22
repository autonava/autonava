# Publishing AutoNava to npm

This guide records the existing public Alpha package and the secure, repeatable publishing process for the next prerelease.

## Current package status

- Package name: `autonava-core` (unscoped npm package)
- Last indexed public version: `0.5.0-alpha.1`
- Next repository candidate: `0.5.0-alpha.2`
- GitHub repository: https://github.com/autonava/autonava
- npm package page: https://www.npmjs.com/package/autonava-core

A public package index currently lists `autonava-core@0.5.0-alpha.1` as published. Verify the official registry state and dist-tags before release work:

```bash
npm view autonava-core versions --json
npm view autonava-core dist-tags --json
npm view autonava-core@0.5.0-alpha.1 version
```

The `main` source includes the Alpha 2 reliability changes beyond the published `alpha.1` tarball. The next release candidate is `0.5.0-alpha.2`; it is not published yet, and its matching tag must not be pushed until the release follow-up PR has an independent trusted final-head approval. Never attempt to republish an existing version.

## 1. Verify npm maintainer access

1. Sign in to the npm account that owns `autonava-core`.
2. Verify the account email and confirm `npm whoami` reports the intended maintainer.
3. Keep two-factor authentication enabled for account writes. Never paste an npm password, one-time code or access token into GitHub issues, source files or chat.
4. Confirm the account can view package settings and configure a trusted publisher.

Verify the CLI is logged in:

```bash
npm login
npm whoami
```

Use the npm account to manage package ownership and trusted-publisher settings. The release workflow publishes through GitHub OIDC; do not add a long-lived npm write token to GitHub secrets.

## 2. Verify the release candidate locally

Use Node.js 22 or newer and install Chromium. From a clean checkout of the exact commit you intend to publish:

```bash
git clone https://github.com/autonava/autonava.git
cd autonava
git checkout main
npm install
npm test
npm pack --dry-run
```

Review the pack output. The published package should contain the compiled `dist/` files, declarations, README, license and changelog. It should not contain test fixtures, credentials, local environment files or unrelated development files.

To create and inspect the local tarball:

```bash
npm pack
```

The tarball can be installed into a separate test project before publishing:

```bash
mkdir ../autonava-consumer-check
cd ../autonava-consumer-check
npm init -y
npm install ../autonava/autonava-core-0.5.0-alpha.2.tgz
```

Use the actual tarball path and filename produced by `npm pack`.

## 3. Publish the next alpha version

The next candidate is `0.5.0-alpha.2`. Do not publish it from a local checkout or reuse `0.5.0-alpha.1`. Merge the reviewed release changes to `main`, verify the npm trusted publisher is configured, then push the matching tag `v0.5.0-alpha.2`. The repository's `publish.yml` workflow performs the build, Chromium tests, package inspection and OIDC-backed publication.

The workflow derives the npm dist-tag from the prerelease identifier (`alpha` for `0.5.0-alpha.2`), keeping it separate from the default `latest` tag. After the workflow succeeds, verify:

```bash
npm view autonava-core version
npm view autonava-core dist-tags --json
npm view autonava-core@0.5.0-alpha.2 version
```

The public package page is https://www.npmjs.com/package/autonava-core.

## 4. Verify installation as an ordinary user

Test from a brand-new project, not from the AutoNava source checkout:

```bash
mkdir autonava-user-test
cd autonava-user-test
npm init -y
npm install autonava-core@0.5.0-alpha.2
```

Create a small `smoke.mjs` file:

```js
import { AutoNavaBrowser } from 'autonava-core';

const browser = await AutoNavaBrowser.launch({ headless: true });
try {
  await browser.open('https://example.com');
  await browser.waitForVisible({ type: 'css', value: 'h1' });
  console.log(await browser.getText({ type: 'css', value: 'h1' }));
} finally {
  await browser.close();
}
```

Run it with:

```bash
node smoke.mjs
```

The user must have Node.js 22+ and a local Chromium installation. AutoNava does not download or bundle Chromium for the user.

## 5. Verify secure publishing configuration

The package already exists on npm. Confirm the following trusted-publisher configuration is present; if it is not, configure it before creating the next release:

1. Open the `autonava-core` package on npmjs.com.
2. Go to **Settings → Trusted Publisher**.
3. Select **GitHub Actions**.
4. Enter the GitHub organization/user `autonava`.
5. Enter repository `autonava`.
6. Enter workflow filename `publish.yml` (filename only).
7. Leave the environment blank; this repository's publishing workflow does not currently use a GitHub environment.
8. Allow the trusted publisher to run **npm publish**.

The repository contains `.github/workflows/publish.yml`. It runs only when a `v*` tag is pushed, verifies that the tagged commit is reachable from `main`, requires an associated merged pull request with an approval from someone other than the PR author on the final PR head commit, verifies that the tag matches `package.json`, runs the Chromium tests and publishes using GitHub OIDC. It does not run for pull-request events or manual dispatch. No long-lived npm write token is needed.

For npm trusted publishing, the workflow uses GitHub's `id-token: write` permission, a GitHub-hosted runner, Node 22 and npm CLI 11.5.1 (pinned). GitHub Actions dependencies in both workflows are pinned to immutable commit SHAs. npm automatically creates provenance attestations when the trusted-publishing conditions are met.

Because the initial package publication already exists, trusted publishing can be configured now. Complete the first trusted publish within the configuration's validity window shown by npm.

## 6. Publish subsequent versions

Every npm version is immutable. Before each release:

1. Choose a new version that has never been published.
2. Update `version` in `package.json` and the changelog.
3. Merge the release changes to `main`.
4. Create a Git tag whose version exactly matches `package.json`, with a leading `v`.
5. Push the tag to GitHub.

For example, after `0.5.0-alpha.2`, the next alpha could be `0.5.0-alpha.3`:

```bash
git checkout main
git pull
# Update package.json and CHANGELOG.md to 0.5.0-alpha.3, then commit and merge.
git tag v0.5.0-alpha.3
git push origin v0.5.0-alpha.3
```

The publishing workflow derives the npm dist-tag from the prerelease identifier: `alpha`, `beta`, `rc`, or `latest` for a stable version. Review the GitHub Actions run and verify the resulting npm version and dist-tag after each publication. The release workflow fails closed if the tag is not on `main` or the merged release PR lacks a final-head approval.

## 7. Share AutoNava with testers and users

After the alpha has been published, share these:

- npm install command: `npm install autonava-core@0.5.0-alpha.2` (after the release workflow succeeds)
- npm package page: https://www.npmjs.com/package/autonava-core
- source code and issues: https://github.com/autonava/autonava
- project website: https://autonava.in

Describe this as an experimental Chromium-only alpha. Mention the Node.js and Chromium prerequisites and link to the README's known limitations. Ask early users to report reproducible issues with Node version, Chromium version, operating system and a minimal test example. They should not attach credentials, session cookies or customer data.

## Important release safeguards

- Never reuse an npm version that has already been published.
- Do not publish until the package name and ownership have been confirmed.
- Do not commit npm tokens, passwords, OTP codes or `.npmrc` credentials.
- Run the package from a clean consumer project before announcing it.
- The CI workflow uploads only the replay HTML report generated from its local synthetic fixture on failure; screenshots and arbitrary failure directories are deliberately excluded.
- Release tags must point to commits on `main` that came from a merged, independently approved pull request.
- Keep alpha/beta/rc releases off the `latest` tag until the project is ready for a stable release.
