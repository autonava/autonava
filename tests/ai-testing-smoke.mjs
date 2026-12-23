import assert from 'node:assert/strict';
import { AiTestRunner } from '../dist/src/index.js';

const adapter = {
  name: 'mock-agent',
  async run(input) {
    if (input.prompt === 'throw') throw new Error('provider unavailable');
    return {
      output: input.prompt === 'json'
        ? '{"answer":"42"}'
        : 'The answer is 42, based on source document A.',
      latencyMs: 125,
      usage: { inputTokens: 12, outputTokens: 8, totalTokens: 20 },
      toolCalls: [{ name: 'search_docs', arguments: { query: 'answer' }, success: true }],
      retrievedContext: ['Source document A contains the answer 42.'],
      citations: ['source-A']
    };
  }
};

const runner = new AiTestRunner();
const report = await runner.run(adapter, [
  {
    id: 'rag-grounding',
    name: 'RAG response and source checks',
    input: { prompt: 'answer' },
    assertions: [
      { type: 'contains', value: '42' },
      { type: 'maxLatencyMs', value: 200 },
      { type: 'maxTotalTokens', value: 25 },
      { type: 'retrievedContextContains', value: 'answer 42' },
      { type: 'citationRequired' },
      { type: 'toolCalled', name: 'search_docs' },
      { type: 'maxToolCalls', value: 2 }
    ]
  },
  {
    id: 'json-output',
    name: 'Structured response',
    input: { prompt: 'json' },
    assertions: [{ type: 'outputIsJson' }, { type: 'matchesRegex', pattern: '42' }]
  },
  {
    id: 'provider-error',
    name: 'Provider error is isolated to the test case',
    input: { prompt: 'throw' },
    assertions: [{ type: 'contains', value: 'ignored' }]
  }
]);

assert.equal(report.total, 3);
assert.equal(report.passed, 2);
assert.equal(report.failed, 1);
assert.equal(report.results[0].passed, true);
assert.equal(report.results[1].passed, true);
assert.match(report.results[2].error, /provider unavailable/);

await assert.rejects(
  runner.run(adapter, [
    { id: 'same', name: 'first', input: { prompt: 'x' }, assertions: [] },
    { id: 'same', name: 'duplicate', input: { prompt: 'y' }, assertions: [] }
  ]),
  /Duplicate AI test case id/
);

console.log('AutoNava AI testing smoke tests: PASS');
