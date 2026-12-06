const { stripJavaScriptComments } = require('./intelligence');
function visibleReplace(source, pattern, replacement) {
  const clean = stripJavaScriptComments(source);
  const match = pattern.exec(clean);
  if (!match) return null;
  const index = match.index;
  const original = source.slice(index, index + match[0].length);
  const changed = typeof replacement === 'function' ? replacement(match) : replacement;
  if (!changed || changed === original) return null;
  return source.slice(0, index) + changed + source.slice(index + match[0].length);
}
const OPERATORS = [
  { id: 'comparison-boundary', description: 'Change an inclusive comparison to an exclusive comparison.', pattern: /<=|>=/, replace: (m) => m[0] === '<=' ? '<' : '>' },
  { id: 'comparison-direction', description: 'Reverse a strict comparison.', pattern: /(?<![<>=!])<(?![=<])|(?<![<>=!])>(?![=>])/, replace: (m) => m[0] === '<' ? '>' : '<' },
  { id: 'addition-subtraction', description: 'Replace one addition operator with subtraction.', pattern: /(?<=[\w$)\]])\s*\+\s*(?=[\w$(\d])/,  replace: (m) => m[0].replace('+', '-') },
  { id: 'multiplication-division', description: 'Replace one multiplication operator with division.', pattern: 
/(?<=[\w$)\]])\s*\*\s*(?=[\w$(\d])/, replace: (m) => m[0].replace('*', '/') },
  { id: 'min-max', description: 'Swap Math.min and Math.max.', pattern: /Math\.(?:min|max)/, replace: (m) => m[0] === 'Math.min' ? 'Math.max' : 'Math.min' },
  { id: 'strict-equality', description: 'Invert one strict equality comparison.', pattern: /===|!==/, replace: (m) => m[0] === '===' ? '!==' :  '===' },
  { id: 'boolean-return', description: 'Invert a boolean return value.', pattern: /return\s+(?:true|false)\s*;/, replace: (m) =>  m[0].includes('true') ? 'return false;' : 'return true;' },
  { id: 'early-zero-return', description: 'Replace a single-line return expression with an early zero return.', pattern:  /\breturn\s+(?!\{)[^;\n{}]+;/, replace: () => 'return 0;' }];function stripPythonCommentsAndDocstrings(source) {
  // Preserve line layout and quoted strings; remove comments and standalone triple-quoted docstrings.
  let text = String(source || '').replace(/(^|\n)([ \t]*)("""[\s\S]*?"""|' '' '[\s\S]*?' '' ')(?=\s*(?:\n|$))/g, (m, lead, indent) => lead +  indent + m.slice(lead.length + indent.length).replace(/[^\n]/g, ' '));
  text = text.replace(/(^|\n)([^\n]*?)(#.*)$/gm, (m, lead, before, comment) => lead + before);
  return text;
}
function createPythonMutants(source) {
  const rawTarget = String(source || '');
  const target = stripPythonCommentsAndDocstrings(rawTarget);
  const operators = [
    { id: 'python-half-even', description: 'Change half-up rounding to half-even.', pattern: /(?<=rounding=)ROUND_HALF_UP/, replacement:  'ROUND_HALF_EVEN' },
    { id: 'python-discount-cap', description: 'Change the maximum discount from 100 to 99.', pattern: /Decimal\(\"100\"\)/, replacement:  'Decimal("99")' },
    { id: 'python-negative-boundary', description: 'Allow an invalid zero/negative boundary.', pattern: /rate < 0/, replacement: 'rate <= 0' },
    { id: 'python-inverted-discount', description: 'Add the discount rate instead of subtracting it.', pattern: /Decimal\(\"1\"\) - rate/,  replacement: 'Decimal("1") + rate' },
    { id: 'python-subtotal-arithmetic', description: 'Subtract an item instead of adding it.', pattern: /total \+= price \* quantity/,  replacement: 'total -= price * quantity' },
    { id: 'python-return-zero', description: 'Force a helper to return zero.', pattern: /return discounted\.quantize\([^\n]+/, replacement:  'return Decimal("0.00")' },
    { id: 'python-normalize-no-trim', description: 'Stop stripping boundary whitespace in the generated normalizer.', pattern:  /value\.strip\(\)\.split\(\)/, replacement: 'value.split()' },
    { id: 'python-nonstring-default', description: 'Return the original non-string value instead of the safe empty-string fallback.', pattern:  /return ""/, replacement: 'return value' }
  ];
  const mutants = [];
  const seen = new Set([target]);
  for (const operator of operators) {
    const match = operator.pattern.exec(target);
    if (!match) continue;
    const changed = target.slice(0, match.index) + operator.replacement + target.slice(match.index + match[0].length);
    if (seen.has(changed)) continue;
    seen.add(changed);
    mutants.push({ id: operator.id, description: operator.description, code: changed });
  }
  return mutants;
}
function createMutants(source, options = {}) {
  const target = String(source || '');
  if (options.language === 'python') return createPythonMutants(target);
  const maximum = Math.max(1, Math.min(OPERATORS.length, Number(options.maximum) || OPERATORS.length));
  const mutants = [];
  const seen = new Set([target]);
  for (const operator of OPERATORS) {
    if (mutants.length >= maximum) break;
    const mutatedCode = visibleReplace(target, operator.pattern, operator.replace);
    if (!mutatedCode || seen.has(mutatedCode)) continue;
    seen.add(mutatedCode);
    mutants.push({ id: operator.id, description: operator.description, code: mutatedCode });
  }
  return mutants;
}
async function scoreMutations({ files, targetPath, targetPaths, referenceCode, testSource, language = 'javascript', run }) {
  const runners = require('./runner');
  const execute = run || (language === 'python' ? runners.runTrustedPythonFiles : runners.runTrustedFiles);
  const requestedPaths = new Set(Array.isArray(targetPaths) && targetPaths.length ? targetPaths : [targetPath]);
  const targets = (files || []).filter((file) => requestedPaths.has(file.path));
  const selected = targets.length ? targets : [{ path: targetPath, content: referenceCode }];
  const perFile = [];
  const allResults = [];
  for (const target of selected) {
    const mutants = createMutants(target.content, { language });
    const results = [];
    for (const mutant of mutants) {
      const candidateFiles = (files || []).map((file) => file.path === target.path ? { ...file, content: mutant.code } : file);
      if (!candidateFiles.some((file) => file.path === target.path)) candidateFiles.push({ path: target.path, content: mutant.code });
      let execution;
      try { execution = await execute(candidateFiles, testSource); }
      catch (error) { execution = { passed: false, error: error.message }; }
      const item = { path: target.path, id: mutant.id, description: mutant.description, killed: !execution.passed, compileOrRuntimeError:  Boolean(execution.error || execution.exitCode !== 0), testsRun: execution.testsRun ?? null, passedCount: execution.passedCount ?? null, failureCount: execution.failures ?? null, output: String(execution.stderr || execution.stdout || execution.error || '').slice(0, 1200) };
      results.push(item); allResults.push(item);
    }
    const killed = results.filter((item) => item.killed).length;
    perFile.push({ path: target.path, totalMutants: results.length, killedMutants: killed, survivingMutants: results.length - killed,  mutationScore: results.length ? Math.round(killed / results.length * 100) : null, results });
  }
  const total = allResults.length;
  const killed = allResults.filter((item) => item.killed).length;
  return { totalMutants: total, killedMutants: killed, survivingMutants: total - killed, mutationScore: total ? Math.round(killed / total * 100) : null, perFile, status: total ? 'measured' : 'insufficient-mutatable-operators', methodology: 'Each reference target is mutated independently while the complete project workspace is retained. A mutant is killed when the trusted challenge test suite fails; this is a test-strength signal, not proof of completeness.', results: allResults };}module.exports = { createMutants, createPythonMutants, scoreMutations, OPERATORS };
