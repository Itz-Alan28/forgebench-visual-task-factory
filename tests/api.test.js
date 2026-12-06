const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { crc32 } = require('../server/zip-import');
function makeZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const content = Buffer.from(entry.content || '', 'utf8');
    const crc = crc32(content);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034B50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(content.length, 18);
    local.writeUInt32LE(content.length, 22);
    local.writeUInt16LE(name.length, 26);
    localParts.push(local, name, content);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014B50, 0);
    central.writeUInt16LE(0x0314, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(content.length, 20);
    central.writeUInt32LE(content.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(0x81A40000, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, name);
    offset += local.length + name.length + content.length;
  }
  const localData = Buffer.concat(localParts);
  const centralData = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054B50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralData.length, 12);
  end.writeUInt32LE(localData.length, 16);
  return Buffer.concat([localData, centralData, end]);
}
test('HTTP API integration covers health, sample, ZIP import, generation, verification, evaluation merge and proof export', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'forgebench-api-data-'));
  process.env.FORGEBENCH_DATA_DIR = dataDir;
  const store = require('../server/store');
  const { createServer } = require('../server/index');
  let evaluateFiles = null;
  const verifyTestSources = [];
  const app = createServer({
    runTrustedFiles: async (files, testSource) => {
      verifyTestSources.push({ runner: 'trusted', files, testSource });
      return ({
      passed: files.length === 1 || files.some((file) => file.path === "packages/app/src/cart.js"),
      exitCode: 0,
      stdout: '', stderr: '',
      testsRun: 4, passedCount: 4, failures: 0
    });
    },
    runUntrustedFiles: async (files, testSource) => {
      verifyTestSources.push({ runner: 'untrusted', files, testSource });
      evaluateFiles = files;
      // Candidate and Docker-runner behavior are stubbed here so HTTP routing
      // and the multi-file merge can be tested without executing arbitrary code.
      const candidateWasMerged = files.some((file) => file.content.startsWith('module.exports')) && files.some((file) =>  file.path.includes('src/cart.js'));
      return { passed: candidateWasMerged, exitCode: 0, stdout: '', stderr: '', testsRun: 4, passedCount: 4, failures: candidateWasMerged ? 0 : 1 };
    },
    dockerAvailable: async () => false
  });
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.address().port}`;
  t.after(async () => {
    await new Promise((resolve) => app.close(resolve));
    fs.rmSync(dataDir, { recursive: true, force: true });
    delete process.env.FORGEBENCH_DATA_DIR;
  });
  const request = async (route, options = {}) => {
    const response = await fetch(`${base}${route}`, {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options
    });
    return { response, body: await response.json() };
  };
  const homeResponse = await fetch(`${base}/`);
  assert.equal(homeResponse.status, 200);
  assert.match(await homeResponse.text(), /Repository Intelligence/);
  const browserScriptResponse = await fetch(`${base}/app.js`);
  assert.equal(browserScriptResponse.status, 200);
  assert.match(await browserScriptResponse.text(), /runRepositoryIntelligence/);
  const health = await request('/api/health');
  assert.equal(health.response.status, 200);
  assert.equal(health.body.version, '1.1.0');
  const samples = await request('/api/samples');
  assert.equal(samples.response.status, 200);
  assert.equal(samples.body[0].taskRecipes, 12);
  assert.equal(samples.body.length, 3);
  assert.equal(samples.body[1].slug, 'modular-commerce-demo');
  assert.equal(samples.body[2].slug, 'python-mini-cart');
  const recipes = await request('/api/recipes');
  assert.equal(recipes.response.status, 200);
  assert.equal(recipes.body.length, 12);
  const sample = await request('/api/projects/sample', { method: 'POST', body: JSON.stringify({ slug: 'mini-shop-cart' }) });
  assert.equal(sample.response.status, 201);
  assert.equal(sample.body.analysis.supportedRecipeIds.length, 12);
  const sampleProject = sample.body;
  const smallIntelligence = await request(`/api/projects/${sampleProject.id}/intelligence`);
  assert.equal(smallIntelligence.response.status, 200);
  assert.equal(smallIntelligence.body.summary.sourceFiles, 1);
  assert.match(smallIntelligence.body.markdown, /Repository Intelligence Report/);
  const modularSample = await request('/api/projects/sample', { method: 'POST', body: JSON.stringify({ slug: 'modular-commerce-demo' }) });
  assert.equal(modularSample.response.status, 201);
  const intelligence = await request(`/api/projects/${modularSample.body.id}/intelligence`);
  assert.equal(intelligence.response.status, 200);
  assert.equal(intelligence.body.summary.sourceFiles, 6);
  assert.equal(intelligence.body.summary.resolvedLocalImports, 7);
  assert.equal(intelligence.body.dependencyCycles.length, 0);
  assert.ok(intelligence.body.hotspots.some((item) => item.path === 'src/money.js' && item.fanIn === 3));
  const missingIntelligence = await request('/api/projects/pr_missing/intelligence');
  assert.equal(missingIntelligence.response.status, 404);
  const nestedZip = makeZip([
    { name: 'imported-repo/packages/app/src/cart.js', content: 'function calculateSubtotal(items) { return items.reduce((s, x) => s + x.price * x.quantity, 0); } module.exports = { calculateSubtotal };' },
    { name: 'imported-repo/README.md', content: '# Imported nested cart\n' },
    { name: 'imported-repo/package.json', content: '{"name":"nested-cart","version":"1.0.0"}' }
  ]);
  const imported = await request('/api/projects/import-zip', {
    method: 'POST',
    body: JSON.stringify({ name: 'Nested ZIP sample', archiveBase64: nestedZip.toString('base64') })
  });
  assert.equal(imported.response.status, 201);
  assert.equal(imported.body.analysis.supportedRecipeIds.length, 12);
  assert.equal(imported.body.importFormat, 'zip');
  const generated = await request('/api/challenges/generate', {
    method: 'POST',
    body: JSON.stringify({ projectId: imported.body.id, kind: 'auto', difficulty: 'hard', seed: 'api-hard-check' })
  });
  assert.equal(generated.response.status, 201);
  assert.equal(generated.body.difficulty, 'hard');
  assert.equal(generated.body.referencePath, 'packages/app/src/cart.js');
  const verified = await request(`/api/challenges/${generated.body.id}/verify`, { method: 'POST', body: '{}' });
  assert.equal(verified.response.status, 200);
  assert.equal(verified.body.baselineFailsAsExpected, true);
  assert.equal(verified.body.referencePasses, true);
  assert.equal(verified.body.overall, true);
  const savedNestedChallenge = store.getChallenge(generated.body.id);
  assert.ok(verifyTestSources.some((call) => call.runner === 'untrusted' && call.testSource === savedNestedChallenge.testSource));
  assert.ok(verifyTestSources.some((call) => call.runner === 'trusted' && call.testSource === savedNestedChallenge.testSource));
  assert.ok(verifyTestSources.every((call) => call.testSource.includes('../packages/app/src/cart')));
  const evaluated = await request(`/api/challenges/${generated.body.id}/evaluate`, {
    method: 'POST',
    body: JSON.stringify({ files: [{ path: generated.body.referencePath, content: 'module.exports = { calculateSubtotal: () => 1 };' }] })
  });
  assert.equal(evaluated.response.status, 200);
  assert.equal(evaluated.body.passed, true);
  assert.ok(evaluateFiles.some((file) => file.path === 'README.md'));
  assert.ok(evaluateFiles.some((file) => file.path === 'package.json'));
  assert.ok(evaluateFiles.some((file) => file.path === generated.body.referencePath && file.content.startsWith('module.exports')));
  const proof = await request('/api/challenges/benchmark-proof', {
    method: 'POST',
    body: JSON.stringify({ projectId: sampleProject.id, seed: 'integration-proof' })
  });
  assert.equal(proof.response.status, 200);
  assert.equal(proof.body.compatibleRecipeCount, 12);
  assert.equal(proof.body.distinctRecipes, 12);
  assert.equal(proof.body.repeatability, true);
  assert.equal(proof.body.baselineProofApplicable, true);
  assert.equal(proof.body.baselineFailsAsExpected, true);
  assert.equal(proof.body.referencesPass, true);
  assert.equal(proof.body.overall, true);
  assert.match(proof.body.markdown, /Repeatability & Variety Proof/);
  // Exercise the proof endpoint with the real trusted runner as a full HTTP test,
  // not only with the injected runner used by the other route assertions.
  const realProofApp = createServer();
  await new Promise((resolve) => realProofApp.listen(0, '127.0.0.1', resolve));
  t.after(async () => new Promise((resolve) => realProofApp.close(resolve)));
  const realProofResponse = await fetch(`http://127.0.0.1:${realProofApp.address().port}/api/challenges/benchmark-proof`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ projectId: sampleProject.id, seed: 'actual-runner-proof' })
  });
  const realProof = await realProofResponse.json();
  assert.equal(realProofResponse.status, 200);
  assert.equal(realProof.overall, true);
  assert.equal(realProof.checks.length, 12);
  assert.ok(realProof.checks.every((check) => check.repeatable && check.referencePasses));
  const saved = store.readStore();
  saved.challenges.unshift({
    id: 'ch_legacy_missing_recipe', projectId: imported.body.id,
    recipeId: 'recipe-deleted-from-new-version', referencePath: 'packages/app/src/cart.js', referenceCode: '', testSource: ''
  });
  store.writeStore(saved);
  const missingRecipe = await request('/api/challenges/ch_legacy_missing_recipe/verify', { method: 'POST', body: '{}' });
  assert.equal(missingRecipe.response.status, 404);
  assert.equal(missingRecipe.body.code, 'RECIPE_NOT_FOUND');
});
