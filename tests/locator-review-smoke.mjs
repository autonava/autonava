import assert from 'node:assert/strict';
import { AutoNavaBrowser } from '../dist/src/index.js';

const browser = await AutoNavaBrowser.launch({ headless: true });
try {
  await browser.setContent(`<!doctype html><html><body>
    <button data-testid="save-action">Save</button>
    <button class="generated-action-938475">Generated</button>
    <button data-testid="duplicate-action">Duplicate</button><button data-testid="duplicate-action">Duplicate again</button>
  </body></html>`);

  const report = await browser.reviewLocators();
  assert.ok(report.reviewedElements >= 4);
  assert.ok(report.elementsWithRecommendations >= 2);
  assert.ok(report.qualityScore >= 0 && report.qualityScore <= 100);

  const save = report.items.find(item => item.element.text === 'Save');
  assert.equal(save?.recommended?.locator.type, 'testid');
  assert.ok(save?.recommended?.score);

  assert.ok(report.items.some(item => item.findings.some(finding =>
    finding.code === 'NO_UNIQUE_LOCATOR' || finding.code === 'AMBIGUOUS_CANDIDATE'
  )));

  console.log('AutoNava Locator Review Engine smoke tests: PASS');
} finally {
  await browser.close();
}
