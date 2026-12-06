const { generateChallenge, findRecipe } = require('./recipes');
const { generateMultiFileChallenge, MULTI_FILE_RECIPE_ID } = require('./multifile');
const { generatePythonChallenge } = require('./python-adapter');
const { scoreMutations } = require('./mutator');
const runner = require('./runner');
const { synthesizeUniversalChallenge } = require('./synthesizer');
function challengeFiles(challenge) {
  return Array.isArray(challenge.referenceFiles) && challenge.referenceFiles.length
    ? challenge.referenceFiles
    : [{ path: challenge.referencePath, content: challenge.referenceCode }];
}
function regenerate(challenge, project) {
  if (challenge.recipeId === MULTI_FILE_RECIPE_ID) return generateMultiFileChallenge(project, challenge.seed);
  if (challenge.recipeId === 'universal-repository-synthesis') return synthesizeUniversalChallenge(project, challenge.seed);
  if (challenge.language === 'python') return generatePythonChallenge(project, challenge.seed);
  return generateChallenge({
    project,
    kind: challenge.kind,
    difficulty: challenge.difficulty,
    seed: challenge.seed,
    recipeId: challenge.recipeId
  });
}
async function calculateQualityScore({ challenge, project, services = {} }) {
  const fileRunner = challenge.language === 'python'
    ? (services.runTrustedPythonFiles || runner.runTrustedPythonFiles)
    : (services.runTrustedFiles || runner.runTrustedFiles);
  const referenceFiles = challengeFiles(challenge);
  const mergedReferenceFiles = new Map((project.files || []).map((file) => [file.path, file.content]));
  for (const file of referenceFiles) mergedReferenceFiles.set(file.path, file.content);
  const referenceWorkspace = [...mergedReferenceFiles].map(([path, content]) => ({ path, content }));
  const [reference, baseline, mutation] = await Promise.all([
    fileRunner(referenceWorkspace, challenge.testSource),
    (async () => {
      if (project.source === 'trusted-sample' || challenge.verificationStrategy === 'isolated-additive-module') return fileRunner(project.files, challenge.testSource);
      const untrustedRunner = challenge.language === 'python'
        ? (services.runUntrustedPythonFiles || runner.runUntrustedPythonFiles)
        : (services.runUntrustedFiles || runner.runUntrustedFiles);
      try { return await untrustedRunner(project.files, challenge.testSource); }
      catch (error) { return { passed: null, error: error.message, code: error.code || 'BASELINE_UNAVAILABLE' }; }
    })(),
    scoreMutations({
      files: referenceWorkspace,
      targetPath: challenge.referencePath,
      targetPaths: referenceFiles.map((file) => file.path),
      referenceCode: challenge.referenceCode,
      testSource: challenge.testSource,
      language: challenge.language || 'javascript',
      run: fileRunner
    })
  ]);
  let repeatable = false;
  let repeatabilityError = null;
  try {
    const again = regenerate(challenge, project);
    repeatable = again.id === challenge.id
      && again.deterministicKey === challenge.deterministicKey
      && JSON.stringify(challengeFiles(again)) === JSON.stringify(referenceFiles)
      && again.testSource === challenge.testSource;
  } catch (error) {
    repeatabilityError = error.message;
  }
  const requirementsCount = (challenge.requirements || []).length;
  const criteriaCount = (challenge.acceptanceCriteria || []).length;
  const specCompleteness = Math.round(10 * (Math.min(1, requirementsCount / 4) * 0.5 + Math.min(1, criteriaCount / 4) * 0.5));
  const components = [
    { id: 'baseline-gap', label: 'Baseline fails as expected', earned: baseline.passed === false ? 20 : 0, possible: 20, status: baseline.passed === false ? 'PASS' : baseline.passed === null ? 'NOT VERIFIED' : 'FAIL', evidence: baseline.passed === false ? 'Original project fails the generated contract.' : baseline.error || 'Original project did not demonstrate a fail-to-pass gap.' },
    { id: 'reference-validity', label: 'Reference implementation passes', earned: reference.passed ? 25 : 0, possible: 25, status:  reference.passed ? 'PASS' : 'FAIL', evidence: reference.passed ? `${reference.testsRun ?? 'All'} test(s) passed.` : reference.error || reference.stderr || 'Reference tests failed.' },
    { id: 'repeatability', label: 'Same-seed repeatability', earned: repeatable ? 20 : 0, possible: 20, status: repeatable ? 'PASS' : 'FAIL',  evidence: repeatabilityError || (repeatable ? 'Regenerated identity, reference files and tests match.' : 'A regenerated artifact differed.') },
    { id: 'mutation-strength', label: 'Mutation score', earned: mutation.mutationScore === null ? 0 : Math.round(25 * mutation.mutationScore /  100), possible: 25, status: mutation.mutationScore === null ? 'NOT MEASURED' : `${mutation.mutationScore}%`, evidence: `${mutation.killedMutants}/${mutation.totalMutants} mutants killed; ${mutation.survivingMutants} survived.` },
    { id: 'spec-completeness', label: 'Specification completeness', earned: specCompleteness, possible: 10, status: `${specCompleteness}/10`,  evidence: `${requirementsCount} requirements and ${criteriaCount} acceptance criteria.` }
  ];
  const score = components.reduce((sum, item) => sum + item.earned, 0);
  const complete = baseline.passed !== null && mutation.mutationScore !== null;
  return {
    challengeId: challenge.id,
    score,
    maximum: 100,
    rating: score >= 90 ? 'Strong evidence' : score >= 75 ? 'Good evidence' : score >= 60 ? 'Needs improvement' : 'Insufficient evidence',
    complete,
    generatedAt: new Date().toISOString(),
    components,
    rawEvidence: {
      baselineFailsAsExpected: baseline.passed === false,
      baseline: { passed: baseline.passed, error: baseline.error || null },
      referencePasses: Boolean(reference.passed),
      reference: { passed: reference.passed, testsRun: reference.testsRun ?? null, passedCount: reference.passedCount ?? null },
      repeatable,
      mutationScore: mutation.mutationScore,
      mutation
    },
    methodology: 'Baseline gap 20; reference validity 25; same-seed repeatability 20; mutation strength 25; specification completeness 10.  Not-verified evidence earns zero and is explicitly marked; the score is not a certification.'
  };
}
module.exports = { calculateQualityScore, challengeFiles };
