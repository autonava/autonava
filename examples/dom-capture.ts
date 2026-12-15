import { AutoNavaBrowser } from '../src/index.js';

const browser = await AutoNavaBrowser.launch({ headless: false });
try {
  await browser.open('https://example.com');
  const elements = await browser.captureDOM({ includeAll: false, includeHierarchy: true, limit: 200 });
  console.log(`Captured ${elements.length} interactive elements`);
  for (const element of elements.slice(0, 10)) {
    console.log({ tag: element.tagName, text: element.text, role: element.accessible.role,
      accessibleName: element.accessible.name,
      bestLocator: element.locatorCandidates.find(candidate => candidate.unique) });
  }
} finally {
  await browser.close();
}
