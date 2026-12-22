'use strict';
// Keeping the agent CLIs up to date (prefs.autoUpdateClis, on unless turned off), so a model that
// comes out shows up in the picker without the user updating anything: each model list is read
// from the CLI itself (providers/*/models.js), so a newer CLI is all a new model needs.
//
// Every few hours, each installed CLI of an enabled provider is updated the way it was installed:
//  - npm (the binary lives in <prefix>/lib/node_modules/<pkg>, or <prefix>\node_modules\<pkg> on
//    Windows): `npm install -g --prefix <prefix> <pkg>@latest`, only when `npm view` has a newer one;
//  - Homebrew (Cellar or Caskroom): `brew upgrade [--cask] <name>`;
//  - winget (WinGet folders): `winget upgrade --id <id> -e`;
//  - anything else: the CLI's own `update` command where it has one (Claude Code's installer).
// Nothing runs with administrator rights, and never while a turn of that provider is running (its
// files are being replaced). After an update the provider's catalog and model list are read again.

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { findOnPath, fallbackDirs } = require('./providers/bin');
const { cleanEnv } = require('./providers/cli');
const { TOOLS } = require('./install');

const HOUR = 3600e3;

/** How a CLI can be updated, from the install catalog (./install.js): { npm, brew, cask, winget, self }, or null. */
function planFor(cliName) {
  const tool = cliName && Object.hasOwn(TOOLS, cliName) ? TOOLS[cliName] : null;
  if (!tool) return null;
  const plan = { self: tool.selfUpdate || null };
  for (const m of tool.methods) {
    if (m.npm && !plan.npm) plan.npm = m.npm;
    const b = m.id === 'brew' && /^brew install (--cask )?(\S+)/.exec(m.line || '');
    if (b && !plan.brew) { plan.brew = b[2]; plan.cask = !!b[1]; }
    const w = m.id === 'winget' && /--id (\S+)/.exec(m.line || '');
    if (w && !plan.winget) plan.winget = w[1];
  }
  return plan.npm || plan.brew || plan.winget || plan.self ? plan : null;
}

/** Where a CLI binary came from: { kind:'npm', prefix, pkgDir } | { kind:'brew' } | { kind:'winget' } | { kind:'self' } | null. */
function sourceOf(binPath, plan, { platform = process.platform, realpath = p => fs.realpathSync(p), exists = p => fs.existsSync(p) } = {}) {
  if (!binPath || !plan) return null;
  let real = binPath; try { real = realpath(binPath); } catch {}
  const P = platform === 'win32' ? path.win32 : path.posix;
  const norm = s => String(s).replace(/\\/g, '/');
  if (plan.npm) {
    const at = norm(real).indexOf(`/node_modules/${plan.npm}/`);
    if (at >= 0) {
      const nm = norm(real).slice(0, at); // <prefix>/lib or <prefix> (Windows)
      const prefix = /\/lib$/.test(nm) && platform !== 'win32' ? nm.slice(0, -4) : nm;
      return { kind: 'npm', prefix: platform === 'win32' ? prefix.replace(/\//g, '\\') : prefix, pkgDir: P.join(nm, 'node_modules', plan.npm) };
    }
    // An npm shim next to its node_modules (Windows: %APPDATA%\npm\codex.cmd).
    const dir = P.dirname(binPath), pkgDir = P.join(dir, 'node_modules', plan.npm);
    if (exists(P.join(pkgDir, 'package.json'))) return { kind: 'npm', prefix: dir, pkgDir };
  }
  if (plan.brew && /\/(Cellar|Caskroom)\//.test(norm(real))) return { kind: 'brew', cask: /\/Caskroom\//.test(norm(real)) || !!plan.cask };
  if (plan.winget && /\/WinGet\//i.test(norm(real))) return { kind: 'winget' };
  if (plan.self) return { kind: 'self' };
  return null;
}

/** "1.2.10" > "1.2.9"; anything unreadable is not newer. */
function newer(a, b) {
  const p = v => (String(v || '').match(/\d+(?:\.\d+)*/) || [''])[0].split('.').map(Number);
  const x = p(a), y = p(b);
  if (!x[0] && x[0] !== 0) return false;
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d > 0; }
  return false;
}

function defaultExec(file, args, { timeoutMs = 10 * 60e3 } = {}) {
  return new Promise(res => {
    const shell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(file);
    const q = a => (shell && /[\s&()^]/.test(a) ? `"${a}"` : a);
    try {
      execFile(shell ? `"${file}"` : file, shell ? args.map(q) : args, { timeout: timeoutMs, windowsHide: true, shell, env: cleanEnv(), maxBuffer: 8 << 20 },
        (err, stdout, stderr) => res({ ok: !err, stdout: String(stdout || ''), stderr: String(stderr || ''), error: err ? String(err.message || err) : null }));
    } catch (e) { res({ ok: false, stdout: '', stderr: '', error: String(e.message || e) }); }
  });
}

/**
 * @param {Object} o
 * @param {{ list: Object[], enabled?: () => Object[] }} o.providers
 * @param {{ state: Object, save: () => void }} o.store
 * @param {(providerId:string) => boolean} [o.busy]  A turn of that provider is running.
 */
function createCliUpdates({ providers, store, busy = () => false, exec = defaultExec, which = name => findOnPath(name, fallbackDirs()), readJson = f => JSON.parse(fs.readFileSync(f, 'utf8')), source = sourceOf, everyMs = 6 * HOUR, tickMs = 30 * 60e3, firstMs = 2 * 60e3, log = (...a) => console.log('[prompter] cli update:', ...a) } = {}) {
  const st = () => { if (!store.state.cliUpdates || typeof store.state.cliUpdates !== 'object') store.state.cliUpdates = {}; return store.state.cliUpdates; };
  const on = () => (store.state.prefs || {}).autoUpdateClis !== false;
  const running = new Map();
  let timer = null, first = null;

  async function updateOne(p, { force = false } = {}) {
    const plan = planFor(p.cliName);
    if (!plan || !p.detect) return null;
    const d = await p.detect().catch(() => null);
    if (!d || !d.installed) return null;
    const src = source(d.path, plan);
    const rec = { at: Date.now(), ok: true, from: d.version || null, to: d.version || null, method: src ? src.kind : null, error: null, updated: false };
    const save = () => { st()[p.id] = rec; store.save(); return rec; };
    if (!src) { rec.ok = false; rec.error = 'Installed in a way Prompter cannot update'; return save(); }
    if (busy(p.id) && !force) { rec.ok = false; rec.error = 'A reply was running'; rec.retry = true; return save(); }
    let r;
    if (src.kind === 'npm') {
      const npm = which('npm');
      if (!npm) { rec.ok = false; rec.error = 'npm not found'; return save(); }
      let have = null; try { have = readJson(path.join(src.pkgDir, 'package.json')).version; } catch {}
      const latest = await exec(npm, ['view', plan.npm, 'version'], { timeoutMs: 60e3 });
      const want = latest.ok ? latest.stdout.trim().split('\n').pop().trim() : null;
      if (!want) { rec.ok = false; rec.error = 'Could not read the latest version from npm'; return save(); }
      if (have && !newer(want, have)) return save();
      r = await exec(npm, ['install', '-g', '--prefix', src.prefix, `${plan.npm}@${want}`]);
    } else if (src.kind === 'brew') {
      const brew = which('brew');
      if (!brew) { rec.ok = false; rec.error = 'Homebrew not found'; return save(); }
      r = await exec(brew, ['upgrade', ...(src.cask ? ['--cask'] : []), plan.brew]);
    } else if (src.kind === 'winget') {
      const wg = which('winget');
      if (!wg) { rec.ok = false; rec.error = 'winget not found'; return save(); }
      r = await exec(wg, ['upgrade', '--id', plan.winget, '-e', '--silent', '--accept-package-agreements', '--accept-source-agreements']);
      if (!r.ok && /no (applicable|available) upgrade|no newer package/i.test(r.stdout + r.stderr)) r = { ...r, ok: true };
    } else {
      r = await exec(d.path, plan.self);
    }
    const after = await p.detect().catch(() => null);
    rec.to = (after && after.version) || rec.from;
    rec.ok = !!r.ok;
    rec.error = r.ok ? null : (r.stderr || r.stdout || r.error || 'Update failed').trim().split('\n').slice(-3).join(' ').slice(0, 300);
    rec.updated = rec.to !== rec.from;
    if (rec.updated) {
      log(`${p.displayName} ${rec.from} -> ${rec.to}`);
      // The new CLI may offer new models: read its catalog and list again.
      try { if (p.catalog) await p.catalog(true); } catch {}
      try { if (p.listModels) await p.listModels({ recheck: true }); } catch {}
    } else if (!rec.ok) log(`${p.displayName}: ${rec.error}`);
    return save();
  }

  function cliProviders() {
    const list = providers.enabled ? providers.enabled() : providers.list;
    return list.filter(p => p && p.kind !== 'api' && planFor(p.cliName));
  }

  /** Update every CLI that is due (or all of them, with force). */
  async function check({ force = false } = {}) {
    const out = {};
    for (const p of cliProviders()) {
      const last = st()[p.id];
      const due = force || !last || last.retry || Date.now() - last.at >= everyMs;
      if (!due) continue;
      if (!running.has(p.id)) running.set(p.id, updateOne(p, { force }).catch(e => ({ ok: false, error: String(e.message || e) })).finally(() => running.delete(p.id)));
      out[p.id] = await running.get(p.id);
    }
    return out;
  }

  function start() {
    if (timer) return;
    const tick = () => { if (on()) check().catch(() => {}); };
    first = setTimeout(tick, firstMs); if (first.unref) first.unref();
    timer = setInterval(tick, tickMs); if (timer.unref) timer.unref();
  }
  function stop() { clearTimeout(first); clearInterval(timer); timer = null; }

  /** What Settings shows: { on, clis: { providerId: record } }. */
  const status = () => ({ on: on(), checking: [...running.keys()], clis: { ...st() } });

  return { start, stop, check, status, updateOne };
}

module.exports = { createCliUpdates, sourceOf, newer, planFor };
