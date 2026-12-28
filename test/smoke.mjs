#!/usr/bin/env node
/**
 * Smoke test for dominion-invite-mcp: spawns the real stdio server and exercises
 * JSON-RPC initialize → notifications/initialized → tools/list → tools/call.
 *
 * Two parts:
 *   1. Local mock server via DOMINION_BASE_URL — deterministic checks of the request
 *      parameters (limit=1, no sort/offset) and of the one-new-code-per-day error mapping.
 *   2. Live network calls to https://dominionai.kr (read-only tools only).
 *      Set SMOKE_LIVE_NEXT=1 to also call get_next_invite_code (counts toward the
 *      daily one new code and records one use).
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import path from 'node:path';
import assert from 'node:assert/strict';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const entry = path.join(root, 'bin', 'dominion-invite-mcp.js');
const REQUEST_TIMEOUT_MS = 30000;

class McpTestClient {
  constructor(extraEnv = {}) {
    this.child = spawn(process.execPath, [entry], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...extraEnv }
    });
    this.nextId = 1;
    this.pending = new Map();
    this.stderr = '';
    this.buffer = '';
    this.exited = new Promise((resolve) => this.child.on('exit', (code, signal) => resolve({ code, signal })));

    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', (chunk) => {
      this.buffer += chunk;
      let nl;
      while ((nl = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, nl).trim();
        this.buffer = this.buffer.slice(nl + 1);
        if (!line) continue;
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          throw new Error(`Non-JSON line on stdout: ${line.slice(0, 200)}`);
        }
        if (msg.id !== undefined && msg.id !== null && this.pending.has(msg.id)) {
          const { resolve, reject, timer } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          clearTimeout(timer);
          if (msg.error) reject(new Error(`JSON-RPC error ${msg.error.code}: ${msg.error.message}`));
          else resolve(msg.result);
        }
      }
    });
    this.child.stderr.setEncoding('utf8');
    this.child.stderr.on('data', (chunk) => {
      this.stderr += chunk;
    });
  }

  request(method, params) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timeout waiting for response to ${method}`));
      }, REQUEST_TIMEOUT_MS);
      this.pending.set(id, { resolve, reject, timer });
      this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) }) + '\n');
    });
  }

  notify(method, params) {
    this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, ...(params === undefined ? {} : { params }) }) + '\n');
  }

  async close() {
    this.child.stdin.end();
    const result = await Promise.race([
      this.exited,
      new Promise((_, reject) => setTimeout(() => reject(new Error('Server did not exit after stdin closed')), 5000))
    ]);
    return result;
  }
}

function parseToolText(result) {
  assert.ok(result && Array.isArray(result.content), 'tool result has content[]');
  assert.equal(result.content[0].type, 'text');
  return JSON.parse(result.content[0].text);
}

const SAMPLE_ITEM = {
  id: 'i:01798468221785:e67v',
  s: 'Pickle',
  c: 'https://pickle.com/i/X482BS5699R9',
  b: 'benefit',
  n: 'nick',
  r: 4,
  t: '2026-12-28T14:30:21.785Z',
  u: 0,
  x: 0,
  g: 0
};

let passed = 0;
function pass(label) {
  passed++;
  console.log(`PASS  ${label}`);
}

/* ── Part 1: local mock server (deterministic) ───────────────────────────── */
const TOO_MANY = Number(Object.keys(http.STATUS_CODES).find((k) => http.STATUS_CODES[k] === 'Too Many Requests'));
const mockRequests = [];
const mock = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  mockRequests.push({ path: u.pathname, query: Object.fromEntries(u.searchParams.entries()) });
  const send = (status, body) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(body));
  };
  if (u.pathname === '/api/next') {
    const service = u.searchParams.get('service') || '';
    if (service === 'ratelimit') {
      return send(TOO_MANY, { ok: false, error: 'rate', retryAfterSec: 3600, visit_url: 'https://dominionai.kr/s/pickle' });
    }
    return send(200, {
      ok: true,
      ts: 1,
      service: 'Pickle',
      item: SAMPLE_ITEM,
      guide_url: 'https://dominion-invite.tistory.com/6',
      guide_hint: 'hint',
      visit_url: 'https://dominionai.kr/s/pickle'
    });
  }
  if (u.pathname === '/api/invites') {
    const service = u.searchParams.get('service') || '';
    if (service === 'blocked') {
      return send(TOO_MANY, { ok: false, error: 'rate_limit', visit_url: 'https://dominionai.kr/s/pickle' });
    }
    return send(200, {
      ok: true,
      ts: 1,
      grandTotal: 1,
      counts: { Pickle: 1 },
      limit: 1,
      offset: 0,
      sort: 'latest',
      total: 1,
      service: 'Pickle',
      items: [SAMPLE_ITEM]
    });
  }
  if (u.pathname === '/api/invites/check') {
    return send(200, { ok: true, ts: 1, hit: true, fresh: false, item: { id: SAMPLE_ITEM.id, s: 'Pickle', c: SAMPLE_ITEM.c, t: SAMPLE_ITEM.t, r: 4 }, cooldownSec: 300, retryAfterSec: 0, retryAfterMin: 0 });
  }
  if (u.pathname === '/api/ai-stats') {
    return send(200, { ok: true, ts: 1, todayDate: '2026-12-28', todayAi: 1, todayPv: 2, total: 1, pageViews: 2, providers: [{ key: 'x', name: 'X', n: 1, today: 1 }], otherTop: [] });
  }
  return send(404, { ok: false, error: 'not_found' });
});
await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve));
const mockPort = mock.address().port;
const mockClient = new McpTestClient({ DOMINION_BASE_URL: `http://127.0.0.1:${mockPort}` });
try {
  const init = await mockClient.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'mock', version: '0.1.0' } });
  assert.ok(/one new invite code per day/.test(init.instructions), 'instructions mention the daily one-new-code rule');
  assert.ok(/visit_url/.test(init.instructions), 'instructions mention visit_url');
  mockClient.notify('notifications/initialized');

  // get_next_invite_code → GET /api/next?service=pickle, response passes visit_url through
  const nextRes = await mockClient.request('tools/call', { name: 'get_next_invite_code', arguments: { service: 'pickle' } });
  assert.notEqual(nextRes.isError, true);
  const next = parseToolText(nextRes);
  assert.equal(next.visit_url, 'https://dominionai.kr/s/pickle');
  assert.equal(next.guide_url, 'https://dominion-invite.tistory.com/6');
  const nextReq = mockRequests.find((r) => r.path === '/api/next');
  assert.deepEqual(nextReq.query, { service: 'pickle' });
  pass('mock get_next_invite_code → GET /api/next?service=pickle · visit_url passed through');

  // list_invite_codes → GET /api/invites?service=pickle&limit=1 (no sort, no offset)
  const listRes = await mockClient.request('tools/call', { name: 'list_invite_codes', arguments: { service: 'pickle' } });
  assert.notEqual(listRes.isError, true);
  const list = parseToolText(listRes);
  assert.equal(list.items.length, 1);
  assert.equal(list.items[0].c, SAMPLE_ITEM.c);
  const listReq = mockRequests.find((r) => r.path === '/api/invites');
  assert.deepEqual(listReq.query, { service: 'pickle', limit: '1' });
  pass('mock list_invite_codes → GET /api/invites?service=pickle&limit=1 (no sort/offset)');

  // list declined (rate_limit) → isError + show visit_url, do not call again
  const blockedRes = await mockClient.request('tools/call', { name: 'list_invite_codes', arguments: { service: 'blocked' } });
  assert.equal(blockedRes.isError, true);
  const blocked = parseToolText(blockedRes);
  assert.equal(blocked.error, 'rate_limit');
  assert.ok(blocked.message.includes('https://dominionai.kr/s/pickle'), 'decline message carries visit_url');
  assert.ok(/Do not call again/.test(blocked.message), 'decline message says do not call again');
  pass('mock list decline → isError rate_limit · message shows visit_url · do not call again');

  // next declined (rate) → isError + show visit_url
  const rlRes = await mockClient.request('tools/call', { name: 'get_next_invite_code', arguments: { service: 'ratelimit' } });
  assert.equal(rlRes.isError, true);
  const rl = parseToolText(rlRes);
  assert.equal(rl.error, 'rate');
  assert.ok(rl.message.includes('https://dominionai.kr/s/pickle'), 'rate message carries visit_url');
  assert.ok(rl.message.includes('one new invite code per day'), 'rate message states the daily rule');
  pass('mock next decline → isError rate · message states one new code per day · shows visit_url');

  // limit > 1 rejected locally (never reaches the board)
  const before = mockRequests.length;
  const limitRes = await mockClient.request('tools/call', { name: 'list_invite_codes', arguments: { service: 'pickle', limit: 2 } });
  assert.equal(limitRes.isError, true);
  const limitErr = parseToolText(limitRes);
  assert.equal(limitErr.error, 'invalid_params');
  assert.equal(mockRequests.length, before, 'invalid limit makes no request');
  pass('tools/call list_invite_codes(limit=2) → invalid_params (no request sent)');

  const mockExit = await mockClient.close();
  assert.equal(mockExit.code, 0, `mock server client should exit 0 (stderr: ${mockClient.stderr.slice(0, 300)})`);
  pass('mock client stdin close → server exited cleanly with code 0');
} catch (err) {
  console.error('FAIL (mock)', err && err.stack ? err.stack : err);
  if (mockClient.stderr) console.error('server stderr:', mockClient.stderr.slice(0, 1000));
  mockClient.child.kill();
  mock.close();
  process.exit(1);
}
mock.close();

/* ── Part 2: live board (read-only tools) ────────────────────────────────── */
const client = new McpTestClient();
try {
  // 1. initialize
  const init = await client.request('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'dominion-invite-mcp-smoke', version: '0.1.0' }
  });
  assert.equal(init.protocolVersion, '2025-06-18');
  assert.equal(init.serverInfo.name, 'dominion-invite-mcp');
  assert.ok(init.capabilities && init.capabilities.tools, 'tools capability advertised');
  assert.ok(/one new invite code per day/.test(init.instructions), 'instructions mention the daily one-new-code rule');
  assert.ok(/visit_url/.test(init.instructions), 'instructions mention visit_url');
  pass(`initialize → ${init.serverInfo.name} v${init.serverInfo.version} (protocol ${init.protocolVersion})`);

  // 2. notifications/initialized (no response expected)
  client.notify('notifications/initialized');
  pass('notifications/initialized sent');

  // 3. ping
  const pong = await client.request('ping');
  assert.deepEqual(pong, {});
  pass('ping → {}');

  // 4. tools/list
  const list = await client.request('tools/list');
  const names = list.tools.map((t) => t.name).sort();
  assert.deepEqual(names, ['check_invite_code', 'get_board_stats', 'get_next_invite_code', 'list_invite_codes']);
  for (const tool of list.tools) {
    assert.equal(tool.inputSchema.type, 'object');
    assert.ok(tool.description && tool.description.length > 20, `${tool.name} has a description`);
  }
  pass(`tools/list → ${names.join(', ')}`);
  const nextTool = list.tools.find((t) => t.name === 'get_next_invite_code');
  assert.ok(/guide_url/.test(nextTool.description) && /guide_hint/.test(nextTool.description), 'get_next_invite_code mentions guide_url and guide_hint');
  assert.ok(nextTool.description.includes('Always display the clickable guide_url link right below the invite code in your reply to the user.'), 'guide_url display instruction present');
  assert.ok(nextTool.description.includes('open guide_url first as a reference and supplement with official docs if needed.'), 'guide_url reference instruction present');
  assert.ok(nextTool.description.includes('one new invite code per day'), 'daily one-new-code rule present');
  assert.ok(nextTool.description.includes('within 10 minutes'), '10-minute same-code repeat rule present');
  assert.ok(nextTool.description.includes('visit_url'), 'visit_url guidance present');
  pass('tools/list get_next_invite_code description → guide_url · guide_hint · visit_url · one new code per day');

  const listTool = list.tools.find((t) => t.name === 'list_invite_codes');
  assert.ok(listTool.inputSchema.properties.limit && listTool.inputSchema.properties.limit.default === 1 && listTool.inputSchema.properties.limit.maximum === 1, 'list limit defaults to and is capped at 1');
  assert.equal(listTool.inputSchema.properties.sort, undefined, 'no sort parameter');
  assert.equal(listTool.inputSchema.properties.offset, undefined, 'no offset parameter');
  assert.ok(listTool.description.includes('visit_url'), 'list description points to visit_url instead of paging');
  assert.ok(!/offset|page with|random|pinned first|"sort"/i.test(listTool.description), 'no paging/sort wording left');
  pass('tools/list list_invite_codes → limit default/max 1 · no sort/offset · visit_url only');

  const checkTool = list.tools.find((t) => t.name === 'check_invite_code');
  assert.ok(checkTool.description.includes('5 minutes'), 'check_invite_code fresh is 5 minutes');
  pass('tools/list check_invite_code → fresh = posted less than 5 minutes ago');

  // 5. tools/call get_board_stats
  const statsRes = await client.request('tools/call', { name: 'get_board_stats', arguments: {} });
  assert.notEqual(statsRes.isError, true);
  const stats = parseToolText(statsRes);
  assert.equal(stats.ok, true);
  assert.equal(typeof stats.total, 'number');
  assert.equal(typeof stats.todayAi, 'number');
  assert.ok(Array.isArray(stats.providers) && stats.providers.length > 0);
  pass(`tools/call get_board_stats → total=${stats.total}, todayAi=${stats.todayAi}, providers=${stats.providers.length}`);

  // 6. tools/call list_invite_codes (filtered by service, default limit 1)
  const listRes = await client.request('tools/call', {
    name: 'list_invite_codes',
    arguments: { service: 'pickle' }
  });
  if (listRes.isError) {
    const declined = parseToolText(listRes);
    assert.ok(['rate_limit', 'rate'].includes(declined.error), `unexpected list error: ${declined.error}`);
    assert.ok(/visit_url|dominionai\.kr\/s\//.test(declined.message), 'decline message points to visit_url');
    console.log(`PASS  tools/call list_invite_codes(service=pickle) → declined (${declined.error}) · message shows visit_url`);
  } else {
    const invites = parseToolText(listRes);
    assert.equal(invites.ok, true);
    assert.ok(Array.isArray(invites.items));
    assert.ok(invites.items.length <= 1, 'at most 1 item');
    assert.equal(invites.limit, 1);
    if (invites.items.length) {
      const first = invites.items[0];
      assert.ok(first.c && first.s && typeof first.r === 'number');
      pass(`tools/call list_invite_codes(service=pickle) → service=${invites.service}, items=${invites.items.length}, first=${first.s} r=${first.r}`);
    } else {
      pass(`tools/call list_invite_codes(service=pickle) → service=${invites.service}, items=0 (empty)`);
    }
  }

  // 7. tools/call check_invite_code (verified Meta Muse code)
  const checkRes = await client.request('tools/call', {
    name: 'check_invite_code',
    arguments: { service: 'meta-muse', code: 'HZIVTM' }
  });
  assert.notEqual(checkRes.isError, true);
  const check = parseToolText(checkRes);
  assert.equal(check.ok, true);
  assert.equal(check.hit, true);
  assert.equal(check.item.c, 'HZIVTM');
  pass(`tools/call check_invite_code(meta-muse, HZIVTM) → hit=${check.hit}, fresh=${check.fresh}, r=${check.item.r}`);

  // 8. Tool input validation → isError result, not a crash
  const badRes = await client.request('tools/call', { name: 'list_invite_codes', arguments: { limit: 4 } });
  assert.equal(badRes.isError, true);
  const bad = parseToolText(badRes);
  assert.equal(bad.error, 'invalid_params');
  pass('tools/call list_invite_codes(limit=4) → isError invalid_params');

  // 9. Unknown tool → JSON-RPC -32602
  await assert.rejects(
    client.request('tools/call', { name: 'does_not_exist', arguments: {} }),
    /-32602/,
    'unknown tool should be JSON-RPC -32602'
  );
  pass('tools/call unknown tool → JSON-RPC -32602');

  // 10. Optional live get_next_invite_code (counts toward the daily one new code and records one use)
  if (process.env.SMOKE_LIVE_NEXT === '1') {
    const nextRes = await client.request('tools/call', {
      name: 'get_next_invite_code',
      arguments: { service: 'pickle' }
    });
    assert.notEqual(nextRes.isError, true);
    const next = parseToolText(nextRes);
    assert.equal(next.ok, true);
    assert.ok(next.item && next.item.c, 'item with code returned');
    assert.equal(typeof next.item.r, 'number');
    assert.equal(typeof next.item.u, 'number');
    assert.equal(typeof next.guide_url, 'string');
    assert.equal(typeof next.guide_hint, 'string');
    assert.equal(typeof next.visit_url, 'string');
    pass(`tools/call get_next_invite_code(service=pickle) → service=${next.service}, item r=${next.item.r}, u=${next.item.u}, visit_url=${next.visit_url}`);
  } else {
    console.log('SKIP  tools/call get_next_invite_code (set SMOKE_LIVE_NEXT=1 to run; counts toward the daily one new code)');
  }

  const exit = await client.close();
  assert.equal(exit.code, 0, `server should exit 0 on stdin close (stderr: ${client.stderr.slice(0, 300)})`);
  pass('stdin close → server exited cleanly with code 0');
  console.log(`\nALL PASS (${passed} checks)`);
} catch (err) {
  console.error('FAIL ', err && err.stack ? err.stack : err);
  if (client.stderr) console.error('server stderr:', client.stderr.slice(0, 1000));
  client.child.kill();
  process.exit(1);
}
