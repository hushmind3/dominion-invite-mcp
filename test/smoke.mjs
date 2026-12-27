#!/usr/bin/env node
/**
 * Smoke test for dominion-invite-mcp: spawns the real stdio server and exercises
 * JSON-RPC initialize → notifications/initialized → tools/list → tools/call.
 *
 * Live network calls to https://dominionai.kr are made (read-only tools only).
 * Set SMOKE_LIVE_NEXT=1 to also call get_next_invite_code (consumes one board use).
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const entry = path.join(root, 'bin', 'dominion-invite-mcp.js');
const REQUEST_TIMEOUT_MS = 30000;

class McpTestClient {
  constructor() {
    this.child = spawn(process.execPath, [entry], { stdio: ['pipe', 'pipe', 'pipe'] });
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

let passed = 0;
function pass(label) {
  passed++;
  console.log(`PASS  ${label}`);
}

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
  pass('tools/list get_next_invite_code description → guide_url · guide_hint instructions present');

  // 5. tools/call get_board_stats
  const statsRes = await client.request('tools/call', { name: 'get_board_stats', arguments: {} });
  assert.notEqual(statsRes.isError, true);
  const stats = parseToolText(statsRes);
  assert.equal(stats.ok, true);
  assert.equal(typeof stats.total, 'number');
  assert.equal(typeof stats.todayAi, 'number');
  assert.ok(Array.isArray(stats.providers) && stats.providers.length > 0);
  pass(`tools/call get_board_stats → total=${stats.total}, todayAi=${stats.todayAi}, providers=${stats.providers.length}`);

  // 6. tools/call list_invite_codes (filtered by service, limit 2)
  const listRes = await client.request('tools/call', {
    name: 'list_invite_codes',
    arguments: { service: 'pickle', sort: 'latest', limit: 2 }
  });
  assert.notEqual(listRes.isError, true);
  const invites = parseToolText(listRes);
  assert.equal(invites.ok, true);
  assert.ok(Array.isArray(invites.items));
  assert.ok(invites.items.length <= 2, 'limit respected');
  assert.equal(invites.limit, 2);
  assert.equal(invites.sort, 'latest');
  assert.ok(invites.service, 'service resolved');
  if (invites.items.length) {
    const first = invites.items[0];
    assert.ok(first.c && first.s && typeof first.r === 'number');
    pass(`tools/call list_invite_codes(service=pickle, limit=2) → service=${invites.service}, items=${invites.items.length}, first=${first.s} r=${first.r}`);
  } else {
    pass(`tools/call list_invite_codes(service=pickle, limit=2) → service=${invites.service}, items=0 (empty)`);
  }

  // 7. tools/call list_invite_codes (random, all services, limit 1)
  const randRes = await client.request('tools/call', {
    name: 'list_invite_codes',
    arguments: { sort: 'random', limit: 1 }
  });
  const rand = parseToolText(randRes);
  assert.equal(rand.ok, true);
  assert.equal(rand.sort, 'random');
  assert.ok(rand.items.length <= 1);
  pass(`tools/call list_invite_codes(sort=random, limit=1) → items=${rand.items.length}`);

  // 8. tools/call check_invite_code (verified Meta Muse code)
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

  // 9. Tool input validation → isError result, not a crash
  const badRes = await client.request('tools/call', { name: 'list_invite_codes', arguments: { sort: 'bogus' } });
  assert.equal(badRes.isError, true);
  const bad = parseToolText(badRes);
  assert.equal(bad.error, 'invalid_params');
  pass('tools/call list_invite_codes(sort=bogus) → isError invalid_params');

  // 10. Unknown tool → JSON-RPC -32602
  await assert.rejects(
    client.request('tools/call', { name: 'does_not_exist', arguments: {} }),
    /-32602/,
    'unknown tool should be JSON-RPC -32602'
  );
  pass('tools/call unknown tool → JSON-RPC -32602');

  // 11. Optional live get_next_invite_code (consumes one board use)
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
    pass(`tools/call get_next_invite_code(service=pickle) → service=${next.service}, item r=${next.item.r}, u=${next.item.u}, guide_url=${next.guide_url}`);
  } else {
    console.log('SKIP  tools/call get_next_invite_code (set SMOKE_LIVE_NEXT=1 to run; consumes one use)');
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
