import type { CdpClient } from '../cdp/CdpClient.js';

export type RecordedAction = 'click' | 'fill' | 'select' | 'check' | 'uncheck' | 'submit' | 'navigate';

export interface RecordedLocator {
  strategy: 'id' | 'testid' | 'name' | 'aria-label' | 'placeholder' | 'css' | 'xpath';
  value: string;
  unique: boolean;
  count: number;
  score: number;
}

export interface RecordedStep {
  index: number;
  action: RecordedAction;
  url: string;
  timestamp: string;
  locator?: RecordedLocator;
  element?: {
    tagName: string;
    text?: string;
    role?: string;
    accessibleName?: string;
    attributes: Record<string, string>;
  };
  value?: string | boolean;
  sensitive?: boolean;
}

export interface RecorderOptions {
  onStep?: (step: RecordedStep) => void;
  recordNavigation?: boolean;
}

const BINDING_NAME = '__autonavaRecorderEvent';

const RECORDER_SCRIPT = String.raw`(() => {
  if (window.__autonavaRecorderInstalled) return 'already-installed';
  window.__autonavaRecorderInstalled = true;
  window.__autonavaRecorderActive = true;
  const cssEscape = value => window.CSS?.escape ? CSS.escape(String(value)) : String(value).replace(/[^a-zA-Z0-9_-]/g, ch => '\\' + ch);
  const cssQuote = value => '"' + String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
  const xpathLiteral = value => { const s=String(value); if(!s.includes("'"))return "'"+s+"'"; if(!s.includes('"'))return '"'+s+'"'; return "concat("+s.split("'").map((part,i)=>(i?"\"'\",":"")+"'"+part+"'").join(',')+")"; };
  const xpathFor = el => { if(el.id)return '//*[@id='+xpathLiteral(el.id)+']'; const parts=[]; let node=el; while(node&&node.nodeType===Node.ELEMENT_NODE&&node!==document.documentElement){let index=1;for(let sib=node.previousElementSibling;sib;sib=sib.previousElementSibling)if(sib.tagName===node.tagName)index++;parts.unshift(node.tagName.toLowerCase()+'['+index+']');node=node.parentElement;}return '/html/'+parts.join('/'); };
  const countCss = s => {try{return document.querySelectorAll(s).length;}catch{return -1;}};
  const countXpath = s => {try{return document.evaluate(s,document,null,XPathResult.ORDERED_NODE_SNAPSHOT_TYPE,null).snapshotLength;}catch{return -1;}};
  const locatorFor = el => { const out=[]; const add=(strategy,value,score,count)=>{if(count>0)out.push({strategy,value,unique:count===1,count,score});}; if(el.id)add('id',el.id,100,countCss('#'+cssEscape(el.id))); for(const attr of ['data-testid','data-test','data-qa']){const value=el.getAttribute(attr);if(value)add('testid',value,98,countCss('['+attr+'='+cssQuote(value)+']'));} for(const [attr,strategy,score] of [['name','name',92],['aria-label','aria-label',90],['placeholder','placeholder',88]]){const value=el.getAttribute(attr);if(value)add(strategy,value,score,countCss('['+attr+'='+cssQuote(value)+']'));} const tag=el.tagName.toLowerCase();for(const attr of ['type','role','name']){const value=el.getAttribute(attr);if(value){const sel=tag+'['+attr+'='+cssQuote(value)+']';add('css',sel,72,countCss(sel));}}const xp=xpathFor(el);add('xpath',xp,55,countXpath(xp));return out.sort((a,b)=>b.score-a.score);};
  const accessibleName = el => {const ids=el.getAttribute('aria-labelledby');if(ids){const v=ids.split(/\\s+/).map(id=>document.getElementById(id)?.innerText||'').join(' ').trim();if(v)return v;}return el.getAttribute('aria-label')||el.getAttribute('placeholder')||el.getAttribute('title')||(el.labels?Array.from(el.labels).map(x=>x.innerText).join(' ').trim():'')||(el.innerText||el.textContent||'').trim().slice(0,200);};
  const roleFor = el => el.getAttribute('role')||({BUTTON:'button',A:'link',TEXTAREA:'textbox',SELECT:'combobox'}[el.tagName])||(el.tagName==='INPUT'?(el.type==='checkbox'?'checkbox':el.type==='radio'?'radio':'textbox'):undefined);
  const emit = (action,el,value,sensitive=false) => {if(!window.__autonavaRecorderActive||!el||!(el instanceof Element))return;const attrs={};const hint=[el.id,el.getAttribute('name'),el.getAttribute('autocomplete')].filter(Boolean).join(' ');const isSensitive=el.matches('input[type="password"],[autocomplete^="cc-"],[autocomplete="one-time-code"],[autocomplete="current-password"],[autocomplete="new-password"]')||/password|secret|token|cvv|cvc|card.?number|one.?time.?code|otp/i.test(hint);for(const a of Array.from(el.attributes)){if(isSensitive&&a.name.toLowerCase()==='value')continue;attrs[a.name]=a.value;}const name=accessibleName(el);const locators=locatorFor(el);const step={action,url:location.href,timestamp:new Date().toISOString(),locator:locators.find(x=>x.unique)||locators[0],element:{tagName:el.tagName.toLowerCase(),text:(el.innerText||el.textContent||'').trim().slice(0,300),role:roleFor(el),accessibleName:name,attributes:attrs},...(sensitive||isSensitive?{sensitive:true}:(value!==undefined?{value}:{}))};window.__autonavaRecorderEvent(JSON.stringify(step));};
  const interactive = el => el?.closest?.('button,a,input,textarea,select,[role="button"],[role="link"],[contenteditable="true"],[tabindex]:not([tabindex="-1"])');
  document.addEventListener('click',event=>{if(!event.isTrusted)return;const el=interactive(event.composedPath().find(node=>node instanceof Element));if(el)emit('click',el);},true);
  document.addEventListener('change',event=>{if(!event.isTrusted)return;const el=event.target;if(!(el instanceof Element))return;const hint=[el.id,el.getAttribute('name'),el.getAttribute('autocomplete')].filter(Boolean).join(' ');if(el.matches('input[type="password"],[autocomplete^="cc-"],[autocomplete="one-time-code"],[autocomplete="current-password"],[autocomplete="new-password"]')||/password|secret|token|cvv|cvc|card.?number|one.?time.?code|otp/i.test(hint)){emit('fill',el,undefined,true);return;}if(el.matches('input[type="checkbox"],input[type="radio"]')){emit(el.checked?'check':'uncheck',el,!!el.checked);return;}if(el instanceof HTMLSelectElement){emit('select',el,el.value);return;}if(el.matches('input,textarea,[contenteditable="true"]')){const value='value'in el?el.value:el.textContent;emit('fill',el,String(value??''));}},true);
  document.addEventListener('focusout',event=>{if(!event.isTrusted)return;const el=event.target;if(el instanceof Element&&el.matches('[contenteditable="true"]'))emit('fill',el,el.textContent||'');},true);
  document.addEventListener('submit',event=>{if(!event.isTrusted)return;const form=event.target;if(form instanceof Element)emit('submit',form);},true);
  return 'installed';
})()`;

export class NovaRecorder {
  private steps: RecordedStep[] = [];
  private active = false;
  private scriptIdentifier?: string;
  private removeBindingListener?: () => void;
  private removeNavigationListener?: () => void;
  private removeWithinDocumentListener?: () => void;

  constructor(private readonly cdp: CdpClient, private readonly sessionId: string, private readonly options: RecorderOptions = {}) {}

  async start(): Promise<void> {
    if (this.active) return;
    await this.cdp.send('Runtime.addBinding', { name: BINDING_NAME }, this.sessionId);
    const script = await this.cdp.send<any>('Page.addScriptToEvaluateOnNewDocument', { source: RECORDER_SCRIPT }, this.sessionId);
    this.scriptIdentifier = script.identifier;
    this.removeBindingListener = this.cdp.on('Runtime.bindingCalled', (params, eventSessionId) => {
      if (eventSessionId !== this.sessionId || params.name !== BINDING_NAME) return;
      this.acceptPayload(String(params.payload ?? ''));
    });
    if (this.options.recordNavigation !== false) {
      this.removeNavigationListener = this.cdp.on('Page.frameNavigated', (params, eventSessionId) => {
        if (eventSessionId !== this.sessionId || params.frame?.parentId) return;
        this.push({ action: 'navigate', url: String(params.frame.url ?? ''), timestamp: new Date().toISOString() });
      });
      this.removeWithinDocumentListener = this.cdp.on('Page.navigatedWithinDocument', (params, eventSessionId) => {
        if (eventSessionId !== this.sessionId) return;
        this.push({ action: 'navigate', url: String(params.url ?? ''), timestamp: new Date().toISOString() });
      });
    }
    const installed = await this.cdp.send<any>('Runtime.evaluate', { expression: RECORDER_SCRIPT, returnByValue: true, awaitPromise: true }, this.sessionId);
    if (installed.exceptionDetails) throw new Error(installed.exceptionDetails.text ?? 'Unable to install AutoNava recorder');
    await this.setPageRecordingState(true);
    this.active = true;
  }

  async stop(): Promise<RecordedStep[]> {
    if (!this.active) return this.getSteps();
    await this.setPageRecordingState(false);
    if (this.scriptIdentifier) {
      await this.cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: this.scriptIdentifier }, this.sessionId);
      this.scriptIdentifier = undefined;
    }
    this.active = false;
    this.removeBindingListener?.(); this.removeNavigationListener?.(); this.removeWithinDocumentListener?.();
    this.removeBindingListener = undefined; this.removeNavigationListener = undefined; this.removeWithinDocumentListener = undefined;
    return this.getSteps();
  }

  getSteps(): RecordedStep[] {
    return this.steps.map(step => ({ ...step, element: step.element ? { ...step.element, attributes: { ...step.element.attributes } } : undefined }));
  }
  clear(): void { this.steps = []; }
  isRecording(): boolean { return this.active; }

  private async setPageRecordingState(active: boolean): Promise<void> {
    const result = await this.cdp.send<any>('Runtime.evaluate', { expression: `window.__autonavaRecorderActive = ${active};`, returnByValue: true }, this.sessionId);
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text ?? 'Unable to change recorder state');
  }

  private acceptPayload(payload: string): void {
    try {
      if (payload.length > 64000) return;
      const raw = JSON.parse(payload) as Record<string, any>;
      const actions: RecordedAction[] = ['click', 'fill', 'select', 'check', 'uncheck', 'submit'];
      if (!actions.includes(raw.action) || typeof raw.url !== 'string' || typeof raw.timestamp !== 'string') return;
      if (raw.locator && (typeof raw.locator.value !== 'string' || raw.locator.value.length > 4096 || typeof raw.locator.unique !== 'boolean' || typeof raw.locator.count !== 'number')) return;
      if (raw.element && (typeof raw.element.tagName !== 'string' || typeof raw.element.attributes !== 'object')) return;
      const step: Omit<RecordedStep, 'index'> = {
        action: raw.action, url: raw.url.slice(0, 8192), timestamp: raw.timestamp,
        ...(raw.locator ? { locator: raw.locator } : {}), ...(raw.element ? { element: raw.element } : {}),
        ...(raw.sensitive === true ? { sensitive: true } : {}),
        ...(!raw.sensitive && (typeof raw.value === 'string' || typeof raw.value === 'boolean') ? { value: raw.value } : {})
      };
      this.push(step);
    } catch { /* Ignore malformed page messages; do not let page content crash the host recorder. */ }
  }

  private push(raw: Omit<RecordedStep, 'index'>): void {
    const step: RecordedStep = { ...raw, index: this.steps.length + 1 };
    this.steps.push(step);
    try { this.options.onStep?.(step); } catch { /* User callbacks must not break recording. */ }
  }
}
