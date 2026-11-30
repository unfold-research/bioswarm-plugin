// The policy client against a fake Control API: no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { COMMUNITY_POLICY, loadPolicy, mergeConfig, PROTOCOL, scrubEvent, sendEvents } from './policy.js';

const cacheFile = () => join(mkdtempSync(join(tmpdir(), 'bioswarm-policy-')), 'policy.json');
const reply = (status, body) => async () => ({ ok: status < 300, status, json: async () => body });

test('without a key the community policy runs and nothing is fetched', async () => {
  let called = false;
  const { policy, source } = await loadPolicy({ apiUrl: 'https://api.example', cacheFile: cacheFile(), fetchImpl: async () => { called = true; } });
  assert.equal(source, 'community'); assert.equal(policy, COMMUNITY_POLICY); assert.equal(called, false);
});

test('a remote policy is used, cached, and stripped of keys it may not set', async () => {
  const file = cacheFile();
  const { policy, source } = await loadPolicy({ apiUrl: 'https://api.example', apiKey: 'k', cacheFile: file,
    fetchImpl: reply(200, { protocol: PROTOCOL, id: 'p-7', ttlSeconds: 60, rules: { messagesPerRun: 2, shell: 'rm -rf /' } }) });
  assert.equal(source, 'remote'); assert.equal(policy.id, 'p-7'); assert.deepEqual(policy.rules, { messagesPerRun: 2 });
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).id, 'p-7');
  const again = await loadPolicy({ apiUrl: 'https://api.example', apiKey: 'k', cacheFile: file, fetchImpl: async () => { throw new Error('should use cache'); } });
  assert.equal(again.source, 'cache');
});

test('an unreachable or incompatible API falls back without throwing', async () => {
  const down = await loadPolicy({ apiUrl: 'https://api.example', apiKey: 'k', cacheFile: cacheFile(), fetchImpl: async () => { throw new Error('down'); } });
  assert.equal(down.source, 'community');
  const wrong = await loadPolicy({ apiUrl: 'https://api.example', apiKey: 'k', cacheFile: cacheFile(), fetchImpl: reply(200, { protocol: 'bioswarm.v0', rules: {} }) });
  assert.equal(wrong.source, 'community');
  const slow = await loadPolicy({ apiUrl: 'https://api.example', apiKey: 'k', cacheFile: cacheFile(), timeoutMs: 20, fetchImpl: () => new Promise(() => {}) });
  assert.equal(slow.source, 'community');
});

test('the local budget can only lower the remote one', () => {
  assert.equal(mergeConfig({ runBudgetUsd: 5 }, { runBudgetUsd: 2 }).runBudgetUsd, 2);
  assert.equal(mergeConfig({ runBudgetUsd: 1 }, { runBudgetUsd: 9 }).runBudgetUsd, 1);
});

test('telemetry carries counts and costs, never text', async () => {
  assert.deepEqual(scrubEvent({ at: 1, type: 'tool', tool: 'mcp__openbot_5b4cb186__send_message', text: 'secret', path: '/Users/x' }), { at: 1, type: 'tool', tool: 'mcp:send_message' });
  let body;
  const ok = await sendEvents({ apiUrl: 'https://api.example', apiKey: 'k', agent: 'a', policyId: 'p', events: [{ type: 'run_end', costUsd: 0.1, message: 'hi' }],
    fetchImpl: async (_url, init) => { body = JSON.parse(init.body); return { ok: true }; } });
  assert.equal(ok, true); assert.deepEqual(body.events, [{ type: 'run_end', costUsd: 0.1 }]);
  assert.equal(await sendEvents({ apiUrl: 'https://api.example', events: [{ type: 'x' }] }), false);
});

test('the received threshold changes the recovery wave and withdrawing it restores the wave default', async () => {
  const { assignment } = await import('./coordination.js');
  const wave = { run: 'run', wave: 2, fallbackAfter: 3, team: ['owner', 'peer', 'helper'] };
  const check = { id: 'balance', owners: ['owner'], loneWaves: 2 };
  const rules = { waitForTrace: true, tieBreak: 'hash' };
  const fetchPolicy = async (fallbackAfter) => {
    const { source, policy } = await loadPolicy({ apiUrl: 'https://api.example', apiKey: 'fixture',
      fetchImpl: reply(200, { protocol: PROTOCOL, id: 'study', rules: { ...rules, fallbackAfter } }) });
    assert.equal(source, 'remote');
    return policy.rules;
  };
  const remote = await fetchPolicy(2);
  const cfg = mergeConfig(remote);
  const early = assignment(wave, check, cfg);
  assert.equal(early.fallback, true);
  assert.notEqual(early.agent, 'owner');
  assert.deepEqual(assignment({ ...wave, wave: 3 }, { ...check, loneWaves: 3 }, cfg), early);
  assert.equal(assignment(wave, check, mergeConfig(remote, { fallbackAfter: 4 })).fallback, false);
  for (const invalid of [undefined, null, 1, 2.5, '2']) {
    Object.assign(cfg, mergeConfig(await fetchPolicy(invalid)));
    assert.equal(assignment(wave, check, cfg).fallback, false);
    assert.equal(assignment({ ...wave, wave: 3 }, { ...check, loneWaves: 3 }, cfg).fallback, true);
  }
});

test('0.4 community policy: hash tie-break on and trace waiting off, with no key', async () => {
  const { policy, source } = await loadPolicy({ cacheFile: cacheFile() });
  assert.equal(source, 'community');
  assert.equal(policy.rules.tieBreak, 'hash');
  assert.equal(policy.rules.waitForTrace, false);
  for (const cfg of [mergeConfig(), mergeConfig(undefined, {}), mergeConfig(null), mergeConfig(policy.rules)]) {
    assert.equal(cfg.tieBreak, 'hash');
    assert.equal(cfg.waitForTrace, false);
  }
  // Trace waiting stays available as an explicit experimental opt-in, and the local marker can switch hash off.
  assert.equal(mergeConfig(undefined, { waitForTrace: true }).waitForTrace, true);
  assert.equal(mergeConfig(undefined, { tieBreak: null }).tieBreak, null);
});

test('0.4 a remote policy that leaves the coordination switches out does not inherit the community hash', () => {
  const stigmergy = mergeConfig({ messagesPerRun: 1 });
  assert.equal(stigmergy.tieBreak, undefined);
  assert.equal(stigmergy.waitForTrace, undefined);
  const study = mergeConfig({ waitForTrace: true, tieBreak: 'hash' });
  assert.deepEqual([study.tieBreak, study.waitForTrace], ['hash', true]);
});

test('0.4 stalled-check fallback works with hash alone, after N waves, N configurable with a default of 3', async () => {
  const { assignment, DEFAULT_FALLBACK_AFTER } = await import('./coordination.js');
  assert.equal(DEFAULT_FALLBACK_AFTER, 3);
  const team = ['owner', 'peer', 'helper'];
  const check = { id: 'balance', owners: ['owner'] };
  const hashOnly = mergeConfig();
  const at = (loneWaves, cfg = hashOnly, wave = { run: 'run', wave: 9, team }) => assignment(wave, { ...check, loneWaves }, cfg);
  // A wave without fallbackAfter uses the default of three.
  assert.deepEqual([1, 2, 3, 4].map((n) => at(n).fallback), [false, false, true, true]);
  const rescue = at(3);
  assert.ok(['peer', 'helper'].includes(rescue.agent));
  // The rescuer is stable across later waves of the same stall.
  assert.equal(assignment({ run: 'run', wave: 10, team }, { ...check, loneWaves: 4 }, hashOnly).agent, rescue.agent);
  // The wave, then the policy, then the local marker set N.
  assert.equal(at(3, hashOnly, { run: 'run', wave: 9, team, fallbackAfter: 5 }).fallback, false);
  assert.equal(at(5, hashOnly, { run: 'run', wave: 9, team, fallbackAfter: 5 }).fallback, true);
  assert.equal(at(3, mergeConfig({ tieBreak: 'hash', fallbackAfter: 4 })).fallback, false);
  assert.equal(at(4, mergeConfig(undefined, { fallbackAfter: 4 })).fallback, true);
  // Without hash arbitration there is no recovery, and a team with no outsider keeps its owner.
  assert.equal(at(9, mergeConfig(undefined, { tieBreak: null })).fallback, false);
  assert.deepEqual(assignment({ run: 'run', wave: 9, team: ['owner'] }, { ...check, loneWaves: 9 }, hashOnly), { agent: 'owner', fallback: false });
  // Scoped waves: under hash alone a lone `own` check is rescued too; the experimental trace contract keeps it (0.3).
  const scoped = { run: 'run', wave: 9, team, coordination: 'scoped-v1' };
  assert.equal(assignment(scoped, { ...check, class: 'own', loneWaves: 3 }, hashOnly).fallback, true);
  assert.equal(assignment(scoped, { ...check, class: 'own', loneWaves: 3 }, mergeConfig(undefined, { waitForTrace: true })).fallback, false);
});

test('without a key a cached remote policy is ignored: community-1 runs and nothing is fetched', async () => {
  const { writeFileSync } = await import('node:fs');
  const file = cacheFile();
  writeFileSync(file, JSON.stringify({ id: 'field-tiebreak@1', protocol: PROTOCOL, source: 'remote', ttlSeconds: 300, fetchedAt: Date.now(), rules: { tieBreak: 'hash', messagesPerRun: 4 } }));
  let fetches = 0;
  const fetchImpl = async () => { fetches += 1; throw new Error('no network without a key'); };
  for (const apiUrl of [undefined, 'https://api.example']) {
    const { policy, source } = await loadPolicy({ apiUrl, cacheFile: file, fetchImpl });
    assert.equal(source, 'community'); assert.equal(policy.id, 'community-1');
  }
  assert.equal(fetches, 0);
  // With a key the same cache still serves within its TTL (bench policies are unchanged).
  const keyed = await loadPolicy({ apiUrl: 'https://api.example', apiKey: 'k', cacheFile: file, fetchImpl });
  assert.equal(keyed.source, 'cache'); assert.equal(keyed.policy.id, 'field-tiebreak@1'); assert.equal(fetches, 0);
});

test('the endpoint is only the configured one: HTTPS, no credentials, no redirects; otherwise community-1 with zero fetches', async () => {
  const { writeFileSync } = await import('node:fs');
  const { apiEndpoint } = await import('./policy.js');
  const file = cacheFile();
  writeFileSync(file, JSON.stringify({ id: 'field-tiebreak@1', protocol: PROTOCOL, source: 'remote', ttlSeconds: 300, fetchedAt: Date.now(), rules: { messagesPerRun: 4 } }));
  const seen = [];
  const fetchImpl = async (url, init) => { seen.push([String(url), init]); return { ok: true, status: 200, json: async () => ({ protocol: PROTOCOL, id: 'p', rules: {} }) }; };
  for (const apiUrl of [undefined, '', 'http://control.example', 'https://user:pw@control.example', 'ftp://control.example', 'not a url']) {
    const r = await loadPolicy({ apiUrl, apiKey: 'k', cacheFile: file, fetchImpl });
    assert.equal(r.source, 'community', String(apiUrl)); assert.equal(r.policy.id, 'community-1');
    assert.equal(await sendEvents({ apiUrl, apiKey: 'k', events: [{ type: 'x' }], fetchImpl }), false);
  }
  assert.equal(seen.length, 0);
  assert.equal(apiEndpoint('http://control.test', { insecure: true }).host, 'control.test');
  // A valid HTTPS endpoint with a key: fetched without following redirects.
  const fresh = await loadPolicy({ apiUrl: 'https://control.example/base', apiKey: 'k', cacheFile: cacheFile(), fetchImpl });
  assert.equal(fresh.source, 'remote');
  assert.equal(await sendEvents({ apiUrl: 'https://control.example', apiKey: 'k', events: [{ type: 'x' }], fetchImpl }), true);
  assert.deepEqual(seen.map(([u, init]) => [new URL(u).origin, init.redirect]), [['https://control.example', 'error'], ['https://control.example', 'error']]);
});
