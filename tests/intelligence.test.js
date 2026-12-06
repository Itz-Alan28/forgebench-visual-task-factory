const test = require('node:test');
const assert = require('node:assert/strict');
const { analyzeRepository, intelligenceMarkdown, extractImports, resolveLocalImport, findCycles } = require('../server/intelligence'); test('extracts literal CommonJS, ESM and dynamic import specifiers', () => {
  const imports = extractImports(`const a = require('./a');\nimport b from './b.js';\nexport { c } from './c';\nimport('./lazy.js');`);
  assert.deepEqual(imports.sort(), ['./a', './b.js', './c', './lazy.js'].sort());
});
test('resolves nested relative module paths against known project files', () => {
  const known = new Set(['packages/app/src/cart.js', 'packages/app/src/lib/math.js']);
  assert.equal(resolveLocalImport('packages/app/src/cart.js', './lib/math', known), 'packages/app/src/lib/math.js');
  assert.equal(resolveLocalImport('packages/app/src/cart.js', '../../../../outside', known), null);
});
test('detects dependency cycles with strongly connected components', () => {
  const graph = new Map([['a.js', ['b.js']], ['b.js', ['a.js', 'c.js']], ['c.js', []]]);
  assert.deepEqual(findCycles(graph), [['a.js', 'b.js']]);
});
test('builds an explainable repository intelligence report without executing source', () => {
  const files = [
    { path: 'src/index.js', content: `const cart = require('./cart');\nmodule.exports = cart;` },
    { path: 'src/cart.js', content: `const helper = require('./helper');\n// TODO: review\nfunction calculate(items) { if (!items) return 0;  return helper(items); }\nmodule.exports = { calculate };` },
    { path: 'src/helper.js', content: `const cart = require('./cart');\nfunction helper(items) { return items.length; }\nmodule.exports =  helper;\neval('1 + 1');` },
    { path: 'package.json', content: `{"name":"test-project","main":"src/index.js"}` }
  ];
  const report = analyzeRepository(files);
  assert.equal(report.summary.sourceFiles, 3);
  assert.equal(report.summary.resolvedLocalImports, 3);
  assert.equal(report.summary.dependencyCycles, 1);
  assert.ok(report.riskSignals.some((signal) => signal.id === 'dynamic-evaluation'));
  assert.ok(report.recommendations.some((item) => item.title.includes('circular')));
  assert.ok(report.entrypoints.includes('src/index.js'));
  assert.ok(report.nodes.some((node) => node.path === 'src/cart.js' && node.todoCount === 1));
  const markdown = intelligenceMarkdown({ name: 'Test Project', id: 'p1' }, report);
  assert.match(markdown, /Repository Intelligence Report/);
  assert.match(markdown, /Static health index/);
});
test('handles empty and unsupported repositories gracefully', () => {
  const report = analyzeRepository([{ path: 'README.md', content: '# Only docs' }]);
  assert.equal(report.summary.sourceFiles, 0);
  assert.equal(report.summary.healthIndex, null);
  assert.equal(report.summary.healthLabel, 'Insufficient source data');
  assert.equal(report.nodes.length, 0);
});
test('Markdown health index uses N/A when the repository has no JavaScript or TypeScript source', () => {
  const project = { name: 'Docs only' };
  const report = analyzeRepository([{ path: 'README.md', content: '# Notes only' }, { path: 'docs/guide.md', content: 'Text' }]);
  const markdown = intelligenceMarkdown(project, report);
  assert.equal(report.summary.healthIndex, null);
  assert.match(markdown, /Static health index: N\/A — Insufficient source data/);
  assert.doesNotMatch(markdown, /null\/100/);
});
test('root package.json takes precedence over nested package manifests', () => {
  const report = analyzeRepository([
    { path: 'packages/inner/package.json', content: '{"name":"nested-package"}' },
    { path: 'package.json', content: '{"name":"root-package"}' },
    { path: 'src/index.js', content: 'module.exports = 1;' }
  ]);
  assert.equal(report.packageManifest?.name, 'root-package');
});
test('comments do not create imports, function counts or code risk flags', () => {
  const { extractImports } = require('../server/intelligence');
  const source = `// eval( dangerous(); require('./fake'); function hidden() {}\n/* innerHTML = '<b>';\nconst bad = eval('x');\n*/\nfunction  visible() { return 1; }`;
  assert.deepEqual(extractImports(source), []);
  const report = analyzeRepository([{ path: 'src/index.js', content: source }]);
  assert.equal(report.nodes[0].functionCount, 1);
  assert.equal(report.riskSignals.length, 0);
});
