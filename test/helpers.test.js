'use strict';
// Pure UI helpers (src/web/helpers.js): sidebar order merging and the conversation-cost chip.
const test = require('node:test');
const assert = require('node:assert');
const H = require('../src/web/helpers');

test('mergeOrder: saved order wins, new items go first by natural order, tail items last', () => {
  assert.deepStrictEqual(H.mergeOrder(null, ['a', 'b', 'c']), ['a', 'b', 'c']);
  assert.deepStrictEqual(H.mergeOrder(['c', 'a', 'b'], ['a', 'b', 'c']), ['c', 'a', 'b']);
  // 'n' is new (natural order = recency), 'gone' no longer exists
  assert.deepStrictEqual(H.mergeOrder(['c', 'gone', 'a', 'b'], ['n', 'a', 'b', 'c']), ['n', 'c', 'a', 'b']);
  assert.deepStrictEqual(H.mergeOrder(['b', 'a'], ['__pinned', 'a', 'b', '__archived'], ['__archived']), ['__pinned', 'b', 'a', '__archived']);
  // a saved place for a tail item is kept
  assert.deepStrictEqual(H.mergeOrder(['__archived', 'a'], ['a', '__archived'], ['__archived']), ['__archived', 'a']);
  assert.deepStrictEqual(H.mergeOrder(['a', 'a'], ['a']), ['a']);
});

test('moveTo and nextSaved', () => {
  assert.deepStrictEqual(H.moveTo(['a', 'b', 'c'], 'a', 2), ['b', 'c', 'a']);
  assert.deepStrictEqual(H.moveTo(['a', 'b', 'c'], 'c', 0), ['c', 'a', 'b']);
  assert.deepStrictEqual(H.moveTo(['a', 'b'], 'x', 1), ['a', 'x', 'b']);
  assert.deepStrictEqual(H.moveTo(['a', 'b'], 'x', 99), ['a', 'b', 'x']);
  assert.deepStrictEqual(H.nextSaved(['b', 'a'], ['a', 'hidden', 'b']), ['b', 'a', 'hidden']);
  assert.strictEqual(H.nextSaved(['a', 'b', 'c'], [], 2).length, 2);
});

const limits = [
  { label: 'Weekly (all models)', short: 'weekly', usdPerPercent: 10 },
  { label: 'Weekly Fable', short: 'weekly Fable', scopeMatch: 'fable', usdPerPercent: 2 },
  { label: 'Session', short: 'session', usdPerPercent: 0 }, // uncalibrated: ignored
];

test('planShare picks the window the usage moves most, counting only the models it applies to', () => {
  const opus = H.planShare(limits, { 'claude-opus-4-5': 5 });
  assert.strictEqual(opus.label, 'weekly');
  assert.strictEqual(opus.pct, 0.5);
  const mix = H.planShare(limits, { 'claude-opus-4-5': 5, 'claude-fable-5': 1 });
  assert.strictEqual(mix.label, 'weekly'); // all models: 6/10 = 0.6% beats Fable only: 1/2 = 0.5%
  assert.ok(Math.abs(mix.pct - 0.6) < 1e-9);
  assert.strictEqual(H.planShare(limits, { 'claude-fable-5': 1 }).label, 'weekly Fable');
  assert.strictEqual(H.planShare(limits, {}), null);
  assert.strictEqual(H.planShare([{ label: 'x', usdPerPercent: 0 }], { m: 1 }), null);
  assert.ok(H.countsAgainst(limits[1], 'claude-fable-5[1m]'));
  assert.ok(!H.countsAgainst(limits[1], 'claude-opus-4-5'));
});

test('fmtPct3 and usd2', () => {
  assert.strictEqual(H.fmtPct3(0.0342), '0.034%');
  assert.strictEqual(H.fmtPct3(0.0004), '<0.001%');
  assert.strictEqual(H.fmtPct3(0), '<0.001%');
  assert.strictEqual(H.fmtPct3(12.3454), '12.345%');
  assert.strictEqual(H.usd2(1.234), '$1.23');
  assert.strictEqual(H.usd2(123.456), '$123.46');
});

test('costChip: % first with $ in brackets by default, falls back to $ while calibrating or on API billing', () => {
  const share = { pct: 0.0342, label: 'weekly' };
  assert.strictEqual(H.costChip({ usd: 1.5, share }).text, '0.034% ($1.50)');
  assert.strictEqual(H.costChip({ mode: 'pct', usd: 1.5, share }).text, '0.034%');
  assert.strictEqual(H.costChip({ mode: 'usd', usd: 1.5, share }).text, '$1.50');
  assert.strictEqual(H.costChip({ mode: 'off', usd: 1.5, share }), null);
  assert.strictEqual(H.costChip({ usd: 0, share }), null);
  const cal = H.costChip({ usd: 1.5, share: null, billing: 'subscription' });
  assert.strictEqual(cal.text, '$1.50');
  assert.match(cal.title, /calibrating/);
  assert.doesNotMatch(H.costChip({ usd: 1.5, share: null, billing: 'api' }).title, /calibrating/);
});

test('hunkRows: numbers lines from the hunk starts and counts changes', () => {
  const r = H.hunkRows([{ oldStart: 9, newStart: 9, lines: [' a', '-b', '+c', '+d', ' e', '\\ No newline at end of file'] }, { oldStart: 40, newStart: 41, lines: ['-x'] }]);
  assert.deepStrictEqual(r.rows, [
    { t: ' ', text: 'a', no: 9 }, { t: 'd', text: 'b', no: 10 }, { t: 'a', text: 'c', no: 10 }, { t: 'a', text: 'd', no: 11 }, { t: ' ', text: 'e', no: 12 },
    { gap: true }, { t: 'd', text: 'x', no: 40 },
  ]);
  assert.deepStrictEqual([r.add, r.del], [2, 2]);
  // no start lines (a Codex patch): rows without numbers
  assert.deepStrictEqual(H.hunkRows([{ header: 'def f():', lines: [' a', '+b', ''] }]).rows, [{ gap: true, label: 'def f():' }, { t: ' ', text: 'a' }, { t: 'a', text: 'b' }, { t: ' ', text: '' }]);
});

test('parseApplyPatch: files, kinds, moves and hunks of a Codex patch', () => {
  const files = H.parseApplyPatch('*** Begin Patch\n*** Add File: a.txt\n+one\n+two\n*** Update File: src/b.js\n*** Move to: src/c.js\n@@ function f() {\n ctx\n-old\n+new\n@@\n-gone\n*** Delete File: d.txt\n*** End Patch\n');
  assert.deepStrictEqual(files, [
    { path: 'a.txt', kind: 'add', hunks: [{ lines: ['+one', '+two'] }] },
    { path: 'src/b.js', kind: 'update', moveTo: 'src/c.js', hunks: [{ header: 'function f() {', lines: [' ctx', '-old', '+new'] }, { lines: ['-gone'] }] },
    { path: 'd.txt', kind: 'delete', hunks: [] },
  ]);
  // a live turn only names the files
  assert.deepStrictEqual(H.parseApplyPatch('*** Update File: x.js'), [{ path: 'x.js', kind: 'update', hunks: [] }]);
  assert.deepStrictEqual(H.parseApplyPatch('not a patch'), []);
});

test('ghRun: the workflow run a command watches', () => {
  assert.deepStrictEqual(H.ghRun('gh run watch 19283746501 --exit-status'), { id: '19283746501', slug: null });
  assert.deepStrictEqual(H.ghRun('sleep 30 && gh run view -R roe/app --json status 19283746501'), { id: '19283746501', slug: 'roe/app' });
  assert.deepStrictEqual(H.ghRun('gh run watch --interval 30000 "$RUN"; echo done'), { id: null, slug: null });
  assert.deepStrictEqual(H.ghRun('gh run view --job 55555555555'), { id: null, slug: null, job: '55555555555' });
  // The REST API through gh: a run, or a job (its run is looked up by the server).
  assert.deepStrictEqual(H.ghRun('gh run watch 1 ; gh api repos/roe/app/actions/runs/47706705929 --jq .status'), { id: '47706705929', slug: 'roe/app' });
  assert.deepStrictEqual(H.ghRun('until [ "$(gh api repos/roe69/prompter/actions/jobs/146262878782 --jq .status)" = completed ]; do sleep 20; done'), { id: null, slug: 'roe69/prompter', job: '146262878782' });
  assert.deepStrictEqual(H.ghRun('curl -s https://github.com/roe/app/actions/runs/123456789/job/5'), { id: '123456789', slug: 'roe/app' });
  // Several runs at once: a commit's, a branch's or a workflow's, a pull request's checks.
  assert.deepStrictEqual(H.ghRun('sha=55960c0f5b2dc915db85cec301b5ee775c4b06b5; for i in $(seq 1 110); do out=$(gh run list -c $sha -L 20 --json status --jq \'.[]|[.status]|@tsv\'); n=$(echo "$out" | grep -c "^Build "); sleep 30; done'), { id: null, slug: null, commit: '55960c0f5b2dc915db85cec301b5ee775c4b06b5' });
  assert.deepStrictEqual(H.ghRun('gh run list --commit=$(git rev-parse HEAD) -R roe/app'), { id: null, slug: 'roe/app', commit: 'HEAD' });
  assert.deepStrictEqual(H.ghRun('gh run list -w "Build all" -b dev --json status'), { id: null, slug: null, branch: 'dev', workflow: 'Build all' });
  assert.deepStrictEqual(H.ghRun('gh pr checks 12 --watch'), { id: null, slug: null, pr: '12' });
  assert.deepStrictEqual(H.ghRun('gh pr checks --watch --interval 30'), { id: null, slug: null, pr: '' });
  assert.deepStrictEqual(H.ghRun('gh pr checks https://github.com/roe/app/pull/7 --watch'), { id: null, slug: 'roe/app', pr: '7' });
  assert.strictEqual(H.ghRun('gh pr checks "$PR"'), null);
  assert.strictEqual(H.ghRun('npm test'), null);
});

test('ghRun: the other ways a command waits for a run', () => {
  const SHA = '55960c0f5b2dc915db85cec301b5ee775c4b06b5';
  // A variable the command sets itself (sh and PowerShell), gh.exe, a wrapper in front.
  assert.deepStrictEqual(H.ghRun('RUN=47967220474; gh run watch $RUN --exit-status'), { id: '47967220474', slug: null });
  assert.deepStrictEqual(H.ghRun('RUN_ID="47967220474" && sleep 60 && gh run view "${RUN_ID}" --json status'), { id: '47967220474', slug: null });
  assert.deepStrictEqual(H.ghRun('$id = 47967220474; gh.exe run view $id'), { id: '47967220474', slug: null });
  assert.deepStrictEqual(H.ghRun('timeout 110 gh run watch 47967220474 --repo=roe/app'), { id: '47967220474', slug: 'roe/app' });
  assert.deepStrictEqual(H.ghRun('gh run view 47967220474 --log-failed -R github.com/roe/app'), { id: '47967220474', slug: 'roe/app' });
  assert.deepStrictEqual(H.ghRun('gh run rerun 47967220474 --failed'), { id: '47967220474', slug: null });
  // The id comes from a list: the runs that list is narrowed to, or else the newest run.
  assert.deepStrictEqual(H.ghRun('gh run watch $(gh run list --workflow deploy.yml -L 1 --json databaseId -q ".[0].databaseId")'), { id: null, slug: null, workflow: 'deploy.yml' });
  assert.deepStrictEqual(H.ghRun('id=$(gh run list -L1 --json databaseId -q .[0].databaseId); gh run watch $id'), { id: null, slug: null });
  assert.deepStrictEqual(H.ghRun('git push && sleep 5 && gh run watch'), { id: null, slug: null });
  assert.deepStrictEqual(H.ghRun('sleep 20; gh run list --limit 1 --json status -R https://github.com/roe/app'), { id: null, slug: 'roe/app' });
  // A look at the list that waits for nothing is about no run; a folder gone to first is kept.
  assert.equal(H.ghRun('gh run list --limit 5 -R roe/app'), null);
  assert.equal(H.ghRun('gh api repos/roe/app/actions/runs --jq .workflow_runs[0].status'), null);
  assert.deepStrictEqual(H.ghRun('cd plugins && gh run watch 47967220474 --exit-status'), { id: '47967220474', slug: null, dir: 'plugins' });
  assert.deepStrictEqual(H.ghRun('cd "/a/b c" ; gh run view 47967220474 -R roe/app'), { id: '47967220474', slug: 'roe/app' });
  assert.equal(H.ghRun('gh run list -c $X'), null);
  // The REST API: through gh, curl or a script; one run, a job, or a list.
  assert.deepStrictEqual(H.ghRun('curl -s -H "Authorization: Bearer $T" https://api.github.com/repos/roe/app/actions/runs/47967220474 | jq .status'), { id: '47967220474', slug: 'roe/app' });
  assert.deepStrictEqual(H.ghRun('curl -s https://api.github.com/repos/roe/app/actions/jobs/146262878782'), { id: null, slug: 'roe/app', job: '146262878782' });
  assert.deepStrictEqual(H.ghRun('gh api repos/{owner}/{repo}/actions/runs/47967220474 --jq .conclusion'), { id: '47967220474', slug: null });
  assert.deepStrictEqual(H.ghRun(`gh api -H "Accept: x" "/repos/roe/app/actions/runs?head_sha=${SHA}"`), { id: null, slug: 'roe/app', commit: SHA });
  assert.deepStrictEqual(H.ghRun('gh api repos/roe/app/actions/runs -f branch=main --jq .workflow_runs[0].status'), { id: null, slug: 'roe/app', branch: 'main' });
  assert.deepStrictEqual(H.ghRun('until gh api repos/roe/app/actions/runs --jq .workflow_runs[0].status | grep -q completed; do sleep 20; done'), { id: null, slug: 'roe/app' });
  assert.deepStrictEqual(H.ghRun('gh api repos/roe/app/actions/workflows/deploy.yml/runs?per_page=1'), { id: null, slug: 'roe/app', workflow: 'deploy.yml' });
  assert.deepStrictEqual(H.ghRun('gh api repos/roe/app/commits/$(git rev-parse HEAD)/check-runs'), { id: null, slug: 'roe/app', commit: 'HEAD' });
  assert.deepStrictEqual(H.ghRun('SHA=55960c0f5b2dc915; gh api repos/roe/app/commits/$SHA/check-suites'), { id: null, slug: 'roe/app', commit: '55960c0f5b2dc915' });
  assert.deepStrictEqual(H.ghRun('gh api repos/roe/app/commits/main/status'), { id: null, slug: 'roe/app', branch: 'main' });
  // A pull request's checks read as JSON, a workflow's runs.
  assert.deepStrictEqual(H.ghRun('gh pr view 12 --json statusCheckRollup -q .statusCheckRollup'), { id: null, slug: null, pr: '12' });
  assert.strictEqual(H.ghRun('gh pr view --json title'), null);
  assert.deepStrictEqual(H.ghRun('gh workflow view deploy.yml'), { id: null, slug: null, workflow: 'deploy.yml' });
  assert.strictEqual(H.ghRun('python3 poll.py'), null);
  assert.strictEqual(H.ghRun('X=1 npm test'), null);
});

test('ghRunInput: the run a tool call is about', () => {
  assert.deepStrictEqual(H.ghRunInput({ command: 'gh run watch 47967220474' }), { id: '47967220474', slug: null });
  assert.deepStrictEqual(H.ghRunInput({ owner: 'roe', repo: 'app', run_id: 47967220474 }), { id: '47967220474', slug: 'roe/app' });
  assert.deepStrictEqual(H.ghRunInput({ owner: 'roe', repo: 'app', job_id: '146262878782' }), { id: null, slug: 'roe/app', job: '146262878782' });
  assert.deepStrictEqual(H.ghRunInput({ url: 'https://github.com/roe/app/actions/runs/47967220474/job/1' }), { id: '47967220474', slug: 'roe/app' });
  assert.strictEqual(H.ghRunInput({ url: 'https://example.com' }), null);
  assert.strictEqual(H.ghRunInput({ file_path: '/x' }), null);
  assert.strictEqual(H.ghRunInput(null), null);
});

test('workStatus: a progress message does not leave a long-running turn writing', () => {
  const at = 10000, later = at + (44 * 60 + 55) * 1000;
  const writing = (last, now) => H.workStatus('Writing', 'Thinking', 0, last, now);
  assert.strictEqual(writing(at, at + 4999), 'Writing');
  assert.strictEqual(writing(at, at + 5000), 'Waiting for output');
  assert.strictEqual(writing(at, later), 'Waiting for output');
  assert.strictEqual(writing(undefined, later), 'Waiting for output'); // replayed text
  assert.strictEqual(writing(later, later), 'Writing');
  assert.strictEqual(H.workStatus('Running tests', '', 0, at, later), 'Running tests');
  assert.strictEqual(H.workStatus('Thinking', 'Planning', 0, at, later), 'Planning');
  assert.strictEqual(H.workStatus('Writing', '', 10, at, later), 'Waiting (10s left)');
});

test('parentsOf: the chats above a subchat, up to the one the user started', () => {
  const m = new Map([['a', { id: 'a' }], ['b', { id: 'b', parent: 'a' }], ['c', { id: 'c', parent: 'b' }], ['x', { id: 'x', parent: 'y' }], ['y', { id: 'y', parent: 'x' }]]);
  const up = id => H.parentsOf(m.get(id), k => m.get(k)).map(p => p.id);
  assert.deepStrictEqual(up('c'), ['b', 'a']); assert.deepStrictEqual(up('a'), []); assert.deepStrictEqual(up('x'), ['y']);
  assert.deepStrictEqual(H.parentsOf({ id: 'z', parent: 'gone' }, k => m.get(k)), []); assert.deepStrictEqual(H.parentsOf(undefined, () => null), []);
});
test('onlyWaits: a command that waits, against one that does work', () => {
  for (const c of ['sleep 30 && gh run view 1', 'until test -f done; do sleep 5; done', 'gh run watch 123 --exit-status', 'cd x && gh pr checks 4 --watch', 'tail --pid=42 -f /dev/null']) assert.strictEqual(H.onlyWaits(c), true, c);
  for (const c of ['cd /x/app && npm start', 'npm run build', 'for f in *.js; do node $f; done', 'gh run download 123', '', undefined]) assert.strictEqual(H.onlyWaits(c), false, c);
});
test('runningLabel: the reason without a second "Running"', () => {
  assert.strictEqual(H.runningLabel('Running the new app'), 'The new app');
  assert.strictEqual(H.runningLabel('waiting for the build'), 'The build');
  assert.strictEqual(H.runningLabel('Dev server'), 'Dev server');
  assert.strictEqual(H.runningLabel('Terminal: npm start'), '');
});
test('sleepSeconds: the time a command spends waiting, when the text says it', () => {
  assert.strictEqual(H.sleepSeconds("sleep 580; timeout 60 ssh -o BatchMode=yes mac-arm 'date'"), 580);
  assert.strictEqual(H.sleepSeconds('sleep 30 && gh run view 1'), 30);
  assert.strictEqual(H.sleepSeconds('cd /x && sleep 2m; ls\nsleep 1.5'), 122);
  assert.strictEqual(H.sleepSeconds('sleep 1m 30s'), 90);
  assert.strictEqual(H.sleepSeconds("ssh host 'sleep 20; uptime'"), 20);
  assert.strictEqual(H.sleepSeconds('Start-Sleep -Seconds 45; Get-Date'), 45);
  assert.strictEqual(H.sleepSeconds('Start-Sleep -Milliseconds 3000'), 3);
  // not known from the text, or not a wait
  assert.strictEqual(H.sleepSeconds('while ! test -f done; do sleep 5; done'), 0);
  assert.strictEqual(H.sleepSeconds('for i in 1 2 3; do sleep 10; done'), 0);
  assert.strictEqual(H.sleepSeconds('sleep 300 & echo started'), 0);
  assert.strictEqual(H.sleepSeconds('sleep $DELAY; ls'), 0);
  assert.strictEqual(H.sleepSeconds('echo sleep 10'), 0);
  assert.strictEqual(H.sleepSeconds('timeout 60 make'), 0);
  assert.strictEqual(H.sleepSeconds(undefined), 0);
});

test('duration: seconds as the status line writes them', () => {
  assert.strictEqual(H.duration(45), '45s');
  assert.strictEqual(H.duration(552), '9m 12s');
  assert.strictEqual(H.duration(7500), '2h 5m');
  assert.strictEqual(H.duration(-3), '0s');
});

test('links to local files: which hrefs name one, with its line; file: and sandbox: survive as paths', () => {
  const H = require('../src/web/helpers.js'), l = H.localHref;
  assert.deepStrictEqual(l('sandbox:/mnt/data/a.patch'), { path: '/mnt/data/a.patch', line: null });
  assert.deepStrictEqual(l('file:///p/my%20file.js#L12'), { path: '/p/my file.js', line: 12 });
  assert.deepStrictEqual(l('docs/GUIDE.md:40:3'), { path: 'docs/GUIDE.md', line: 40 });
  assert.deepStrictEqual(l('file:///C:/x/a.txt'), { path: 'C:/x/a.txt', line: null });
  assert.deepStrictEqual(l('C:\\x\\a.txt'), { path: 'C:\\x\\a.txt', line: null });
  for (const web of ['https://example.com/a', 'mailto:a@b.c', '//example.com/x', '#top', '', null]) assert.strictEqual(l(web), null, String(web));
  assert.strictEqual(H.keepLocal('<a href="sandbox:/p/a.patch">a</a> <a href="file:///p/b">b</a> <a href="https://x.y/">c</a>'), '<a href="/p/a.patch">a</a> <a href="/p/b">b</a> <a href="https://x.y/">c</a>');
});

test('the sync line names what was not updated and counts the rest', () => {
  const { summary } = H.PSync;
  const y = summary([
    'Before the request below, bring tm-server up to date with upstream: park them. Only then do the request.',
    'tm-server (main): 46 commit(s) behind upstream and NOT updated (uncommitted edits in the way: a.js). In /x/tm-server.',
    'TeeMob (main): pulled 62 new commit(s) from upstream.',
    'tm-client (main): pulled 1 new commit(s) from upstream.',
  ]);
  assert.deepStrictEqual(y, { bad: true, text: 'tm-server: 46 behind, uncommitted edits in the way, 2 updated', tip: 'tm-server: 46 behind, uncommitted edits in the way\nTeeMob: 62 new commits\ntm-client: 1 new commit' });
  assert.deepStrictEqual(summary(['app (main): pulled 2 new commit(s) from upstream.']), { bad: false, text: 'app: 2 new commits', tip: 'app: 2 new commits' });
  assert.strictEqual(summary(['a (main): pulled 2 new commit(s) from upstream.', 'b: merged 1 upstream commit(s) into 3 local one(s); the merge goes out with the next push.']).text, '2 repositories updated');
  assert.strictEqual(summary(['a (x): diverged from upstream with CONFLICTS (1 local, 2 upstream). In /x/a.', 'b: could not be synced with upstream (timeout).']).text, 'a: conflicts with upstream, b: sync failed');
});

test('Codex replay recognizes saved items even when the bridge omits the grouped message id', () => {
  const first = { type: 'text', text: 'Checking.', itemId: 'msg1' };
  const second = { type: 'text', text: 'Testing.', itemId: 'msg2' };
  const thought = { type: 'thinking', thinking: 'Next', itemId: 'rs1' };
  const seen = new Set([H.blockKey(first, 'r1'), H.blockKey(thought, 'r1'), H.blockKey(second, 'r2')]);
  for (const b of [first, thought, second]) assert.ok(seen.has(H.blockKey(b, '')));
  assert.ok(!seen.has(H.blockKey({ ...first, itemId: 'msg3' }, '')));
  const plain = { type: 'text', text: 'Checking.' };
  assert.notStrictEqual(H.blockKey(plain, 'a'), H.blockKey(plain, 'b'));
});

test('folder search includes older sessions, removes duplicates and respects hidden paths', () => {
  const paths = Array.from({ length: 40 }, (_, i) => '/work/Folder' + i);
  assert.deepStrictEqual(H.folderMatches([...paths, paths[0]], [], ''), paths);
  assert.deepStrictEqual(H.folderMatches(paths, [paths[3]], ' WORK/folder3 '), paths.slice(30));
  assert.deepStrictEqual(H.folderMatches(paths, [paths[39]], 'folder39'), []);
});

test('pickRepo: the repository with most of the session\'s commits, a parent of others last', () => {
  const r = (path, o = {}) => ({ path, ...o }), c = (dir, at = 1) => ({ dirs: [dir], at });
  const top = r('/w/brain', { own: true, ahead: 5 }), a = r('/w/brain/a'), b = r('/w/brain/b'), all = [top, a, b];
  assert.strictEqual(H.pickRepo([top, a, b], [c('/w/brain'), c('/w/brain'), c('/w/brain/a'), c('/w/brain/b'), c('/w/brain/b')], all), '/w/brain/b');
  assert.strictEqual(H.pickRepo([top, a], [c('/w/brain')], all), '/w/brain', 'only looked into a');
  assert.strictEqual(H.pickRepo([top, r('/w/brain/a', { changes: 2 })], [c('/w/brain')], all), '/w/brain/a');
  assert.strictEqual(H.pickRepo([r('/w/brain'), a], [], all), '/w/brain/a');
  assert.strictEqual(H.pickRepo([top], [], all), '/w/brain');
  assert.strictEqual(H.pickRepo([], [c('/w/x')], []), '/w/x', 'known before the list is');
  assert.strictEqual(H.pickRepo([], [], []), null);
  // Submodules and worktrees make no parent.
  const rl = r('/rl'), o = r('/other');
  assert.strictEqual(H.pickRepo([rl, o], [c('/rl'), c('/rl'), c('/other')], [rl, o, r('/rl/sub', { submodule: true }), r('/rl/wt', { worktreeOf: '/rl' })]), '/rl');
});

test('mayCommit and madeBy: commits of commands that print no id', () => {
  for (const x of ['cd /a && git commit -q -F m.txt', 'git -C /a commit -qm x', 'python3 tools/commit_paths.py -F m -- a']) assert.ok(H.mayCommit(x), x);
  for (const x of ['git status', 'ls', 'git log -3; echo commit']) assert.ok(!H.mayCommit(x), x);
  const c = { sha: '1234567890abcdef', summary: 'Fix the thing' };
  assert.ok(H.madeBy(c, 'git commit -qF m', '1234567 Fix', { here: false, alone: false }));
  assert.ok(H.madeBy(c, 'git commit -qm "Fix the thing"', '', { here: false, alone: false }));
  assert.ok(H.madeBy(c, 'git commit -qF m', '', { here: true, alone: true }));
  assert.ok(!H.madeBy(c, 'git commit -qF m', '', { here: true, alone: false }));
  assert.ok(!H.madeBy(c, 'git commit -qF m', '', { here: false, alone: true }));
});

test('PPaste folds a big paste into a token and puts the text back', () => {
  const { PPaste } = require('../src/web/helpers.js');
  const text = Array.from({ length: 12 }, (_, i) => `line ${i} $& [pasted 12 lines]`).join('\n') + '\n';
  assert.strictEqual(PPaste.big('a\nb'), false);
  assert.strictEqual(PPaste.big(text), true);
  const a = PPaste.make(text), b = PPaste.make('x'.repeat(1200)), c = PPaste.make(text + 'z', ['pasted 13 lines']);
  assert.deepStrictEqual([a.label, b.label, c.label], ['pasted 12 lines', 'pasted 1,200 characters', 'pasted 13 lines #2']);
  const box = `see [${a.label}] and [${b.label}] [image-1]`, sent = PPaste.expand(box, [a, b]);
  assert.strictEqual(sent, `see ${text} and ${b.text} [image-1]`);
  const f = PPaste.fold(sent, [b.text, text]);
  assert.strictEqual(PPaste.expand(f.body, f.att), sent);
  assert.strictEqual(f.body, box);
});

test('PPaste.cut takes whole tokens', () => {
  const { PPaste } = require('../src/web/helpers.js');
  const l = [{ kind: 'image', label: 'image-1' }, { kind: 'paste', label: 'pasted 12 lines' }], v = 'a [image-1] b [pasted 12 lines] c';
  assert.deepStrictEqual(PPaste.cut(v, 11, 11, true, l), [2, 11]);
  assert.deepStrictEqual(PPaste.cut(v, 12, 12, true, l), [2, 12]);
  assert.strictEqual(PPaste.cut(v, 13, 13, true, l), null);
  assert.strictEqual(PPaste.cut(v, 2, 2, true, l), null);
  assert.deepStrictEqual(PPaste.cut(v, 2, 2, false, l), [2, 11]);
  assert.deepStrictEqual(PPaste.cut(v, 31, 31, true, l), [14, 31]);
  assert.strictEqual(PPaste.cut(v, 32, 32, true, l), null);
  assert.deepStrictEqual(PPaste.cut(v, 5, 20, true, l), [2, 31]);
  assert.strictEqual(PPaste.cut(v, 0, 33, true, l), null);
});
