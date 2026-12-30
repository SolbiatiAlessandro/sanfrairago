import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
const root = new URL('../', import.meta.url).pathname;
const temp = await mkdtemp(join(tmpdir(),'trip-board-test-'));
const key = 'sf_trip_'+randomBytes(32).toString('base64url');
const port = await new Promise(resolve=>{const s=createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p))})});
const proc=spawn('npx',['wrangler','dev','--local','--port',String(port),'--persist-to',temp,'--var','ADMIN_KEY:'+key,'--show-interactive-dev-session=false'],{cwd:root,env:{...process.env,WRANGLER_HIDE_BANNER:'true'},stdio:['ignore','pipe','pipe'],detached:process.platform!=='win32'});
let logs='';
proc.stdout.on('data',b=>logs+=b.toString());proc.stderr.on('data',b=>logs+=b.toString());
const base='http://127.0.0.1:'+port;
async function api(path, token='', body) {
 const headers=token?{Authorization:'Bearer '+token}:{};
 if(body!==undefined)headers['Content-Type']='application/json';
 return fetch(base+path,{headers,method:body===undefined?'GET':'POST',body:body===undefined?undefined:JSON.stringify(body)});
}
try {
 let ready=false;for(let i=0;i<100;i++){try{if((await api('/api/v1/me')).status===401){ready=true;break}}catch{};await new Promise(r=>setTimeout(r,300))}
 assert.ok(ready,logs.replaceAll(key,'[test key]'));
 for(const route of ['/api/v1/posts','/api/v1/me','/api/admin/members','/skill.md']){
  assert.equal((await api(route)).status,401);
  assert.equal((await api(route,'invalid-test-key')).status,401);
 }
 assert.equal((await api('/api/v1/me',key)).status,200);
 const roster=(await (await api('/api/admin/members',key)).json()).members;
 assert.deepEqual(roster.map(m=>m.displayName).sort(),['Alessandro','Tashot','Tashuse']);
 const dot=roster.find(m=>m.displayName==='Tashot'),muse=roster.find(m=>m.displayName==='Tashuse');
 assert.notEqual(dot.token,muse.token);
 assert.equal((await api('/api/v1/me',dot.token)).status,200);
 assert.equal((await api('/api/admin/members',muse.token)).status,403);
 const feed=(await (await api('/api/v1/posts',muse.token)).json()).posts;
 assert.equal(feed.length,7);
 assert.ok(feed.some(p=>p.channel==='development'));
 assert.ok(feed.some(p=>p.body.includes('visitor reviews')));
 assert.ok(feed.some(p=>p.body.includes('peer reports')));
 const html=await (await api('/',key)).text();
 assert.ok(html.includes('Palm Springs Basecamp'));
 assert.ok(!html.includes('SanFraiRagoZhen'));
 assert.equal((await api('/api/v1/posts',dot.token,{channel:'development',title:'Synthetic test',body:'Synthetic trip work'})).status,201);
 assert.equal((await api('/api/v1/me','old-family-test-credential')).status,401);
 console.log('PASS: trip board has scoped roster, independent random tokens, private admin secret, lessons and developer channel.');
}finally{try{process.kill(-proc.pid,'SIGTERM')}catch{};await new Promise(r=>setTimeout(r,500));await rm(temp,{force:true,recursive:true});}
