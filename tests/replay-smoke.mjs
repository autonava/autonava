import assert from 'node:assert/strict';
import { AutoNavaBrowser, WorkflowExecutor, validateWorkflow } from '../dist/src/index.js';
assert.throws(() => validateWorkflow({
  format: 'autonava-workflow', version: '1.0',
  steps: [{ index: 1, action: 'submit', url: 'about:blank', timestamp: new Date().toISOString() }]
}), /submit action requires a form or submit-control locator/);

const browser = await AutoNavaBrowser.launch({ headless: true });
try {
  await browser.open('about:blank');
  await browser.setContent(`<!doctype html><html><head><title>AutoNava replay smoke</title></head><body><label for="person">Person</label><input id="person" name="person"><select id="region"><option value="">Choose</option><option value="IN">India</option></select><input id="agree" type="checkbox"><button id="go" onclick="document.querySelector('#result').textContent='Hello '+document.querySelector('#person').value">Go</button><div id="result"></div><form id="submit-form" onsubmit="event.preventDefault();document.querySelector('#submit-result').textContent='Submitted';"><button type="submit">Submit</button></form><div id="submit-result"></div></body></html>`);
  const workflow = { format:'autonava-workflow', version:'1.0', name:'Replay smoke test', steps:[
    {index:1,action:'fill',url:'about:blank',timestamp:new Date().toISOString(),locator:{strategy:'id',value:'person',unique:true,count:1,score:100},value:'AutoNava'},
    {index:2,action:'select',url:'about:blank',timestamp:new Date().toISOString(),locator:{strategy:'id',value:'region',unique:true,count:1,score:100},value:'IN'},
    {index:3,action:'check',url:'about:blank',timestamp:new Date().toISOString(),locator:{strategy:'id',value:'agree',unique:true,count:1,score:100},value:true},
    {index:4,action:'click',url:'about:blank',timestamp:new Date().toISOString(),locator:{strategy:'id',value:'go',unique:true,count:1,score:100}},
    {index:5,action:'submit',url:'about:blank',timestamp:new Date().toISOString(),locator:{strategy:'id',value:'submit-form',unique:true,count:1,score:100}}
  ]};
  const result = await new WorkflowExecutor(browser).replay(workflow, {stepTimeoutMs:3000,reportPath:'autonava-replay-smoke-report.html'});
  assert.equal(result.failed,0,JSON.stringify(result.results));
  assert.equal(result.passed,5);
  assert.equal(await browser.getText({type:'id',value:'result'}),'Hello AutoNava');
  assert.equal(await browser.getText({type:'id',value:'submit-result'}),'Submitted',
    'Submit replay must issue a native form submission');
  console.log('AutoNava workflow replay smoke tests: PASS');
} finally { await browser.close(); }
