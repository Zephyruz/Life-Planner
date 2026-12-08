import assert from 'node:assert/strict';
const origin = 'http://127.0.0.1:49157';
async function rpc(method,params={},cookie='',extra={}) {
  return fetch(origin+'/mcp',{method:'POST',headers:{'content-type':'application/json',cookie,...extra},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
}
assert.equal((await fetch(origin)).status,200);
assert.equal((await fetch(origin+'/api/tasks')).status,401);
assert.equal((await rpc('tools/call',{name:'list_tasks'})).status,401);
assert.equal((await rpc('tools/call',{},'',{origin:'https://example.invalid'})).status,403);
assert.equal((await (await rpc('tools/list')).json()).result.tools.length,4);
const sign=await fetch(origin+'/signin-with-chatgpt?return_to=/',{redirect:'manual'});
const cookie=sign.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');
assert.ok(cookie,'Local mock sign-in failed');
async function call(name,args={}) {
  const res = await rpc('tools/call',{name,arguments:args},cookie);
  assert.equal(res.status,200);
  const {result} = await res.json();
  assert.ok(!result.isError, result.content[0].text);
  return JSON.parse(result.content[0].text);
}
const old = await call('list_tasks');
async function webRead(){
  const res=await fetch(origin+'/api/tasks',{headers:{cookie}});
  assert.equal(res.status,200);
  assert.match(res.headers.get('cache-control'),/no-store/);
  return res.json();
}
async function webWrite(action,args){
  const res=await fetch(origin+'/api/tasks',{method:'POST',headers:{cookie,origin,'content-type':'application/json'},
    body:JSON.stringify({action,args})});
  assert.equal(res.status,200);
  return res.json();
}
assert.deepEqual(await webRead(),old);
const changes=['map','stars'].map(task=>({task,action:old.tasks[task]===undefined?'create':old.tasks[task]==='open'?'finish':'reopen'}));
const requestId=crypto.randomUUID();
await call('preview_batch',{requestId,changes});
assert.deepEqual((await call('list_tasks')).tasks,old.tasks);
await call('cancel_batch',{requestId});
assert.deepEqual((await call('list_tasks')).tasks,old.tasks);
const commitId=crypto.randomUUID();
await call('preview_batch',{requestId:commitId,changes});
await webWrite('confirm_batch',{requestId:commitId});
await call('confirm_batch',{requestId:commitId});
const saved=await call('list_tasks');
assert.deepEqual(await webRead(),saved);
assert.equal(saved.version,old.version+1);
for(const c of changes) assert.equal(saved.tasks[c.task],c.action==='finish'?'done':'open');
console.log('HTTP checks passed: homepage, 401, origin rejection, discovery list, local sign-in, preview/cancel, atomic batch, duplicate confirm, readback.');
