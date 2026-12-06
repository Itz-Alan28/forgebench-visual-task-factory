const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { analyzeProject } = require('./analyzer');
const { generateChallenge } = require('./recipes');
const store = require('./store');
const { runTrustedFiles, runUntrustedFiles, runTrustedPythonFiles, runUntrustedPythonFiles, dockerAvailable } = require('./runner'); const { parseZip } = require('./zip-import');const { analyzeRepository, intelligenceMarkdown } = require('./intelligence');const { generateMultiFileChallenge, MULTI_FILE_RECIPE_ID } = require('./multifile');const { generatePythonChallenge } = require('./python-adapter');const { scoreMutations } = require('./mutator');const { calculateQualityScore } = require('./quality');const { compareModels } = require('./model-benchmark');const { importGitHubRepository } = require('./git-import');const { synthesizeUniversalChallenge, synthesizeChallenge } = require('./synthesizer');const { createZipArchive } = require('./zip-export');const { listHackathonRepositories, cloneApprovedRepository, exportHarborTask } = require('./hackathon');
const { listStarterKits, buildStarterKitProject, generateSvgVisualContract, getMasterDiagnostics, verifyRemoteCommit, exportCombinedThreeRepoHarborZip } = require('./master');
const { VISUAL_CATEGORIES, generateVisualTask, verifyVisualPrediction, runVisualBaselineVsOracle, exportVisualHarborTask } = require('./visual-factory');
const { inspectImageBuffer, compareVisualModels, recommendNextVisualTasks, runMultiAgentVisualPipeline } = require('./visual-eval');const ROOT = path.resolve(__dirname, '..');const PUBLIC_DIR = path.join(ROOT, 'public');const PORT = Number(process.env.PORT || 4173);const MAX_REQUEST_BYTES = 3 * 1024 * 1024;const MAX_FILE_BYTES = 250 * 1024;const MAX_FILES = 120;const MAX_TOTAL_BYTES = 2 * 1024 * 1024;const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.png': 'image/png'
};
function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}
function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_REQUEST_BYTES) {
        reject(Object.assign(new Error('Request exceeds 3 MB limit.'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const body = Buffer.concat(chunks).toString('utf8');
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(Object.assign(new Error('Request body must be valid JSON.'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}
function validateFiles(input) {
  if (!Array.isArray(input) || input.length < 1 || input.length > MAX_FILES) {
    throw Object.assign(new Error(`Upload must contain between 1 and ${MAX_FILES} text files.`), { status: 400 });
  }
  let total = 0;
  const seenPaths = new Set();
  const files = input.map((file) => {
    if (!file || typeof file !== 'object') throw Object.assign(new Error('Each uploaded file must include a path and text content.'), { status: 400 });
    const filePath = String(file.path || '').replace(/\\/g, '/');
    const segments = filePath.split('/');
    if (!filePath || filePath.startsWith('/') || /^[a-zA-Z]:\//.test(filePath) || segments.some((part) => !part || part === '.' || part ===  '..')) {
      throw Object.assign(new Error(`Unsafe file path: ${file.path}`), { status: 400 });
    }
    if (segments.some((part) => ['node_modules', '.git'].includes(part)) || segments.some((part) => part.startsWith('.env'))) {
      throw Object.assign(new Error(`Excluded folder or secret file: ${file.path}`), { status: 400 });
    }
    if (seenPaths.has(filePath)) throw Object.assign(new Error(`Duplicate file path: ${filePath}`), { status: 400 });
    seenPaths.add(filePath);
    const content = String(file.content ?? '');
    if (content.includes('\0')) throw Object.assign(new Error(`Binary content is not supported: ${filePath}`), { status: 400 });
    const bytes = Buffer.byteLength(content);
    if (bytes > MAX_FILE_BYTES) throw Object.assign(new Error(`${file.path} exceeds 250 KB.`), { status: 413 });
    total += bytes;
    return { path: filePath, content };
  });
  if (total > MAX_TOTAL_BYTES) throw Object.assign(new Error('The codebase exceeds the 2 MB text upload limit.'), { status: 413 });
  return files;
}
function publicChallenge(challenge) {
  const { testSource, ...visible } = challenge;
  return visible;
}
function publicProject(project) {
  const { files, ...visible } = project;
  return visible;
}
async function commandCheck(command, args) {
  const { spawn } = require('node:child_process');
  return new Promise((resolve) => { const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] }); let output = '';  child.stdout.on('data', (chunk) => { output += chunk; }); child.stderr.on('data', (chunk) => { output += chunk; }); child.on('error', () => resolve({ ok: false, available: false })); child.on('close', (code) => resolve({ ok: code === 0, available: code === 0, version: output.trim().slice(0, 120) })); });}function buildModelLeaderboard(modelRuns) {
  const groups = new Map();
  for (const run of modelRuns || []) {
    for (const result of run.results || []) {
      const key = `${result.provider || 'unknown'}:${result.model || 'unknown'}`;
      if (!groups.has(key)) groups.set(key, { provider: result.provider || 'unknown', model: result.model || 'unknown', attempts: 0, evaluated: 0, passed: 0, failed: 0, rejected: 0, refused: 0, latencyTotal: 0, latencySamples: 0, mutationTotal: 0, mutationSamples: 0 });
      const row = groups.get(key);
      row.attempts += 1;
      if (typeof result.passed === 'boolean') { row.evaluated += 1; if (result.passed) row.passed += 1; else row.failed += 1; }
      if (result.rejected || result.execution === 'rejected-output') row.rejected += 1;
      if (/refus|safety policy|cannot help/i.test(String(result.error || result.note || ''))) row.refused += 1;
      if (Number.isFinite(result.latencyMs) && result.latencyMs >= 0) { row.latencyTotal += result.latencyMs; row.latencySamples += 1; }
      if (Number.isFinite(run.challengeMutationScore)) { row.mutationTotal += run.challengeMutationScore; row.mutationSamples += 1; }
    }
  }
  return [...groups.values()].map((row) => ({
    provider: row.provider, model: row.model, attempts: row.attempts, evaluated: row.evaluated,
    passRate: row.evaluated ? Math.round(row.passed / row.evaluated * 100) : null,
    averageLatencyMs: row.latencySamples ? Math.round(row.latencyTotal / row.latencySamples) : null,
    mutationKillRate: row.mutationSamples ? Math.round(row.mutationTotal / row.mutationSamples) : null,
    rejectedCount: row.rejected, refusalCount: row.refused, failedCount: row.failed
  })).sort((a, b) => (b.passRate ?? -1) - (a.passRate ?? -1) || (a.averageLatencyMs ?? Infinity) - (b.averageLatencyMs ?? Infinity)); } async function handleApi(req, res, url, services = {}) {
  const pathname = url.pathname;
  if (req.method === 'GET' && pathname === '/api/health') {
    return sendJson(res, 200, { ok: true, name: 'ForgeBench', version: '1.1.0', time: new Date().toISOString() });
  }
  if (req.method === 'GET' && pathname === '/api/stats') {
    return sendJson(res, 200, store.getStats());
  }
  if (req.method === 'GET' && pathname === '/api/benchmarks/export') {
    const challenges = store.readStore().challenges.filter((item) => item.status === 'reference-verified' && item.lastQualityScore);
    const projects = new Map(store.listProjects().map((project) => [project.id, project]));
    const rows = challenges.map((challenge) => { const project = projects.get(challenge.projectId); return { challengeId: challenge.id, title:  challenge.title, language: challenge.language, task: challenge.summary, requirements: challenge.requirements || [], acceptanceCriteria: challenge.acceptanceCriteria || [], referenceFiles: challenge.referenceFiles || [{ path: challenge.referencePath, content: challenge.referenceCode }], testSource: challenge.testSource, repoFingerprint: project?.analysis?.fingerprint || project?.fingerprint || null, deterministicKey: challenge.deterministicKey || challenge.id, qualityScore: challenge.lastQualityScore?.score ?? null, mutationScore: challenge.lastMutationScore?.mutationScore ?? null, runnerDockerfile: 'docker/Runner.Dockerfile' }; });
    const runnerDockerfile = path.join(ROOT, 'docker', 'Runner.Dockerfile');
    const runnerDockerfileSha256 = fs.existsSync(runnerDockerfile) ? crypto.createHash('sha256').update(fs.readFileSync(runnerDockerfile)).digest('hex') : null;
    const manifest = { name: 'ForgeBench verified benchmark bundle', schemaVersion: '1.0', exporterVersion: '1.0.0', exportedAt: new  Date().toISOString(), count: rows.length, format: 'JSONL', files: ['dataset.jsonl', 'manifest.json'], provenance: 'Only reference-verified challenges with a stored quality score are included.', runner: { dockerfile: 'docker/Runner.Dockerfile', sha256: runnerDockerfileSha256, image: 'forgebench-runner:local' }, limitations: ['A quality score is evidence, not certification.', 'Candidate execution requires the restricted Docker runner.'] };
    return sendJson(res, 200, { manifest, datasetJsonl: rows.map((row) => JSON.stringify(row)).join('\n') });
  }
  if (req.method === 'GET' && pathname === '/api/benchmarks/export.zip') {
    const challenges = store.readStore().challenges.filter((item) => item.status === 'reference-verified' && item.lastQualityScore);
    const projects = new Map(store.listProjects().map((project) => [project.id, project]));
    const rows = challenges.map((challenge) => { const project = projects.get(challenge.projectId); return { challengeId: challenge.id, title:  challenge.title, language: challenge.language, task: challenge.summary, requirements: challenge.requirements || [], acceptanceCriteria: challenge.acceptanceCriteria || [], referenceFiles: challenge.referenceFiles || [{ path: challenge.referencePath, content: challenge.referenceCode }], testSource: challenge.testSource, repoFingerprint: project?.analysis?.fingerprint || project?.fingerprint || null, deterministicKey: challenge.deterministicKey || challenge.id, qualityScore: challenge.lastQualityScore?.score ?? null, mutationScore: challenge.lastMutationScore?.mutationScore ?? null, runnerDockerfile: 'docker/Runner.Dockerfile' }; });
    const runnerDockerfile = path.join(ROOT, 'docker', 'Runner.Dockerfile');
    const runnerDockerfileSha256 = fs.existsSync(runnerDockerfile) ? crypto.createHash('sha256').update(fs.readFileSync(runnerDockerfile)).digest('hex') : null;
    const manifest = { name: 'ForgeBench verified benchmark bundle', schemaVersion: '1.0', exporterVersion: '1.0.0', exportedAt: new  Date().toISOString(), count: rows.length, format: 'JSONL', files: ['dataset.jsonl', 'manifest.json'], provenance: 'Only reference-verified challenges with a stored quality score are included.', runner: { dockerfile: 'docker/Runner.Dockerfile', sha256: runnerDockerfileSha256, image: 'forgebench-runner:local' }, limitations: ['A quality score is evidence, not certification.', 'Candidate execution requires the restricted Docker runner.'] };
    const datasetJsonl = rows.map((row) => JSON.stringify(row)).join('\n');
    const archive = createZipArchive([{ path: 'dataset.jsonl', content: datasetJsonl }, { path: 'manifest.json', content:  JSON.stringify(manifest, null, 2) }]);
    res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': archive.length, 'Content-Disposition': 'attachment;  filename=forgebench-benchmark-bundle.zip', 'Cache-Control': 'no-store' });
    return res.end(archive);
  }
  if (req.method === 'GET' && pathname === '/api/sandbox/status') {
    const ready = await (services.dockerAvailable || dockerAvailable)();
    const dataDir = path.resolve(process.env.FORGEBENCH_DATA_DIR || path.join(ROOT, 'data'));
    let sqliteWritable = false;
    try { fs.mkdirSync(dataDir, { recursive: true }); fs.accessSync(dataDir, fs.constants.R_OK | fs.constants.W_OK); sqliteWritable = true; }  catch {}
    const nodeMajor = Number(process.versions.node.split('.')[0]);
    const nodeMinor = Number(process.versions.node.split('.')[1]);
    const checks = {
      node: { ok: nodeMajor > 22 || (nodeMajor === 22 && nodeMinor >= 5), version: process.versions.node, required: '22.5+' },
      python: await commandCheck('python3', ['--version']),
      git: await commandCheck('git', ['--version']),
      harbor: await commandCheck('harbor', ['--version']),
      docker: { ok: ready, version: (await commandCheck('docker', ['--version'])).version || null, runner: ready ? 'forgebench-runner:local' :  null },
      sqlite: { ok: sqliteWritable, engine: 'node:sqlite', path: dataDir, writable: sqliteWritable },
      llm: { gemini: Boolean(process.env.GEMINI_API_KEY), geminiModel: process.env.GEMINI_MODEL || 'gemini-2.5-flash', openai:  Boolean(process.env.OPENAI_API_KEY), openaiModel: process.env.OPENAI_MODEL || 'gpt-4.1-mini' },
      process: { uptimeSeconds: Math.round(process.uptime()), memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024), pid: process.pid }
    };
    const requiredOk = checks.node.ok && checks.sqlite.ok;
    return sendJson(res, 200, { ready, coreReady: requiredOk, runnerReady: ready, checks, generatedAt: new Date().toISOString(), message: ready ? 'Restricted Docker runner is ready.' : 'Core engine is available; candidate execution is disabled until the Docker runner image is installed.' });
  }
  if (req.method === 'GET' && pathname === '/api/models/leaderboard') {
    const runs = store.listModelRuns();
    return sendJson(res, 200, { generatedAt: new Date().toISOString(), runCount: runs.length, leaderboard: buildModelLeaderboard(runs) });
  }
  if (req.method === 'GET' && pathname === '/api/models/runs') {
    return sendJson(res, 200, store.listModelRuns().slice(0, 100).map(({ results, ...run }) => ({ ...run, results: (results || []).map(({ files, ...result }) => result) })));
  }
  if (req.method === 'GET' && pathname === '/api/samples') {
    return sendJson(res, 200, [
      { slug: 'mini-shop-cart', name: 'Mini Shop Cart', description: 'Small JavaScript cart module with twelve compatible challenge recipes.',  language: 'JavaScript', taskRecipes: 12 },
      { slug: 'modular-commerce-demo', name: 'Modular Commerce Demo', description: 'Six source modules for multi-file task generation and  dependency intelligence.', language: 'JavaScript', taskRecipes: 12, multiFileTasks: true },
      { slug: 'python-mini-cart', name: 'Python Mini Cart', description: 'A Python cart sample for unittest-based task generation and mutation  checks.', language: 'Python', taskRecipes: 1 }
    ]);
  }
  if (req.method === 'GET' && pathname === '/api/projects') {
    return sendJson(res, 200, store.listProjects());
  }
  if (req.method === 'GET' && pathname === '/api/hackathon/repositories') {
    return sendJson(res, 200, { targetHarborVersion: '0.25.x', repositories: listHackathonRepositories() });
  }
  if (req.method === 'POST' && pathname === '/api/hackathon/repositories/import') {
    const body = await readJson(req);
    try {
      const imported = await (services.cloneApprovedRepository || cloneApprovedRepository)(body.repositoryId);
      const project = store.createProject({
        name: imported.descriptor.name, files: imported.files, source: 'hackathon-pinned-github',
        language: imported.descriptor.language, hackathonRepository: imported.baseline
      });
      return sendJson(res, 201, { ...publicProject(project), importedFileCount: imported.files.length, baseline: imported.baseline,  compatibleRecipes: project.analysis?.supportedRecipeIds || [] });
    } catch (error) {
      return sendJson(res, error.status || 400, { error: error.message, code: error.code || 'HACKATHON_IMPORT_FAILED' });
    }
  }
  if (req.method === 'POST' && pathname === '/api/hackathon/tasks/export') {
    const body = await readJson(req);
    const project = store.getProject(String(body.projectId || ''));
    if (!project) return sendJson(res, 404, { error: 'Import one of the compulsory repositories first.' });
    try {
      const result = (services.exportHarborTask || exportHarborTask)(project, { title: body.title, seed: body.seed });
      if (result && result.manifest && result.manifest.task) {
        store.saveChallenge({
          id: `ch_${result.taskId.slice(0, 24)}`,
          projectId: project.id,
          projectName: project.name,
          recipeId: `harbor-${project.hackathonRepository?.repositoryId || 'task'}`,
          kind: 'feature',
          language: project.language || 'python',
          title: result.manifest.task.title || result.taskId,
          summary: `Harbor v0.25.x task package pinned to ${project.hackathonRepository?.commitSha?.slice(0, 12) || 'baseline'}.`,
          difficulty: 'medium',
          seed: body.seed || 'forgebench-innodata-001',
          deterministicKey: result.manifest.task.deterministicKey || result.taskId,
          referencePath: result.targetPath || 'README.md',
          referencePaths: [result.targetPath || 'README.md'],
          requirements: ['Implement the strict config helper per SVG contract.'],
          acceptanceCriteria: ['Harbor verifier writes 1 to /logs/verifier/reward.txt.'],
          publicTests: ['Valid payload & defaults', 'Strict unknown-key rejection'],
          hiddenTestCount: 1,
          testCommand: 'harbor run -p tasks/' + result.taskId + ' -a oracle',
          status: 'harbor-exported',
          generatedAt: new Date().toISOString()
        });
      }
      res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': result.archive.length, 'Content-Disposition': `attachment;  filename=\"${result.filename}\"`, 'Cache-Control': 'no-store', 'X-ForgeBench-Task-Id': result.taskId, 'X-ForgeBench-Baseline-Commit': project.hackathonRepository.commitSha });
      return res.end(result.archive);
    } catch (error) {
      return sendJson(res, error.status || 400, { error: error.message, code: error.code || 'HARBOR_EXPORT_FAILED' });
    }
  }
  if (req.method === 'GET' && pathname === '/api/visual/categories') {
    return sendJson(res, 200, { stage: 'Stage 5 — Visual Task Factory', categories: VISUAL_CATEGORIES });
  }
  if (req.method === 'POST' && pathname === '/api/visual/generate') {
    const body = await readJson(req);
    const task = generateVisualTask({
      category: body.category,
      difficulty: body.difficulty,
      seed: body.seed,
      repositoryId: body.repositoryId
    });
    const discrimination = runVisualBaselineVsOracle({ task });
    return sendJson(res, 201, { task, discrimination });
  }
  if (req.method === 'POST' && pathname === '/api/visual/verify') {
    const body = await readJson(req);
    try {
      const task = body.task || generateVisualTask({
        category: body.category,
        difficulty: body.difficulty,
        seed: body.seed,
        repositoryId: body.repositoryId
      });
      const result = verifyVisualPrediction({ task, prediction: body.prediction });
      return sendJson(res, 200, result);
    } catch (error) {
      return sendJson(res, error.status || 400, { error: error.message });
    }
  }
  if (req.method === 'POST' && pathname === '/api/visual/export-harbor') {
    const body = await readJson(req);
    const result = exportVisualHarborTask({
      category: body.category,
      difficulty: body.difficulty,
      seed: body.seed,
      repositoryId: body.repositoryId
    });
    res.writeHead(200, {
      'Content-Type': 'application/zip',
      'Content-Length': result.archive.length,
      'Content-Disposition': `attachment; filename="${result.filename}"`,
      'Cache-Control': 'no-store',
      'X-ForgeBench-Task-Id': result.taskId
    });
    return res.end(result.archive);
  }
  if (req.method === 'POST' && pathname === '/api/visual/compare') {
    const body = await readJson(req);
    const task = body.task || generateVisualTask({ category: body.category, difficulty: body.difficulty, seed: body.seed, repositoryId: body.repositoryId });
    const comparison = await compareVisualModels({ task, models: body.models });
    return sendJson(res, 200, comparison);
  }
  if (req.method === 'POST' && pathname === '/api/visual/pipeline') {
    const body = await readJson(req);
    const result = await runMultiAgentVisualPipeline({ category: body.category, difficulty: body.difficulty, seed: body.seed, repositoryId: body.repositoryId, models: body.models });
    return sendJson(res, 200, result);
  }
  if (req.method === 'POST' && pathname === '/api/visual/inspect-image') {
    const body = await readJson(req);
    const raw = String(body.base64 || '').replace(/^data:[^;]+;base64,/, '');
    const buf = Buffer.from(raw, 'base64');
    return sendJson(res, 200, inspectImageBuffer(buf, body.filename || 'upload.png'));
  }
  if (req.method === 'POST' && pathname === '/api/visual/recommendations') {
    const body = await readJson(req);
    return sendJson(res, 200, { recommendations: recommendNextVisualTasks(body.history || []) });
  }
  if (req.method === 'GET' && pathname === '/api/master/diagnostics') {
    const diag = await (services.getMasterDiagnostics || getMasterDiagnostics)();
    return sendJson(res, 200, diag);
  }
  if (req.method === 'GET' && pathname === '/api/master/starter-kits') {
    return sendJson(res, 200, { masterVersion: '2.1.0', targetHarborVersion: '0.25.x', kits: listStarterKits() });
  }
  if (req.method === 'POST' && pathname === '/api/master/verify-commit') {
    const body = await readJson(req);
    try {
      const result = await (services.verifyRemoteCommit || verifyRemoteCommit)(body.repositoryId, body.commitSha, { allowNetwork: Boolean(body.allowNetwork) });
      return sendJson(res, 200, result);
    } catch (error) {
      return sendJson(res, error.status || 400, { error: error.message, code: error.code || 'VERIFY_COMMIT_FAILED' });
    }
  }
  if (req.method === 'GET' && pathname.startsWith('/api/master/visual-contract/')) {
    const repoId = pathname.split('/').pop() || 'click';
    const svg = generateSvgVisualContract(repoId);
    res.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(svg);
  }
  if (req.method === 'POST' && pathname === '/api/master/export-all') {
    const body = await readJson(req);
    try {
      const result = (services.exportCombinedThreeRepoHarborZip || exportCombinedThreeRepoHarborZip)({ title: body.title, seed: body.seed });
      res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': result.archive.length, 'Content-Disposition': `attachment; filename="${result.filename}"`, 'Cache-Control': 'no-store' });
      return res.end(result.archive);
    } catch (error) {
      return sendJson(res, error.status || 400, { error: error.message, code: error.code || 'MASTER_EXPORT_FAILED' });
    }
  }
  if (req.method === 'POST' && pathname === '/api/projects/sample') {
    const body = await readJson(req);
    if (!['mini-shop-cart', 'modular-commerce-demo', 'python-mini-cart'].includes(body.slug)) return sendJson(res, 404, { error: 'Unknown sample project.' });
    const project = store.createSampleProject(body.slug);
    return sendJson(res, 201, publicProject(project));
  }
  if (req.method === 'POST' && pathname === '/api/projects/import') {
    const body = await readJson(req);
    const files = validateFiles(body.files);
    const analysis = analyzeProject(files);
    const project = store.createProject({ name: body.name || 'Imported codebase', files, source: 'upload' });
    return sendJson(res, 201, { ...publicProject(project), compatibleRecipes: analysis.supportedRecipeIds });
  }
  if (req.method === 'POST' && pathname === '/api/projects/import-zip') {
    const body = await readJson(req);
    if (typeof body.archiveBase64 !== 'string' || body.archiveBase64.length > 2_800_000 || !/^[A-Za-z0-9+/]*={0,2}$/.test(body.archiveBase64)) {
      return sendJson(res, 400, { error: 'Provide a valid base64-encoded ZIP archive under the 2 MB archive limit.' });
    }
    const archive = Buffer.from(body.archiveBase64, 'base64');
    if (archive.toString('base64') !== body.archiveBase64.replace(/=+$/, '').padEnd(body.archiveBase64.length, '=')) {
      return sendJson(res, 400, { error: 'ZIP archive encoding is invalid.' });
    }
    let extractedFiles;
    try { extractedFiles = parseZip(archive); }
    catch (error) { return sendJson(res, 400, { error: error.message, code: 'INVALID_ZIP' }); }
    const files = validateFiles(extractedFiles);
    const analysis = analyzeProject(files);
    const safeName = String(body.name || 'Imported ZIP codebase').replace(/[\\/\0-\x1F]/g, ' ').trim().slice(0, 80) || 'Imported ZIP codebase';
    const project = store.createProject({ name: safeName, files, source: 'zip-upload' });
    return sendJson(res, 201, { ...publicProject(project), compatibleRecipes: analysis.supportedRecipeIds, importFormat: 'zip' });
  }
  if (req.method === 'POST' && pathname === '/api/projects/import-git') {
    const body = await readJson(req);
    const imported = await (services.importGitHubRepository || importGitHubRepository)(body.repositoryUrl);
    const files = validateFiles(imported.files);
    const safeName = String(body.name || `${imported.repository.owner}/${imported.repository.repository}`).replace(/[\\/\0-\x1F]/g, '  ').trim().slice(0, 80);
    const project = store.createProject({ name: safeName || imported.repository.repository, files, source: 'github-clone' });
    return sendJson(res, 201, { ...publicProject(project), importedFileCount: files.length, repository: imported.repository.url,  compatibleRecipes: project.analysis?.supportedRecipeIds || analyzeProject(files).supportedRecipeIds });
  }
  if (req.method === 'POST' && pathname === '/api/challenges/benchmark-proof') {
    const body = await readJson(req);
    const project = store.getProject(String(body.projectId || ''));
    if (!project) return sendJson(res, 404, { error: 'Project not found. Import a project or load the sample first.' });
    const seed = String(body.seed || 'forgebench-proof-001').trim();
    if (!seed || seed.length > 80) return sendJson(res, 400, { error: 'Proof seed must contain 1–80 characters.' });
    const { getCompatibleRecipes } = require('./recipes');
    const compatible = getCompatibleRecipes(project.files);
    if (!compatible.length) return sendJson(res, 422, { error: 'No compatible recipes are available for this codebase.', code:  'NO_COMPATIBLE_RECIPE' });
    const checks = [];
    for (const recipe of compatible) {
      const proofSeed = `${seed}:${recipe.id}`;
      const first = generateChallenge({ project, recipeId: recipe.id, difficulty: recipe.difficulty, seed: proofSeed });
      const second = generateChallenge({ project, recipeId: recipe.id, difficulty: recipe.difficulty, seed: proofSeed });
      const repeatable = first.id === second.id
        && first.deterministicKey === second.deterministicKey
        && first.referencePath === second.referencePath
        && first.patch === second.patch
        && first.testSource === second.testSource;
      const referenceTest = await (services.runTrustedFiles || runTrustedFiles)([
        { path: first.referencePath, content: first.referenceCode }
      ], first.testSource);
      const baselineTest = project.source === 'trusted-sample'
        ? await (services.runTrustedFiles || runTrustedFiles)(project.files, first.testSource)
        : null;
      checks.push({
        recipeId: recipe.id,
        title: recipe.title,
        difficulty: first.difficulty,
        repeatable,
        baselineFailsAsExpected: baselineTest ? !baselineTest.passed : null,
        baselineApplicable: Boolean(baselineTest),
        referencePasses: Boolean(referenceTest.passed),
        testsRun: referenceTest.testsRun ?? null,
        passedCount: referenceTest.passedCount ?? null,
        failures: referenceTest.failures ?? null
      });
    }
    const repeatability = checks.every((check) => check.repeatable);
    const referencesPass = checks.every((check) => check.referencePasses);
    const baselineProofApplicable = checks.some((check) => check.baselineApplicable);
    const baselineFailsAsExpected = baselineProofApplicable && checks.every((check) => !check.baselineApplicable || 
check.baselineFailsAsExpected);
    const distinctRecipes = new Set(checks.map((check) => check.recipeId)).size;
    const overall = repeatability && referencesPass && distinctRecipes === compatible.length && (!baselineProofApplicable ||  baselineFailsAsExpected);
    const generatedAt = new Date().toISOString();
    const reportText = (value) => String(value ?? '').replace(/[|\r\n]/g, ' ');
    const markdown = [
      '# ForgeBench Repeatability & Variety Proof',
      '',
      `- Project: ${reportText(project.name)}`,
      `- Project fingerprint: ${project.fingerprint}`,
      `- Seed prefix: ${reportText(seed)}`,
      `- Generated: ${generatedAt}`,
      `- Compatible recipes: ${compatible.length}`,
      `- Distinct recipes: ${distinctRecipes}`,
      `- Repeatability: ${repeatability ? 'PASS' : 'FAIL'}`,
      `- Baseline fails as expected: ${baselineProofApplicable ? (baselineFailsAsExpected ? 'PASS' : 'FAIL') : 'NOT CHECKED (imported repository requires Docker)'}`,
      `- Reference test suites: ${referencesPass ? 'ALL PASS' : 'FAILURES FOUND'}`,
      `- Overall: ${overall ? 'PASS' : 'FAIL'}`,
      '',
      '| Recipe | Difficulty | Repeatability | Baseline gap | Reference tests | Tests passed |',
      '|---|---|---:|---:|---:|---:|',
      ...checks.map((check) => `| ${check.recipeId} | ${check.difficulty} | ${check.repeatable ? 'PASS' : 'FAIL'} | ${check.baselineApplicable ? (check.baselineFailsAsExpected ? 'PASS' : 'FAIL') : 'N/A'} | ${check.referencePasses ? 'PASS' : 'FAIL'} | ${check.passedCount ?? 'n/a'} |`),
      '',
      'Each recipe is generated twice from the same codebase fingerprint and recipe-specific seed. The bundled trusted reference is then run  against that recipe’s generated test contract.',
      ''
    ].join('\n');
    return sendJson(res, 200, {
      name: 'ForgeBench Repeatability & Variety Proof',
      project: { id: project.id, name: project.name, fingerprint: project.fingerprint },
      seed,
      generatedAt,
      compatibleRecipeCount: compatible.length,
      distinctRecipes,
      repeatability,
      referencesPass,
      baselineProofApplicable,
      baselineFailsAsExpected: baselineProofApplicable ? baselineFailsAsExpected : null,
      overall,
      checks,
      markdown
    });
  }
  if (req.method === 'GET' && pathname === '/api/recipes') {
    const { recipes } = require('./recipes');
    return sendJson(res, 200, recipes.map(({ id, kind, title, summary, difficulty, requirements, acceptanceCriteria, publicTests,  hiddenTestCount }) => ({
      id, kind, title, summary, difficulty, requirements, acceptanceCriteria, publicTests, hiddenTestCount
    })));
  }
  if (req.method === 'POST' && pathname === '/api/challenges/synthesize') {
    const body = await readJson(req);
    const project = store.getProject(String(body.projectId || ''));
    if (!project) return sendJson(res, 404, { error: 'Project not found. Import or load a repository first.' });
    try {
      const challenge = services.synthesizeUniversalChallenge ? services.synthesizeUniversalChallenge(project, body.seed || 'forgebench-stage4') : await synthesizeChallenge(project, body.seed || 'forgebench-stage4', { mode: body.mode || 'auto' });
      store.saveChallenge(challenge);
      return sendJson(res, 201, publicChallenge(challenge));
    } catch (error) {
      return sendJson(res, error.status || 422, { error: error.message, code: error.code || 'SYNTHESIS_FAILED' });
    }
  }
  if (req.method === 'POST' && pathname === '/api/challenges/generate-multifile') {
    const body = await readJson(req);
    const project = store.getProject(String(body.projectId || ''));
    if (!project) return sendJson(res, 404, { error: 'Project not found. Load Modular Commerce Demo first.' });
    try {
      const challenge = generateMultiFileChallenge(project, body.seed || 'forgebench-multifile-001');
      store.saveChallenge(challenge);
      return sendJson(res, 201, publicChallenge(challenge));
    } catch (error) {
      return sendJson(res, error.code === 'UNSUPPORTED_MULTI_FILE_PROJECT' ? 422 : 400, { error: error.message, code: error.code });
    }
  }
  if (req.method === 'POST' && pathname === '/api/challenges/generate') {
    const body = await readJson(req);
    const project = store.getProject(String(body.projectId || ''));
    if (!project) return sendJson(res, 404, { error: 'Project not found. Import a project or load the sample first.' });
    try {
      const challenge = project.language === 'python'
        ? generatePythonChallenge(project, body.seed || 'forgebench-python-001')
        : generateChallenge({
          project,
          kind: body.kind || 'auto',
          difficulty: body.difficulty || 'medium',
          seed: body.seed || 'forgebench-demo'
        });
      store.saveChallenge(challenge);
      return sendJson(res, 201, publicChallenge(challenge));
    } catch (error) {
      return sendJson(res, error.code === 'NO_COMPATIBLE_RECIPE' ? 422 : 400, { error: error.message, code: error.code });
    }
  }
  const projectMatch = pathname.match(/^\/api\/projects\/([a-zA-Z0-9_-]+)$/);
  if (req.method === 'GET' && projectMatch) {
    const project = store.getProject(projectMatch[1]);
    return project ? sendJson(res, 200, publicProject(project)) : sendJson(res, 404, { error: 'Project not found.' });
  }
  if (req.method === 'GET' && pathname === '/api/challenges') {
    return sendJson(res, 200, store.listChallenges());
  }
  const intelligenceMatch = pathname.match(/^\/api\/projects\/([a-zA-Z0-9_-]+)\/intelligence$/);
  if (req.method === 'GET' && intelligenceMatch) {
    const project = store.getProject(intelligenceMatch[1]);
    if (!project) return sendJson(res, 404, { error: 'Project not found.' });
    const report = analyzeRepository(project.files || []);
    return sendJson(res, 200, { ...report, project: { id: project.id, name: project.name, fingerprint: project.fingerprint }, markdown:  intelligenceMarkdown(project, report) });
  }
  const challengeMatch = pathname.match(/^\/api\/challenges\/([a-zA-Z0-9_-]+)$/);
  if (req.method === 'GET' && challengeMatch) {
    const challenge = store.getChallenge(challengeMatch[1]);
    return challenge ? sendJson(res, 200, publicChallenge(challenge)) : sendJson(res, 404, { error: 'Challenge not found.' });
  }
  const verifyMatch = pathname.match(/^\/api\/challenges\/([a-zA-Z0-9_-]+)\/verify$/);
  if (req.method === 'POST' && verifyMatch) {
    const challenge = store.getChallenge(verifyMatch[1]);
    if (!challenge) return sendJson(res, 404, { error: 'Challenge not found.' });
    const project = store.getProject(challenge.projectId);
    if (!project) return sendJson(res, 404, { error: 'Project not found.' });
    const recipe = require('./recipes').findRecipe(challenge.recipeId);
    const isCustomChallenge = [MULTI_FILE_RECIPE_ID, 'python-percent-discount', 'universal-repository-synthesis'].includes(challenge.recipeId);
    if (!recipe && !isCustomChallenge) return sendJson(res, 404, { error: 'The recipe for this saved challenge is no longer available.', code:  'RECIPE_NOT_FOUND' });
    const testSource = challenge.testSource || recipe?.testSource;
    if (!testSource) return sendJson(res, 422, { error: 'Saved challenge has no executable test contract.', code: 'TEST_CONTRACT_MISSING' });
    const isPython = challenge.language === 'python';
    const trustedRunner = isPython ? (services.runTrustedPythonFiles || runTrustedPythonFiles) : (services.runTrustedFiles || runTrustedFiles);
    const untrustedRunner = isPython ? (services.runUntrustedPythonFiles || runUntrustedPythonFiles) : (services.runUntrustedFiles ||  runUntrustedFiles);
    let baseline;
    if (project.source === 'trusted-sample' || challenge.verificationStrategy === 'isolated-additive-module') {
      baseline = await trustedRunner(project.files, testSource);
    } else {
      try {
        baseline = await untrustedRunner(project.files, testSource);
      } catch (error) {
        return sendJson(res, error.code === 'SANDBOX_UNAVAILABLE' ? 503 : 400, { error: error.message, code: error.code || 'BASELINE_RUN_FAILED' });
      }
    }
    const referenceTargets = Array.isArray(challenge.referenceFiles) && challenge.referenceFiles.length
      ? challenge.referenceFiles
      : [{ path: challenge.referencePath, content: challenge.referenceCode }];
    const candidateReferenceFiles = mergeProjectFiles(project.files, referenceTargets);
    const reference = await trustedRunner(candidateReferenceFiles, testSource);
    const result = {
      challengeId: challenge.id,
      baseline,
      reference,
      baselineFailsAsExpected: !baseline.passed,
      referencePasses: reference.passed,
      overall: !baseline.passed && reference.passed,
      verifiedAt: new Date().toISOString()
    };
    challenge.status = result.overall ? 'reference-verified' : 'verification-failed';
    challenge.lastVerification = result;
    store.saveChallenge(challenge);
    store.saveRun({ challengeId: challenge.id, baselineFailsAsExpected: result.baselineFailsAsExpected, referencePasses: result.referencePasses, createdAt: result.verifiedAt });
    return sendJson(res, 200, result);
  }
  const evaluateMatch = pathname.match(/^\/api\/challenges\/([a-zA-Z0-9_-]+)\/evaluate$/);
  if (req.method === 'POST' && evaluateMatch) {
    const challenge = store.getChallenge(evaluateMatch[1]);
    if (!challenge) return sendJson(res, 404, { error: 'Challenge not found.' });
    const body = await readJson(req);
    const project = store.getProject(challenge.projectId);
    if (!project) return sendJson(res, 404, { error: 'Project not found.' });
    const submittedFiles = validateFiles(body.files);
    const requiredPaths = challenge.referencePaths || [challenge.referencePath];
    const missingPath = requiredPaths.find((filePath) => !submittedFiles.some((file) => file.path === filePath));
    if (missingPath) return sendJson(res, 400, { error: `Solution must include ${missingPath}.` });
    const files = validateFiles(mergeProjectFiles(project.files, submittedFiles));
    const execute = challenge.language === 'python'
      ? (services.runUntrustedPythonFiles || runUntrustedPythonFiles)
      : (services.runUntrustedFiles || runUntrustedFiles);
    try {
      const result = await execute(files, challenge.testSource);
      return sendJson(res, 200, {
        challengeId: challenge.id,
        passed: result.passed,
        exitCode: result.exitCode,
        timedOut: result.timedOut,
        stdout: result.stdout,
        stderr: result.stderr,
        sandbox: 'Docker: no network, memory/CPU/PID limits, read-only workspace, bounded execution time'
      });
    } catch (error) {
      return sendJson(res, error.code === 'SANDBOX_UNAVAILABLE' ? 503 : 400, { error: error.message, code: error.code || 'EVALUATION_ERROR' });
    }
  }
  const mutationMatch = pathname.match(/^\/api\/challenges\/([a-zA-Z0-9_-]+)\/mutation-score$/);
  if (req.method === 'POST' && mutationMatch) {
    const challenge = store.getChallenge(mutationMatch[1]);
    if (!challenge) return sendJson(res, 404, { error: 'Challenge not found.' });
    const project = store.getProject(challenge.projectId);
    if (!project) return sendJson(res, 404, { error: 'Project not found.' });
    const referenceFiles = Array.isArray(challenge.referenceFiles) && challenge.referenceFiles.length ? challenge.referenceFiles : [{ path:  challenge.referencePath, content: challenge.referenceCode }];
    const workspace = mergeProjectFiles(project.files, referenceFiles);
    const result = await scoreMutations({
      files: workspace,
      targetPath: challenge.referencePath,
      targetPaths: referenceFiles.map((file) => file.path),
      referenceCode: challenge.referenceCode,
      testSource: challenge.testSource,
      language: challenge.language || 'javascript',
      run: challenge.language === 'python' ? (services.runTrustedPythonFiles || runTrustedPythonFiles) : (services.runTrustedFiles ||  runTrustedFiles)
    });
    challenge.lastMutationScore = result;
    store.saveChallenge(challenge);
    return sendJson(res, 200, result);
  }
  const qualityMatch = pathname.match(/^\/api\/challenges\/([a-zA-Z0-9_-]+)\/quality-score$/);
  if (req.method === 'POST' && qualityMatch) {
    const challenge = store.getChallenge(qualityMatch[1]);
    if (!challenge) return sendJson(res, 404, { error: 'Challenge not found.' });
    const project = store.getProject(challenge.projectId);
    if (!project) return sendJson(res, 404, { error: 'Project not found.' });
    const result = await calculateQualityScore({ challenge, project, services });
    challenge.lastQualityScore = result;
    store.saveChallenge(challenge);
    return sendJson(res, 200, result);
  }
  const compareMatch = pathname.match(/^\/api\/challenges\/([a-zA-Z0-9_-]+)\/compare-models$/);
  if (req.method === 'POST' && compareMatch) {
    const challenge = store.getChallenge(compareMatch[1]);
    if (!challenge) return sendJson(res, 404, { error: 'Challenge not found.' });
    const project = store.getProject(challenge.projectId);
    if (!project) return sendJson(res, 404, { error: 'Project not found.' });
    const body = await readJson(req);
    try {
      const result = await compareModels({ challenge, project, mode: body.mode || 'mock', services, validateFiles });
      challenge.lastModelComparison = result;
      store.saveChallenge(challenge);
      store.saveModelRun({
        challengeId: challenge.id, projectId: project.id, mode: result.mode, generatedAt: result.generatedAt,
        challengeMutationScore: Number.isFinite(challenge.lastMutationScore?.mutationScore) ? challenge.lastMutationScore.mutationScore : null,
        results: (result.results || []).map(({ files, stdout, stderr, ...item }) => item)
      });
      return sendJson(res, 200, result);
    } catch (error) {
      return sendJson(res, error.status || (error.code === 'NO_MODELS_CONFIGURED' ? 503 : 400), { error: error.message, code: error.code ||  'MODEL_COMPARISON_FAILED' });
    }
  }
  return sendJson(res, 404, { error: 'API route not found.' });
}
function serveStatic(req, res, url) {
  let requested = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
  requested = path.normalize(requested).replace(/^([.][.][/\\])+/, '');
  const filePath = path.resolve(PUBLIC_DIR, `.${requested}`);
  if (!filePath.startsWith(`${PUBLIC_DIR}${path.sep}`) && filePath !== path.join(PUBLIC_DIR, 'index.html')) {
    res.writeHead(403); return res.end('Forbidden');
  }
  fs.readFile(filePath, (error, content) => {
    if (error) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data:; connect-src  'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
    });
    res.end(content);
  });
}
function mergeProjectFiles(projectFiles, submittedFiles) {
  const merged = new Map((projectFiles || []).map((file) => [file.path, file.content]));
  for (const file of submittedFiles || []) merged.set(file.path, file.content);
  return [...merged.entries()].map(([filePath, content]) => ({ path: filePath, content }));
}
const rateBuckets = new Map();
function timingSafeStringEqual(left, right) {
  const a = Buffer.from(String(left || ''));
  const b = Buffer.from(String(right || ''));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function enforceApiSecurity(req, res, url, services = {}) {
  if (!url.pathname.startsWith('/api/') || url.pathname === '/api/health') return true;
  const expectedKey = services.apiKey ?? process.env.FORGEBENCH_API_KEY;
  if (expectedKey) {
    const authorization = String(req.headers.authorization || '');
    const suppliedKey = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
    if (!timingSafeStringEqual(suppliedKey, expectedKey)) {
      sendJson(res, 401, { error: 'Authentication required. Enter the ForgeBench API key for this session.', code: 'AUTH_REQUIRED' });
      return false;
    }
  }
  const now = Date.now();
  const address = services.trustProxy && req.headers['x-forwarded-for']
    ? String(req.headers['x-forwarded-for']).split(',')[0].trim()
    : (req.socket.remoteAddress || 'unknown');
  const sensitive = /(?:benchmark-proof|mutation-score|quality-score|compare-models|evaluate|import-git|hackathon\/repositories\/import|hackathon\/tasks\/export)/.test(url.pathname);
  const writeRequest = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
  const limit = sensitive ? 8 : writeRequest ? 30 : 120;
  const windowMs = 60_000;
  const bucketKey = `${address}:${sensitive ? 'expensive' : writeRequest ? 'write' : 'read'}`;
  let bucket = rateBuckets.get(bucketKey);
  if (!bucket || now - bucket.startedAt >= windowMs) bucket = { startedAt: now, count: 0 };
  bucket.count += 1;
  rateBuckets.set(bucketKey, bucket);
  if (rateBuckets.size > 5000) {
    for (const [key, value] of rateBuckets) if (now - value.startedAt >= windowMs) rateBuckets.delete(key);
  }
  if (bucket.count > limit) {
    res.writeHead(429, { 'Retry-After': '60', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ error: 'Rate limit reached. Please wait a minute before trying again.', code: 'RATE_LIMITED' }));
    return false;
  }
  return true;
}
function createServer(services = {}) {
  return http.createServer(async (req, res) => {
    const requestStarted = process.hrtime.bigint();
    const originalWriteHead = res.writeHead.bind(res);
    res.writeHead = (...args) => {
      if (!res.headersSent) {
        const elapsedMs = Number(process.hrtime.bigint() - requestStarted) / 1e6;
        res.setHeader('Server-Timing', `app;dur=${elapsedMs.toFixed(1)}`);
        res.setHeader('X-Content-Type-Options', 'nosniff');
      }
      return originalWriteHead(...args);
    };
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    try {
      if (!enforceApiSecurity(req, res, url, services)) return;
      if (url.pathname.startsWith('/api/')) await handleApi(req, res, url, services);
      else if (req.method === 'GET' || req.method === 'HEAD') serveStatic(req, res, url);
      else sendJson(res, 405, { error: 'Method not allowed.' });
    } catch (error) {
      if (!res.headersSent) sendJson(res, error.status || 500, { error: error.message || 'Unexpected server error.' });
      else res.destroy();
    }
  });
}
if (require.main === module) {
  store.ensureStore();
  const server = createServer();
  const host = process.env.HOST || (process.env.PORT ? '0.0.0.0' : '127.0.0.1');
  server.listen(PORT, host, () => {
    console.log(`ForgeBench is running at http://${host}:${PORT}`);
  });
}
module.exports = { createServer, handleApi, validateFiles, mergeProjectFiles, enforceApiSecurity, timingSafeStringEqual, buildModelLeaderboard };
