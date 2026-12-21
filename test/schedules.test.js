'use strict';
// Jobs an agent schedules in its CLI (CronCreate, ScheduleWakeup): parsed from the stream
// (providers/claude/stream.js), kept with the run so its input stays open (runs.js), cron times (cron.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createTurnParser } = require('../src/server/providers/claude/stream');
const { createRuns } = require('../src/server/runs');
const { cronNext } = require('../src/server/cron');

const scheds = (parse, rec) => parse(JSON.stringify(rec)).events.filter(e => e.type === 'schedule');

test('the parser reports a CronCreate job, its deletion and its run (CLI 2.1.335 lines)', () => {
  const parse = createTurnParser();
  assert.deepStrictEqual(scheds(parse, { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'tu1', name: 'CronCreate', input: { cron: '*/1 * * * *', recurring: false, prompt: 'say PING' } }] } }), []);
  const [add] = scheds(parse, { type: 'user', timestamp: '2026-12-17T05:52:21.894Z', message: { role: 'user', content: [{ tool_use_id: 'tu1', type: 'tool_result', content: 'Scheduled one-shot task 18bcfcb1 (Every minute). Next run: Dec 17 4:53pm.' }] }, tool_use_result: { id: '18bcfcb1', humanSchedule: 'Every minute', recurring: false, durable: false, nextFireAt: 1797486780000 } });
  assert.deepStrictEqual({ ...add, at: 0 }, { type: 'schedule', op: 'add', id: '18bcfcb1', cron: '*/1 * * * *', human: 'Every minute', recurring: false, prompt: 'say PING', next: 1797486780000, at: 0 });
  const [fired] = scheds(parse, { type: 'command_lifecycle', command_uuid: 'u-1', state: 'started', wakeup_source: 'schedule_wakeup', written_at: '2026-12-17T05:53:00.902Z' });
  assert.deepStrictEqual(fired, { type: 'schedule', op: 'fired', at: Date.parse('2026-12-17T05:53:00.902Z'), uuid: 'u-1' });
  // Any other command started (a slash command sent in, such as /compact) is a message taken up.
  assert.deepStrictEqual(parse(JSON.stringify({ type: 'command_lifecycle', command_uuid: 'u-2', state: 'started' })).events, [{ type: 'taken', uuid: 'u-2' }]);
  scheds(parse, { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu2', name: 'CronDelete', input: { id: '18bcfcb1' } }] } });
  assert.deepStrictEqual(scheds(parse, { type: 'user', message: { content: [{ tool_use_id: 'tu2', type: 'tool_result', content: 'Cancelled' }] } }), [{ type: 'schedule', op: 'remove', id: '18bcfcb1' }]);
  // A failed call schedules nothing.
  scheds(parse, { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu3', name: 'CronCreate', input: { cron: 'bad' } }] } });
  assert.deepStrictEqual(scheds(parse, { type: 'user', message: { content: [{ tool_use_id: 'tu3', type: 'tool_result', is_error: true, content: 'Invalid cron' }] } }), []);
});

test('the parser reports a ScheduleWakeup and its stop', () => {
  const parse = createTurnParser();
  scheds(parse, { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'w1', name: 'ScheduleWakeup', input: { delaySeconds: 600, prompt: 'check CI', reason: 'watching CI' } }] } });
  const [add] = scheds(parse, { type: 'user', timestamp: '2026-12-17T05:00:00.000Z', message: { content: [{ tool_use_id: 'w1', type: 'tool_result', content: 'ok' }] } });
  assert.strictEqual(add.id, 'loop'); assert.strictEqual(add.next, Date.parse('2026-12-17T05:10:00.000Z')); assert.strictEqual(add.reason, 'watching CI');
  scheds(parse, { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'w2', name: 'ScheduleWakeup', input: { stop: true } }] } });
  assert.deepStrictEqual(scheds(parse, { type: 'user', message: { content: [{ tool_use_id: 'w2', type: 'tool_result', content: 'ok' }] } }), [{ type: 'schedule', op: 'remove', id: 'loop' }]);
});

test('cronNext: steps, ranges, lists and day fields', () => {
  const at = (y, mo, d, h, mi) => new Date(y, mo - 1, d, h, mi).getTime();
  assert.strictEqual(cronNext('4,34 16-22 17 12 *', at(2026, 12, 17, 16, 34)), at(2026, 12, 17, 17, 4));
  assert.strictEqual(cronNext('4,34 16-22 17 12 *', at(2026, 12, 17, 22, 34)), at(2027, 12, 17, 16, 4));
  assert.strictEqual(cronNext('*/15 * * * *', at(2026, 1, 1, 10, 7)), at(2026, 1, 1, 10, 15));
  assert.strictEqual(cronNext('0 9 * * 1', at(2026, 12, 17, 12, 0)), at(2026, 12, 21, 9, 0)); // the next Monday
  assert.strictEqual(cronNext('0 9 * * 7', at(2026, 12, 17, 12, 0)), at(2026, 12, 20, 9, 0)); // 7 is Sunday
  assert.strictEqual(cronNext('nonsense'), null);
  assert.strictEqual(cronNext('61 * * * *'), null);
});

test('live input: a turn holding a scheduled job stays open, is only waiting, and closes once the job is deleted', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prompter-sched-'));
  const store = { state: { pins: [] }, setListFlag() {}, save() {} };
  // A stand-in CLI: a reply that schedules a job, then (on the message sent in) one that deletes it.
  const script = "const o=(l,t)=>setTimeout(()=>console.log(l),t);let b='';process.stdin.on('data',d=>{b+=d;const n=b.split('\\n').length;if(n===2){o('add:j1',0);o('result:one',10)}else if(n===3){console.log('took:'+JSON.parse(b.split('\\n')[1]).text);o('init:',10);o('del:j1',30);o('result:two',40)}}).on('end',()=>{console.log('eof');process.exit(0)})";
  const provider = { id: 'p', createTurnParser: () => line => {
    const [k, v] = line.split(/:(.*)/s);
    return { events: k === 'add' ? [{ type: 'schedule', op: 'add', id: v, cron: '*/5 * * * *', human: 'Every 5 minutes', recurring: true, prompt: 'look', next: Date.now() + 300000 }] : k === 'del' ? [{ type: 'schedule', op: 'remove', id: v }] : k === 'init' ? [{ type: 'init' }] : k === 'took' ? [{ type: 'user', pushed: true, message: { content: v } }] : k === 'result' ? [{ type: 'result', result: v }] : [{ type: 'line', text: line }] };
  } };
  const runs = createRuns({ store, activeBySession: new Map(), dataDir, providerFor: () => provider, bgGraceMs: 100, suggestWaitMs: 50, eofExitMs: 1000 });
  const hooked = []; runs.onSchedule(ev => hooked.push(ev.sessionId));
  const id = runs.start(provider, { sessionId: 'sid', cwd: process.cwd() }, { command: { file: process.execPath, args: ['-e', script] }, cwd: process.cwd(), env: process.env, input: 'first', liveInput: { line: t => JSON.stringify({ text: t }) + '\n' } });
  const seen = [], done = new Promise(resolve => runs.attach(id, { on() {} }, { writeHead() {}, write(d) { seen.push(JSON.parse(d.slice(6))); }, end() { resolve(); } }));
  await new Promise(r => setTimeout(r, 500)); // well past the grace and the suggestion wait
  assert.strictEqual(runs.onlyScheduled(id), true, 'kept open for its job');
  assert.strictEqual(runs.waiting(id), true, 'a message can go in');
  assert.deepStrictEqual(runs.schedules('sid').map(j => [j.id, j.human, j.runId]), [['j1', 'Every 5 minutes', id]]);
  assert.ok(hooked.includes('sid'));
  assert.strictEqual(runs.cancelSchedule(id, 'nope'), false);
  assert.strictEqual(runs.cancelSchedule(id, 'j1'), true, 'the agent is asked to delete it');
  await done;
  assert.deepStrictEqual(runs.schedules('sid'), []);
  assert.deepStrictEqual(seen.filter(e => e.type === 'schedule').map(e => [e.op, e.id, e.count]), [['add', 'j1', 1], ['remove', 'j1', 0]]);
  assert.strictEqual(seen[seen.length - 1].type, 'end');
  fs.rmSync(dataDir, { recursive: true, force: true });
});
