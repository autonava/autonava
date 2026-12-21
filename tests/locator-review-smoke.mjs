import assert from 'node:assert/strict';
import { AutoNavaBrowser } from '../dist/src/index.js';

const browser = await AutoNavaBrowser.launch({ headless: true });
try {
  await browser.setContent(`<!doctype html><html><body>
    <button data-testid="save-action">Save</button>
    <button data-test="legacy-action">Legacy test attribute</button>
    <button data-qa="qa-action">QA test attribute</button>
    <button id="submit-938475">Generated identifier only</button>
    <button>XPath fallback only</button>
    <button data-testid="duplicate-action">Duplicate</button>
    <button data-testid="duplicate-action">Duplicate again</button>
  </body></html>`);

  const report = await browser.reviewLocators();
  assert.equal(report.reviewedElements, 7);
  assert.ok(report.elementsWithRecommendations >= 7);
  assert.ok(report.qualityScore >= 0 && report.qualityScore <= 100);

  const save = report.items.find(item => item.element.text === 'Save');
  assert.equal(save?.recommended?.locator.type, 'testid');
  assert.ok(save?.recommended?.score > 0);

  // Every supported test attribute must produce a locator that the public
  // LocatorEngine can resolve to exactly one element.
  for (const value of ['save-action', 'legacy-action', 'qa-action']) {
    const matches = await browser.find({ type: 'testid', value });
    assert.equal(matches.length, 1, `testid locator should resolve ${value}`);
  }

  const generated = report.items.find(item => item.element.text === 'Generated identifier only');
  assert.ok(generated);
  assert.notEqual(generated.recommended?.locator.type, 'id');
  assert.ok(generated.findings.some(finding => finding.code === 'DYNAMIC_IDENTIFIER'));
  assert.ok(
    generated.recommended?.locator.type !== 'xpath' ||
    !generated.recommended.locator.value.includes('@id='),
    'XPath fallback for a generated ID must not depend on that ID'
  );

  const xpathOnly = report.items.find(item => item.element.text === 'XPath fallback only');
  assert.equal(xpathOnly?.recommended?.locator.type, 'xpath');
  assert.ok(xpathOnly?.findings.some(finding => finding.code === 'WEAK_FALLBACK_ONLY'));

  const duplicate = report.items.find(item => item.element.text === 'Duplicate');
  assert.ok(duplicate?.findings.some(finding => finding.code === 'AMBIGUOUS_CANDIDATE'));

  await browser.setContent('<!doctype html><html><body></body></html>');
  const emptyReport = await browser.reviewLocators();
  assert.equal(emptyReport.reviewedElements, 0);
  assert.equal(emptyReport.elementsWithRecommendations, 0);
  assert.equal(emptyReport.issueCount, 0);
  assert.equal(emptyReport.qualityScore, 100);

  console.log('AutoNava Locator Review Engine smoke tests: PASS');
} finally {
  await browser.close();
}
