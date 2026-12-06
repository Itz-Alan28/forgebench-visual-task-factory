'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');

const {
  VISUAL_CATEGORIES,
  generateVisualTask,
  verifyVisualPrediction,
  runVisualBaselineVsOracle,
  exportVisualHarborTask
} = require('../server/visual-factory');

function listZipEntries(zipBuffer) {
  const entries = [];
  let offset = 0;
  while (offset + 30 <= zipBuffer.length) {
    const sig = zipBuffer.readUInt32LE(offset);
    if (sig !== 0x04034b50) break;
    const method = zipBuffer.readUInt16LE(offset + 8);
    const compSize = zipBuffer.readUInt32LE(offset + 18);
    const nameLen = zipBuffer.readUInt16LE(offset + 26);
    const extraLen = zipBuffer.readUInt16LE(offset + 28);
    const name = zipBuffer.slice(offset + 30, offset + 30 + nameLen).toString('utf8');
    const dataStart = offset + 30 + nameLen + extraLen;
    const rawPayload = zipBuffer.slice(dataStart, dataStart + compSize);
    const content = method === 8 ? zlib.inflateRawSync(rawPayload).toString('utf8') : rawPayload.toString('utf8');
    entries.push({ name, content });
    offset = dataStart + compSize;
  }
  return entries;
}

test('Stage 5 Visual Task Factory generates deterministic SVG tasks across all 4 categories', () => {
  assert.equal(VISUAL_CATEGORIES.length, 8);
  for (const cat of VISUAL_CATEGORIES) {
    const a = generateVisualTask({ category: cat.id, difficulty: 'medium', seed: 'stage5-seed', repositoryId: 'zod' });
    const b = generateVisualTask({ category: cat.id, difficulty: 'medium', seed: 'stage5-seed', repositoryId: 'zod' });
    assert.equal(a.id, b.id);
    assert.equal(a.svg, b.svg);
    assert.deepEqual(a.groundTruth, b.groundTruth);
    assert.ok(a.svg.includes('<svg '));
    assert.ok(a.svg.includes('</svg>'));
  }
});

test('Different seeds produce distinct anti-leakage visual tasks', () => {
  const t1 = generateVisualTask({ category: 'chart-reading', seed: 'seed-alpha' });
  const t2 = generateVisualTask({ category: 'chart-reading', seed: 'seed-beta' });
  assert.notEqual(t1.id, t2.id);
  assert.notEqual(t1.svg, t2.svg);
});

test('Visual verifier discriminates oracle ground truth from weak baseline and rejects hallucinations', () => {
  const task = generateVisualTask({ category: 'architecture-diagram', difficulty: 'hard', seed: 'oracle-test' });
  const disc = runVisualBaselineVsOracle({ task });
  assert.equal(disc.discriminatesBaselineFromOracle, true);
  assert.equal(disc.oracle.passed, true);
  assert.equal(disc.oracle.accuracyScore, 100);
  assert.equal(disc.baseline.passed, false);
  assert.ok(disc.baseline.hallucinatedKeys.includes('hallucinatedExtraField'));

  const stringJsonRes = verifyVisualPrediction({
    task,
    prediction: '```json\n' + JSON.stringify(task.groundTruth) + '\n```'
  });
  assert.equal(stringJsonRes.passed, true);
});

test('Stage 5 exports valid Harbor v0.25.x visual task ZIP with verify_visual.py and double-shebang-safe solve.sh', () => {
  const exported = exportVisualHarborTask({ category: 'ui-wireframe', difficulty: 'medium', seed: 'harbor-vis-1' });
  assert.ok(exported.filename.endsWith('.zip'));
  const entries = listZipEntries(exported.archive);
  const names = entries.map((e) => e.name);
  assert.ok(names.includes('submission-manifest.json'));
  assert.ok(names.some((n) => n.endsWith('/task.toml')));
  assert.ok(names.some((n) => n.endsWith('/environment/visual-fixtures/task-visual.svg')));
  assert.ok(names.some((n) => n.endsWith('/tests/verify_visual.py')));
  assert.ok(names.some((n) => n.endsWith('/solution/ground_truth.json')));
  const solve = entries.find((e) => e.name.endsWith('/solution/solve.sh'));
  assert.ok(solve);
  assert.equal((solve.content.match(/^#!/gm) || []).length, 1);
});
