import type { CdpClient } from '../cdp/CdpClient.js';
import type { Locator, LocatorEngine } from '../dom/LocatorEngine.js';

function deepResolveExpression(locator: Locator): string {
  return `(() => { const l=${JSON.stringify(locator)}; let e;\n    if(l.type==='deep-css'||l.type==='deep-text'){\n      const roots=[document], seen=new Set(), found=[];\n      while(roots.length){const root=roots.shift();if(!root||seen.has(root))continue;seen.add(root);\n        try{if(l.type==='deep-css')found.push(...Array.from(root.querySelectorAll(l.value)));\n        else found.push(...Array.from(root.querySelectorAll('*')).filter(x=>x.children.length===0&&(x.textContent||'').trim().includes(l.value)));}catch{}\n        for(const host of Array.from(root.querySelectorAll('*')))if(host.shadowRoot)roots.push(host.shadowRoot);\n      }\n      if(found.length!==1)throw new Error('Deep locator expected one match, found '+found.length);e=found[0];\n    } else if(l.type==='css') e=document.querySelector(l.value);\n    else if(l.type==='id') e=document.getElementById(l.value);\n    else if(l.type==='name') e=document.getElementsByName(l.value)[0];\n    else if(l.type==='testid') e=Array.from(document.querySelectorAll('[data-testid]')).find(x=>x.getAttribute('data-testid')===l.value);\n    else if(l.type==='aria-label'||l.type==='placeholder') e=Array.from(document.querySelectorAll('['+l.type+']')).find(x=>x.getAttribute(l.type)===l.value);\n    else if(l.type==='class') e=document.getElementsByClassName(l.value)[0];\n    else if(l.type==='text') e=Array.from(document.querySelectorAll('body *')).find(x=>x.children.length===0&&(x.textContent||'').trim().includes(l.value));\n    else if(l.type==='attribute') e=Array.from(document.querySelectorAll('['+CSS.escape(l.name)+']')).find(x=>x.getAttribute(l.name)===l.value);\n    else e=document.evaluate(l.value,document,null,XPathResult.FIRST_ORDERED_NODE_TYPE,null).singleNodeValue;\n    if(!e)throw new Error('Element not found'); return e; })()`;}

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
    if (matches.length === 0) throw new Error(`Element not found: ${JSON.stringify(locator)}`);
    if (matches.length > 1) throw new Error(`Locator is ambiguous (${matches.length} matches): ${JSON.stringify(locator)}`);
    return matches[0]!;
  }

  async click(locator: Locator): Promise<void> {
    await this.first(locator);
    await this.cdp.send('Runtime.evaluate', { expression: `(${deepResolveExpression(locator)}).scrollIntoView({block:'center',inline:'center'})` }, this.sessionId);
    const current = await this.first(locator);
    const cx = current.rect!.x + current.rect!.width / 2;
    const cy = current.rect!.y + current.rect!.height / 2;
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cx, y: cy }, this.sessionId);
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cx, y: cy, button: 'left', clickCount: 1 }, this.sessionId);
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cx, y: cy, button: 'left', clickCount: 1 }, this.sessionId);
  }

  async type(locator: Locator, value: string): Promise<void> {
    await this.first(locator); await this.focus(locator);
    await this.cdp.send('Input.insertText', { text: value }, this.sessionId);
  }

  async clear(locator: Locator): Promise<void> {
    await this.first(locator); await this.focus(locator);
    const isMac = this.platform === 'darwin';
    const modifierKey = isMac ? 'Meta' : 'Control';
    const modifierCode = isMac ? 'MetaLeft' : 'ControlLeft';
    const modifierMask = isMac ? 4 : 2;
    await this.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: modifierKey, code: modifierCode }, this.sessionId);
    await this.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', modifiers: modifierMask }, this.sessionId);
    await this.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', modifiers: modifierMask }, this.sessionId);
    await this.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: modifierKey, code: modifierCode }, this.sessionId);
    await this.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace' }, this.sessionId);
    await this.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace' }, this.sessionId);
  }

  async submit(locator: Locator): Promise<void> {
    await this.first(locator);
    const expression = `(() => {
      const e=${deepResolveExpression(locator)};
      if (e instanceof HTMLFormElement) { e.requestSubmit(); return true; }
      if (e instanceof HTMLButtonElement && e.type === 'submit') { e.click(); return true; }
      if (e instanceof HTMLInputElement && (e.type === 'submit' || e.type === 'image')) { e.click(); return true; }
      throw new Error('Submit locator must resolve to a form or submit control');
    })()`;
    const result = await this.cdp.send<any>('Runtime.evaluate', {
      expression, contextId: this.contextId, returnByValue: true, awaitPromise: true
    }, this.sessionId);
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? 'Form submission failed');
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
    const expression = `(() => { const e=${deepResolveExpression(locator)}; e.scrollIntoView({block:'center'}); e.focus(); })()`;
    await this.cdp.send('Runtime.evaluate', { expression }, this.sessionId);
  }
}
