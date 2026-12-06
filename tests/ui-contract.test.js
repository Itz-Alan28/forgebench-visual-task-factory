const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'public', 'styles.css'), 'utf8');
const html = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(root, 'public', 'app.js'), 'utf8');
test('challenge search uses the light theme surface and readable ink', () => {
  assert.match(css, /\.history-search\s*\{[^}]*background:\s*var\(--surface\)/s);
  assert.match(css, /\.history-search\s*\{[^}]*color:\s*var\(--ink\)/s);
  assert.match(css, /\.history-search\s*\{[^}]*border:\s*1px solid var\(--line\)/s);
  assert.match(css, /\.history-search:focus\s*\{[^}]*border-color:\s*var\(--brand\)/s);
});
test('ZIP upload control is centered in its card', () => {
  assert.match(css, /\.zip-upload\s*\{[^}]*align-items:\s*center/s);
});
test('repeatability proof control is wired to its API and downloads JSON and Markdown', () => {
  assert.match(html, /id="benchmarkProofButton"/);
  assert.match(js, /\/api\/challenges\/benchmark-proof/);
  assert.match(js, /forgebench-proof-\$\{safeName\}\.json/);
  assert.match(js, /forgebench-proof-\$\{safeName\}\.md/);
});
test('Stage 3 repository intelligence view is connected to its API and exports', () => {
  assert.match(html, /data-view="intelligence"/);
  assert.match(html, /id="view-intelligence"/);
  assert.match(html, /id="loadModularSampleButton"/);
  assert.match(js, /\/api\/projects\/\$\{encodeURIComponent\(projectId\)\}\/intelligence/);
  assert.match(js, /downloadIntelligenceJson/);
  assert.match(js, /downloadIntelligenceMarkdown/);
});
test('Stage 2.2 proof renders an inline baseline/repeatability evidence card', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  assert.ok(html.includes('class="seed-icon">⟲</span>'));
  assert.match(html, /id="benchmarkProofSummary"/);
  assert.match(app, /baselineFailsAsExpected/);
  assert.match(app, /JSON and Markdown evidence files were downloaded/);
});
test('Advanced challenge controls connect mutation, scorecard, model and multi-file APIs', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  for (const text of ['generateMultiFileButton', 'loadPythonSampleButton', 'importGithubButton']) assert.ok(html.includes(text));
  for (const route of ['/mutation-score', '/quality-score', '/compare-models', '/generate-multifile']) assert.ok(app.includes(route)); }); test('Stage 4 Lab wires diagnostics, leaderboard, synthesis and one-click benchmark ZIP export', () => {
  assert.match(html, /data-view=\"stage4\"/);
  assert.match(html, /id=\"view-stage4\"/);
  assert.match(html, /id=\"diagnosticsPanel\"/);
  assert.match(html, /id=\"modelLeaderboard\"/);
  assert.match(html, /id=\"synthesizeButton\"/);
  assert.match(js, /\/api\/challenges\/synthesize/);
  assert.match(js, /\/api\/sandbox\/status/);
  assert.match(js, /\/api\/models\/leaderboard/);
  assert.match(js, /\/api\/benchmarks\/export\.zip/);
});
test('Stage 4.1 Innodata Hackathon Hub exposes the compulsory repository workflow', () => {
  assert.match(html, /data-view="hackathon"/);
  assert.match(html, /id="view-hackathon"/);
  for (const id of ['hackathonRepositorySelect', 'hackathonImportButton', 'hackathonBaseline', 'hackathonTaskTitle', 'hackathonTaskSeed',  'hackathonExportButton', 'hackathonExportFeedback']) assert.ok(html.includes(`id="${id}"`));
  assert.match(js, /\/api\/hackathon\/repositories/);
  assert.match(js, /\/api\/hackathon\/repositories\/import/);
  assert.match(js, /\/api\/hackathon\/tasks\/export/);
  assert.match(html, /HARBOR 0\.25\.x/);
});
