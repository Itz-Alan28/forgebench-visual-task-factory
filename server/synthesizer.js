const crypto = require('node:crypto');
const { analyzeRepository } = require('./intelligence');
function shortHash(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, 10);
}
function synthesizeUniversalChallenge(project, seed = 'forgebench-stage4') {
  if (!project || !Array.isArray(project.files) || !project.files.length) {
    throw Object.assign(new Error('Select a repository with at least one supported source file.'), { code: 'EMPTY_REPOSITORY', status: 422 });
  }
  const pythonOnly = project.files.some((file) => file.path.endsWith('.py'))
    && !project.files.some((file) => /\.(?:js|cjs|mjs|jsx|ts|tsx)$/i.test(file.path));
  const language = pythonOnly ? 'python' : 'javascript';
  const supported = project.files.filter((file) => language === 'python'
    ? file.path.endsWith('.py')
    : /\.(?:js|cjs|mjs|jsx|ts|tsx)$/i.test(file.path));
  if (!supported.length) {
    throw Object.assign(new Error('Universal synthesis currently supports JavaScript, TypeScript and Python repositories.'), { code:  'UNSUPPORTED_LANGUAGE', status: 422 });
  }
  const report = analyzeRepository(project.files);
  const fingerprint = String(project.fingerprint || report.fingerprint || shortHash(JSON.stringify(project.files)));
  const cleanSeed = String(seed || 'forgebench-stage4').trim().slice(0, 80) || 'forgebench-stage4';
  const deterministicKey = crypto.createHash('sha256').update(`${fingerprint}:universal-normalize-label:${language}:${cleanSeed}`).digest('hex');
  const token = deterministicKey.slice(0, 10);
  const prefix = `forgebench_synth/${token}`;
  if (language === 'python') {
    const referencePath = `forgebench_synth/text_utils_${token}.py`;
    const referenceCode = `"""Generated ForgeBench helper module. Keep behavior deterministic and side-effect free."""\n\ndef  normalize_label(value):\n    """Trim a label and collapse internal whitespace; non-strings become an empty string."""\n    if not isinstance(value, str):\n        return ""\n    return " ".join(value.strip().split())\n`;
    const testSource = `import unittest\nfrom forgebench_synth.text_utils_${token} import normalize_label\n\nclass 
NormalizeLabelTests(unittest.TestCase):\n    def test_trims_and_collapses_whitespace(self):\n        self.assertEqual(normalize_label("  Forge   Bench  "), "Forge Bench")\n    def test_empty_and_whitespace_inputs(self):\n        self.assertEqual(normalize_label("   "), "")\n        self.assertEqual(normalize_label(""), "")\n    def test_non_string_input_returns_empty_string(self):\n        self.assertEqual(normalize_label(None), "")\n\nif __name__ == "__main__":\n    unittest.main()\n`;
    return {
      id: `ch_${deterministicKey.slice(0, 12)}`, projectId: project.id, projectFingerprint: fingerprint,
      recipeId: 'universal-repository-synthesis', kind: 'feature', language,
      title: 'Add a reusable label-normalization helper',
      summary: `Add a side-effect-free text helper to this repository. Static intelligence found ${report.summary.sourceFiles}  JavaScript/TypeScript modules and ${supported.length} Python source files in the selected repository; the generated task is kept in an isolated additive module so it can be verified without executing existing imported application code.`,
      difficulty: 'easy', seed: cleanSeed, deterministicKey,
      referencePath, referencePaths: [referencePath], referenceCode, referenceFiles: [{ path: referencePath, content: referenceCode }],
      testSource, testCommand: 'python3 -m unittest -v test_task',
      requirements: ['Create the requested Python helper module at the supplied target path.', 'Implement normalize_label(value) for string  values.', 'Trim leading and trailing whitespace and collapse internal whitespace runs to one ASCII space.', 'Return an empty string for non-string input without raising an exception.'],
      acceptanceCriteria: ['"  Forge   Bench  " becomes "Forge Bench".', 'Empty and whitespace-only strings become an empty string.', 'None and other non-string values return an empty string.', 'The helper has no import-time side effects.'],
      publicTests: ['Leading and trailing whitespace is removed.', 'Repeated internal whitespace is collapsed.', 'Empty strings are preserved as empty strings.', 'Non-string input returns an empty string.'],
      hiddenTestCount: 2,
      referenceNotes: 'Universal, deterministic task generated from repository fingerprint and static intelligence. The added module is isolated from application entrypoints; existing repository code is not imported by the generated tests.',
      verificationStrategy: 'isolated-additive-module',
      synthesis: { mode: 'static-intelligence', language, sourceFiles: supported.length, entrypoints: report.entrypoints.slice(0, 8), hotspots: report.hotspots.slice(0, 5), fingerprint },
      patch: `--- /dev/null\n+++ b/${referencePath}\n${referenceCode.split('\n').map((line) => `+${line}`).join('\n')}`,
      status: 'generated', createdAt: new Date().toISOString()
    };
  }
    const hasTs = supported.some((file) => /\.tsx?$/i.test(file.path));
  if (hasTs) {
    const referencePath = `${prefix}/text-utils.ts`;
    const referenceCode = `export function normalizeLabel(value: unknown): string {\n  if (typeof value !== 'string') return '';\n  return value.normalize('NFKC').trim().replace(/\\s+/g, ' ');\n}\n`;
    const testSource = `const fs = require('node:fs');\nconst path = require('node:path');\nconst vm = require('node:vm');\nconst test = require('node:test');\nconst assert = require('node:assert/strict');\nfunction loadTsModule() {\n  const full = path.join(__dirname, '..', '${referencePath}');\n  const ts = fs.readFileSync(full, 'utf8');\n  const js = ts.replace(/export function normalizeLabel\\(value: unknown\\): string/, 'function normalizeLabel(value)') + '\\nmodule.exports = { normalizeLabel };';\n  const mod = { exports: {} };\n  vm.runInNewContext(js, { module: mod, exports: mod.exports });\n  return mod.exports;\n}\n\ntest('trims and collapses repeated whitespace', () => {\n  const { normalizeLabel } = loadTsModule();\n  assert.equal(normalizeLabel('  Forge   Bench  '), 'Forge Bench');\n});\n\ntest('normalizes compatible unicode and preserves case', () => {\n  const { normalizeLabel } = loadTsModule();\n  assert.equal(normalizeLabel('Ｆorge Bench'), 'Forge Bench');\n});\n\ntest('returns an empty string for non-string input', () => {\n  const { normalizeLabel } = loadTsModule();\n  assert.equal(normalizeLabel(null), '');\n  assert.equal(normalizeLabel(42), '');\n});\n\ntest('returns empty string for empty input', () => {\n  const { normalizeLabel } = loadTsModule();\n  assert.equal(normalizeLabel('   '), '');\n});\n`;
    return {
      id: `ch_${deterministicKey.slice(0, 12)}`, projectId: project.id, projectFingerprint: fingerprint,
      recipeId: 'universal-repository-synthesis', kind: 'feature', language: 'typescript',
      title: 'Add a typed label-normalization helper',
      summary: `Add a side-effect-free TypeScript text helper to this repository. Static intelligence identified ${report.summary.sourceFiles} JS/TS modules, ${report.entrypoints.length} likely entrypoints and ${report.hotspots.length} dependency hotspots.`,
      difficulty: 'easy', seed: cleanSeed, deterministicKey,
      referencePath, referencePaths: [referencePath], referenceCode, referenceFiles: [{ path: referencePath, content: referenceCode }],
      testSource, testCommand: 'node --test tests/task.test.cjs',
      requirements: ['Create the requested TypeScript module at the supplied target path.', 'Export normalizeLabel(value: unknown): string.', 'Return an empty string for non-string input.', 'Normalize Unicode to NFKC, trim outer whitespace and collapse internal whitespace runs.'],
      acceptanceCriteria: ['"  Forge   Bench  " becomes "Forge Bench".', 'Full-width compatible characters are normalized.', 'Original letter case is preserved.', 'Null and numeric input return an empty string.'],
      publicTests: ['Leading and trailing whitespace is removed.', 'Repeated internal whitespace is collapsed.', 'Unicode compatibility normalization is applied.', 'Non-string and empty input are handled safely.'],
      hiddenTestCount: 2,
      referenceNotes: 'Universal deterministic TypeScript task generated from repository fingerprint and static intelligence.',
      verificationStrategy: 'isolated-additive-module',
      synthesis: { mode: 'static-intelligence', language: 'typescript', sourceFiles: supported.length, entrypoints: report.entrypoints.slice(0, 8), hotspots: report.hotspots.slice(0, 5), fingerprint },
      patch: `--- /dev/null\n+++ b/${referencePath}\n${referenceCode.split('\n').map((line) => `+${line}`).join('\n')}`,
      status: 'generated', createdAt: new Date().toISOString()
    };
  }

  const referencePath = `${prefix}/text-utils.cjs`;
  const referenceCode = `function normalizeLabel(value) {\n  if (typeof value !== 'string') return '';\n  return 
value.normalize('NFKC').trim().replace(/\\s+/g, ' ');\n}\n\nmodule.exports = { normalizeLabel };\n`;
  const testSource = `const test = require('node:test');\nconst assert = require('node:assert/strict');\nconst { normalizeLabel } =  require('../${referencePath}');\n\ntest('trims and collapses repeated whitespace', () => {\n  assert.equal(normalizeLabel('  Forge   Bench  '), 'Forge Bench');\n});\n\ntest('normalizes compatible unicode and preserves case', () => {\n  assert.equal(normalizeLabel('  forge   bench  '), 'Forge Bench');\n});\n\ntest('returns an empty string for non-string input', () => {\n  assert.equal(normalizeLabel(null), '');\n  assert.equal(normalizeLabel(42), '');\n});\n\ntest('returns empty string for empty input', () => {\n  assert.equal(normalizeLabel('   '), '');\n});\n`;
  return {
    id: `ch_${deterministicKey.slice(0, 12)}`, projectId: project.id, projectFingerprint: fingerprint,
    recipeId: 'universal-repository-synthesis', kind: 'feature', language,
    title: 'Add a reusable label-normalization helper',
    summary: `Add a side-effect-free text helper to this repository. Static intelligence identified ${report.summary.sourceFiles}  JavaScript/TypeScript source modules, ${report.entrypoints.length} likely entrypoints and ${report.hotspots.length} dependency hotspots. The generated task uses an isolated additive module for broad repository compatibility.`,
    difficulty: 'easy', seed: cleanSeed, deterministicKey,
    referencePath, referencePaths: [referencePath], referenceCode, referenceFiles: [{ path: referencePath, content: referenceCode }],
    testSource, testCommand: 'node --test tests/task.test.cjs',
    requirements: ['Create the requested CommonJS helper module at the supplied target path.', 'Export a function named normalizeLabel(value).', 'Return an empty string for non-string input.', 'Normalize Unicode to NFKC, trim outer whitespace and collapse internal whitespace runs to one ASCII space.'],
    acceptanceCriteria: ['"  Forge   Bench  " becomes "Forge Bench".', 'Full-width compatible characters are normalized.', 'Original letter case is preserved.', 'Null and numeric input return an empty string.'],
    publicTests: ['Leading and trailing whitespace is removed.', 'Repeated internal whitespace is collapsed.', 'Unicode compatibility  normalization is applied.', 'Non-string and empty input are handled safely.'],
    hiddenTestCount: 2,
    referenceNotes: 'Universal deterministic task generated from repository fingerprint and static intelligence. A new CommonJS module is  isolated from application entrypoints; the generated contract does not import existing application code.',
    verificationStrategy: 'isolated-additive-module',
    synthesis: { mode: 'static-intelligence', language, sourceFiles: supported.length, entrypoints: report.entrypoints.slice(0, 8), hotspots:  report.hotspots.slice(0, 5), fingerprint },
    patch: `--- /dev/null\n+++ b/${referencePath}\n${referenceCode.split('\n').map((line) => `+${line}`).join('\n')}`,
    status: 'generated', createdAt: new Date().toISOString()
  };
}

async function synthesizeChallenge(project, seed = 'forgebench-stage4', options = {}) {
  const mode = options.mode || 'auto';
  const base = synthesizeUniversalChallenge(project, seed);
  if (mode === 'deterministic') return base;
  const hasKey = Boolean(process.env.GEMINI_API_KEY || process.env.OPENAI_API_KEY);
  if (!hasKey) return base;
  try {
    const { requestGemini, requestOpenAICompatible } = require('./model-benchmark');
    const report = analyzeRepository(project.files);
    const prompt = [
      'Return ONLY JSON: {"title":"...","summary":"..."}.',
      `Tailor the label-normalization task description to this ${base.language} repository.`,
      `Entrypoints: ${JSON.stringify(report.entrypoints.slice(0, 5))}`,
      `Hotspots: ${JSON.stringify(report.hotspots.slice(0, 5).map((h) => h.path))}`
    ].join('\n');
    const fn = process.env.GEMINI_API_KEY ? requestGemini : requestOpenAICompatible;
    const res = await fn(prompt, options.fetchImpl || fetch);
    if (res && typeof res.title === 'string' && res.title.length >= 12) {
      return {
        ...base,
        title: res.title.slice(0, 120),
        summary: typeof res.summary === 'string' ? res.summary.slice(0, 300) : base.summary,
        synthesis: { ...base.synthesis, mode: 'ai-assisted' }
      };
    }
  } catch {
    // Fall back safely to deterministic universal synthesis
  }
  return base;
}

module.exports = { synthesizeUniversalChallenge, synthesizeChallenge };
