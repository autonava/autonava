import type { CdpClient } from '../cdp/CdpClient.js';
import type { Locator, LocatorEngine } from '../dom/LocatorEngine.js';
import { setTimeout as delay } from 'node:timers/promises';
import { AutoNavaActionabilityError, AutoNavaStrictLocatorError, AutoNavaTimeoutError, AutoNavaValidationError } from '../errors/AutoNavaError.js';

export interface ActionOptions {
  /** Maximum time to wait for the target to become attached, visible, enabled and stable. Defaults to 3000ms. */
  timeoutMs?: number;
}

const DEFAULT_ACTION_TIMEOUT_MS = 3000;
const ACTION_POLL_INTERVAL_MS = 50;

function deepResolveExpression(locator: Locator): string {
  return `(() => { const l=${JSON.stringify(locator)}; let e;\n
    if(l.type==='deep-css'||l.type==='deep-text'){\n
      const roots=[document], seen=new Set(), found=[];\n
      while(roots.length){const root=roots.shift();if(!root||seen.has(root))continue;seen.add(root);\n
        try{if(l.type==='deep-css')found.push(...Array.from(root.querySelectorAll(l.value)));\n
        else found.push(...Array.from(root.querySelectorAll('*')).filter(x=>x.children.length===0&&(x.textContent||'').trim().includes(l.value)));}catch{}\n
        for(const host of Array.from(root.querySelectorAll('*')))if(host.shadowRoot)roots.push(host.shadowRoot);\n
      }\n
      if(found.length!==1)throw new Error('Deep locator expected one match, found '+found.length);e=found[0];\n
    } else if(l.type==='css') e=document.querySelector(l.value);\n
    else if(l.type==='id') e=document.getElementById(l.value);\n
    else if(l.type==='name') e=document.getElementsByName(l.value)[0];\n
    else if(l.type==='testid') e=Array.from(document.querySelectorAll('[data-testid],[data-test],[data-qa]')).find(x=>x.getAttribute('data-testid')===l.value||x.getAttribute('data-test')===l.value||x.getAttribute('data-qa')===l.value);\n
    else if(l.type==='aria-label'||l.type==='placeholder') e=Array.from(document.querySelectorAll('['+l.type+']')).find(x=>x.getAttribute(l.type)===l.value);\n
    else if(l.type==='class') e=document.getElementsByClassName(l.value)[0];\n
    else if(l.type==='text') e=Array.from(document.querySelectorAll('body *')).find(x=>x.children.length===0&&(x.textContent||'').trim().includes(l.value));\n
    else if(l.type==='attribute') e=Array.from(document.querySelectorAll('*')).find(x=>x.hasAttribute(l.name)&&x.getAttribute(l.name)===l.value);\n
    else if(l.type==='role') {\n
      const roleOf=x=>{const r=x.getAttribute('role');if(r)return r.trim().split(/\\s+/)[0].toLowerCase();const t=x.tagName.toLowerCase();\n
        if(t==='button'||(t==='input'&&['button','submit','reset','image'].includes(x.type)))return 'button';\n
        if(t==='a'&&x.hasAttribute('href'))return 'link';if(t==='textarea')return 'textbox';if(t==='select')return x.multiple?'listbox':'combobox';\n
        if(t==='option')return 'option';if(t==='input'){if(['text','email','password','tel','url','number'].includes(x.type))return 'textbox';if(x.type==='search')return 'searchbox';if(x.type==='checkbox')return 'checkbox';if(x.type==='radio')return 'radio';}\n
        if(/^h[1-6]$/.test(t))return 'heading';if(t==='img')return 'img';if(t==='nav')return 'navigation';if(t==='main')return 'main';if(t==='ul'||t==='ol')return 'list';if(t==='li')return 'listitem';return null;};\n
      const nameOf=x=>{const a=x.getAttribute('aria-label');if(a)return a.trim();const lb=x.getAttribute('aria-labelledby');if(lb){const s=lb.split(/\\s+/).map(id=>document.getElementById(id)?.textContent||'').join(' ').replace(/\\s+/g,' ').trim();if(s)return s;}\n
        if(x.labels&&x.labels.length)return Array.from(x.labels).map(y=>y.innerText||y.textContent||'').join(' ').replace(/\\s+/g,' ').trim();\n
        if(x.tagName.toLowerCase()==='img')return x.getAttribute('alt')||'';if(x.tagName.toLowerCase()==='input'&&['button','submit','reset'].includes(x.type))return x.value||'';\n
        return (x.innerText||x.textContent||x.getAttribute('title')||'').replace(/\\s+/g,' ').trim();};\n
      e=Array.from(document.querySelectorAll('body *')).find(x=>roleOf(x)===String(l.role).toLowerCase()&&(l.name===undefined||(l.exact===false?nameOf(x).toLowerCase().includes(l.name.toLowerCase()):nameOf(x)===l.name)));\n
    }\n
    else e=document.evaluate(l.value,document,null,XPathResult.FIRST_ORDERED_NODE_TYPE,null).singleNodeValue;\n
    if(!e)throw new Error('Element not found'); return e; })()`;
}

type ActionabilityReason =
  | 'ELEMENT_NOT_FOUND'
  | 'ELEMENT_DETACHED'
  | 'ELEMENT_NOT_VISIBLE'
  | 'ELEMENT_DISABLED'
  | 'POINTER_EVENTS_BLOCKED'
  | 'ELEMENT_OBSCURED'
  | 'ELEMENT_READ_ONLY'
  | 'GEOMETRY_UNSTABLE'
  | 'NOT_EDITABLE'
  | 'EVALUATION_FAILED';

interface ActionabilityResult {
  x: number;
  y: number;
  width: number;
  height: number;
}

export class InputEngine {
  constructor(
    private cdp: CdpClient,
    private sessionId: string,
    private contextId: number,
    private locators: LocatorEngine,
    private platform: string = process.platform
  ) {}

  private async first(locator: Locator) {
    const matches = await this.locators.find(locator);
    if (matches.length === 0) throw new AutoNavaActionabilityError(`Element not found: ${JSON.stringify(locator)}`, { details: { operation: 'resolve', locator, actionabilityReason: 'ELEMENT_NOT_FOUND' } });
    if (matches.length > 1) throw new AutoNavaStrictLocatorError(`Locator is ambiguous (${matches.length} matches): ${JSON.stringify(locator)}`, { details: { operation: 'resolve', locator } });
    return matches[0]!;
  }

  private actionTimeout(options: ActionOptions = {}): number {
    const timeoutMs = options.timeoutMs ?? DEFAULT_ACTION_TIMEOUT_MS;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new AutoNavaValidationError('Action timeoutMs must be a positive finite number', { details: { operation: 'actionability', timeoutMs } });
    }
    return timeoutMs;
  }

  private errorOf(error: unknown): Error {
    return error instanceof Error ? error : new Error(String(error));
  }

  private isRetryableReadinessError(error: Error): boolean {
    if (!(error instanceof AutoNavaActionabilityError)) return false;
    return new Set<ActionabilityReason>([
      'ELEMENT_NOT_FOUND', 'ELEMENT_DETACHED', 'ELEMENT_NOT_VISIBLE', 'ELEMENT_DISABLED',
      'POINTER_EVENTS_BLOCKED', 'ELEMENT_OBSCURED', 'ELEMENT_READ_ONLY', 'GEOMETRY_UNSTABLE'
    ]).has(error.details.actionabilityReason as ActionabilityReason);
  }

  private async scrollIntoView(locator: Locator, deadline: number, timeoutMs: number): Promise<void> {
    let lastError: Error = new AutoNavaActionabilityError('Element not found', { details: { operation: 'scrollIntoView', locator, actionabilityReason: 'ELEMENT_NOT_FOUND' } });
    const expression = `(${deepResolveExpression(locator)}).scrollIntoView({block:'center',inline:'center'})`;
    while (Date.now() <= deadline) {
      try {
        await this.first(locator);
        await this.cdp.send('Runtime.evaluate', { expression }, this.sessionId);
        return;
      } catch (error) {
        lastError = this.errorOf(error);
        if (!this.isRetryableReadinessError(lastError)) throw lastError;
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      await delay(Math.min(ACTION_POLL_INTERVAL_MS, remaining));
    }
    throw new AutoNavaTimeoutError(`Timed out scrolling locator into view after ${timeoutMs}ms; last condition: ${lastError.message}`, { cause: lastError, details: { operation: 'scrollIntoView', locator, timeoutMs, lastActionabilityState: lastError.message } });
  }

  private sameGeometry(a: ActionabilityResult, b: ActionabilityResult): boolean {
    return Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1 &&
      Math.abs(a.width - b.width) < 1 && Math.abs(a.height - b.height) < 1;
  }

  private async waitForActionable(
    locator: Locator,
    action: 'click' | 'type' | 'clear',
    deadline: number,
    timeoutMs: number
  ): Promise<ActionabilityResult> {
    let lastError: Error = new AutoNavaActionabilityError('Element geometry is not stable', { details: { operation: action, locator, actionabilityReason: 'GEOMETRY_UNSTABLE' } });
    let previous: ActionabilityResult | undefined;
    while (Date.now() <= deadline) {
      try {
        await this.first(locator);
        const current = await this.assertActionable(locator, action);
        if (previous && this.sameGeometry(previous, current)) return current;
        previous = current;
        lastError = new AutoNavaActionabilityError('Element geometry is not stable', { details: { operation: action, locator, actionabilityReason: 'GEOMETRY_UNSTABLE' } });
      } catch (error) {
        lastError = this.errorOf(error);
        if (!this.isRetryableReadinessError(lastError)) throw lastError;
        previous = undefined;
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      await delay(Math.min(ACTION_POLL_INTERVAL_MS, remaining));
    }
    throw new AutoNavaTimeoutError(`Timed out waiting for ${action} target to become actionable after ${timeoutMs}ms; last condition: ${lastError.message}`, { cause: lastError, details: { operation: action, locator, timeoutMs, elapsedMs: timeoutMs, lastActionabilityState: lastError.message } });
  }

  /**
   * Validate the live DOM node immediately before an interaction. A unique
   * locator is not sufficient: hidden, disabled, read-only or obscured targets
   * must fail rather than produce a misleading successful action.
   */
  private async assertActionable(locator: Locator, action: 'click' | 'type' | 'clear'): Promise<ActionabilityResult> {
    const expression = `(() => {
      let e;
      try { e = ${deepResolveExpression(locator)}; }
      catch (error) {
        return { ready: false, reason: 'ELEMENT_NOT_FOUND', message: error instanceof Error ? error.message : 'Element not found' };
      }
      if (!e.isConnected) return { ready: false, reason: 'ELEMENT_DETACHED', message: 'Element is detached from the document' };
      const style = getComputedStyle(e);
      const rect = e.getBoundingClientRect();
      const visible = style.display !== 'none' && style.visibility !== 'hidden' &&
        Number(style.opacity) !== 0 && rect.width > 0 && rect.height > 0;
      if (!visible) return { ready: false, reason: 'ELEMENT_NOT_VISIBLE', message: 'Element is not visible' };
      const disabled = ('disabled' in e && e.disabled) || e.getAttribute('aria-disabled') === 'true';
      if (disabled) return { ready: false, reason: 'ELEMENT_DISABLED', message: 'Element is disabled' };
      if (style.pointerEvents === 'none' && ${JSON.stringify(action)} === 'click') {
        return { ready: false, reason: 'POINTER_EVENTS_BLOCKED', message: 'Element cannot receive pointer events' };
      }
      if (${JSON.stringify(action)} === 'click') {
        const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
        const root = e.getRootNode();
        const top = (root && typeof root.elementFromPoint === 'function' ? root : document).elementFromPoint(x, y);
        if (top && top !== e && !e.contains(top) && !(root instanceof ShadowRoot && top === root.host)) {
          return { ready: false, reason: 'ELEMENT_OBSCURED', message: 'Element is obscured by another element' };
        }
      }
      if (${JSON.stringify(action)} !== 'click') {
        const tag = e.tagName.toLowerCase();
        const editable = e.isContentEditable || ['input', 'textarea'].includes(tag);
        if (!editable) return { ready: false, reason: 'NOT_EDITABLE', message: 'Target is not an editable input or contenteditable element' };
        if (e.readOnly) return { ready: false, reason: 'ELEMENT_READ_ONLY', message: 'Element is read-only' };
      }
      return { ready: true, x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    })()`;
    const result = await this.cdp.send<any>('Runtime.evaluate', {
      expression, contextId: this.contextId, returnByValue: true, awaitPromise: true
    }, this.sessionId);
    if (result?.exceptionDetails) {
      const message = result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? 'Element actionability check failed';
      throw new AutoNavaActionabilityError(message, { details: { operation: action, locator, actionabilityReason: 'EVALUATION_FAILED' } });
    }
    const value = result?.result?.value;
    if (value?.ready === false) {
      throw new AutoNavaActionabilityError(value.message ?? 'Element is not actionable', {
        details: { operation: action, locator, actionabilityReason: value.reason }
      });
    }
    if (!value || value.ready !== true || typeof value.x !== 'number' || typeof value.y !== 'number' ||
        typeof value.width !== 'number' || typeof value.height !== 'number') {
      throw new AutoNavaActionabilityError('Element actionability check returned no usable geometry from Chromium', {
        details: { operation: action, locator, actionabilityReason: 'EVALUATION_FAILED' }
      });
    }
    return { x: value.x, y: value.y, width: value.width, height: value.height };
  }

  async click(locator: Locator, options: ActionOptions = {}): Promise<void> {
    const timeoutMs = this.actionTimeout(options);
    const deadline = Date.now() + timeoutMs;
    await this.scrollIntoView(locator, deadline, timeoutMs);
    const current = await this.waitForActionable(locator, 'click', deadline, timeoutMs);
    const cx = current.x + current.width / 2;
    const cy = current.y + current.height / 2;
    // Do not retry after dispatch begins: the outcome of a partially-sent
    // pointer sequence may be uncertain and replaying it could double-click.
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cx, y: cy }, this.sessionId);
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cx, y: cy, button: 'left', clickCount: 1 }, this.sessionId);
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cx, y: cy, button: 'left', clickCount: 1 }, this.sessionId);
  }

  async type(locator: Locator, value: string, options: ActionOptions = {}): Promise<void> {
    const timeoutMs = this.actionTimeout(options);
    const deadline = Date.now() + timeoutMs;
    await this.scrollIntoView(locator, deadline, timeoutMs);
    await this.waitForActionable(locator, 'type', deadline, timeoutMs);
    await this.focus(locator);
    await this.cdp.send('Input.insertText', { text: value }, this.sessionId);
  }

  async clear(locator: Locator, options: ActionOptions = {}): Promise<void> {
    const timeoutMs = this.actionTimeout(options);
    const deadline = Date.now() + timeoutMs;
    await this.scrollIntoView(locator, deadline, timeoutMs);
    await this.waitForActionable(locator, 'clear', deadline, timeoutMs);
    const expression = `(() => {
      const e = ${deepResolveExpression(locator)};
      if (!e.isConnected) throw new Error('Element is detached from the document');
      e.focus();
      const root = e.getRootNode();
      const active = root instanceof ShadowRoot ? root.activeElement : document.activeElement;
      if (active !== e && !(active && e.contains(active))) throw new Error('Element could not receive focus');
      if (e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement) {
        try {
          e.setSelectionRange(0, e.value.length);
          return true;
        } catch {
          // Some input types (for example number/date) do not expose text selection.
          e.value = '';
          e.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
          e.dispatchEvent(new Event('change', { bubbles: true }));
          return false;
        }
      }
      if (e.isContentEditable) {
        const range = document.createRange();
        range.selectNodeContents(e);
        const selection = document.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        return true;
      }
      throw new AutoNavaActionabilityError('Target does not support text clearing', { details: { operation: 'clear', locator } });
    })()`;
    const selection = await this.cdp.send<any>('Runtime.evaluate', {
      expression, contextId: this.contextId, returnByValue: true, awaitPromise: true
    }, this.sessionId);
    if (selection?.exceptionDetails) {
      throw new AutoNavaActionabilityError(selection.exceptionDetails.exception?.description ?? selection.exceptionDetails.text ?? 'Unable to select text for clearing', { details: { operation: 'clear', locator } });
    }
    if (selection?.result?.value === true) {
      await this.cdp.send('Input.dispatchKeyEvent', {
        type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8
      }, this.sessionId);
      await this.cdp.send('Input.dispatchKeyEvent', {
        type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8
      }, this.sessionId);
    }
  }

  async submit(locator: Locator): Promise<void> {
    await this.first(locator);
    const expression = `(() => {
      const e=${deepResolveExpression(locator)};
      if (e instanceof HTMLFormElement) { e.requestSubmit(); return true; }
      if (e instanceof HTMLButtonElement && e.type === 'submit') { e.click(); return true; }
      if (e instanceof HTMLInputElement && (e.type === 'submit' || e.type === 'image')) { e.click(); return true; }
      throw new AutoNavaStrictLocatorError('Submit locator must resolve to a form or submit control', { details: { operation: 'submit', locator } });
    })()`;
    const result = await this.cdp.send<any>('Runtime.evaluate', {
      expression, contextId: this.contextId, returnByValue: true, awaitPromise: true
    }, this.sessionId);
    if (result.exceptionDetails) {
      throw new AutoNavaStrictLocatorError(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? 'Form submission failed', { details: { operation: 'submit', locator } });
    }
  }

  async press(key: string): Promise<void> {
    await this.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key }, this.sessionId);
    await this.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key }, this.sessionId);
  }

  async scroll(deltaX = 0, deltaY = 500): Promise<void> {
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 10, y: 10, deltaX, deltaY }, this.sessionId);
  }

  private async focus(locator: Locator): Promise<void> {
    const expression = `(() => {
      const e=${deepResolveExpression(locator)};
      if (!e.isConnected) throw new Error('Element is detached from the document');
      e.focus();
      const root = e.getRootNode();
      const active = root instanceof ShadowRoot ? root.activeElement : document.activeElement;
      if (active !== e && !(active && e.contains(active))) throw new Error('Element could not receive focus');
    })()`;
    const result = await this.cdp.send<any>('Runtime.evaluate', { expression }, this.sessionId);
    if (result?.exceptionDetails) {
      throw new AutoNavaActionabilityError(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? 'Unable to focus the target element', { details: { operation: 'focus', locator } });
    }
  }
}
