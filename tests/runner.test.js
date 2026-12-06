const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { safeRelativePath, writeFiles, runTrustedFiles, setTreePermissions } = require('../server/runner');
const { recipes } = require('../server/recipes');
function sampleFiles() {
  return [{ path: 'src/cart.js', content: `function calculateSubtotal(items) { return items.reduce((sum, item) => sum + item.price *  item.quantity, 0); }\nmodule.exports = { calculateSubtotal };` }];}test('rejects traversal and hidden secret paths', () => {
  assert.equal(safeRelativePath('../outside.js'), null);
  assert.equal(safeRelativePath('/etc/passwd'), null);
  assert.equal(safeRelativePath('C:/Windows/system.ini'), null);
  assert.equal(safeRelativePath('.env'), null);
  assert.equal(safeRelativePath('node_modules/pkg/index.js'), null);
  assert.equal(safeRelativePath('src/cart.js'), path.join('src', 'cart.js'));
});
test('writes safe nested paths only inside the workspace', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forgebench-path-test-'));
  try {
    writeFiles(root, [{ path: 'src/cart.js', content: 'module.exports = {};' }]);
    assert.equal(fs.readFileSync(path.join(root, 'src', 'cart.js'), 'utf8'), 'module.exports = {};');
    assert.throws(() => writeFiles(root, [{ path: '../escape.js', content: 'bad' }]));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
test('recipe registry contains twelve independently tested task recipes, including two hard recipes', () => {
  assert.equal(recipes.length, 12);
  assert.equal(new Set(recipes.map((recipe) => recipe.id)).size, 12);
  assert.equal(recipes.filter((recipe) => recipe.difficulty === 'hard').length, 2);
});
test('all twelve trusted reference implementations pass their generated test suites', async () => {
  for (const recipe of recipes) {
    const result = await runTrustedFiles([{ path: recipe.referencePath, content: recipe.referenceCode }], recipe.testSource);
    assert.equal(result.passed, true, `${recipe.id} reference failed:\n${result.stdout}\n${result.stderr}`);
  }
});
test('all twelve original sample baselines fail their matching task suites', async () => {
  for (const recipe of recipes) {
    const result = await runTrustedFiles(sampleFiles(), recipe.testSource);
    assert.equal(result.passed, false, `${recipe.id} baseline unexpectedly passed`);
  }
});
test('workspace permission helper applies readable sandbox modes', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forgebench-mode-test-'));
  try {
    writeFiles(root, [{ path: 'src/cart.js', content: 'module.exports = {};' }]);
    setTreePermissions(root, 0o555, 0o444);
    assert.equal(fs.statSync(root).mode & 0o777, 0o555);
    assert.equal(fs.statSync(path.join(root, 'src')).mode & 0o777, 0o555);
    assert.equal(fs.statSync(path.join(root, 'src', 'cart.js')).mode & 0o777, 0o444);
    setTreePermissions(root, 0o755, 0o644);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
test('Docker runner image leaves the command to the host runner', () => {
  const dockerfile = fs.readFileSync(path.join(__dirname, '..', 'docker', 'Runner.Dockerfile'), 'utf8');
  assert.match(dockerfile, /FROM node:22-bookworm-slim/);
  assert.match(dockerfile, /apt-get install .*python3/);
  assert.match(dockerfile, /WORKDIR \/workspace/);
  assert.doesNotMatch(dockerfile, /ENTRYPOINT/);
});
test('does not accept process.exit(0) when no assertions actually ran', async () => {
  const maliciousFiles = [{ path: 'src/cart.js', content: 'process.exit(0); module.exports = { calculateSubtotal: () => 0 };' }];
  const suite = "const test = require('node:test'); test('must execute', () => { require('../src/cart'); });";
  const result = await runTrustedFiles(maliciousFiles, suite);
  assert.equal(result.exitCode, 0);
  assert.equal(result.testsRun, 1);
  assert.equal(result.passed, false);
});
