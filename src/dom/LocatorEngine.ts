import type { CdpClient } from '../cdp/CdpClient.js';

export type Locator =
  | { type: 'css' | 'xpath' | 'id' | 'name' | 'class' | 'text' | 'testid' | 'aria-label' | 'placeholder' | 'deep-css' | 'deep-text'; value: string }
  | { type: 'attribute'; name: string; value: string };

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
  else if (l.type === 'testid') nodes = Array.from(document.querySelectorAll('[data-testid]')).filter(e => e.getAttribute('data-testid') === l.value);
  else if (l.type === 'aria-label' || l.type === 'placeholder') nodes = Array.from(document.querySelectorAll('[' + l.type + ']')).filter(e => e.getAttribute(l.type) === l.value);
  else if (l.type === 'class') nodes = Array.from(document.getElementsByClassName(l.value));
  else if (l.type === 'text') nodes = Array.from(document.querySelectorAll('body *')).filter(e => e.children.length === 0 && (e.textContent || '').trim().includes(l.value));
  else if (l.type === 'attribute') nodes = Array.from(document.querySelectorAll('[' + CSS.escape(l.name) + ']')).filter(e => e.getAttribute(l.name) === l.value);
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
    if (summary.exceptionDetails) throw new Error(summary.exceptionDetails.text ?? 'Element summary failed');
    return summary.result.value ?? [];
  }

  async count(locator: Locator): Promise<number> { return (await this.find(locator)).length; }
}
