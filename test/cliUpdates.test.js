'use strict';
// Keeping the agent CLIs up to date (src/server/cliUpdates.js): how each install is recognised,
// which command updates it, and that a running turn or a current version leaves it alone.
const test = require('node:test');
const assert = require('node:assert');
const { createCliUpdates, sourceOf, newer, planFor } = require('../src/server/cliUpdates');
const PLANS = { claude: planFor('claude'), codex: planFor('codex'), gemini: planFor('gemini') };

const real = map => p => map[p] || p;

test('an npm install is recognised by its package folder, on Unix and Windows', () => {
  const unix = sourceOf('/home/u/.local/bin/codex', PLANS.codex, { platform: 'linux', realpath: real({ '/home/u/.local/bin/codex': '/home/u/.local/lib/node_modules/@openai/codex/bin/codex.js' }) });
  assert.deepStrictEqual(unix, { kind: 'npm', prefix: '/home/u/.local', pkgDir: '/home/u/.local/lib/node_modules/@openai/codex' });
  const win = sourceOf('C:\\Users\\u\\AppData\\Roaming\\npm\\gemini.cmd', PLANS.gemini, { platform: 'win32', realpath: p => p, exists: p => p === 'C:\\Users\\u\\AppData\\Roaming\\npm\\node_modules\\@google\\gemini-cli\\package.json' });
  assert.strictEqual(win.kind, 'npm');
  assert.strictEqual(win.prefix, 'C:\\Users\\u\\AppData\\Roaming\\npm');
});

test('Homebrew, winget and Claude Code\'s own installer', () => {
  assert.deepStrictEqual(sourceOf('/opt/homebrew/bin/gemini', PLANS.gemini, { platform: 'darwin', realpath: real({ '/opt/homebrew/bin/gemini': '/opt/homebrew/Cellar/gemini-cli/0.7/bin/gemini' }), exists: () => false }), { kind: 'brew', cask: false });
  assert.strictEqual(sourceOf('C:\\Users\\u\\AppData\\Local\\Microsoft\\WinGet\\Links\\claude.exe', PLANS.claude, { platform: 'win32', realpath: p => p, exists: () => false }).kind, 'winget');
  assert.strictEqual(sourceOf('/home/u/.local/bin/claude', PLANS.claude, { platform: 'linux', realpath: real({ '/home/u/.local/bin/claude': '/home/u/.local/share/claude/versions/2.5.1' }), exists: () => false }).kind, 'self');
  assert.strictEqual(sourceOf('/usr/bin/codex', PLANS.codex, { platform: 'linux', realpath: p => p, exists: () => false }), null);
});

test('the plans come from the install catalog', () => {
  assert.deepStrictEqual(PLANS.claude, { self: ['update'], brew: 'claude-code', cask: true, winget: 'Anthropic.ClaudeCode', npm: '@anthropic-ai/claude-code' });
  assert.deepStrictEqual(PLANS.gemini, { self: null, npm: '@google/gemini-cli', brew: 'gemini-cli', cask: false });
  assert.strictEqual(planFor('ollama').npm, undefined);
  assert.strictEqual(planFor('nope'), null);
});

test('version order', () => {
  assert.ok(newer('0.178.0', '0.177.3'));
  assert.ok(newer('2.10.0', '2.9.9'));
  assert.ok(!newer('2.9.9', '2.9.9'));
  assert.ok(!newer('', '1.0.0'));
});

function setup({ version = '0.177.0', latest = '0.178.0', busy = false } = {}) {
  const calls = [], store = { state: { prefs: {} }, save() {} };
  let installed = version, refreshed = 0;
  const p = { id: 'codex', cliName: 'codex', displayName: 'Codex CLI', kind: 'cli', detect: async () => ({ installed: true, path: '/x/codex', version: `codex-cli ${installed}` }), catalog: async () => { refreshed++; }, listModels: async () => {} };
  const exec = async (file, args) => {
    calls.push([file, ...args]);
    if (args[0] === 'view') return { ok: true, stdout: latest + '\n' };
    if (args[0] === 'install') installed = latest;
    return { ok: true, stdout: '' };
  };
  const u = createCliUpdates({ providers: { list: [p] }, store, busy: () => busy, exec, which: n => '/usr/bin/' + n, readJson: () => ({ version }), source: () => ({ kind: 'npm', prefix: '/p', pkgDir: '/p/lib/node_modules/@openai/codex' }), log: () => {} });
  return { u, calls, store, refreshed: () => refreshed };
}

test('a newer npm version is installed into the same prefix and the model list read again', async () => {
  const s = setup();
  const r = await s.u.check();
  assert.deepStrictEqual(s.calls[1], ['/usr/bin/npm', 'install', '-g', '--prefix', '/p', '@openai/codex@0.178.0']);
  assert.strictEqual(r.codex.updated, true);
  assert.strictEqual(s.refreshed(), 1);
  assert.strictEqual(s.store.state.cliUpdates.codex.to, 'codex-cli 0.178.0');
  // Not due again until hours later.
  await s.u.check();
  assert.strictEqual(s.calls.length, 2);
});

test('a current CLI is not reinstalled; a running turn postpones the update', async () => {
  const cur = setup({ latest: '0.177.0' });
  await cur.u.check();
  assert.deepStrictEqual(cur.calls.map(c => c[1]), ['view']);
  const busy = setup({ busy: true });
  const r = await busy.u.check();
  assert.strictEqual(busy.calls.length, 0);
  assert.strictEqual(r.codex.retry, true);
});
