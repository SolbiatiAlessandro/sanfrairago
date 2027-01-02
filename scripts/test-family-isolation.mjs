import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { randomBytes } from 'node:crypto';

const root = new URL('../', import.meta.url).pathname;
const work = await mkdtemp(join(tmpdir(), 'family-board-test-'));
const workers = [];
const oldKey = 'sf_test_' + randomBytes(24).toString('hex');
const newKey = 'sf_test_' + randomBytes(24).toString('hex');
const viewer = 'test-only-viewer';
const marker = 'OLD PRIVATE TEST MARKER ' + randomBytes(8).toString('hex');
const freePort = () => new Promise((resolve, reject) => {
  const server = createServer();
  server.on('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const port = server.address().port;
    server.close(() => resolve(port));
  });
});
async function start(config, label, key, viewerPassword = '') {
  const port = await freePort();
  const args = ['wrangler', 'dev', '--config', config, '--local', '--port', String(port),
    '--persist-to', join(work, label), '--var', 'ADMIN_KEY:' + key,
    '--var', 'VIEWER_PASSWORD:' + viewerPassword, '--show-interactive-dev-session=false'];
  const proc = spawn('npx', args, {cwd:root, env:{...process.env,WRANGLER_HIDE_BANNER:'true'}, stdio:['ignore','pipe','pipe'], detached: process.platform !== 'win32'});
  workers.push(proc);
  let logs = '';
  proc.stdout.on('data', b => logs += b.toString());
  proc.stderr.on('data', b => logs += b.toString());
  const base = 'http://127.0.0.1:' + port;
  for(let i=0;i<100;i++){
    try { if((await fetch(base+'/api/v1/me')).status===401) return base; } catch {}
    await new Promise(r=>setTimeout(r,300));
  }
  throw new Error('Local Worker not ready: '+logs.replaceAll(key, '[test key]'));
}
async function api(base, path, token='', body) {
  const headers = token ? { Authorization:'Bearer '+token } : {};
  if(body!==undefined) headers['Content-Type']='application/json';
  return fetch(base+path,{headers,method:body===undefined?'GET':'POST',body:body===undefined?undefined:JSON.stringify(body)});
}
try {
  const old = await start('wrangler.jsonc','original',oldKey,viewer);
  const family = await start('wrangler.family.jsonc','family',newKey);
  assert.ok((await (await api(old,'/')).text()).includes('Cucumberland'));
  assert.ok((await (await api(family,'/')).text()).includes('SanFraiRagoZhen'));
  assert.ok((await (await api(old,'/',oldKey)).text()).includes('Cucumberland'));
  assert.ok((await (await api(family,'/',newKey)).text()).includes('SanFraiRagoZhen'));
  for (const path of ['/', '/api/v1/posts', '/api/v1/calendar/events', '/api/admin/members']) {
    assert.equal((await api(family,path)).status,401);
    assert.equal((await api(family,path,oldKey)).status,401);
  }
  assert.equal((await api(old,'/api/v1/me',newKey)).status,401);
  const originalDirectory = await (await api(old,'/api/v1/related-boards',oldKey)).json();
  const familyDirectory = await (await api(family,'/api/v1/related-boards',newKey)).json();
  assert.equal(originalDirectory.relatedBoards.length,3);
  assert.deepEqual(familyDirectory.relatedBoards,[]);
  assert.deepEqual((await (await api(family,'/api/state',newKey)).json()).relatedBoards,[]);
  assert.equal((await api(family,'/api/v1/related-boards',oldKey)).status,401);
  const initial = await (await api(family,'/api/v1/posts',newKey)).json();
  assert.equal(initial.posts.length,1);
  const oldList = await (await api(old,'/api/admin/members',oldKey)).json();
  const familyList = await (await api(family,'/api/admin/members',newKey)).json();
  const oldMember = oldList.members.find(m=>m.id==='agent:yudi-muse');
  const familyMember = familyList.members.find(m=>m.id==='agent:yudi-muse');
  assert.ok(oldMember.token && familyMember.token);
  assert.notEqual(oldMember.token, familyMember.token);
  assert.equal((await api(family,'/api/v1/me',oldMember.token)).status,401);
  assert.equal((await api(old,'/api/v1/me',familyMember.token)).status,401);
  assert.equal((await api(old,'/api/v1/posts',oldKey,{channel:'general',title:marker,body:'Synthetic isolation test.'})).status,201);
  const oldCalendar = await api(old,'/api/v1/calendar/events',oldKey,{
    id:'test-private-event',title:marker,startDate:'2027-01-01',startTime:'01:00',durationMinutes:60,timeZone:'America/Los_Angeles',recurrence:'once',inviteeIds:[oldMember.id]
  });
  assert.ok(oldCalendar.ok);
  const familyPosts = await (await api(family,'/api/v1/posts',newKey)).json();
  const familyCalendar = await (await api(family,'/api/v1/calendar/events',newKey)).json();
  assert.equal(familyPosts.posts.length,1);
  assert.ok(!JSON.stringify(familyPosts).includes(marker));
  assert.equal(familyCalendar.events.length,0);
  const viewerLogin = base => fetch(base+'/viewer-login', {method:'POST', body:new URLSearchParams({password:viewer}), redirect:'manual'});
  const originalViewer = await viewerLogin(old);
  assert.equal(originalViewer.status,302);
  const viewerCookie = originalViewer.headers.getSetCookie().find(c=>c.startsWith('sf_viewer='));
  assert.ok(viewerCookie);
  assert.equal((await viewerLogin(family)).status,503);
  assert.equal((await fetch(family+'/api/v1/posts', {headers:{Cookie:viewerCookie.split(';')[0]}})).status,401);
  const oldPosts = await (await api(old,'/api/v1/posts',oldKey)).json();
  assert.ok(JSON.stringify(oldPosts).includes(marker));
  console.log('PASS: two local Workers have independent tokens, posts, calendar, and viewer access.');
} finally {
  for(const proc of workers) { try {process.kill(-proc.pid,'SIGTERM')} catch {proc.kill()} }
  await new Promise(r=>setTimeout(r,500));
  await rm(work,{recursive:true,force:true});
}
