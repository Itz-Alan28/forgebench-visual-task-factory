const { runUntrustedFiles } = require('./runner');
const { createUnifiedDiff } = require('./diff');
function extractJsonText(text) {
  const raw = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try { return JSON.parse(raw); } catch {
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start >= 0 && end > start) return JSON.parse(raw.slice(start, end + 1));
    throw new Error('Model response was not valid JSON. Ask the model to return a JSON object containing a files array.');
  }
}
function buildPrompt(challenge, project) {
  const referencePaths = challenge.referencePaths || [challenge.referencePath];
  const sourceContext = (project.files || [])
    .filter((file) => referencePaths.includes(file.path) || (challenge.referenceFiles || []).some((reference) => reference.path === file.path))
    .map((file) => ({ path: file.path, content: file.content }));
  return [
    'You are solving a coding task. Return ONLY JSON: {"files":[{"path":"relative/path","content":"complete file source"}]} .',
    'Do not include markdown fences or explanations. Return complete replacements only for the target paths.',
    `Task: ${challenge.title}`,
    `Summary: ${challenge.summary}`,
    `Requirements: ${JSON.stringify(challenge.requirements || [])}`,
    `Acceptance criteria: ${JSON.stringify(challenge.acceptanceCriteria || [])}`,
    `Allowed target paths: ${JSON.stringify(referencePaths)}`,
    `Current source context: ${JSON.stringify(sourceContext)}`
  ].join('\n\n');
}
async function requestGemini(prompt, fetchImpl = fetch) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw Object.assign(new Error('GEMINI_API_KEY is not configured on the server.'), { code: 'MODEL_NOT_CONFIGURED' });
  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const response = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(45_000),
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { temperature: 0.1, responseMimeType:  'application/json' } })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error?.message || `Gemini request failed (${response.status}).`);
  const text = (data.candidates?.[0]?.content?.parts || []).map((part) => part.text || '').join('\n');
  return { model, files: extractJsonText(text).files };
}
async function requestOpenAICompatible(prompt, fetchImpl = fetch) {
  const key = process.env.OPENAI_API_KEY;
  if (!key) throw Object.assign(new Error('OPENAI_API_KEY is not configured on the server.'), { code: 'MODEL_NOT_CONFIGURED' });
  const base = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
  const model = process.env.OPENAI_MODEL || 'gpt-4.1-mini';
  const response = await fetchImpl(`${base}/chat/completions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(45_000),
    body: JSON.stringify({ model, temperature: 0.1, response_format: { type: 'json_object' }, messages: [{ role: 'user', content: prompt }] })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error?.message || `OpenAI-compatible request failed (${response.status}).`);
  return { model, files: extractJsonText(data.choices?.[0]?.message?.content).files };
}
function mockSolutions(challenge, project) {
  const targets = challenge.referencePaths || [challenge.referencePath];
  const reference = challenge.referenceFiles || [{ path: challenge.referencePath, content: challenge.referenceCode }];
  const baseline = targets.map((filePath) => {
    const file = (project.files || []).find((item) => item.path === filePath);
    return { path: filePath, content: file?.content || '' };
  });
  return [
    { provider: 'offline-mock-reference', model: 'ForgeBench Reference Mock', files: reference.map((file) => ({ ...file })), note: 'Uses the  bundled reference implementation. Demonstration only; not an AI model result.' },
    { provider: 'offline-mock-baseline', model: 'ForgeBench Baseline Mock', files: baseline, note: 'Uses the original project files.  Demonstration only; not an AI model result.' }
  ];
}
function mergeFiles(base, replacements) {
  const map = new Map((base || []).map((file) => [file.path, file.content]));
  for (const file of replacements || []) map.set(file.path, file.content);
  return [...map].map(([path, content]) => ({ path, content }));
}
function validateModelFiles(files, challenge, validate = (value) => value) {
  const allowed = new Set(challenge.referencePaths || [challenge.referencePath]);
  const safeFiles = validate(files);
  if (!Array.isArray(safeFiles) || !safeFiles.length || safeFiles.some((file) => !allowed.has(file.path))) {
    throw new Error('Model output must contain complete replacement files for the challenge target paths only.');
  }
  for (const target of allowed) if (!safeFiles.some((file) => file.path === target)) throw new Error(`Model output omitted required target file ${target}.`);
  return safeFiles;
}
async function compareModels({ challenge, project, mode = 'mock', services = {}, validateFiles }) {
  const prompt = buildPrompt(challenge, project);
  let candidates;
  if (mode === 'mock') candidates = mockSolutions(challenge, project).map((candidate) => ({ ...candidate, latencyMs: 0 }));
  else if (mode === 'live') {
    const configuredProviderCount = Number(Boolean(process.env.GEMINI_API_KEY)) + Number(Boolean(process.env.OPENAI_API_KEY));
    if (!configuredProviderCount) throw Object.assign(new Error('No live model keys are configured. Set GEMINI_API_KEY and OPENAI_API_KEY on the server, or use mock mode.'), { code: 'NO_MODELS_CONFIGURED', status: 503 });
    if (configuredProviderCount < 2) throw Object.assign(new Error('Live comparison needs at least two configured providers. Set both  GEMINI_API_KEY and OPENAI_API_KEY, or use offline mock mode.'), { code: 'INSUFFICIENT_MODELS_CONFIGURED', status: 503 });
    const requests = [];
    if (process.env.GEMINI_API_KEY) requests.push((async () => { const started = Date.now(); const result = await requestGemini(prompt,  services.fetch || fetch); return { provider: 'gemini', ...result, latencyMs: Date.now() - started }; })());
    if (process.env.OPENAI_API_KEY) requests.push((async () => { const started = Date.now(); const result = await 
requestOpenAICompatible(prompt, services.fetch || fetch); return { provider: 'openai-compatible', ...result, latencyMs: Date.now() - started }; })());
    candidates = await Promise.all(requests.map(async (request) => {
      try { return await request; } catch (error) { return { provider: 'model-error', model: 'Unavailable model', error: error.message, files:  [] }; }
    }));
  } else {
    throw Object.assign(new Error('Mode must be mock or live.'), { status: 400 });
  }
  const execute = services.runUntrustedFiles || runUntrustedFiles;
  const dockerCheck = services.dockerAvailable || require('./runner').dockerAvailable;
  const sandboxReady = await dockerCheck();
  const results = [];
  for (const candidate of candidates) {
    if (candidate.error) {
      results.push({ provider: candidate.provider, model: candidate.model, passed: null, error: candidate.error, execution: 'not-run',  latencyMs: candidate.latencyMs ?? null });
      continue;
    }
    let files;
    try { files = validateModelFiles(candidate.files, challenge, validateFiles); }
    catch (error) {
      results.push({ provider: candidate.provider, model: candidate.model, passed: false, error: error.message, execution: 'rejected-output',  latencyMs: candidate.latencyMs ?? null, rejected: true });
      continue;
    }
    if (!sandboxReady) {
      results.push({ provider: candidate.provider, model: candidate.model, passed: null, execution: 'not-run', error: 'Docker sandbox is  unavailable; model output was not executed.', note: candidate.note || null, latencyMs: candidate.latencyMs ?? null, files });
      continue;
    }
    try {
      const merged = mergeFiles(project.files, files);
      const execution = await execute(merged, challenge.testSource);
      results.push({ provider: candidate.provider, model: candidate.model, passed: Boolean(execution.passed), execution: 'docker-sandbox',  testsRun: execution.testsRun ?? null, passedCount: execution.passedCount ?? null, failures: execution.failures ?? null, stdout: String(execution.stdout || '').slice(0, 2000), stderr: String(execution.stderr || '').slice(0, 2000), note: candidate.note || null, latencyMs: candidate.latencyMs ?? null, files });
    } catch (error) {
      results.push({ provider: candidate.provider, model: candidate.model, passed: null, execution: 'sandbox-error', error: error.message,  latencyMs: candidate.latencyMs ?? null, files });
    }
  }
  const completed = results.filter((result) => typeof result.passed === 'boolean');
  const comparable = results.filter((item) => Array.isArray(item.files) && item.files.length >= 0);
  const diffs = [];
  if (comparable.length >= 2) {
    const left = new Map((comparable[0].files || []).map((file) => [file.path, file.content]));
    const right = new Map((comparable[1].files || []).map((file) => [file.path, file.content]));
    for (const filePath of new Set([...left.keys(), ...right.keys()])) {
      diffs.push({ path: filePath, leftModel: comparable[0].model, rightModel: comparable[1].model, unified: 
createUnifiedDiff(left.get(filePath) ?? '', right.get(filePath) ?? '') });
    }
  }
  return {
    mode,
    challengeId: challenge.id,
    generatedAt: new Date().toISOString(),
    diffs,
    modelsRequested: results.length,
    modelsExecuted: results.filter((result) => result.execution === 'docker-sandbox').length,
    sandboxReady,
    passRate: completed.length ? Math.round(100 * completed.filter((item) => item.passed).length / completed.length) : null,
    regressionCount: results.filter((item) => item.passed === false).length,
    results,
    warning: mode === 'mock' ? 'Offline mock mode is a UI and pipeline demonstration, not a real AI benchmark.' : 'Source files and task  specifications are sent to the configured model providers. Only use live mode for code you are permitted to share.'
  };
}
module.exports = { compareModels, buildPrompt, mockSolutions, validateModelFiles, requestGemini, requestOpenAICompatible, extractJsonText };
