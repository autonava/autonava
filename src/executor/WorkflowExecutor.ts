import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { NovaBrowser } from '../browser/NovaBrowser.js';
import type { Locator } from '../dom/LocatorEngine.js';
import type { RecordedStep } from '../recorder/Recorder.js';
import { validateWorkflow, type NovaWorkflow } from './Workflow.js';
import { generateHtmlReport, type WorkflowReport } from '../reporting/HtmlReport.js';

export interface ReplayOptions {
  stepTimeoutMs?: number;
  actionDelayMs?: number;
  continueOnError?: boolean;
  screenshotDirectory?: string;
  reportPath?: string;
  onStep?: (result: StepResult) => void;
}

export interface StepResult {
  index: number;
  action: string;
  status: 'passed' | 'failed' | 'skipped';
  startedAt: string;
  durationMs: number;
  url: string;
  locator?: Locator;
  error?: string;
  screenshot?: string;
}

export interface ReplayResult extends WorkflowReport {
  workflowName: string;
  results: StepResult[];
}

function toLocator(step: RecordedStep): Locator | undefined {
  if (!step.locator) return undefined;
  const value = step.locator.value;
  switch (step.locator.strategy) {
    case 'id': return { type: 'id', value };
    case 'testid': return { type: 'testid', value };
    case 'name': return { type: 'name', value };
    case 'aria-label': return { type: 'aria-label', value };
    case 'placeholder': return { type: 'placeholder', value };
    case 'css': return { type: 'css', value };
    case 'xpath': return { type: 'xpath', value };
    default: throw new Error(`Unsupported recorded locator strategy: ${step.locator.strategy}`);
  }
}

export class WorkflowExecutor {
  constructor(private readonly browser: NovaBrowser) {}

  async replayFile(path: string, options: ReplayOptions = {}): Promise<ReplayResult> {
    const raw = JSON.parse(await readFile(path, 'utf8')) as unknown;
    const workflow = validateWorkflow(raw);
    return this.replay(workflow, { ...options, reportPath: options.reportPath });
  }

  async replay(input: NovaWorkflow | unknown, options: ReplayOptions = {}): Promise<ReplayResult> {
    const workflow = validateWorkflow(input);
    const results: StepResult[] = [];
    const timeout = options.stepTimeoutMs ?? 10000;
    const screenshots = options.screenshotDirectory ? resolve(options.screenshotDirectory) : undefined;
    if (screenshots) await mkdir(screenshots, { recursive: true });

    for (const step of workflow.steps) {
      const started = Date.now();
      const startedAt = new Date(started).toISOString();
      const result: StepResult = {
        index: step.index || results.length + 1, action: step.action, status: 'passed',
        startedAt, durationMs: 0, url: await this.browser.url()
      };
      try {
        await this.executeStep(step, timeout, result);
        if (options.actionDelayMs) await delay(options.actionDelayMs);
      } catch (error) {
        result.status = 'failed';
        result.error = error instanceof Error ? error.message : String(error);
        if (screenshots) {
          const path = resolve(screenshots, `step-${result.index}-failure.png`);
          try { await this.browser.screenshot(path); result.screenshot = path; } catch { /* preserve original failure */ }
        }
      }
      result.durationMs = Date.now() - started;
      result.url = await this.browser.url().catch(() => result.url);
      results.push(result);
      try { options.onStep?.(result); } catch { /* callbacks must not interrupt replay */ }
      if (result.status === 'failed' && !options.continueOnError) {
        for (const remaining of workflow.steps.slice(results.length)) {
          results.push({ index: remaining.index || results.length + 1, action: remaining.action,
            status: 'skipped', startedAt: new Date().toISOString(), durationMs: 0,
            url: result.url, error: 'Skipped after an earlier step failed' });
        }
        break;
      }
    }

    const report: ReplayResult = {
      workflowName: workflow.name ?? 'AutoNava workflow',
      startedAt: results[0]?.startedAt ?? new Date().toISOString(),
      finishedAt: new Date().toISOString(), total: results.length,
      passed: results.filter(x => x.status === 'passed').length,
      failed: results.filter(x => x.status === 'failed').length,
      skipped: results.filter(x => x.status === 'skipped').length,
      results
    };
    if (options.reportPath) {
      const reportPath = resolve(options.reportPath);
      await mkdir(dirname(reportPath), { recursive: true });
      await writeFile(reportPath, generateHtmlReport(report), 'utf8');
    }
    return report;
  }

  private async executeStep(step: RecordedStep, timeout: number, result: StepResult): Promise<void> {
    if (step.action === 'navigate') {
      if (step.url && step.url !== 'about:blank' && step.url !== await this.browser.url()) await this.browser.open(step.url);
      return;
    }
    if (step.sensitive) throw new Error('Sensitive recorded input was redacted and cannot be replayed. Supply it through a secure variable mechanism in a future AutoNava release.');
    const locator = toLocator(step);
    if (!locator) throw new Error('Recorded step has no locator');
    result.locator = locator;
    await this.browser.waitFor(locator, timeout);
    const matches = await this.browser.find(locator);
    if (matches.length !== 1) throw new Error(`Locator must resolve uniquely; found ${matches.length}: ${JSON.stringify(locator)}`);
    switch (step.action) {
      case 'click': await this.browser.click(locator); break;
      case 'submit': await this.browser.submit(locator); break;
      case 'fill':
        if (typeof step.value !== 'string') throw new Error('Fill step is missing its text value');
        await this.browser.clear(locator); await this.browser.type(locator, step.value); break;
      case 'select':
        if (typeof step.value !== 'string') throw new Error('Select step is missing its option value');
        await this.browser.selectOption(locator, step.value); break;
      case 'check': await this.browser.setChecked(locator, true); break;
      case 'uncheck': await this.browser.setChecked(locator, false); break;
      default: throw new Error(`Unsupported action: ${step.action}`);
    }
  }
}
