import type { StepResult } from '../executor/WorkflowExecutor.js';

export interface WorkflowReport {
  workflowName: string;
  startedAt: string;
  finishedAt: string;
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  results: StepResult[];
}

function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
}

export function generateHtmlReport(report: WorkflowReport): string {
  const rows = report.results.map(step => `<tr><td>${step.index}</td><td>${escapeHtml(step.action)}</td><td class="${step.status}">${step.status.toUpperCase()}</td><td>${step.durationMs}</td><td>${escapeHtml(step.url)}</td><td>${escapeHtml(step.locator ? JSON.stringify(step.locator) : '')}</td><td>${escapeHtml(step.error ?? '')}${step.screenshot ? `<br><small>${escapeHtml(step.screenshot)}</small>` : ''}</td></tr>`).join('\n');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>AutoNava execution report</title><style>body{font:14px system-ui,sans-serif;margin:32px;color:#20242b}h1{margin-bottom:4px}.muted{color:#687080}.summary{display:flex;gap:12px;flex-wrap:wrap;margin:24px 0}.card{padding:14px 20px;border:1px solid #dce1e8;border-radius:10px;min-width:90px}.card strong{display:block;font-size:24px}table{border-collapse:collapse;width:100%;font-size:13px}th,td{text-align:left;padding:10px;border-bottom:1px solid #e5e8ed;vertical-align:top;overflow-wrap:anywhere}th{background:#f5f7fa}.passed{color:#087443}.failed{color:#b42318}.skipped{color:#8a5b00}</style></head><body><h1>AutoNava execution report</h1><div class="muted">${escapeHtml(report.workflowName)} · ${escapeHtml(report.startedAt)} – ${escapeHtml(report.finishedAt)}</div><section class="summary"><div class="card"><strong>${report.total}</strong>Total</div><div class="card"><strong class="passed">${report.passed}</strong>Passed</div><div class="card"><strong class="failed">${report.failed}</strong>Failed</div><div class="card"><strong class="skipped">${report.skipped}</strong>Skipped</div></section><table><thead><tr><th>#</th><th>Action</th><th>Status</th><th>ms</th><th>URL</th><th>Locator</th><th>Details</th></tr></thead><tbody>${rows}</tbody></table></body></html>`;
}
