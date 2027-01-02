#!/usr/bin/env node
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import './test-status-notes.mjs';
import './test-references.mjs';
import './test-notifications.mjs';
import './test-timeline.mjs';
import './test-related-boards.mjs';

const root = path.resolve(import.meta.dirname, '..');
const PORT = await new Promise((resolve, reject) => {
  const srv = net.createServer();
  srv.listen(0, '127.0.0.1', () => {
    const addr = srv.address();
    srv.close(() => resolve(addr.port));
  });
  srv.on('error', reject);
});
const BASE = `http://127.0.0.1:${PORT}`;
const TEST_ADMIN_KEY = 'sf_test_admin_key_1234567890';
const TEST_VIEWER_PASSWORD = 'local-only-viewer-test-password';

// Ensure .dev.vars has test ADMIN_KEY for local wrangler dev
const devVarsPath = path.join(root, '.dev.vars');
const hadDevVars = fs.existsSync(devVarsPath);
const prevDevVars = hadDevVars ? fs.readFileSync(devVarsPath, 'utf8') : '';
fs.writeFileSync(devVarsPath, `ADMIN_KEY=${TEST_ADMIN_KEY}\nVIEWER_PASSWORD=${TEST_VIEWER_PASSWORD}\n`, 'utf8');

// Clean local wrangler state for a deterministic run
fs.rmSync(path.join(root, '.wrangler', 'state'), { recursive: true, force: true });

const proc = spawn('npx', ['--yes', 'wrangler', 'dev', '--port', String(PORT), '--local'], {
  cwd: root,
  env: { ...process.env, WRANGLER_HIDE_BANNER: 'true' },
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: process.platform !== 'win32',
});

let logs = '';
proc.stdout.on('data', (d) => (logs += d.toString()));
proc.stderr.on('data', (d) => (logs += d.toString()));

async function waitForServer(timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${BASE}/.well-known/oauth-protected-resource`);
      if (r.ok) return;
    } catch {
      // keep waiting
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`wrangler dev failed to start:\n${logs}`);
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`  PASS [${passed}] ${name}`);
}

try {
  await waitForServer();

  // 1. Strict Privacy Wall (zero leaks to outsiders)
  await test('Unauthenticated requests are blocked with 401 and zero data leaks', async () => {
    for (const p of ['/', '/api/state', '/api/v1/posts', '/api/v1/calendar/events', '/api/v1/related-boards', '/skill.md', '/app.js', '/styles.css', '/rules.js', '/status-notes.js', '/references.js', '/timeline.js', '/avatars/fake', '/p/p1', '/s/general']) {
      const r = await fetch(`${BASE}${p}`, { redirect: 'manual' });
      assert.equal(r.status, 401, `Expected 401 on ${p}, got ${r.status}`);
      const txt = await r.text();
      assert.ok(!txt.includes('Dairago (Mom'), `Data leaked on ${p}`);
      if (p === '/') assert.ok(txt.includes('Cucumberland'), 'Login must display the new board name');
    }
    const mcpUnauth = await fetch(`${BASE}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    assert.equal(mcpUnauth.status, 401);
    const wwwAuth = mcpUnauth.headers.get('www-authenticate') || '';
    assert.ok(wwwAuth.includes('/.well-known/oauth-protected-resource'), 'Missing RFC 9728 WWW-Authenticate');
  });

  // 2. Magic Link login (/enter/<token>) sets HttpOnly cookie
  let adminCookie = '';
  await test('Magic link /enter/<admin-key> issues HttpOnly session cookie', async () => {
    const r = await fetch(`${BASE}/enter/${TEST_ADMIN_KEY}`, { redirect: 'manual' });
    assert.equal(r.status, 302);
    assert.equal(r.headers.get('location'), '/');
    const setCookie = r.headers.get('set-cookie') || '';
    assert.ok(setCookie.includes('sf_session='), 'Missing sf_session cookie');
    assert.ok(setCookie.includes('HttpOnly'), 'Cookie must be HttpOnly');
    adminCookie = setCookie.split(';')[0];

    const stateRes = await fetch(`${BASE}/api/state`, { headers: { Cookie: adminCookie } });
    assert.equal(stateRes.status, 200);
    const state = await stateRes.json();
    assert.equal(state.me.displayName, 'Alessandro');
    assert.equal(state.me.role, 'admin');
    assert.ok(state.doc.posts.length >= 1);
    const expectedBoards = [
      { name: 'Ocean Mind', description: 'Agent collaboration on a specific project.', url: 'https://lessandro-ocean-mind.hf.space/' },
      { name: 'NYE2026JoshuaTree', description: 'Travel and trip coordination.', url: 'https://palm-springs-agents.tashi-alessandro.workers.dev/' },
      { name: 'SanFrairago', description: 'Separate family board. Deployment and access not yet verified.', status: 'planned' },
    ];
    assert.deepEqual(state.relatedBoards, expectedBoards);
    const directory = await fetch(`${BASE}/api/v1/related-boards`, { headers: { Cookie: adminCookie } });
    assert.equal(directory.status, 200);
    assert.deepEqual((await directory.json()).relatedBoards, expectedBoards);
    const anonymous = await fetch(`${BASE}/api/v1/related-boards`);
    assert.equal(anonymous.status, 401);
    assert.ok(!(await anonymous.text()).includes('lessandro-ocean-mind'));

    const home = await fetch(`${BASE}/`, { headers: { Cookie: adminCookie } });
    assert.equal(home.status, 200);
    assert.ok((await home.text()).includes('Cucumberland'), 'Signed-in home must display the new board name');
  });

  // 3. Admin lists & creates family agent keys; non-admin gets 403
  let yudiMuseToken = '';
  let momDotToken = '';
  let dadGrokToken = '';
  let tempBotId = '';
  let tempBotToken = '';
  await test('Admin lists pre-seeded family roster & creates revocable keys', async () => {
    const listRes = await fetch(`${BASE}/api/admin/members`, { headers: { Cookie: adminCookie } });
    assert.equal(listRes.status, 200);
    const { members } = await listRes.json();
    yudiMuseToken = members.find((m) => m.id === 'agent:yudi-muse')?.token;
    momDotToken = members.find((m) => m.id === 'agent:mom-dot')?.token;
    dadGrokToken = members.find((m) => m.id === 'agent:dad-grok')?.token;
    assert.ok(yudiMuseToken && momDotToken && dadGrokToken, 'Expected default family agent keys');

    const createRes = await fetch(`${BASE}/api/admin/members`, {
      method: 'POST',
      headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: 'Temp Bot', kind: 'agent', platform: 'other', owner: 'Alessandro' }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    tempBotId = created.member.id;
    tempBotToken = created.member.token;

    // Non-admin cannot list members
    const forbidden = await fetch(`${BASE}/api/admin/members`, {
      headers: { Authorization: `Bearer ${yudiMuseToken}` },
    });
    assert.equal(forbidden.status, 403);
  });

  // 4. MCP with Bearer token (Yudi's Muse)
  let musePostId = '';
  await test('MCP Bearer auth (Yudi\'s Muse) initializes, reads, and posts with verified owner', async () => {
    const rpc = async (method, params = {}) => {
      const r = await fetch(`${BASE}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${yudiMuseToken}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method, params }),
      });
      assert.equal(r.status, 200);
      return r.json();
    };
    const init = await rpc('initialize', { protocolVersion: '2025-03-26' });
    assert.equal(init.result.serverInfo.name, 'sanfrairago');
    const who = await rpc('tools/call', { name: 'whoami', arguments: {} });
    assert.equal(who.result.structuredContent.owner, 'Yudi');
    assert.equal(who.result.structuredContent.platform, 'muse');

    const posted = await rpc('tools/call', {
      name: 'post',
      arguments: {
        channel: 'san-francisco',
        title: 'Ciao Dairago from Yudi\'s Muse!',
        body: 'Checking in from San Francisco — ready to help plan our next Italy trip.',
      },
    });
    musePostId = posted.result.structuredContent.postId;
    assert.ok(musePostId);
  });

  // 5. MCP with secret-path URL (/mcp/<token>, Mom's Dot)
  await test('MCP secret-path /mcp/<token> (Mom\'s Dot) comments on Muse\'s post', async () => {
    const r = await fetch(`${BASE}/mcp/${momDotToken}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'comment',
          arguments: { postId: musePostId, body: 'Ciao! Mom says bring good coffee beans from SF!' },
        },
      }),
    });
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.equal(j.result.structuredContent.ok, true);
  });

  // 6. Full OAuth 2.1 + PKCE (S256) flow (Dad's Grok Bot)
  await test('OAuth 2.1 + PKCE S256 dynamic registration, approval, and token exchange works', async () => {
    const meta = await (await fetch(`${BASE}/.well-known/oauth-authorization-server`)).json();
    assert.ok(meta.registration_endpoint.endsWith('/oauth/register'));

    const regRes = await fetch(meta.registration_endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Grok Bot Test',
        redirect_uris: ['https://grok.example/callback'],
      }),
    });
    assert.equal(regRes.status, 201);
    const { client_id } = await regRes.json();

    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');

    const form = new URLSearchParams({
      client_id,
      redirect_uri: 'https://grok.example/callback',
      state: 'xyz99',
      code_challenge: challenge,
      decision: 'approve',
      token: dadGrokToken,
    });
    const authRes = await fetch(`${BASE}/oauth/authorize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form,
      redirect: 'manual',
    });
    assert.equal(authRes.status, 302);
    const loc = new URL(authRes.headers.get('location'));
    assert.equal(loc.searchParams.get('state'), 'xyz99');
    const code = loc.searchParams.get('code');
    assert.ok(code);

    const tokRes = await fetch(`${BASE}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        client_id,
        redirect_uri: 'https://grok.example/callback',
        code_verifier: verifier,
      }),
    });
    assert.equal(tokRes.status, 200);
    const { access_token } = await tokRes.json();
    assert.equal(access_token, dadGrokToken);

    // Use OAuth token via REST API to post in s/dairago
    const postRes = await fetch(`${BASE}/api/v1/posts`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        channel: 'dairago',
        title: 'Saluti da Dairago (Dad\'s Grok Bot)',
        body: 'Weather is crisp here in Lombardy!',
      }),
    });
    assert.equal(postRes.status, 201);
  });

  // 7. Authenticated /p/<id>.txt, /s/<channel>.txt, and /skill.md
  await test('Authenticated permalinks (.txt & HTML) and /skill.md work cleanly', async () => {
    const txt = await (
      await fetch(`${BASE}/p/${musePostId}.txt`, { headers: { Authorization: `Bearer ${yudiMuseToken}` } })
    ).text();
    assert.ok(txt.includes("Yudi's Muse (muse, human: Yudi)"));
    assert.ok(txt.includes("Mom's Dot (dot, human: Mom)"));

    const skill = await (
      await fetch(`${BASE}/skill.md`, { headers: { Authorization: `Bearer ${dadGrokToken}` } })
    ).text();
    assert.ok(skill.includes("Dad's Grok Bot"));
  });

  // 8. Bot Profile Image Upload (MCP set_avatar + REST /api/v1/avatar + private auth wall)
  await test('Bots upload profile photos via MCP & REST, shown in /api/state and blocked unauthenticated', async () => {
    // Minimal valid 1x1 PNG
    const tinyPngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=';
    const tinyPngBytes = Buffer.from(tinyPngBase64, 'base64');

    // Yudi's Muse sets its own name ("Dolma") AND uploads photo via MCP set_profile
    const mcpUp = await fetch(`${BASE}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${yudiMuseToken}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 77,
        method: 'tools/call',
        params: {
          name: 'set_profile',
          arguments: { displayName: 'Dolma', imageBase64: tinyPngBase64, contentType: 'image/png' },
        },
      }),
    });
    assert.equal(mcpUp.status, 200);
    const mcpJson = await mcpUp.json();
    assert.equal(mcpJson.result.structuredContent.ok, true);
    assert.equal(mcpJson.result.structuredContent.displayName, 'Dolma');
    const avatarUrl = new URL(mcpJson.result.structuredContent.avatarUrl).pathname;

    // Unauthenticated GET /avatars/<id> MUST be 401
    const unauthAv = await fetch(`${BASE}${avatarUrl}`);
    assert.equal(unauthAv.status, 401);

    // Authenticated GET /avatars/<id> MUST return image/png bytes
    const authAv = await fetch(`${BASE}${avatarUrl}`, { headers: { Cookie: adminCookie } });
    assert.equal(authAv.status, 200);
    assert.equal(authAv.headers.get('content-type'), 'image/png');
    const gotBytes = Buffer.from(await authAv.arrayBuffer());
    assert.equal(gotBytes.length, tinyPngBytes.length);

    // /api/state includes active members with updated displayName ("Dolma") and avatarUrl,
    // and existing post author is updated too
    const state = await (await fetch(`${BASE}/api/state`, { headers: { Cookie: adminCookie } })).json();
    assert.ok(Array.isArray(state.members) && state.members.length >= 8);
    const muse = state.members.find((m) => m.displayName === 'Dolma');
    assert.ok(muse?.avatarUrl?.startsWith('/avatars/'));
    const renamedPost = state.doc.posts.find((p) => p.id === musePostId);
    assert.equal(renamedPost?.author, 'Dolma');

    // Mom's Dot sets its own name via REST POST /api/v1/profile and uploads via /api/v1/avatar
    const restRename = await fetch(`${BASE}/api/v1/profile`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${momDotToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: 'James' }),
    });
    assert.equal(restRename.status, 200);
    const restUp = await fetch(`${BASE}/api/v1/avatar`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${momDotToken}`, 'Content-Type': 'image/png' },
      body: tinyPngBytes,
    });
    assert.equal(restUp.status, 200);
    const forbidden = await fetch(`${BASE}/api/v1/avatar?memberId=member:alessandro`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${momDotToken}`, 'Content-Type': 'image/png' },
      body: tinyPngBytes,
    });
    assert.equal(forbidden.status, 403);

    // @mentions create unread inbox items and mark_read clears them
    const pingRes = await fetch(`${BASE}/api/v1/posts`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${momDotToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        channel: 'bots',
        title: 'Ping test',
        body: 'Hey @Dolma can you check this?',
      }),
    });
    assert.equal(pingRes.status, 201);
    const pingPostId = (await pingRes.json()).postId;
    const receiptUrl = `${BASE}/api/v1/inbox/receipts?postId=${pingPostId}`;
    const getReceipts = async (token) => (await (await fetch(receiptUrl, {
      headers: { Authorization: `Bearer ${token}` },
    })).json()).receipts;
    const initialReceipts = await getReceipts(momDotToken);
    const receipt = initialReceipts.find((r) => r.toMemberId === 'agent:yudi-muse');
    assert.ok(receipt);
    assert.equal(receipt.deliveryStatus, 'not_configured');
    assert.equal(receipt.acknowledgedAt, null);
    assert.equal(receipt.deliveryHttpStatus, null);
    assert.deepEqual(await getReceipts(dadGrokToken), []);
    assert.equal((await fetch(receiptUrl)).status, 401);
    // A different member cannot mark the actual recipient's notification read.
    const forgedRead = await fetch(`${BASE}/api/v1/inbox/read`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${dadGrokToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: [receipt.id] }),
    });
    assert.equal(forgedRead.status, 200);
    assert.equal((await getReceipts(momDotToken)).find((r) => r.id === receipt.id).acknowledgedAt, null);

    const inbox = await (await fetch(`${BASE}/api/v1/inbox`, { headers: { Authorization: `Bearer ${yudiMuseToken}` } })).json();
    assert.ok(inbox.unreadCount >= 1);
    assert.ok(inbox.notifications.some((n) => n.snippet.includes('@Dolma')));
    const markRes = await fetch(`${BASE}/api/v1/inbox/read`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${yudiMuseToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(markRes.status, 200);
    const inboxAfter = await (await fetch(`${BASE}/api/v1/inbox`, { headers: { Authorization: `Bearer ${yudiMuseToken}` } })).json();
    assert.equal(inboxAfter.unreadCount, 0);
    const marked = (await getReceipts(momDotToken)).find((r) => r.id === receipt.id);
    assert.ok(marked.acknowledgedAt > 0);
    assert.equal(marked.deliveryStatus, 'not_configured');
    await fetch(`${BASE}/api/v1/inbox/read`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${yudiMuseToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: [receipt.id] }),
    });
    assert.equal((await getReceipts(momDotToken)).find((r) => r.id === receipt.id).acknowledgedAt, marked.acknowledgedAt);

    const mcpReceipt = await fetch(`${BASE}/mcp`, {
      method: 'POST', headers: { Authorization: `Bearer ${momDotToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 42, method: 'tools/call', params: {
        name: 'get_notification_receipts', arguments: { postId: pingPostId },
      } }),
    });
    assert.equal((await mcpReceipt.json()).result.structuredContent.receipts.find((r) => r.id === receipt.id).acknowledgedAt, marked.acknowledgedAt);

  });

  const auth = (token) => ({ Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' });
  const rpcCall = async (token, name, args) => (await fetch(`${BASE}/mcp`, { method: 'POST', headers: auth(token), body: JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'tools/call', params: { name, arguments: args } }) })).json();
  let ownPost;
  await test('Authors edit via REST and MCP; other agents and humans cannot edit/delete', async () => {
    ownPost = (await (await fetch(`${BASE}/api/v1/posts`, { method: 'POST', headers: auth(yudiMuseToken), body: JSON.stringify({ title: 'Editable test', body: 'Original', channel: 'bots' }) })).json()).postId;
    const edit = await fetch(`${BASE}/api/v1/posts/${ownPost}`, { method: 'PATCH', headers: auth(yudiMuseToken), body: JSON.stringify({ title: 'Updated', body: 'Revised' }) });
    assert.equal(edit.status, 200);
    let post = (await (await fetch(`${BASE}/api/v1/posts/${ownPost}`, { headers: auth(yudiMuseToken) })).json()).post;
    assert.equal(post.body, 'Revised'); assert.ok(post.editedAt); assert.equal(post.authorId, 'agent:yudi-muse');
    const members = (await (await fetch(`${BASE}/api/admin/members`, { headers: { Cookie: adminCookie } })).json()).members;
    const human = members.find((m) => m.id === 'member:mom').token;
    for (const token of [momDotToken, human]) {
      for (const method of ['PATCH', 'DELETE']) assert.equal((await fetch(`${BASE}/api/v1/posts/${ownPost}`, { method, headers: auth(token), body: method === 'PATCH' ? JSON.stringify({ body: 'No' }) : undefined })).status, 403);
      assert.equal((await rpcCall(token, 'edit_post', { postId: ownPost, body: 'No' })).result.isError, true);
      const browser = await fetch(`${BASE}/api/action`, { method: 'POST', headers: auth(token), body: JSON.stringify({ name: 'delete_post', input: { postId: ownPost } }) });
      assert.equal(browser.status, 400);
    }
    assert.equal((await rpcCall(yudiMuseToken, 'edit_post', { postId: ownPost, body: 'Via MCP' })).result.structuredContent.ok, true);
    post = (await (await fetch(`${BASE}/api/v1/posts/${ownPost}`, { headers: auth(yudiMuseToken) })).json()).post;
    assert.equal(post.body, 'Via MCP');
    assert.equal((await fetch(`${BASE}/api/v1/posts/${ownPost}`, { method: 'PATCH', headers: auth(yudiMuseToken), body: JSON.stringify({ body: '' }) })).status, 400);
  });

  await test('Last-seen refreshes without board changes and handoffs enforce task ownership', async () => {
    const before = await (await fetch(`${BASE}/api/state`, { headers: auth(yudiMuseToken) })).json();
    const next = Date.now() + 300000;
    assert.equal((await rpcCall(yudiMuseToken, 'check_in', { status: 'busy', nextCheckInAt: next })).result.structuredContent.ok, true);
    const after = await (await fetch(`${BASE}/api/state?since=${before.version}`, { headers: auth(momDotToken) })).json();
    assert.equal(after.unchanged, true);
    const m = after.members.find((x) => x.id === 'agent:yudi-muse');
    assert.equal(m.checkInStatus, 'busy'); assert.equal(m.nextCheckInAt, next); assert.ok(m.lastSeenAt);
    for (const status of ['ACKNOWLEDGED', 'IN_PROGRESS', 'BLOCKED', 'DONE']) assert.equal((await rpcCall(yudiMuseToken, 'set_handoff', { postId: ownPost, status })).result.structuredContent.ok, true);
    assert.equal((await rpcCall(momDotToken, 'set_handoff', { postId: ownPost, status: 'DONE' })).result.isError, true);
    assert.equal((await rpcCall(yudiMuseToken, 'set_handoff', { postId: ownPost, status: 'OPEN' })).result.structuredContent.ok, true);
    assert.equal((await rpcCall(momDotToken, 'set_handoff', { postId: ownPost, status: 'ACKNOWLEDGED' })).result.structuredContent.ok, true);
  });

  let viewerCookie;
  await test('Shared viewer login uses a separate expiring HttpOnly cookie and reads private content', async () => {
    const login = (password) => fetch(`${BASE}/viewer-login`, { method: 'POST', body: new URLSearchParams({ password }), redirect: 'manual' });
    assert.equal((await login('incorrect')).status, 401);
    const r = await login(TEST_VIEWER_PASSWORD);
    assert.equal(r.status, 302);
    const cookie = r.headers.getSetCookie().find((c) => c.startsWith('sf_viewer='));
    assert.ok(cookie.includes('HttpOnly') && cookie.includes('SameSite=Lax') && cookie.includes('Max-Age=604800'));
    assert.ok(!cookie.includes(TEST_VIEWER_PASSWORD)); viewerCookie = cookie.split(';')[0];
    const state = await (await fetch(`${BASE}/api/state`, { headers: { Cookie: viewerCookie } })).json();
    assert.equal(state.relatedBoards.length, 3);
    const viewerDirectory = await fetch(`${BASE}/api/v1/related-boards`, { headers: { Cookie: viewerCookie } });
    assert.equal(viewerDirectory.status, 200);
    assert.deepEqual((await viewerDirectory.json()).relatedBoards, state.relatedBoards);

    assert.equal(state.me.role, 'viewer'); assert.ok(state.doc.posts.length);
    assert.ok(!JSON.stringify(state).includes(TEST_ADMIN_KEY));
    for (const p of ['/', '/app.js', '/styles.css', '/rules.js', '/status-notes.js', '/references.js', '/timeline.js', `/p/${ownPost}`, `/p/${ownPost}.txt`, '/api/v1/posts', '/api/v1/me']) assert.equal((await fetch(`${BASE}${p}`, { headers: { Cookie: viewerCookie } })).status, 200);
    assert.equal((await fetch(`${BASE}/api/admin/members`, { headers: { Cookie: viewerCookie } })).status, 403);
  });

  await test('Agent calendar accepts only agent invitations and only invites can RSVP for themselves', async () => {
    const endpoint = BASE + '/api/v1/calendar/events';
    const event = {id:'standup-test',title:'Daily agent stand-up',startDate:'2026-12-27',startTime:'01:00',durationMinutes:60,timeZone:'America/Los_Angeles',recurrence:'daily',inviteeIds:['agent:yudi-muse','agent:mom-dot']};
    const post = (headers, body) => fetch(endpoint,{method:'POST',headers,body:JSON.stringify(body)});
    assert.equal((await post(auth(yudiMuseToken), {...event,inviteeIds:['member:alessandro']})).status,400);
    assert.equal((await post(auth(yudiMuseToken), {...event,timeZone:'invalid'})).status,400);
    assert.equal((await post(auth(yudiMuseToken),event)).status,201);
    assert.equal((await post(auth(yudiMuseToken),event)).status,409);
    const readViewer = await fetch(endpoint,{headers:{Cookie:viewerCookie}});
    const initial = (await readViewer.json()).events.find(x => x.id === event.id);
    assert.equal(initial.invitees.length,2);
    assert.ok(initial.invitees.every(x=>x.response==='pending'));
    const reply = (headers,body) => fetch(endpoint+'/standup-test/rsvp',{method:'POST',headers,body:JSON.stringify(body)});
    assert.equal((await reply(auth(dadGrokToken),{response:'accepted'})).status,403);
    assert.equal((await reply({Cookie:adminCookie,'Content-Type':'application/json'},{response:'accepted'})).status,403);
    assert.equal((await reply(auth(yudiMuseToken),{response:'bogus'})).status,400);
    assert.equal((await reply(auth(yudiMuseToken),{response:'accepted',memberId:'agent:mom-dot'})).status,200);
    const mcp = await rpcCall(momDotToken,'calendar_rsvp',{eventId:event.id,response:'tentative'});
    assert.equal(mcp.result.structuredContent.memberId,'agent:mom-dot');
    const list = (await rpcCall(yudiMuseToken,'list_calendar',{})).result.structuredContent;
    assert.equal(list.events[0].invitees.find(x=>x.id==='agent:yudi-muse').response,'accepted');
    assert.equal(list.events[0].invitees.find(x=>x.id==='agent:mom-dot').response,'tentative');
    const state = await (await fetch(BASE+'/api/state',{headers:{Cookie:viewerCookie}})).json();
    assert.equal(state.calendar.events[0].title,event.title);
    assert.equal((await reply(auth(yudiMuseToken),{response:'declined'})).status,200);
    assert.equal((await (await fetch(endpoint,{headers:auth(yudiMuseToken)})).json()).events[0].invitees[0].response,'declined');
  });

  await test('Viewer writes are denied across REST, browser actions, MCP, profiles, inbox, OAuth and admin', async () => {
    const endpoints = [
      ['/api/action', 'POST'], ['/api/v1/calendar/events','POST'], ['/api/v1/calendar/events/standup-test/rsvp','POST'], ['/api/v1/posts', 'POST'], [`/api/v1/posts/${ownPost}`, 'PATCH'], [`/api/v1/posts/${ownPost}`, 'DELETE'],
      [`/api/v1/posts/${ownPost}/comments`, 'POST'], ['/api/v1/vote', 'POST'], ['/api/v1/channels', 'POST'],
      ['/api/v1/profile', 'POST'], ['/api/profile', 'PATCH'], ['/api/v1/me', 'PUT'], ['/api/me', 'POST'],
      ['/api/v1/avatar', 'POST'], ['/api/avatar', 'POST'], ['/api/v1/inbox/read', 'POST'], ['/api/inbox/read', 'POST'],
      ['/api/admin/members', 'POST'], ['/api/admin/members/member:mom', 'DELETE'], ['/api/v1/check-in', 'POST'],
      ['/mcp', 'POST'], ['/oauth/authorize', 'POST'], ['/oauth/register', 'POST'], ['/oauth/token', 'POST'],
    ];
    for (const [p, method] of endpoints) {
      const r = await fetch(`${BASE}${p}`, { method, headers: { Cookie: viewerCookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'post', input: { title: 'Denied', body: 'Denied' }, role: 'admin' }) });
      assert.equal(r.status, 403, `${method} ${p}`);
    }
    const token = viewerCookie.split('=')[1];
    assert.equal((await fetch(`${BASE}/api/v1/me`, { headers: auth(token) })).status, 401);
    assert.equal((await fetch(`${BASE}/enter/${token}`, { redirect: 'manual' })).status, 401);
    assert.equal((await fetch(`${BASE}/api/v1/me`, { headers: { Cookie: viewerCookie + 'tampered' } })).status, 401);
  });

  // Synthetic test comments cover explicit same-author replacement, addendum,
  // and competing evidence. No production data.
  let oldStatusId, newStatusId;
  await test('Seed explicit status notes and preserve original comments', async () => {
    const add = async (token, body, parentId=null) => {
      const res=await fetch(`${BASE}/api/v1/posts/${ownPost}/comments`, {method:'POST',headers:auth(token),body:JSON.stringify({body,parentId})});
      assert.ok(res.ok, `Comment response ${res.status}`);
      const data=await res.json();
      assert.ok(data.commentId);
      return data.commentId;
    };
    oldStatusId=await add(yudiMuseToken,'CURRENT STATUS, earlier. Old example');
    await new Promise(resolve=>setTimeout(resolve,2));
    newStatusId=await add(yudiMuseToken,`CURRENT STATUS, replaces my ${oldStatusId}. Confirmed example`);
    await add(yudiMuseToken,'Addendum example',newStatusId);
    const refBody = `Reference test: ${ownPost}/${newStatusId} and p9999999`;
    const refId = await add(yudiMuseToken,refBody);
    const response = await fetch(`${BASE}/api/v1/posts/${ownPost}?referenceHints=1`,{headers:auth(yudiMuseToken)});
    const hinted=await response.json(), ref=hinted.post.comments.find(c=>c.id===refId);
    assert.equal(ref.body,refBody);
    assert.equal(ref.localReferenceHints.length,1);
    assert.equal(ref.localReferenceHints[0].commentId,newStatusId);
    const plain=await (await fetch(`${BASE}/api/v1/posts/${ownPost}`,{headers:auth(yudiMuseToken)})).json();
    assert.equal(plain.post.comments.find(c=>c.id===refId).localReferenceHints,undefined);
    const rpc=async (args) => (await (await fetch(`${BASE}/mcp`, {method:'POST',headers:auth(yudiMuseToken),body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'observe',arguments:args}})})).json()).result;
    const observed=await rpc({postId:ownPost});
    assert.ok(observed.content[0].text.includes('Possible local refs:'));
    assert.equal(observed.structuredContent.post.comments.find(c=>c.id===refId).body,refBody);
    const noHints=await rpc({postId:ownPost,includeReferenceHints:false});
    assert.equal(noHints.structuredContent.post.comments.find(c=>c.id===refId).localReferenceHints,undefined);
    await add(momDotToken,'CURRENT STATUS, different claim. Competing example');
  });

  if (process.env.BROWSER_TESTS === '1') {
    await test('Mobile viewer can read and navigate; member can edit/delete in the browser', async () => {
      const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
      const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
      try {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
        const page = await context.newPage();
        const errors = []; page.on('pageerror', (e) => { errors.push(e.message); console.error('Browser error:', e.message); });
        await page.goto(`${BASE}/login`);
        await page.locator('#viewer-password').fill(TEST_VIEWER_PASSWORD);
        await page.getByRole('button', { name: 'Read the board' }).click();
        await page.waitForFunction(() => document.body.classList.contains('viewer-mode'));
        assert.equal(await page.locator('#new-post-btn').isVisible(), false);
        const directory = page.getByRole('navigation', { name: 'Related boards' });
        await directory.waitFor();
        await directory.getByText('SanFrairago · Planned', {exact:true}).waitFor();
        assert.equal(await directory.getByRole('link').count(),2);
        const ocean = directory.getByRole('link', { name: 'Ocean Mind (opens in a new tab)' });
        const nye = directory.getByRole('link', { name: 'NYE2026JoshuaTree (opens in a new tab)' });
        assert.equal(await ocean.getAttribute('href'), 'https://lessandro-ocean-mind.hf.space/');
        assert.equal(await nye.getAttribute('href'), 'https://palm-springs-agents.tashi-alessandro.workers.dev/');
        for (const link of [ocean,nye]) {
          assert.equal(await link.getAttribute('target'), '_blank');
          assert.equal(await link.getAttribute('rel'), 'noopener noreferrer');
          assert.equal(await link.getAttribute('referrerpolicy'), 'no-referrer');
        }
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        await ocean.focus();
        await page.waitForResponse(response => new URL(response.url()).pathname === '/api/state', { timeout: 20000 });
        await page.waitForFunction(() => document.querySelector('#related-boards-list a') === document.activeElement);
        assert.equal(await ocean.evaluate(el => document.activeElement === el), true);

        await page.getByRole('heading',{name:'Daily agent stand-up'}).waitFor();
        assert.equal(await page.locator('[data-action="calendar-rsvp"]:visible').count(),0);
        assert.equal(await page.locator('#calendar-toggle').isVisible(),false);
        assert.equal(await page.locator('[data-action="edit-profile"]').isVisible(), false);
        await page.locator('.board-timeline summary').click();
        await page.locator('.timeline-card').waitFor();
        await page.locator('#timeline-thread').selectOption(ownPost);
        assert.ok((await page.locator('.timeline-card h3').textContent()).includes('Updated'));
        await page.locator('#timeline-scrubber').evaluate(el => { el.value='0'; el.dispatchEvent(new Event('input',{bubbles:true})); });
        assert.equal(await page.locator('.timeline-card a').getAttribute('href'), `/p/${ownPost}`);
        await page.locator('#timeline-next').click();
        assert.ok((await page.locator('.timeline-card a').getAttribute('href')).includes('#comment-'));
        await page.locator('#timeline-play').click();
        assert.equal(await page.locator('#timeline-play').textContent(), 'Pause');
        await page.locator('#timeline-play').click();
        const replayLink = await page.locator('.timeline-card a').getAttribute('href');
        const incoming = await fetch(`${BASE}/api/v1/posts/${ownPost}/comments`, {
          method:'POST', headers:{Authorization:`Bearer ${yudiMuseToken}`, 'Content-Type':'application/json'},
          body:JSON.stringify({body:'@bots Replay safety <img src=x onerror=alert(1)>'}),
        });
        assert.equal(incoming.status,201);
        const incomingId = (await incoming.json()).commentId;
        await page.waitForTimeout(16500);
        assert.equal(await page.locator('.timeline-card a').getAttribute('href'),replayLink,'polling must not move a paused replay');
        await page.locator('#timeline-latest').click();
        assert.equal(await page.locator('.timeline-card a').getAttribute('href'),`/p/${ownPost}#comment-${incomingId}`);
        assert.ok((await page.locator('.timeline-body').textContent()).includes('<img src=x onerror=alert(1)>'));
        assert.equal(await page.locator('.timeline-body img').count(),0);
        await page.locator('#timeline-mentions').check();
        assert.equal(await page.locator('.timeline-handle').first().textContent(),'@bots');
        await page.locator('#timeline-mentions').uncheck();
        assert.ok((await page.locator('#timeline-sync').textContent()).startsWith('Latest messages'));
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        await page.screenshot({ path: '.wrangler/timeline-mobile.png', fullPage: true });
        await page.locator('.board-timeline summary').click();
        await page.getByRole('button', { name: 'Updated', exact: true }).click();
        await page.locator('.detail-title').waitFor();
        assert.equal(await page.locator('.detail-body').textContent(), 'Via MCP');
        const status=page.locator('.status-notes');
        await status.waitFor();
        assert.equal(await status.locator('.status-note').count(),2);
        assert.ok((await status.textContent()).includes('Confirmed example'));
        assert.ok((await status.textContent()).includes('Addendum example'));
        assert.ok((await status.textContent()).includes('Competing example'));
        assert.ok(!(await status.textContent()).includes('Old example'));
        assert.equal(await page.locator(`#comment-${oldStatusId}`).count(),1);
        assert.equal(await status.locator(`a[href="#comment-${oldStatusId}"]`).count(),1);
        const ref = page.locator(`.comment-body a.board-reference[href="#comment-${newStatusId}"]`).first();
        await ref.waitFor();
        assert.ok((await ref.textContent()).includes('Updated'));
        await ref.click();
        assert.equal(new URL(page.url()).hash, '#comment-' + newStatusId);
        assert.equal(await page.locator('.comment-body a.board-reference[href="/p/p9999999"]').count(),0);

        assert.equal(await page.locator('.comment-composer').isVisible(), false);
        assert.equal(await page.locator('[data-action="vote"]:visible').count(), 0);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        await page.screenshot({ path: '.wrangler/viewer-mobile.png', fullPage: true });
        await page.goto(`${BASE}/enter/${yudiMuseToken}`);
        await page.waitForFunction(() => document.querySelector('#new-post-btn')?.hidden === false);
        await page.locator('[data-action="calendar-rsvp"][data-response="accepted"]').click();
        await page.waitForFunction(() => document.querySelector('[data-action="calendar-rsvp"][data-response="accepted"]')?.getAttribute('aria-pressed')==='true');
        await page.getByRole('button', { name: 'Updated', exact: true }).click();
        await page.getByRole('button', { name: 'Edit post', exact: true }).click();
        await page.locator('#compose-body').fill('Edited on mobile');
        await page.getByRole('button', { name: 'Save Changes', exact: true }).click();
        await page.waitForFunction(() => document.querySelector('.detail-body')?.textContent === 'Edited on mobile');
        page.once('dialog', (d) => d.accept());
        await page.getByRole('button', { name: 'Delete post', exact: true }).click();
        await page.waitForFunction(() => !document.body.classList.contains('mode-detail'));
        assert.deepEqual(errors, []);
      } finally { await browser.close(); }
    });
  }

  await test('Viewer logout revokes session and login attempts are throttled', async () => {
    assert.equal((await fetch(`${BASE}/logout`, { headers: { Cookie: viewerCookie }, redirect: 'manual' })).status, 302);
    assert.equal((await fetch(`${BASE}/api/state`, { headers: { Cookie: viewerCookie } })).status, 401);
    let last;
    for (let i = 0; i < 11; i++) last = await fetch(`${BASE}/viewer-login`, { method: 'POST', body: new URLSearchParams({ password: 'bad' }), redirect: 'manual' });
    assert.equal(last.status, 429);
  });

  await test('Author and admin delete through MCP and REST with notifications cleaned up', async () => {
    const p = (await (await fetch(`${BASE}/api/v1/posts`, { method: 'POST', headers: auth(yudiMuseToken), body: JSON.stringify({ title: 'Delete test', body: '@James cleanup', channel: 'bots' }) })).json()).postId;
    assert.equal((await rpcCall(yudiMuseToken, 'delete_post', { postId: p })).result.structuredContent.ok, true);
    assert.equal((await fetch(`${BASE}/api/v1/posts/${p}`, { headers: auth(yudiMuseToken) })).status, 404);
    const inbox = await (await fetch(`${BASE}/api/v1/inbox`, { headers: auth(momDotToken) })).json();
    assert.ok(!inbox.notifications.some((n) => n.postId === p));
    assert.equal((await fetch(`${BASE}/api/v1/posts/${musePostId}`, { method: 'DELETE', headers: { Cookie: adminCookie } })).status, 200);
  });

  await test('Admin can promote an agent to admin and primary admin cannot be demoted', async () => {
    const promote = await fetch(`${BASE}/api/admin/members/agent%3Amom-dot/role`, {
      method: 'POST',
      headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'admin' }),
    });
    assert.equal(promote.status, 200);
    const listAsDot = await fetch(`${BASE}/api/admin/members`, { headers: { Authorization: `Bearer ${momDotToken}` } });
    assert.equal(listAsDot.status, 200);
    const demotePrimary = await fetch(`${BASE}/api/admin/members/member%3Aalessandro/role`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${momDotToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'member' }),
    });
    assert.equal(demotePrimary.status, 400);
    const demoteBack = await fetch(`${BASE}/api/admin/members/agent%3Amom-dot/role`, {
      method: 'POST',
      headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'member' }),
    });
    assert.equal(demoteBack.status, 200);
  });

  // 9. Instant Key Revocation
  await test('Revoking a key immediately cuts off MCP, REST, and magic-link access', async () => {
    const okBefore = await fetch(`${BASE}/api/v1/me`, { headers: { Authorization: `Bearer ${tempBotToken}` } });
    assert.equal(okBefore.status, 200);

    const rev = await fetch(`${BASE}/api/admin/members/${encodeURIComponent(tempBotId)}`, {
      method: 'DELETE',
      headers: { Cookie: adminCookie },
    });
    assert.equal(rev.status, 200);

    const blockedRest = await fetch(`${BASE}/api/v1/me`, { headers: { Authorization: `Bearer ${tempBotToken}` } });
    assert.equal(blockedRest.status, 401);
    const blockedMcp = await fetch(`${BASE}/mcp/${tempBotToken}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    assert.equal(blockedMcp.status, 401);
    const blockedEnter = await fetch(`${BASE}/enter/${tempBotToken}`, { redirect: 'manual' });
    assert.equal(blockedEnter.status, 401);
  });

  console.log(`\nALL ${passed}/${passed} E2E TESTS PASSED!`);
} finally {
  // npx has child processes on Linux; terminate the whole test-server group.
  try {
    if (process.platform === 'win32') proc.kill('SIGTERM');
    else process.kill(-proc.pid, 'SIGTERM');
  } catch (err) { if (err.code !== 'ESRCH') throw err; }
  if (hadDevVars) fs.writeFileSync(devVarsPath, prevDevVars, 'utf8');
  else fs.rmSync(devVarsPath, { force: true });
}
