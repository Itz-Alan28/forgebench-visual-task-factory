const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { generateChallenge, getCompatibleRecipes } = require('../server/recipes');
const { runTrustedFiles } = require('../server/runner');
function sampleProject() {
  const root = path.join(__dirname, '..', 'sample-projects', 'mini-shop-cart');
  const files = [];
  function walk(folder, prefix = '') {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(path.join(folder, entry.name), path.join(prefix, entry.name));
      else files.push({ path: path.join(prefix, entry.name).split(path.sep).join('/'), content: fs.readFileSync(path.join(folder, entry.name),  'utf8') });
    }
  }
  walk(root);
  return { id: 'project_fixture', name: 'Mini Shop Cart', files, fingerprint: 'fixture-fingerprint' };
}
test('sample project exposes twelve compatible recipes', () => {
  assert.deepEqual(getCompatibleRecipes(sampleProject().files).map((recipe) => recipe.id), [
    'discount-codes', 'cart-input-validation', 'money-rounding', 'quantity-cap', 'tax-breakdown',
    'free-shipping-threshold', 'merge-duplicate-items', 'normalize-cart-item', 'inventory-availability', 'cart-line-total',
    'tiered-volume-pricing', 'promotion-stack-engine'
  ]);
});
test('same project, task settings and seed produce the same task identity and key', () => {
  const project = sampleProject();
  const first = generateChallenge({ project, kind: 'auto', difficulty: 'medium', seed: 'repeat-001' });
  const second = generateChallenge({ project, kind: 'auto', difficulty: 'medium', seed: 'repeat-001' });
  assert.equal(first.id, second.id);
  assert.equal(first.deterministicKey, second.deterministicKey);
  assert.equal(first.referenceCode, second.referenceCode);
  assert.deepEqual(first.requirements, second.requirements);
});
test('same codebase content produces the same identity across separate imports', () => {
  const project = sampleProject();
  const first = generateChallenge({ project, kind: 'feature', difficulty: 'medium', seed: 'stable' });
  const second = generateChallenge({ project: { ...project, id: 'new_import_id' }, kind: 'feature', difficulty: 'medium', seed: 'stable' });
  assert.equal(first.id, second.id);
  assert.equal(first.deterministicKey, second.deterministicKey);
});
test('different seeds can select different compatible tasks', () => {
  const project = sampleProject();
  const ids = new Set(Array.from({ length: 30 }, (_, index) =>
    generateChallenge({ project, kind: 'auto', difficulty: 'medium', seed: `seed-${index}` }).recipeId
  ));
  assert.ok(ids.size > 1);
  assert.ok([...ids].every((id) => getCompatibleRecipes(project.files).some((recipe) => recipe.id === id)));
});
test('category selection returns a matching task kind', () => {
  const project = sampleProject();
  assert.equal(generateChallenge({ project, kind: 'bugfix', seed: 'x' }).kind, 'bugfix');
  assert.equal(generateChallenge({ project, kind: 'feature', seed: 'x' }).kind, 'feature');
  assert.equal(generateChallenge({ project, kind: 'refactor', seed: 'x' }).kind, 'refactor');
});
test('unsupported codebases fail clearly instead of inventing a task', () => {
  assert.throws(() => generateChallenge({
    project: { id: 'other', name: 'Other', files: [{ path: 'main.py', content: 'print(1)' }], fingerprint: 'x' }
  }), { code: 'NO_COMPATIBLE_RECIPE' });
});
test('challenge includes tags and a complete reference patch', () => {
  const challenge = generateChallenge({ project: sampleProject(), kind: 'feature', seed: 'patch-export' });
  assert.ok(challenge.tags.includes('feature'));
  assert.match(challenge.patch, /^--- a\/src\/cart\.js\n\+\+\+ b\/src\/cart\.js\n/m);
  assert.match(challenge.patch, /\n\+module\.exports/);
});
test('selecting hard difficulty returns genuinely hard recipes', () => {
  const project = sampleProject();
  const hardRecipes = getCompatibleRecipes(project.files).filter((recipe) => recipe.difficulty === 'hard');
  assert.equal(hardRecipes.length, 2);
  for (const recipe of hardRecipes) {
    const challenge = generateChallenge({ project, recipeId: recipe.id, difficulty: 'hard', seed: 'hard-test' });
    assert.equal(challenge.difficulty, 'hard');
  }
  const hardChallenge = generateChallenge({ project, kind: 'auto', difficulty: 'hard', seed: 'hard-auto' });
  assert.equal(hardChallenge.difficulty, 'hard');
});
test('difficulty fallback reports the selected recipe difficulty accurately', () => {
  const project = sampleProject();
  const challenge = generateChallenge({ project, kind: 'refactor', difficulty: 'hard', seed: 'no-hard-refactor' });
  assert.notEqual(challenge.difficulty, 'hard');
  assert.ok(['easy', 'medium'].includes(challenge.difficulty));
});
test('resolves nested source paths and rewrites generated test imports', () => {
  const project = sampleProject();
  const nested = {
    ...project,
    files: project.files.map((file) => file.path === 'src/cart.js'
      ? { ...file, path: 'packages/app/src/cart.js' }
      : file)
  };
  const challenge = generateChallenge({ project: nested, recipeId: 'tax-breakdown', seed: 'nested-path' });
  assert.equal(challenge.referencePath, 'packages/app/src/cart.js');
  assert.match(challenge.patch, /^--- a\/packages\/app\/src\/cart\.js/m);
  assert.match(challenge.testSource, /require\('\.\.\/packages\/app\/src\/cart\.js'\)/);
});
test('nested source path works with the executable generated tests', async () => {
  const project = sampleProject();
  const nested = {
    ...project,
    files: project.files.map((file) => file.path === 'src/cart.js'
      ? { ...file, path: 'packages/app/src/cart.js' }
      : file)
  };
  const challenge = generateChallenge({ project: nested, recipeId: 'tax-breakdown', seed: 'nested-exec' });
  const reference = await runTrustedFiles([{ path: challenge.referencePath, content: challenge.referenceCode }], challenge.testSource);
  assert.equal(reference.passed, true, `${reference.stdout}\n${reference.stderr}`);
  const baseline = await runTrustedFiles(nested.files, challenge.testSource);
  assert.equal(baseline.passed, false);
});
