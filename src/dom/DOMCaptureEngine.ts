import type { CdpClient } from '../cdp/CdpClient.js';
import type { Locator } from './LocatorEngine.js';

export interface LocatorCandidate {
  strategy: 'id' | 'testid' | 'name' | 'aria-label' | 'placeholder' | 'css' | 'xpath';
  value: string;
  unique: boolean;
  count: number;
  score: number;
}

export interface DomNodeSummary {
  tagName: string;
  id?: string;
  className?: string;
  text: string;
  attributes: Record<string, string>;
}

export interface ElementCapture {
  tagName: string;
  id?: string;
  className: string;
  text: string;
  value?: string;
  attributes: Record<string, string>;
  properties: {
    role?: string; ariaLabel?: string; placeholder?: string; name?: string;
    type?: string; href?: string; title?: string; disabled: boolean;
    readOnly: boolean; checked?: boolean; selected?: boolean;
    visible: boolean; enabled: boolean;
  };
  accessible: { role?: string; name?: string };
  rect: { x: number; y: number; width: number; height: number };
  parent?: DomNodeSummary;
  children: DomNodeSummary[];
  locatorCandidates: LocatorCandidate[];
  shadowRoot: 'none' | 'open' | 'closed-or-unavailable';
  sensitive: boolean;
}

export interface CaptureOptions {
  includeAll?: boolean;
  limit?: number;
  includeHierarchy?: boolean;
}

const CAPTURE_FUNCTION = String.raw`(options, locator) => {
  const interactiveSelector = 'a[href],button,input,textarea,select,option,[role="button"],[role="link"],[role="checkbox"],[role="radio"],[role="textbox"],[contenteditable="true"],[tabindex]:not([tabindex="-1"])';
  const cssString = value => '"' + String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
  const cssEscape = value => window.CSS && CSS.escape ? CSS.escape(String(value)) : String(value).replace(/[^a-zA-Z0-9_-]/g, ch => '\\' + ch);
  const visible = el => { const s=getComputedStyle(el), r=el.getBoundingClientRect(); return s.display!=='none' && s.visibility!=='hidden' && Number(s.opacity)!==0 && r.width>0 && r.height>0; };
  const countCss = selector => { try { return document.querySelectorAll(selector).length; } catch { return -1; } };
  const countXpath = xpath => { try { return document.evaluate(xpath,document,null,XPathResult.ORDERED_NODE_SNAPSHOT_TYPE,null).snapshotLength; } catch { return -1; } };
  const xpathLiteral = value => {
    const text = String(value);
    if (!text.includes("'")) return "'" + text + "'";
    if (!text.includes('\"')) return '\"' + text + '\"';
    return "concat('" + text.split("'").join("',\"'\",'") + "')";
  };
  const dynamicIdentifier = value => /(?:^|[-_])[0-9a-f]{8,}(?:$|[-_])|(?:^|[-_])\\d{4,}(?:$|[-_])/i.test(String(value));
  const xpathFor = el => {
    if (el.id && !dynamicIdentifier(el.id)) return '//*[@id=' + xpathLiteral(el.id) + ']';
    const parts=[]; let node=el;
    while(node && node.nodeType===Node.ELEMENT_NODE && node!==document.documentElement) {
      let index=1, sibling=node.previousElementSibling;
      while(sibling){ if(sibling.tagName===node.tagName) index++; sibling=sibling.previousElementSibling; }
      parts.unshift(node.tagName.toLowerCase()+'['+index+']'); node=node.parentElement;
    }
    return '/html/'+parts.join('/');
  };
  const find = l => {
    if (!l) return Array.from(document.querySelectorAll(options.includeAll ? '*' : interactiveSelector));
    if (l.type==='css') return Array.from(document.querySelectorAll(l.value));
    if (l.type==='id') { const e=document.getElementById(l.value); return e?[e]:[]; }
    if (l.type==='name') return Array.from(document.getElementsByName(l.value));
    if (l.type==='testid') return Array.from(document.querySelectorAll('[data-testid]')).filter(e=>e.getAttribute('data-testid')===l.value);
    if (l.type==='aria-label'||l.type==='placeholder') return Array.from(document.querySelectorAll('['+l.type+']')).filter(e=>e.getAttribute(l.type)===l.value);
    if (l.type==='class') return Array.from(document.getElementsByClassName(l.value));
    if (l.type==='text') return Array.from(document.querySelectorAll('body *')).filter(e=>e.children.length===0&&(e.textContent||'').trim().includes(l.value));
    if (l.type==='attribute') return Array.from(document.querySelectorAll('['+cssEscape(l.name)+']')).filter(e=>e.getAttribute(l.name)===l.value);
    if (l.type==='xpath') { const r=document.evaluate(l.value,document,null,XPathResult.ORDERED_NODE_SNAPSHOT_TYPE,null), out=[]; for(let i=0;i<r.snapshotLength;i++){const n=r.snapshotItem(i);if(n instanceof Element)out.push(n);}return out; }
    return [];
  };
  const candidatesFor = el => {
    const out=[];
    const add=(strategy,value,score,count)=>{ if(count>0)out.push({strategy,value,unique:count===1,count,score}); };
    if(el.id) add('id',el.id,100,countCss('#'+cssEscape(el.id)));
    const testAttr=el.hasAttribute('data-testid')?'data-testid':el.hasAttribute('data-test')?'data-test':el.hasAttribute('data-qa')?'data-qa':null;
    if(testAttr){const value=el.getAttribute(testAttr),sel='['+testAttr+'='+cssString(value)+']';add('testid',value,98,countCss(sel));}
    for(const [attr,score,strategy] of [['name',90,'name'],['aria-label',88,'aria-label'],['placeholder',86,'placeholder']]){
      const value=el.getAttribute(attr); if(value){const sel='['+attr+'='+cssString(value)+']';add(strategy,value,score,countCss(sel));}
    }
    const tag=el.tagName.toLowerCase();
    for(const attr of ['name','type','role','aria-label','placeholder','data-testid','data-test','data-qa']){
      const value=el.getAttribute(attr); if(value){const sel=tag+'['+attr+'='+cssString(value)+']';add('css',sel,75,countCss(sel));}
    }
    const xp=xpathFor(el); add('xpath',xp,50,countXpath(xp));
    return out.sort((a,b)=>b.score-a.score);
  };
  const accessibleName = el => {
    const ids=el.getAttribute('aria-labelledby');
    if(ids){const text=ids.split(/\\s+/).map(id=>document.getElementById(id)?.innerText||'').join(' ').trim();if(text)return text;}
    return el.getAttribute('aria-label')||el.getAttribute('alt')||el.getAttribute('title')||(el.labels?Array.from(el.labels).map(x=>x.innerText).join(' ').trim():'')||(el.innerText||el.textContent||'').trim().slice(0,300);
  };
  const sensitiveElement=el=>{const hint=[el.id,el.getAttribute('name'),el.getAttribute('autocomplete')].filter(Boolean).join(' ');return el.matches('input[type="password"],[autocomplete^="cc-"],[autocomplete="one-time-code"]')||/password|secret|token|cvv|cvc|card.?number|one.?time.?code|otp/i.test(hint);};
  const summarize=el=>{const attrs={},sensitive=sensitiveElement(el);for(const a of Array.from(el.attributes||[])){if(sensitive&&a.name.toLowerCase()==='value')continue;attrs[a.name]=a.value;}return {tagName:el.tagName.toLowerCase(),...(el.id?{id:el.id}:{}),...(typeof el.className==='string'&&el.className?{className:el.className}:{}),text:(el.innerText||el.textContent||'').trim().slice(0,300),attributes:attrs};};
  const limit=Math.max(1,Math.min(Number(options.limit||500),5000));
  return find(locator).slice(0,limit).map(el=>{
    const sensitive=sensitiveElement(el);
    const attrs={};for(const a of Array.from(el.attributes)){if(sensitive&&a.name.toLowerCase()==='value')continue;attrs[a.name]=a.value;}
    const r=el.getBoundingClientRect();
    const role=el.getAttribute('role')||(el.tagName==='BUTTON'?'button':el.tagName==='A'?'link':el.tagName==='INPUT'?(el.type==='checkbox'?'checkbox':el.type==='radio'?'radio':'textbox'):el.tagName==='TEXTAREA'?'textbox':el.tagName==='SELECT'?'combobox':undefined);
    const name=accessibleName(el);
    return {tagName:el.tagName.toLowerCase(),...(el.id?{id:el.id}:{}),className:typeof el.className==='string'?el.className:'',text:(el.innerText||el.textContent||'').trim().slice(0,1000),...(!sensitive&&('value'in el&&typeof el.value==='string')?{value:el.value}:{}),attributes:attrs,
      properties:{...(role?{role}:{}),...(el.getAttribute('aria-label')?{ariaLabel:el.getAttribute('aria-label')}:{}),...(el.getAttribute('placeholder')?{placeholder:el.getAttribute('placeholder')}:{}),...(el.getAttribute('name')?{name:el.getAttribute('name')}:{}),...(el.getAttribute('type')?{type:el.getAttribute('type')}:{}),...(el.getAttribute('href')?{href:el.getAttribute('href')}:{}),...(el.getAttribute('title')?{title:el.getAttribute('title')}:{}),disabled:'disabled'in el?!!el.disabled:el.hasAttribute('disabled'),readOnly:'readOnly'in el?!!el.readOnly:el.hasAttribute('readonly'),...('checked'in el?{checked:!!el.checked}:{}),...('selected'in el?{selected:!!el.selected}:{}),visible:visible(el),enabled:!('disabled'in el&&el.disabled)&&!el.hasAttribute('aria-disabled')},
      accessible:{...(role?{role}:{}),...(name?{name}:{})},rect:{x:r.x,y:r.y,width:r.width,height:r.height},
      ...(options.includeHierarchy?{...(el.parentElement?{parent:summarize(el.parentElement)}:{}),children:Array.from(el.children).slice(0,20).map(summarize)}:{children:[]}),
      locatorCandidates:candidatesFor(el),shadowRoot:el.shadowRoot?'open':(el.tagName.includes('-')?'closed-or-unavailable':'none'),sensitive};
  });
}`;

export class DOMCaptureEngine {
  constructor(private readonly cdp: CdpClient, private readonly sessionId: string, private readonly executionContextId: number) {}

  private async execute(locator: Locator | null, options: CaptureOptions): Promise<ElementCapture[]> {
    const expression = `(${CAPTURE_FUNCTION})(${JSON.stringify({includeAll: options.includeAll ?? false, limit: options.limit ?? 500, includeHierarchy: options.includeHierarchy ?? true})},${JSON.stringify(locator)})`;
    const result = await this.cdp.send<any>('Runtime.evaluate', {expression, contextId:this.executionContextId, returnByValue:true, awaitPromise:true}, this.sessionId);
    if(result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? 'DOM capture failed');
    return result.result?.value ?? [];
  }

  async captureAll(options: CaptureOptions = {}): Promise<ElementCapture[]> {
    return this.execute(null, options);
  }

  async inspect(locator: Locator): Promise<ElementCapture> {
    const matches = await this.execute(locator, {includeAll:true, limit:5000, includeHierarchy:true});
    if(matches.length !== 1) throw new Error(`Expected exactly one element, found ${matches.length}: ${JSON.stringify(locator)}`);
    return matches[0]!;
  }
}
