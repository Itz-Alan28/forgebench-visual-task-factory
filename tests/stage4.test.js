const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { synthesizeUniversalChallenge } = require('../server/synthesizer');
const { runTrustedFiles, runTrustedPythonFiles } = require('../server/runner');
const { createUnifiedDiff } = require('../server/diff');
const { createZipArchive } = require('../server/zip-export');
const { parseZip } = require('../server/zip-import');
function project(language = 'javascript') {
  const files = language === 'python'
    ? [{ path: 'main.py', content: 'def main():\n    return "ready"\n' }]
    : [
      { path: 'package.json', content: '{"type":"module"}' },
      { path: 'src/main.ts', content: 'export function start(): string { return "ready"; }\n' },
      { path: 'src/helper.ts', content: 'export const normalize = (value: string) => value.trim();\n' }
    ];
  return { id: `pr_test_${language}`, name: 'Universal test repository', language, fingerprint: `${language}-fingerprint`, files }; } test('universal synthesizer creates a deterministic JS/TS additive task that fails baseline and passes reference', async () => {
  const source = project('javascript');
  const first = synthesizeUniversalChallenge(source, 'stage4-seed');
  const second = synthesizeUniversalChallenge(source, 'stage4-seed');
  assert.equal(first.id, second.id);
  assert.equal(first.deterministicKey, second.deterministicKey);
  assert.equal(first.synthesis.mode, 'static-intelligence');
  const baseline = await runTrustedFiles(source.files, first.testSource);
  const merged = [...source.files, ...first.referenceFiles];
  const reference = await runTrustedFiles(merged, first.testSource);
  assert.equal(baseline.passed, false);
  assert.equal(reference.passed, true);
  assert.equal(reference.testsRun, 4);
});
test('universal synthesizer creates a Python task that fails baseline and passes reference', async () => {
  const source = project('python');
  const challenge = synthesizeUniversalChallenge(source, 'python-stage4-seed');
  const baseline = await runTrustedPythonFiles(source.files, challenge.testSource);
  const reference = await runTrustedPythonFiles([...source.files, ...challenge.referenceFiles], challenge.testSource);
  assert.equal(baseline.passed, false);
  assert.equal(reference.passed, true);
  assert.equal(reference.testsRun, 3);
});
test('benchmark ZIP exporter creates a readable archive with both dataset and manifest', () => {
  const archive = createZipArchive([{ path: 'dataset.jsonl', content: '{\"id\":1}\n' }, { path: 'manifest.json', content: '{\"count\":1}' }], { date: new Date('2026-12-04T00:00:00Z') });
  const files = parseZip(archive);
  assert.deepEqual(files.map((file) => file.path).sort(), ['dataset.jsonl', 'manifest.json']);
  assert.equal(files.find((file) => file.path === 'manifest.json').content, '{\"count\":1}');
});
test('unified diff highlights changed lines and handles identical files', () => {
  const diff = createUnifiedDiff('alpha\nbeta\ngamma', 'alpha\nBETA\ngamma');
  assert.match(diff, /^--- original/m);
  assert.match(diff, /^-beta$/m);
  assert.match(diff, /^\+BETA$/m);
  assert.equal(createUnifiedDiff('same', 'same'), 'No textual differences.');
});
test('Stage 4 API synthesizes, verifies, persists model runs, and exposes diagnostics and export provenance', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'forgebench-stage4-api-'));
  const previous = process.env.FORGEBENCH_DATA_DIR;
  process.env.FORGEBENCH_DATA_DIR = dataDir;
  const { createServer } = require('../server/index');
  const app = createServer({ dockerAvailable: async () => false });
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => app.close(resolve));
    if (previous === undefined) delete process.env.FORGEBENCH_DATA_DIR;
    else process.env.FORGEBENCH_DATA_DIR = previous;
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${app.address().port}`;
  const request = async (route, options = {}) => {
    const response = await fetch(`${base}${route}`, { headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }, ...options });
    return { response, body: await response.json() };
  };
  const imported = await request('/api/projects/import', { method: 'POST', body: JSON.stringify({ name: 'Generic TS repository', files:  project('javascript').files }) });
  assert.equal(imported.response.status, 201);
  const generated = await request('/api/challenges/synthesize', { method: 'POST', body: JSON.stringify({ projectId: imported.body.id, seed:  'api-stage4' }) });
  assert.equal(generated.response.status, 201);
  assert.equal(generated.body.recipeId, 'universal-repository-synthesis');
  const verified = await request(`/api/challenges/${generated.body.id}/verify`, { method: 'POST', body: '{}' });
  assert.equal(verified.response.status, 200);
  assert.equal(verified.body.baselineFailsAsExpected, true);
  assert.equal(verified.body.referencePasses, true);
  const quality = await request(`/api/challenges/${generated.body.id}/quality-score`, { method: 'POST', body: '{}' });
  assert.equal(quality.response.status, 200);
  assert.equal(quality.body.rawEvidence.referencePasses, true);
  const compared = await request(`/api/challenges/${generated.body.id}/compare-models`, { method: 'POST', body: JSON.stringify({ mode: 'mock' }) });
  assert.equal(compared.response.status, 200);
  assert.ok(Array.isArray(compared.body.diffs));
  assert.ok(compared.body.diffs.length >= 1);
  const board = await request('/api/models/leaderboard');
  assert.equal(board.response.status, 200);
  assert.equal(board.body.runCount, 1);
  assert.equal(board.body.leaderboard.length, 2);
  const diagnostics = await request('/api/sandbox/status');
  assert.equal(diagnostics.response.status, 200);
  assert.equal(diagnostics.body.coreReady, true);
  assert.equal(diagnostics.body.runnerReady, false);
  assert.equal(typeof diagnostics.body.checks.node.version, 'string');
  const archiveResponse = await fetch(`${base}/api/benchmarks/export.zip`);
  assert.equal(archiveResponse.status, 200);
  assert.match(archiveResponse.headers.get('content-type'), /application\/zip/);
  const zipFiles = parseZip(Buffer.from(await archiveResponse.arrayBuffer()));
  assert.deepEqual(zipFiles.map((file) => file.path).sort(), ['dataset.jsonl', 'manifest.json']);
  const exported = await request('/api/benchmarks/export');
  assert.equal(exported.response.status, 200);
  assert.ok(exported.body.manifest.runner.dockerfile);
  assert.equal(exported.body.manifest.count, 1);
  const exportedRow = JSON.parse(exported.body.datasetJsonl.split('\n')[0]);
  assert.equal(exportedRow.repoFingerprint, imported.body.fingerprint);
});
