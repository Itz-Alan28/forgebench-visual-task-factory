const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'forgebench-advanced-api-'));
process.env.FORGEBENCH_DATA_DIR = dataDir;
test.after(() => { delete process.env.FORGEBENCH_DATA_DIR; fs.rmSync(dataDir, { recursive: true, force: true }); });
const store = require('../server/store');
const { createServer } = require('../server/index');
test('advanced API exposes multi-file, mutation, quality, model and Python workflows', async (t) => {
  const app = createServer({ dockerAvailable: async () => false });
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.address().port}`;
  t.after(async () => {
    await new Promise((resolve) => app.close(resolve));
  });
  const request = async (route, options = {}) => {
    const response = await fetch(`${base}${route}`, {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options
    });
    const body = await response.json();
    return { response, body };
  };
  const modular = await request('/api/projects/sample', { method: 'POST', body: JSON.stringify({ slug: 'modular-commerce-demo' }) });
  assert.equal(modular.response.status, 201);
  const multi = await request('/api/challenges/generate-multifile', {
    method: 'POST', body: JSON.stringify({ projectId: modular.body.id, seed: 'advanced-api-multi' })
  });
  assert.equal(multi.response.status, 201);
  assert.equal(multi.body.referencePaths.length, 2);
  const verified = await request(`/api/challenges/${multi.body.id}/verify`, { method: 'POST', body: '{}' });
  assert.equal(verified.response.status, 200);
  assert.equal(verified.body.baselineFailsAsExpected, true);
  assert.equal(verified.body.referencePasses, true);
  const mutation = await request(`/api/challenges/${multi.body.id}/mutation-score`, { method: 'POST', body: '{}' });
  assert.equal(mutation.response.status, 200);
  assert.ok(mutation.body.totalMutants > 0);
  assert.ok(mutation.body.mutationScore >= 0 && mutation.body.mutationScore <= 100);
  const quality = await request(`/api/challenges/${multi.body.id}/quality-score`, { method: 'POST', body: '{}' });
  assert.equal(quality.response.status, 200);
  assert.equal(quality.body.maximum, 100);
  assert.equal(quality.body.rawEvidence.baselineFailsAsExpected, true);
  assert.equal(quality.body.rawEvidence.referencePasses, true);
  assert.equal(quality.body.components.length, 5);
  const models = await request(`/api/challenges/${multi.body.id}/compare-models`, {
    method: 'POST', body: JSON.stringify({ mode: 'mock' })
  });
  assert.equal(models.response.status, 200);
  assert.equal(models.body.modelsRequested, 2);
  assert.equal(models.body.modelsExecuted, 0);
  assert.equal(models.body.passRate, null);
  const pythonProject = await request('/api/projects/sample', { method: 'POST', body: JSON.stringify({ slug: 'python-mini-cart' }) });
  assert.equal(pythonProject.response.status, 201);
  assert.equal(pythonProject.body.language, 'python');
  const pythonChallenge = await request('/api/challenges/generate', {
    method: 'POST', body: JSON.stringify({ projectId: pythonProject.body.id, seed: 'advanced-api-python' })
  });
  assert.equal(pythonChallenge.response.status, 201);
  assert.equal(pythonChallenge.body.language, 'python');
  const pythonVerify = await request(`/api/challenges/${pythonChallenge.body.id}/verify`, { method: 'POST', body: '{}' });
  assert.equal(pythonVerify.response.status, 200);
  assert.equal(pythonVerify.body.baselineFailsAsExpected, true);
  assert.equal(pythonVerify.body.referencePasses, true);
  assert.ok(fs.existsSync(path.join(dataDir, 'forgebench.sqlite')));
  assert.equal(store.getChallenge(pythonChallenge.body.id).language, 'python');
});
test('GitHub importer API accepts injected importer and stores imported repository files', async (t) => {
  const app = createServer({
    importGitHubRepository: async (url) => ({
      repository: { owner: 'example', repository: 'sample', url },
      files: [{ path: 'src/cart.js', content: 'function calculateSubtotal(items) { return items.reduce((s, x) => s + x.price * x.quantity, 0); } module.exports = { calculateSubtotal };' }]
    })
  });
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  t.after(async () => new Promise((resolve) => app.close(resolve)));
  const response = await fetch(`http://127.0.0.1:${app.address().port}/api/projects/import-git`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ repositoryUrl: 'https://github.com/example/sample' })
  });
  const body = await response.json();
  assert.equal(response.status, 201);
  assert.equal(body.importedFileCount, 1);
  assert.equal(body.repository, 'https://github.com/example/sample');
});
test('API key protection excludes health but protects API data routes', async (t) => {
  const app = createServer({ apiKey: 'test-forgebench-key' });
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  t.after(async () => new Promise((resolve) => app.close(resolve)));
  const base = `http://127.0.0.1:${app.address().port}`;
  const health = await fetch(`${base}/api/health`);
  assert.equal(health.status, 200);
  const denied = await fetch(`${base}/api/projects`);
  assert.equal(denied.status, 401);
  const allowed = await fetch(`${base}/api/projects`, { headers: { Authorization: 'Bearer test-forgebench-key' } });
  assert.equal(allowed.status, 200);
});
test('expensive API actions are rate limited to eight requests per minute per client', async (t) => {
  const app = createServer({ trustProxy: true });
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  t.after(async () => new Promise((resolve) => app.close(resolve)));
  const base = `http://127.0.0.1:${app.address().port}`;
  const results = [];
  for (let index = 0; index < 9; index += 1) {
    const response = await fetch(`${base}/api/challenges/ch_missing/mutation-score`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '192.0.2.99' },
      body: '{}'
    });
    results.push(response.status);
  }
  assert.deepEqual(results.slice(0, 8), Array(8).fill(404));
  assert.equal(results[8], 429);
});
