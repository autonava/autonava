# Publishing AutoNava to npm

This guide covers the first public alpha publication and the secure, repeatable publishing process for later releases.

## Current package status

- Package name: `autonava-core` (unscoped npm package)
- Current package version: `0.5.0-alpha.1`
- GitHub repository: https://github.com/autonava/autonava
- npm status: not published yet

The package name is globally shared on npm. Check that it is available and that no unrelated package already owns it before attempting the first publish:

```bash
npm view autonava-core name
```

If npm returns package metadata, inspect it carefully before proceeding. A not-found response means no package is currently returned for that name, but the registry's publish operation is the final availability check. Do not change the package name after the first successful publish.

## 1. Prepare an npm maintainer account

1. Sign in or create the npm account that will own the first publication.
2. Verify the account email.
3. Enable two-factor authentication for account writes. Prefer interactive 2FA for the first publish; never paste an npm password, one-time code or access token into GitHub issues, source files or chat.
4. Make sure the account is the intended long-term owner of the AutoNava package.

Verify the CLI is logged in:

```bash
npm login
npm whoami
```

npm requires 2FA or an appropriately configured granular access token to publish. Interactive 2FA is the recommended option for the initial human-driven publication.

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
npm install ../autonava/autonava-core-0.5.0-alpha.1.tgz
```

Use the actual tarball path and filename produced by `npm pack`.

## 3. Publish the first alpha version

The first version must be published by an authorised npm maintainer. Return to the AutoNava repository root and run:

```bash
npm publish --tag alpha
```

AutoNava currently uses the unscoped name `autonava-core`; unscoped npm packages are public by default, so `--access public` is not required. The `alpha` tag keeps this prerelease separate from the default `latest` tag.

Verify the publication:

```bash
npm view autonava-core version
npm view autonava-core dist-tags
npm view autonava-core@alpha version
```

The public package page will be:

https://www.npmjs.com/package/autonava-core

## 4. Verify installation as an ordinary user

Test from a brand-new project, not from the AutoNava source checkout:

```bash
mkdir autonava-user-test
cd autonava-user-test
npm init -y
npm install autonava-core@alpha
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

## 5. Set up secure publishing for future releases

After the first package has been created on npm:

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

Do not configure the npm trusted publisher until the first publication exists. Complete its first trusted publish within the configuration's validity window shown by npm.

## 6. Publish subsequent versions

Every npm version is immutable. Before each release:

1. Choose a new version that has never been published.
2. Update `version` in `package.json` and the changelog.
3. Merge the release changes to `main`.
4. Create a Git tag whose version exactly matches `package.json`, with a leading `v`.
5. Push the tag to GitHub.

For example, after the initial `0.5.0-alpha.1` publish, the next alpha could be `0.5.0-alpha.2`:

```bash
git checkout main
git pull
# Update package.json and CHANGELOG.md to 0.5.0-alpha.2, then commit and merge.
git tag v0.5.0-alpha.2
git push origin v0.5.0-alpha.2
```

The publishing workflow derives the npm dist-tag from the prerelease identifier: `alpha`, `beta`, `rc`, or `latest` for a stable version. Review the GitHub Actions run and verify the resulting npm version and dist-tag after each publication. The release workflow fails closed if the tag is not on `main` or the merged release PR lacks a final-head approval.

## 7. Share AutoNava with testers and users

After the alpha has been published, share these:

- npm install command: `npm install autonava-core@alpha`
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
