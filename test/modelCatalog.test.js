'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { parseEntry, scanFile } = require('../src/server/providers/claude/modelCatalog');

const ENTRY = '{id:"claude-opus-5-5",family:"opus",display_name:"Opus 5.5",knowledge_cutoff:"June 2026",provider_ids:{first_party:"claude-opus-5-5"},context:{window:1e6,native_1m:!0,supports_1m_beta:!0},max_output_tokens:{default:128000,upper:128000},default_effort:"medium"}';
const OLD = '{id:"claude-sonnet-4-6",family:"sonnet",display_name:"Sonnet 4.6",knowledge_cutoff:"August 2025",context:{window:200000,maximum_window:1e6,supports_1m_suffix:!0},max_output_tokens:{default:32000}}';

test('parseEntry reads window, 1M support, output limit, cutoff and effort', () => {
  assert.deepStrictEqual(parseEntry(ENTRY), { window: 1000000, maxWindow: null, native1m: true, supports1m: true, maxOutput: 128000, cutoff: 'June 2026', defaultEffort: 'medium' });
  const o = parseEntry(OLD);
  assert.strictEqual(o.window, 200000); assert.strictEqual(o.maxWindow, 1000000); assert.strictEqual(o.native1m, false); assert.strictEqual(o.supports1m, true);
});

test('scanFile finds catalog entries inside a larger program file', async () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'prompter-cat-')), 'cli.js');
  fs.writeFileSync(f, 'x'.repeat(5000) + 'var M=[' + ENTRY + ',' + OLD + '];' + 'y'.repeat(5000));
  const m = await scanFile(f);
  assert.deepStrictEqual(Object.keys(m).sort(), ['claude-opus-5-5', 'claude-sonnet-4-6']);
  assert.strictEqual(m['claude-sonnet-4-6'].label, 'Sonnet 4.6');
});

test("the CLI's cached account catalog gives a new model its window and output limit", () => {
  const { fromAccountCatalog } = require('../src/server/providers/claude/modelCatalog');
  const json = { version: 2, catalog: { config: { models: [
    { id: 'claude-opus-5-6', name: 'Opus 5.6', runtime: { max_input_tokens: 1000000, max_output_tokens: 128000, default_effort: 'medium', family: 'opus' } },
    { id: 'claude-haiku-4-5-20251001', name: 'Haiku 4.5', runtime: { max_input_tokens: 200000, max_output_tokens: 64000 } },
    { id: 'not a model', runtime: { max_input_tokens: 1 } },
  ] } } };
  const m = fromAccountCatalog(json);
  assert.deepStrictEqual(Object.keys(m), ['claude-opus-5-6', 'claude-haiku-4-5-20251001']);
  assert.strictEqual(m['claude-opus-5-6'].window, 1000000);
  assert.strictEqual(m['claude-opus-5-6'].maxOutput, 128000);
  assert.strictEqual(m['claude-haiku-4-5-20251001'].native1m, false);
  assert.deepStrictEqual(fromAccountCatalog(null), {});
});
