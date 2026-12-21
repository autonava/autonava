import type { RecordedStep } from '../recorder/Recorder.js';

export interface NovaWorkflow {
  format: 'autonava-workflow';
  version: string;
  recordedAt?: string;
  name?: string;
  steps: RecordedStep[];
}

const ACTIONS = new Set(['click', 'fill', 'select', 'check', 'uncheck', 'submit', 'navigate']);

export function validateWorkflow(input: unknown): NovaWorkflow {
  if (!input || typeof input !== 'object') throw new Error('Workflow must be a JSON object');
  const value = input as Record<string, unknown>;
  if (value.format !== 'autonava-workflow' && value.format !== 'nova-workflow') throw new Error('Unsupported workflow format');
  if (typeof value.version !== 'string') throw new Error('Workflow version is required');
  if (!Array.isArray(value.steps)) throw new Error('Workflow steps must be an array');
  if (value.steps.length > 10000) throw new Error('Workflow exceeds the 10,000-step safety limit');
  const steps = value.steps.map((raw, index) => {
    if (!raw || typeof raw !== 'object') throw new Error(`Step ${index + 1} must be an object`);
    const step = raw as Record<string, unknown>;
    if (typeof step.action !== 'string' || !ACTIONS.has(step.action)) throw new Error(`Step ${index + 1} has an unsupported action`);
    if (typeof step.url !== 'string' || step.url.length > 8192) throw new Error(`Step ${index + 1} has an invalid URL`);
    if (step.locator !== undefined) {
      if (!step.locator || typeof step.locator !== 'object') throw new Error(`Step ${index + 1} has an invalid locator`);
      const locator = step.locator as Record<string, unknown>;
      if (typeof locator.strategy !== 'string' || typeof locator.value !== 'string' || locator.value.length > 4096) throw new Error(`Step ${index + 1} has an invalid locator`);
    }
    if (step.action === 'submit' && step.locator === undefined) {
      throw new Error(`Step ${index + 1} submit action requires a form or submit-control locator`);
    }
    if (step.sensitive === true && step.value !== undefined) throw new Error(`Sensitive step ${index + 1} must not contain a value`);
    if (step.value !== undefined && typeof step.value !== 'string' && typeof step.value !== 'boolean') throw new Error(`Step ${index + 1} has an unsupported value type`);
    return step as unknown as RecordedStep;
  });
  return { format: 'autonava-workflow', version: value.version, ...(typeof value.recordedAt === 'string' ? { recordedAt: value.recordedAt } : {}), ...(typeof value.name === 'string' ? { name: value.name } : {}), steps };
}
