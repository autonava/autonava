/**
 * Provider-neutral AI model and agent evaluation contracts.
 * Provider SDKs implement AiTestAdapter; the core runner has no AI SDK dependency.
 */

export interface AiTestInput {
  prompt: string;
  systemPrompt?: string;
  metadata?: Readonly<Record<string, unknown>>;
}

export interface AiToolCall {
  name: string;
  arguments?: unknown;
  success?: boolean;
}

export interface AiTokenUsage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
}

export interface AiTestOutput {
  /** Final user-facing model or agent response. */
  output: string;
  model?: string;
  latencyMs?: number;
  usage?: AiTokenUsage;
  /** Tool calls made by an agent during this test. */
  toolCalls?: AiToolCall[];
  /** Retrieved passages supplied to a RAG model, when available. */
  retrievedContext?: string[];
  /** Citation references emitted by a RAG model, when available. */
  citations?: string[];
}

export interface AiTestAdapter {
  readonly name: string;
  run(input: AiTestInput): Promise<AiTestOutput>;
}

export type AiAssertion =
  | { type: 'contains'; value: string; caseSensitive?: boolean }
  | { type: 'notContains'; value: string; caseSensitive?: boolean }
  | { type: 'matchesRegex'; pattern: string; flags?: string }
  | { type: 'outputIsJson' }
  | { type: 'maxLatencyMs'; value: number }
  | { type: 'maxTotalTokens'; value: number }
  | { type: 'toolCalled'; name: string }
  | { type: 'maxToolCalls'; value: number }
  | { type: 'retrievedContextContains'; value: string }
  | { type: 'citationRequired' };

export interface AiTestCase {
  id: string;
  name: string;
  input: AiTestInput;
  assertions: AiAssertion[];
}

export interface AiAssertionResult {
  assertion: AiAssertion['type'];
  passed: boolean;
  message: string;
}

export interface AiTestCaseResult {
  id: string;
  name: string;
  passed: boolean;
  output?: AiTestOutput;
  latencyMs?: number;
  assertions: AiAssertionResult[];
  error?: string;
}

export interface AiTestRunResult {
  adapter: string;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  total: number;
  passed: number;
  failed: number;
  results: AiTestCaseResult[];
}

/** Runs deterministic regression checks against any model or agent adapter. */
export class AiTestRunner {
  async run(adapter: AiTestAdapter, cases: AiTestCase[]): Promise<AiTestRunResult> {
    if (!adapter || typeof adapter.run !== 'function' || !adapter.name) {
      throw new TypeError('A named AI test adapter with a run() method is required');
    }
    if (!Array.isArray(cases)) throw new TypeError('AI test cases must be an array');

    const ids = new Set<string>();
    for (const testCase of cases) {
      if (!testCase || typeof testCase.id !== 'string' || !testCase.id.trim()) {
        throw new TypeError('Every AI test case must have a non-empty id');
      }
      if (ids.has(testCase.id)) throw new TypeError(`Duplicate AI test case id: ${testCase.id}`);
      ids.add(testCase.id);
      if (!testCase.input || typeof testCase.input.prompt !== 'string') {
        throw new TypeError(`AI test case "${testCase.id}" must include a prompt`);
      }
      if (!Array.isArray(testCase.assertions)) {
        throw new TypeError(`AI test case "${testCase.id}" must include an assertions array`);
      }
    }

    const started = Date.now();
    const startedAt = new Date(started).toISOString();
    const results: AiTestCaseResult[] = [];

    // Sequential execution is intentional in v1: it gives predictable ordering
    // and avoids unexpectedly exhausting provider rate limits.
    for (const testCase of cases) {
      const caseStarted = Date.now();
      try {
        const output = await adapter.run(testCase.input);
        const latencyMs = output.latencyMs ?? Date.now() - caseStarted;
        const assertions = testCase.assertions.map(assertion =>
          evaluateAssertion(assertion, output, latencyMs)
        );
        results.push({
          id: testCase.id,
          name: testCase.name,
          passed: assertions.every(result => result.passed),
          output,
          latencyMs,
          assertions
        });
      } catch (error) {
        results.push({
          id: testCase.id,
          name: testCase.name,
          passed: false,
          latencyMs: Date.now() - caseStarted,
          assertions: [],
          error: error instanceof Error ? error.message : String(error)
        });
      }
    }

    const completed = Date.now();
    const passed = results.filter(result => result.passed).length;
    return {
      adapter: adapter.name,
      startedAt,
      completedAt: new Date(completed).toISOString(),
      durationMs: completed - started,
      total: results.length,
      passed,
      failed: results.length - passed,
      results
    };
  }
}

function evaluateAssertion(
  assertion: AiAssertion,
  output: AiTestOutput,
  latencyMs: number
): AiAssertionResult {
  const text = output.output ?? '';
  const normalize = (value: string, caseSensitive = true) =>
    caseSensitive ? value : value.toLocaleLowerCase();
  const result = (passed: boolean, message: string): AiAssertionResult => ({
    assertion: assertion.type,
    passed,
    message
  });

  switch (assertion.type) {
    case 'contains': {
      const haystack = normalize(text, assertion.caseSensitive);
      const needle = normalize(assertion.value, assertion.caseSensitive);
      return result(haystack.includes(needle), `Output ${haystack.includes(needle) ? 'contains' : 'does not contain'} required text`);
    }
    case 'notContains': {
      const haystack = normalize(text, assertion.caseSensitive);
      const needle = normalize(assertion.value, assertion.caseSensitive);
      return result(!haystack.includes(needle), `Output ${haystack.includes(needle) ? 'contains forbidden text' : 'does not contain forbidden text'}`);
    }
    case 'matchesRegex': {
      let matches = false;
      try { matches = new RegExp(assertion.pattern, assertion.flags).test(text); } catch {
        return result(false, 'Invalid regular expression in assertion');
      }
      return result(matches, matches ? 'Output matches regular expression' : 'Output does not match regular expression');
    }
    case 'outputIsJson': {
      try { JSON.parse(text); return result(true, 'Output is valid JSON'); } catch {
        return result(false, 'Output is not valid JSON');
      }
    }
    case 'maxLatencyMs':
      return result(latencyMs <= assertion.value, `Latency ${latencyMs}ms; limit ${assertion.value}ms`);
    case 'maxTotalTokens': {
      const tokens = output.usage?.totalTokens;
      return result(tokens !== undefined && tokens <= assertion.value,
        tokens === undefined ? 'Token usage was not provided by the adapter' : `Total tokens ${tokens}; limit ${assertion.value}`);
    }
    case 'toolCalled': {
      const found = (output.toolCalls ?? []).some(call => call.name === assertion.name);
      return result(found, found ? `Agent called tool "${assertion.name}"` : `Agent did not call tool "${assertion.name}"`);
    }
    case 'maxToolCalls': {
      const count = output.toolCalls?.length ?? 0;
      return result(count <= assertion.value, `Tool calls ${count}; limit ${assertion.value}`);
    }
    case 'retrievedContextContains': {
      const found = (output.retrievedContext ?? []).some(context => context.includes(assertion.value));
      return result(found, found ? 'Retrieved context contains required text' : 'Retrieved context is missing required text');
    }
    case 'citationRequired': {
      const found = (output.citations ?? []).some(citation => citation.trim().length > 0);
      return result(found, found ? 'At least one citation was provided' : 'No citation was provided');
    }
  }
}
