import { AutoNavaEvaluationError, AutoNavaStrictLocatorError, AutoNavaValidationError } from '../errors/AutoNavaError.js';
import type { CdpClient } from '../cdp/CdpClient.js';

export type Locator =
  | { type: 'css' | 'xpath' | 'id' | 'name' | 'class' | 'text' | 'testid' | 'aria-label' | 'placeholder' | 'deep-css' | 'deep-text'; value: string }
  | { type: 'attribute'; name: string; value: string }
  | { type: 'role'; role: string; name?: string; exact?: boolean };

/** A locator option ordered by priority. Higher priority candidates are tried first. */
export interface LocatorFallbackCandidate {
  locator: Locator;
  priority?: number;
  label?: string;
}

export interface LocatorAttempt {
  locator: Locator;
  label?: string;
  priority: number;
  count: number;
  status: 'unique' | 'not-found' | 'ambiguous';
}

export interface LocatorResolution {
  locator: Locator;
  selectedIndex: number;
  attempts: LocatorAttempt[];
}

export interface ElementMatch {
  found: boolean;
  count: number;
  tagName?: string;
  id?: string;
  className?: string;
  text?: string;
  attributes?: Record<string, string>;
  rect?: { x: number; y: number; width: number; height: number };
  sensitive?: boolean;
}

const FIND_ELEMENT = String.raw`(locator) => {
  const l = locator;
  let nodes = [];
  const normalize = value => (value || '').replace(/\s+/g, ' ').trim();
  const roleOf = e => {
    const explicit = e.getAttribute('role');
    if (explicit) return explicit.trim().split(/\s+/)[0].toLowerCase();
    const tag = e.tagName.toLowerCase();
    if (tag === 'button' || (tag === 'input' && ['button','submit','reset','image'].includes(e.type))) return 'button';
    if (tag === 'a' && e.hasAttribute('href')) return 'link';
    if (tag === 'textarea') return 'textbox';
    if (tag === 'select') return e.multiple ? 'listbox' : 'combobox';
    if (tag === 'option') return 'option';
    if (tag === 'input') {
      if (['text','email','password','tel','url','number'].includes(e.type)) return 'textbox';
      if (e.type === 'search') return 'searchbox';
      if (e.type === 'checkbox') return 'checkbox';
      if (e.type === 'radio') return 'radio';
      if (e.type === 'range') return 'slider';
    }
    if (/^h[1-6]$/.test(tag)) return 'heading';
    if (tag === 'img') return 'img';
    if (tag === 'nav') return 'navigation';
    if (tag === 'main') return 'main';
    if (tag === 'ul' || tag === 'ol') return 'list';
    if (tag === 'li') return 'listitem';
    return null;
  };
  const accessibleName = e => {
    const aria = e.getAttribute('aria-label');
    if (aria) return normalize(aria);
    const labelledBy = e.getAttribute('aria-labelledby');
    if (labelledBy) {
      const value = labelledBy.split(/\s+/).map(id => document.getElementById(id)?.textContent || '').join(' ');
      if (normalize(value)) return normalize(value);
    }
    if (e.labels && e.labels.length) return normalize(Array.from(e.labels).map(label => label.innerText || label.textContent || '').join(' '));
    if (e.tagName.toLowerCase() === 'img') return normalize(e.getAttribute('alt'));
    if (e.tagName.toLowerCase() === 'input' && ['button','submit','reset'].includes(e.type)) return normalize(e.value);
    return normalize(e.innerText || e.textContent || e.getAttribute('title') || '');
  };
  if (l.type === 'deep-css' || l.type === 'deep-text') {
    const roots = [document]; const seen = new Set();
    while (roots.length) {
      const root = roots.shift();
      if (!root || seen.has(root)) continue;
      seen.add(root);
      try {
        if (l.type === 'deep-css') nodes.push(...Array.from(root.querySelectorAll(l.value)));
        else nodes.push(...Array.from(root.querySelectorAll('*')).filter(e => e.children.length === 0 && (e.textContent || '').trim().includes(l.value)));
      } catch { /* invalid selector for this root */ }
      for (const host of Array.from(root.querySelectorAll('*'))) if (host.shadowRoot) roots.push(host.shadowRoot);
    }
  }
  else if (l.type === 'css') nodes = Array.from(document.querySelectorAll(l.value));
  else if (l.type === 'id') { const e = document.getElementById(l.value); nodes = e ? [e] : []; }
  else if (l.type === 'name') nodes = Array.from(document.getElementsByName(l.value));
  else if (l.type === 'testid') nodes = Array.from(document.querySelectorAll('[data-testid], [data-test], [data-qa]')).filter(e => e.getAttribute('data-testid') === l.value || e.getAttribute('data-test') === l.value || e.getAttribute('data-qa') === l.value);
  else if (l.type === 'aria-label' || l.type === 'placeholder') nodes = Array.from(document.querySelectorAll('[' + l.type + ']')).filter(e => e.getAttribute(l.type) === l.value);
  else if (l.type === 'class') nodes = Array.from(document.getElementsByClassName(l.value));
  else if (l.type === 'text') nodes = Array.from(document.querySelectorAll('body *')).filter(e => e.children.length === 0 && (e.textContent || '').trim().includes(l.value));
  else if (l.type === 'attribute') nodes = Array.from(document.querySelectorAll('*')).filter(e => e.hasAttribute(l.name) && e.getAttribute(l.name) === l.value);
  else if (l.type === 'role') nodes = Array.from(document.querySelectorAll('body *')).filter(e => {
    if (roleOf(e) !== String(l.role).toLowerCase()) return false;
    if (l.name === undefined) return true;
    const actual = accessibleName(e), expected = normalize(l.name);
    return l.exact === false ? actual.toLowerCase().includes(expected.toLowerCase()) : actual === expected;
  });
  else if (l.type === 'xpath') {
    const result = document.evaluate(l.value, document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
    for (let i = 0; i < result.snapshotLength; i++) { const n = result.snapshotItem(i); if (n instanceof Element) nodes.push(n); }
  }
  return nodes;
}`;

export class LocatorEngine {
  constructor(private cdp: CdpClient, private sessionId: string, private executionContextId: number) {}

  async find(locator: Locator): Promise<ElementMatch[]> {
    const summaryExpression = `(() => {
      const locator = ${JSON.stringify(locator)};
      const finder = ${FIND_ELEMENT};
      return finder(locator).map(e => {
        const r = e.getBoundingClientRect();
        const sensitiveHint = [e.id, e.getAttribute('name'), e.getAttribute('autocomplete')].filter(Boolean).join(' ');
        const sensitive = e.matches('input[type="password"],[autocomplete^="cc-"],[autocomplete="one-time-code"]') || /password|secret|token|cvv|cvc|card.?number|one.?time.?code|otp/i.test(sensitiveHint);
        const attributes = {};
        for (const a of Array.from(e.attributes)) { if (sensitive && a.name.toLowerCase() === 'value') continue; attributes[a.name] = a.value; }
        return { found: true, tagName: e.tagName.toLowerCase(), id: e.id || undefined,
          className: typeof e.className === 'string' ? e.className : '',
          text: (e.innerText || e.textContent || '').trim().slice(0, 1000), attributes,
          rect: { x: r.x, y: r.y, width: r.width, height: r.height }, sensitive };
      });
    })()`;
    const summary = await this.cdp.send<any>('Runtime.evaluate', {
      expression: summaryExpression, contextId: this.executionContextId,
      returnByValue: true, awaitPromise: true
    }, this.sessionId);
    if (summary.exceptionDetails) throw new AutoNavaEvaluationError(summary.exceptionDetails.text ?? 'Element summary failed', { details: { operation: 'locator.find', locator } });
    return summary.result.value ?? [];
  }

  /**
   * Try locator strategies in priority order. Only a unique match is accepted;
   * ambiguous candidates are recorded and skipped to prevent accidental actions.
   */
  async resolve(candidates: LocatorFallbackCandidate[]): Promise<LocatorResolution> {
    if (!Array.isArray(candidates) || candidates.length === 0) {
      throw new AutoNavaValidationError('At least one locator candidate is required', { details: { operation: 'locator.resolve' } });
    }
    const ordered = candidates.map((candidate, index) => ({
      ...candidate,
      priority: candidate.priority ?? 0,
      originalIndex: index
    })).sort((a, b) => b.priority - a.priority || a.originalIndex - b.originalIndex);

    const attempts: LocatorAttempt[] = [];
    for (const candidate of ordered) {
      const count = await this.count(candidate.locator);
      const status: LocatorAttempt['status'] = count === 1 ? 'unique' : count === 0 ? 'not-found' : 'ambiguous';
      attempts.push({
        locator: candidate.locator,
        ...(candidate.label ? { label: candidate.label } : {}),
        priority: candidate.priority,
        count,
        status
      });
      if (status === 'unique') {
        return { locator: candidate.locator, selectedIndex: candidate.originalIndex, attempts };
      }
    }

    const details = attempts.map((attempt, index) =>
      `${index + 1}. ${attempt.label ?? JSON.stringify(attempt.locator)} => ${attempt.status} (${attempt.count})`
    ).join('; ');
    throw new AutoNavaStrictLocatorError(`Unable to resolve a unique element. Locator diagnostics: ${details}`, { details: { operation: 'locator.resolve', locator: attempts.map(attempt => attempt.locator) } });
  }

  async count(locator: Locator): Promise<number> { return (await this.find(locator)).length; }
}
