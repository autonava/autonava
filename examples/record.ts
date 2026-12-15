import { AutoNavaBrowser } from '../src/index.js';

const browser = await AutoNavaBrowser.launch({ headless: false });
try {
  const demoHtml = `<!doctype html><html><head><title>AutoNava Recorder Demo</title><meta charset="utf-8"></head><body style="font:16px sans-serif;max-width:680px;margin:48px auto;padding:0 20px"><h1>AutoNava Recorder Demo</h1><p>Interact with this page to generate a workflow.</p><label for="fullName">Full name</label><input id="fullName" name="fullName" placeholder="Enter your name" data-testid="full-name"><br><br><label for="country">Country</label><select id="country" name="country"><option value="">Choose one</option><option value="IN">India</option><option value="US">United States</option></select><p><label><input id="terms" type="checkbox"> Accept terms</label></p><button id="saveButton" type="button" onclick="document.querySelector('#result').textContent='Saved '+document.querySelector('#fullName').value">Save</button><p id="result" aria-live="polite"></p></body></html>`;
  await browser.open('about:blank');
  await browser.setContent(demoHtml);
  console.log('Recorder active. Enter a name, choose a country, check terms and click Save. Press Ctrl+C to stop.');
  await browser.startRecording({ onStep: step => console.log('[RECORDED]', step.action, step.locator?.value ?? step.url) });
  await new Promise<void>(resolve => {
    process.once('SIGINT', resolve);
    process.once('SIGTERM', resolve);
  });
  const steps = await browser.stopRecording();
  await browser.saveRecording('autonava-recording.json');
  console.log(`Saved ${steps.length} steps to autonava-recording.json`);
} finally {
  await browser.close();
}
