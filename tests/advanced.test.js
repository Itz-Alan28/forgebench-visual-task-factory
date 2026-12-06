const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { generateMultiFileChallenge } = require('../server/multifile');
const { generatePythonChallenge } = require('../server/python-adapter');
const { scoreMutations, createMutants } = require('../server/mutator');
const { runTrustedFiles, runTrustedPythonFiles } = require('../server/runner');
const { normalizeGitHubUrl, importGitHubRepository } = require('../server/git-import');
const { compareModels } = require('../server/model-benchmark');
const isolatedDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'forgebench-advanced-data-'));
process.env.FORGEBENCH_DATA_DIR = isolatedDataDir;
test.after(() => { delete process.env.FORGEBENCH_DATA_DIR; fs.rmSync(isolatedDataDir, { recursive: true, force: true }); }); test('multi-file commerce task fails on baseline and passes with reference across cart and inventory', async () => {
  const store = require('../server/store');
  const project = store.createSampleProject('modular-commerce-demo');
  const challenge = generateMultiFileChallenge(project, 'multi-test-seed');
  const baseline = await runTrustedFiles(project.files, challenge.testSource);
  const merged = new Map(project.files.map((file) => [file.path, file.content]));
  for (const file of challenge.referenceFiles) merged.set(file.path, file.content);
  const reference = await runTrustedFiles([...merged].map(([filePath, content]) => ({ path: filePath, content })), challenge.testSource);
  assert.equal(baseline.passed, false);
  assert.equal(reference.passed, true);
  assert.equal(challenge.referenceFiles.length, 2);
  assert.deepEqual(challenge.referencePaths, ['src/money.js', 'src/cart.js']);
});
test('Python adapter fails on baseline and passes with trusted unittest reference', async () => {
  const store = require('../server/store');
  const project = store.createSampleProject('python-mini-cart');
  const challenge = generatePythonChallenge(project, 'python-test-seed');
  const baseline = await runTrustedPythonFiles(project.files, challenge.testSource);
  const reference = await runTrustedPythonFiles(challenge.referenceFiles, challenge.testSource);
  assert.equal(baseline.passed, false);
  assert.equal(reference.passed, true);
  assert.equal(reference.testsRun, 5);
});
test('JavaScript and Python mutation operators are generated and killed by matching tests', async () => {
  const store = require('../server/store');
  const multiProject = store.createSampleProject('modular-commerce-demo');
  const multi = generateMultiFileChallenge(multiProject, 'mutation-js');
  const multiWorkspace = new Map(multiProject.files.map((file) => [file.path, file.content]));
  for (const file of multi.referenceFiles) multiWorkspace.set(file.path, file.content);
  const jsMutation = await scoreMutations({
    files: [...multiWorkspace].map(([filePath, content]) => ({ path: filePath, content })),
    targetPath: multi.referencePath, referenceCode: multi.referenceCode, testSource: multi.testSource
  });
  assert.ok(jsMutation.totalMutants > 0);
  assert.ok(jsMutation.mutationScore >= 0 && jsMutation.mutationScore <= 100);
  const pythonProject = store.createSampleProject('python-mini-cart');
  const python = generatePythonChallenge(pythonProject, 'mutation-py');
  const pyMutation = await scoreMutations({
    files: python.referenceFiles, targetPath: python.referencePath,
    referenceCode: python.referenceCode, testSource: python.testSource, language: 'python'
  });
  assert.equal(pyMutation.totalMutants, 6);
  assert.equal(pyMutation.mutationScore, 100);
});
test('GitHub importer accepts only public HTTPS GitHub owner/repository URLs', () => {
  assert.deepEqual(normalizeGitHubUrl('https://github.com/openai/example'), {
    owner: 'openai', repository: 'example', url: 'https://github.com/openai/example.git'
  });
  assert.throws(() => normalizeGitHubUrl('https://evil.example/openai/example'));
  assert.throws(() => normalizeGitHubUrl('https://github.com/openai/example?cmd=hello'));
  assert.throws(() => normalizeGitHubUrl('https://user:pass@github.com/openai/example'));
});
test('GitHub importer reads only bounded supported text files from a cloned worktree', async () => {
  const result = await importGitHubRepository('https://github.com/example/demo', {
    clone: async (_url, destination) => {
      fs.mkdirSync(path.join(destination, 'src'), { recursive: true });
      fs.writeFileSync(path.join(destination, 'src', 'index.js'), 'module.exports = 1;');
      fs.mkdirSync(path.join(destination, '.git'));
      fs.writeFileSync(path.join(destination, '.git', 'config'), 'ignored');
      fs.writeFileSync(path.join(destination, 'image.png'), Buffer.from([0, 1, 2]));
    }
  });
  assert.equal(result.importedFileCount, 1);
  assert.equal(result.files[0].path, 'src/index.js');
});
test('offline model comparison is labelled as mock and never claims execution without Docker', async () => {
  const store = require('../server/store');
  const project = store.createSampleProject('modular-commerce-demo');
  const challenge = generateMultiFileChallenge(project, 'model-mock-seed');
  const result = await compareModels({ challenge, project, mode: 'mock', services: { dockerAvailable: async () => false } });
  assert.equal(result.mode, 'mock');
  assert.equal(result.modelsRequested, 2);
  assert.equal(result.modelsExecuted, 0);
  assert.equal(result.passRate, null);
  assert.ok(result.results.every((item) => item.passed === null && item.execution === 'not-run'));
  assert.match(result.warning, /not a real AI benchmark/);
});
test('live model comparison refuses a single-provider setup because it is not a comparison', async () => {
  const previousGemini = process.env.GEMINI_API_KEY;
  const previousOpenAi = process.env.OPENAI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-gemini-key';
  delete process.env.OPENAI_API_KEY;
  try {
    const store = require('../server/store');
    const project = store.createSampleProject('modular-commerce-demo');
    const challenge = generateMultiFileChallenge(project, 'one-provider-check');
    await assert.rejects(
      compareModels({ challenge, project, mode: 'live', services: { dockerAvailable: async () => false } }),
      (error) => error.code === 'INSUFFICIENT_MODELS_CONFIGURED'
    );
  } finally {
    if (previousGemini === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousGemini;
    if (previousOpenAi === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previousOpenAi;
  }
});
