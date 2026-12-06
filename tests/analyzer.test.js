const test = require('node:test');
const assert = require('node:assert/strict');
const { analyzeProject } = require('../server/analyzer');
test('analyzes the sample project and detects supported task signals', () => {
  const files = [
    { path: 'package.json', content: '{"name":"sample","scripts":{"test":"node --test"}}' },
    { path: 'src/cart.js', content: 'function calculateSubtotal(items) { return items.length; } module.exports = { calculateSubtotal };' },
    { path: 'tests/cart.test.js', content: 'test("works", () => {});' }
  ];
  const result = analyzeProject(files);
  assert.equal(result.fileCount, 3);
  assert.equal(result.languages[0].name, 'JavaScript');
  assert.equal(result.packageInfo.name, 'sample');
  assert.ok(result.signals.includes('cart-subtotal-function'));
  assert.ok(result.signals.includes('existing-tests'));
  assert.equal(result.supportedRecipeIds.length, 12);
  assert.equal(result.fingerprint.length, 64);
});
test('does not claim cart recipes for an unrelated codebase', () => {
  const result = analyzeProject([{ path: 'main.py', content: 'print("hello")' }]);
  assert.deepEqual(result.supportedRecipeIds, []);
});
test('reports malformed package manifests without crashing', () => {
  const result = analyzeProject([{ path: 'package.json', content: '{not-json' }]);
  assert.equal(result.packageInfo.error, 'package.json could not be parsed');
});
test('does not infer recipe compatibility from README or test mentions', () => {
  const files = [
    { path: 'README.md', content: 'Example declaration: function calculateSubtotal(items) { return 0; }' },
    { path: 'tests/example.test.js', content: "const note = 'calculateSubtotal';" },
    { path: 'src/index.js', content: 'export function main() { return 1; }' }
  ];
  const result = analyzeProject(files);
  assert.ok(result.signals.includes('cart-subtotal-function'));
  assert.deepEqual(result.supportedRecipeIds, []);
});
test('detects recipes only when the compatible cart source file is present', () => {
  const files = [
    { path: 'packages/shop/src/cart.js', content: 'function calculateSubtotal(items) { return items.length; }' },
    { path: 'README.md', content: 'unrelated project' }
  ];
  assert.equal(analyzeProject(files).supportedRecipeIds.length, 12);
});
