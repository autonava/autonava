import { AutoNavaBrowser, WorkflowExecutor } from '../src/index.js';

const workflowPath = process.argv[2] ?? 'autonava-recording.json';
const browser = await AutoNavaBrowser.launch({ headless: process.env.AUTONAVA_HEADLESS === 'true' });
try {
  const executor = new WorkflowExecutor(browser);
  const result = await executor.replayFile(workflowPath, {
    stepTimeoutMs: 10000, actionDelayMs: 150,
    screenshotDirectory: 'autonava-failures', reportPath: 'autonava-report.html',
    onStep: step => console.log(`[AutoNava ${step.status.toUpperCase()}] #${step.index} ${step.action} (${step.durationMs}ms)${step.error ? `: ${step.error}` : ''}`)
  });
  console.log(`Replay complete: ${result.passed} passed, ${result.failed} failed, ${result.skipped} skipped`);
  if (result.failed > 0) process.exitCode = 1;
} finally {
  await browser.close();
}
