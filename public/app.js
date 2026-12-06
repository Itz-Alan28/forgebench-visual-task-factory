const state = {
  projects: [],
  challenges: [],
  currentChallenge: null,
  sandboxReady: false,
  currentView: 'home',
  currentIntelligence: null,
  diagnostics: null,
  leaderboard: [],
  hackathon: { repositories: [], projectId: null, baseline: null }
};
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}
async function api(path, options = {}) {
  const { _retried = false, ...fetchOptions } = options;
  const headers = { 'Content-Type': 'application/json', ...(fetchOptions.headers || {}) };
  const sessionKey = window.sessionStorage.getItem('forgebench_api_key');
  if (sessionKey) headers.Authorization = `Bearer ${sessionKey}`;
  const response = await fetch(path, { ...fetchOptions, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok && response.status === 401 && data.code === 'AUTH_REQUIRED' && !_retried) {
    const entered = window.prompt('This ForgeBench server requires an API key. Enter the key configured by its owner:');
    if (entered) {
      window.sessionStorage.setItem('forgebench_api_key', entered.trim());
      return api(path, { ...options, _retried: true });
    }
  }
  if (!response.ok) {
    const error = new Error(data.error || `Request failed (${response.status})`);
    error.status = response.status;
    error.code = data.code;
    throw error;
  }
  return data;
}
function toast(message, type = 'success') {
  const node = document.createElement('div');
  node.className = `toast ${type === 'error' ? 'error' : ''}`;
  node.textContent = message;
  $('#toastRegion').append(node);
  window.setTimeout(() => node.remove(), 3600);
}
function setBusy(button, busy, label) {
  if (!button) return;
  if (busy) {
    button.dataset.originalText = button.innerHTML;
    button.disabled = true;
    button.textContent = label || 'Working…';
  } else {
    button.disabled = false;
    if (button.dataset.originalText) button.innerHTML = button.dataset.originalText;
  }
}
function navigate(view) {
  state.currentView = view;
  $$('.view').forEach((element) => element.classList.toggle('active', element.id === `view-${view}`));
  $$('.nav-item').forEach((element) => element.classList.toggle('active', element.dataset.view === view || (view === 'challenge-detail' &&  element.dataset.view === 'challenges')));
  const labels = { home: 'Overview', projects: 'Codebases', intelligence: 'Repository Intelligence', challenges: 'Challenges', validation:  'Validation runs', stage4: 'Stage 4 Lab', hackathon: 'Hackathon Hub', 'challenge-detail': 'Challenge detail' };
  $('#crumbCurrent').textContent = labels[view] || 'Overview';
  window.scrollTo(0, 0);
  if (view === 'projects') renderProjects();
  if (view === 'challenges') renderChallenges();
  if (view === 'validation') renderValidation();
  if (view === 'intelligence') {
    if (state.currentIntelligence && state.currentIntelligence.project?.id === $('#intelligenceProjectSelect')?.value) 
renderIntelligence(state.currentIntelligence);
  }
  if (view === 'stage4') loadStage4Lab();
  if (view === 'hackathon') loadHackathonHub();
}
function syncGeneratorEligibility() {
  const selected = state.projects.find((project) => project.id === $('#projectSelect')?.value);
  const isPython = String(selected?.language || '').toLowerCase().includes('python');
  if ($('#generateButton')) $('#generateButton').disabled = !selected;
  if ($('#benchmarkProofButton')) $('#benchmarkProofButton').disabled = !selected || isPython;
  if ($('#generateMultiFileButton')) $('#generateMultiFileButton').disabled = !selected || isPython;
  if ($('#synthesizeButton')) $('#synthesizeButton').disabled = !selected;
  if ($('#analyzeIntelligenceButton')) $('#analyzeIntelligenceButton').disabled = !($('#intelligenceProjectSelect')?.value); } function updateProjectSelect() {
  const select = $('#projectSelect');
  const current = select.value;
  select.innerHTML = state.projects.length
    ? state.projects.map((project) => `<option value="${escapeHtml(project.id)}">${escapeHtml(project.name)}</option>`).join('')
    : '<option value="">Load or import a codebase first</option>';
  if (state.projects.some((project) => project.id === current)) select.value = current;
  const intelligenceSelect = $('#intelligenceProjectSelect');
  if (intelligenceSelect) {
    const intelligenceCurrent = intelligenceSelect.value || select.value;
    intelligenceSelect.innerHTML = state.projects.length
      ? state.projects.map((project) => `<option value="${escapeHtml(project.id)}">${escapeHtml(project.name)}</option>`).join('')
      : '<option value="">Load or import a codebase first</option>';
    if (state.projects.some((project) => project.id === intelligenceCurrent)) intelligenceSelect.value = intelligenceCurrent;
  }
  syncGeneratorEligibility();
}
function renderStats(stats) {
  $('#statProjects').textContent = stats.projects ?? state.projects.length;
  $('#statChallenges').textContent = stats.challenges ?? state.challenges.length;
  $('#statRuns').textContent = stats.validationRuns ?? 0;
  $('#statVerified').textContent = stats.verifiedReferences ?? 0;
}
function renderRecent() {
  const host = $('#recentActivity');
  const items = state.challenges.slice(0, 4);
  host.innerHTML = items.length ? items.map((challenge) => `
    <button class="activity-item" data-open-challenge="${escapeHtml(challenge.id)}">
      <span class="activity-mark">⚑</span>
      <span class="item-main"><b>${escapeHtml(challenge.title)}</b><small>${escapeHtml(challenge.projectName)} · 
${escapeHtml(challenge.recipeId)} · ${new Date(challenge.generatedAt).toLocaleString()}</small></span>
      <span class="item-meta"><span class="pill ${escapeHtml(challenge.kind)}">${escapeHtml(challenge.kind)}</span><span class="pill  ${escapeHtml(challenge.difficulty)}">${escapeHtml(challenge.difficulty)}</span></span>
    </button>`).join('') : '<div class="empty-state compact"><span>⌁</span><p>Your generated challenges will appear here.</p></div>'; } function renderProjects() {
  const host = $('#projectList');
  host.innerHTML = state.projects.length ? state.projects.map((project) => `
    <article class="project-item">
      <span class="project-icon">⌘</span>
      <div class="project-details"><h3>${escapeHtml(project.name)}</h3><p>${escapeHtml(project.source === 'trusted-sample' ? 'Built-in trusted  sample' : 'Imported source · static inspection only')} · ${escapeHtml(project.createdAt ? new Date(project.createdAt).toLocaleString() : '')}</p>
      <div class="project-signals"><span>${project.analysis?.fileCount ?? 0} files</span><span>${escapeHtml((project.analysis?.languages ||  []).map((item) => item.name).join(', ') || 'Unknown language')}</span><span>${project.analysis?.supportedRecipeIds?.length || 0} compatible recipes</span></div></div>
      <button class="button button-secondary" data-select-project="${escapeHtml(project.id)}">Use project</button>
    </article>`).join('') : '<div class="empty-state"><span>⌘</span><p>No codebases yet. Load the Mini Shop Cart sample or inspect a project  folder.</p></div>';}function renderChallenges() {
  const host = $('#challengeList');
  const query = ($('#challengeSearch')?.value || '').trim().toLowerCase();
  const filtered = state.challenges.filter((challenge) => [challenge.title, challenge.recipeId, challenge.projectName, challenge.kind,  challenge.difficulty, ...(challenge.tags || [])].join(' ').toLowerCase().includes(query));
  if ($('#challengeCount')) $('#challengeCount').textContent = `${filtered.length} of ${state.challenges.length} challenges`;
  host.innerHTML = filtered.length ? filtered.map((challenge) => `
    <button class="challenge-item" data-open-challenge="${escapeHtml(challenge.id)}">
      <span class="activity-mark">⚑</span><span class="item-main"><b>${escapeHtml(challenge.title)}</b><small>${escapeHtml(challenge.projectName)} · ${escapeHtml(challenge.recipeId)} · ${escapeHtml(challenge.status || 'generated')}</small></span>
      <span class="item-meta"><span class="pill ${escapeHtml(challenge.kind)}">${escapeHtml(challenge.kind)}</span><span class="pill  ${escapeHtml(challenge.difficulty)}">${escapeHtml(challenge.difficulty)}</span></span>
    </button>`).join('') : `<div class="empty-state"><span>⚑</span><p>${query ? 'No challenges match this search.' : 'Generate your first coding task to create a challenge record.'}</p></div>`;}function renderValidation() {
  const verified = state.challenges.filter((challenge) => challenge.lastVerification);
  $('#validationList').innerHTML = verified.length ? verified.map((challenge) => `
    <article class="validation-item"><span class="activity-mark">✓</span><span class="item-main"><b>${escapeHtml(challenge.title)}</b><small>${escapeHtml(challenge.lastVerification.verifiedAt)} · ${escapeHtml(challenge.id)}</small></span><span class="pill ${challenge.lastVerification.overall ? 'easy' : 'hard'}">${challenge.lastVerification.overall ? 'REFERENCE VERIFIED' : 'CHECK FAILED'}</span><button class="text-button" data-open-challenge="${escapeHtml(challenge.id)}">Open →</button></article>`).join('') : '<div class="empty-state"><span>✓</span><p>No validation evidence yet. Open a challenge and run baseline/reference verification.</p></div>';}function renderIntelligence(report) {
  state.currentIntelligence = report;
  const summary = report.summary || {};
  const maxConnections = Math.max(1, ...(report.hotspots || []).map((item) => item.connections || 0));
  const hotspots = (report.hotspots || []).map((item) => `
    <div class="hotspot-row"><div class="hotspot-label"><b>${escapeHtml(item.path)}</b><span>${item.fanIn} in · ${item.fanOut} out ·  ${item.lines} lines</span></div><div class="hotspot-track"><span style="width:${Math.min(100, Math.round((item.connections / maxConnections) * 100))}%"></span></div></div>`).join('');
  const nodes = (report.nodes || []).map((node) => `
    <tr><td><b>${escapeHtml(node.path)}</b><small>${escapeHtml(node.language)}</small></td><td>${node.lines}</td><td>${node.functionCount}</td><td>${node.classCount}</td><td>${node.fanIn} / ${node.fanOut}</td><td>${node.todoCount}</td></tr>`).join('');
  const edges = (report.edges || []).map((edge) => `<div class="dependency-edge"><span>${escapeHtml(edge.from)}</span><b>→</b><span>${escapeHtml(edge.to)}</span></div>`).join('');
  const risks = (report.riskSignals || []).map((signal) => `
    <article class="signal-card ${signal.severity === 'high' ? 'signal-high' : 'signal-medium'}"><div><span class="pill ${signal.severity ===  'high' ? 'hard' : 'medium'}">${escapeHtml(signal.severity)}</span><b>${escapeHtml(signal.title)}</b></div><small>${escapeHtml(signal.file)}</small><p>${escapeHtml(signal.explanation)}</p></article>`).join('');
  const recommendations = (report.recommendations || []).map((item) => `
    <article class="recommendation-card"><span class="pill ${item.priority === 'high' ? 'hard' : item.priority === 'medium' ? 'medium' :  'easy'}">${escapeHtml(item.priority)}</span><div><b>${escapeHtml(item.title)}</b><p>${escapeHtml(item.detail)}</p></div></article>`).join('');
  const cycles = (report.dependencyCycles || []).map((cycle) => `<div class="cycle-item">${cycle.map(escapeHtml).join(' <b>↔</b>  ')}</div>`).join('');
  const orphans = (report.orphanFiles || []).map((file) => `<span class="file-chip">${escapeHtml(file)}</span>`).join('');
  const languageList = (report.languageBreakdown || []).map((item) => `<span class="file-chip">${escapeHtml(item.language)} ·  ${item.count}</span>`).join('');
  $('#intelligenceResults').innerHTML = `
    <div class="intelligence-summary-grid">
      <article class="intelligence-stat health-stat"><small>STATIC HEALTH INDEX</small><strong>${summary.healthIndex == null ? 'N/A' :  summary.healthIndex}<em>${summary.healthIndex == null ? '' : '/100'}</em></strong><span>${escapeHtml(summary.healthLabel || 'Not scored')}</span></article>
      <article class="intelligence-stat"><small>SOURCE FILES</small><strong>${summary.sourceFiles ?? 0}</strong><span>${summary.totalLines ?? 0} total lines</span></article>
      <article class="intelligence-stat"><small>LOCAL DEPENDENCIES</small><strong>${summary.resolvedLocalImports ?? 
0}</strong><span>${summary.unresolvedRelativeImports ?? 0} unresolved</span></article>
      <article class="intelligence-stat"><small>REVIEW SIGNALS</small><strong>${summary.riskSignals ?? 0}</strong><span>${summary.dependencyCycles ?? 0} dependency cycles</span></article>
    </div>
    <div class="intelligence-report-actions"><div><div class="eyebrow">${escapeHtml(report.engine)} · ${escapeHtml(report.engineVersion)}</div><p
 class="method-note">${escapeHtml(report.scope)}</p></div><div><button class="button button-secondary" id="downloadIntelligenceJson">Export  JSON</button> <button class="button button-primary" id="downloadIntelligenceMarkdown">Export Markdown</button></div></div>
    <div class="intelligence-grid">
      <section class="panel"><div class="panel-heading"><h3>Dependency hotspots</h3><small>CONNECTION COUNTS</small></div>${hotspots || '<p  class="method-note">No JavaScript/TypeScript dependency graph was detected.</p>'}</section>
      <section class="panel"><div class="panel-heading"><h3>Repository languages</h3><small>FILE COUNTS</small></div><div  class="chip-list">${languageList || '<span class="file-chip">No recognized source files</span>'}</div><div class="panel-heading spacer-heading"><h3>Detected entrypoints</h3></div><div class="chip-list">${(report.entrypoints || []).map((file) => `<span class="file-chip">${escapeHtml(file)}</span>`).join('') || '<span class="file-chip">No conventional entrypoint detected</span>'}</div></section>
    </div>
    <section class="panel"><div class="panel-heading"><h3>Module dependency map</h3><small>${(report.edges || []).length} RESOLVED  EDGES</small></div><div class="dependency-list">${edges || '<p class="method-note">No relative source-to-source imports were resolved. External package imports are counted but are not drawn in this map.</p>'}</div></section>
    <div class="intelligence-grid">
      <section class="panel"><div class="panel-heading"><h3>Review signals</h3><small>HEURISTIC FLAGS · ${risks ? report.riskSignals.length :  0}</small></div>${risks || '<p class="method-note">No configured review signals were detected. This does not certify that the code is secure.</p>'}</section>
      <section class="panel"><div class="panel-heading"><h3>Recommended next steps</h3><small>RULE-BASED</small></div><div  class="recommendation-list">${recommendations}</div></section>
    </div>
    ${cycles ? `<section class="panel"><div class="panel-heading"><h3>Dependency cycles</h3><small>${report.dependencyCycles.length} CYCLE  GROUPS</small></div>${cycles}</section>` : ''}
    ${orphans ? `<section class="panel"><div class="panel-heading"><h3>Unreferenced modules</h3><small>${report.orphanFiles.length}  FILES</small></div><div class="chip-list">${orphans}</div><p class="method-note">These may be valid framework entrypoints or dynamic modules that static import scanning cannot recognize.</p></section>` : ''}
    <section class="panel"><div class="panel-heading"><h3>Source file metrics</h3><small>${(report.nodes || []).length} FILES</small></div><div class="table-scroll"><table class="module-table"><thead><tr><th>FILE</th><th>LINES</th><th>FUNCTION HINTS</th><th>CLASSES</th><th>IN / OUT</th><th>TODO</th></tr></thead><tbody>${nodes || '<tr><td colspan="6">No supported source files in this project.</td></tr>'}</tbody></table></div></section>
    <section class="panel methodology-panel"><div class="panel-heading"><h3>How this score works</h3><small>TRANSPARENT  MODEL</small></div><p>${escapeHtml(report.methodology?.healthIndex || '')}</p><ul>${(report.methodology?.limitations || []).map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul><b>Important:</b> This is a heuristic maintainability signal, not a formal security audit or proof of correctness.</section>`;
  $('#downloadIntelligenceJson').addEventListener('click', () => {
    const { markdown, ...jsonReport } = report;
    downloadJson(`forgebench-intelligence-${report.project.id}.json`, jsonReport);
  });
  $('#downloadIntelligenceMarkdown').addEventListener('click', () => downloadText(`forgebench-intelligence-${report.project.id}.md`,  report.markdown || 'No report available.'));}async function runRepositoryIntelligence() {
  const projectId = $('#intelligenceProjectSelect').value;
  if (!projectId) return toast('Load or import a codebase first.', 'error');
  const button = $('#analyzeIntelligenceButton');
  setBusy(button, true, 'Analyzing modules…');
  $('#intelligenceResults').innerHTML = '<div class="empty-state"><span>◎</span><p>Inspecting files, local dependencies and review  signals…</p></div>';
  try {
    const report = await api(`/api/projects/${encodeURIComponent(projectId)}/intelligence`);
    renderIntelligence(report);
    toast(`Repository scan complete: ${report.summary.sourceFiles} source files inspected.`);
  } catch (error) {
    $('#intelligenceResults').innerHTML = `<div class="empty-state"><span>!</span><p>${escapeHtml(error.message)}</p></div>`;
    toast(error.message, 'error');
  } finally {
    setBusy(button, false);
  }
}
function renderChallengeDetail(challenge, result = challenge.lastVerification) {
  state.currentChallenge = challenge;
  $('#detailId').textContent = challenge.id;
  const requirements = (challenge.requirements || []).map((item, index) => `<li><span class="list-bullet">${index + 
1}</span><span>${escapeHtml(item)}</span></li>`).join('');
  const criteria = (challenge.acceptanceCriteria || []).map((item) => `<li><span class="list-bullet">✓</span><span>${escapeHtml(item)}</span></li>`).join('');
  const tests = (challenge.publicTests || []).map((item) => `<div class="test-row"><span class="test-check">✓</span>${escapeHtml(item)}</div>`).join('');
  const referenceFiles = Array.isArray(challenge.referenceFiles) && challenge.referenceFiles.length
    ? challenge.referenceFiles : [{ path: challenge.referencePath, content: challenge.referenceCode }];
  const referenceBlocks = referenceFiles.map((file, index) => `
    <div class="code-window"><div class="code-toolbar"><span>${escapeHtml(file.path)}</span><button type="button" 
data-copy-reference="${index}">Copy code</button></div><pre><code>${escapeHtml(file.content)}</code></pre></div>`).join('<div  class="file-gap"></div>');
  const solutionEditors = referenceFiles.map((file, index) => `
    <label class="field"><span>SUBMITTED FILE · ${escapeHtml(file.path)}</span><textarea class="solution-editor solution-file-editor"  data-path="${escapeHtml(file.path)}" rows="${referenceFiles.length > 1 ? 9 : 12}" spellcheck="false" placeholder="Paste the complete candidate implementation for ${escapeHtml(file.path)}…"></textarea></label>`).join('');
  const resultHtml = result ? `
    <div class="verify-results">
      <div class="result-line ${result.baselineFailsAsExpected ? 'pass' : 'fail'}"><span class="result-symbol">${result.baselineFailsAsExpected ? '✓' : '!'}</span><b>Baseline ${result.baselineFailsAsExpected ? 'failed as expected' : 'did not fail'}</b></div>
      <div class="result-line ${result.referencePasses ? 'pass' : 'fail'}"><span class="result-symbol">${result.referencePasses ? '✓' :  '!'}</span><b>Reference ${result.referencePasses ? 'passed' : 'failed'}</b></div>
      <div class="result-line ${result.overall ? 'pass' : 'fail'}"><span class="result-symbol">${result.overall ? '✓' :  '!'}</span><b>${result.overall ? 'Challenge integrity verified' : 'Challenge needs investigation'}</b></div>
      <details><summary class="text-button">Show raw test output</summary><pre class="result-log">${escapeHtml((result.baseline?.stdout || '') + (result.baseline?.stderr || '') + '\n--- REFERENCE ---\n' + (result.reference?.stdout || '') + (result.reference?.stderr || ''))}</pre></details>
    </div>` : '<p class="method-note">No verification has been run yet. ForgeBench will run the original baseline and trusted reference with the same generated test contract.</p>';
  const mutationSummary = challenge.lastMutationScore ? `<p class="method-note">Last mutation score: <b>${challenge.lastMutationScore.mutationScore ?? 'N/A'}%</b> (${challenge.lastMutationScore.killedMutants}/${challenge.lastMutationScore.totalMutants} mutants killed).</p>` : '<p class="method-note">Mutation testing deliberately alters the trusted reference and checks whether the test suite detects each change.</p>';
  const qualitySummary = challenge.lastQualityScore ? `<p class="method-note">Last quality score: <b>${challenge.lastQualityScore.score}/100</b> — ${escapeHtml(challenge.lastQualityScore.rating)}.</p>` : '<p class="method-note">Quality scoring combines executable baseline/reference/repeatability/mutation evidence and specification completeness.</p>';
  $('#challengeDetail').innerHTML = `
    <section class="detail-hero"><div class="eyebrow">${escapeHtml(challenge.language || 'javascript').toUpperCase()} ENGINEERING TASK ·  ${escapeHtml(challenge.recipeId)}</div><h1>${escapeHtml(challenge.title)}</h1><p>${escapeHtml(challenge.summary)}</p><span class="pill ${escapeHtml(challenge.kind)}">${escapeHtml(challenge.kind)}</span><span class="pill ${escapeHtml(challenge.difficulty)}">${escapeHtml(challenge.difficulty)}</span><span class="pill">SEED ${escapeHtml(challenge.seed)}</span><span class="pill">${referenceFiles.length} TARGET FILE${referenceFiles.length === 1 ? '' : 'S'}</span></section>
    <div class="detail-actions"><button class="button button-primary" id="verifyButton">Run baseline + reference checks  <span>→</span></button><button class="button button-secondary" id="downloadChallengeButton">Export task JSON</button><button class="button button-secondary" id="downloadMarkdownButton">Export task Markdown</button><button class="button button-secondary" id="downloadPatchButton">Download reference patch</button><button class="button button-secondary" id="downloadReferenceButton">Download reference file${referenceFiles.length > 1 ? 's' : ''}</button></div>
    <div class="detail-grid">
      <div>
        <section class="panel"><div class="panel-heading"><h3>Task requirements</h3><small>${challenge.requirements.length}  REQUIREMENTS</small></div><ul class="requirement-list">${requirements}</ul></section>
        <section class="panel"><div class="panel-heading"><h3>Acceptance criteria</h3><small>DEFINITION OF DONE</small></div><ul  class="criteria-list">${criteria}</ul></section>
        <section class="panel"><div class="panel-heading"><h3>Reference implementation</h3><small>${referenceFiles.length}  FILE${referenceFiles.length === 1 ? '' : 'S'}</small></div><p class="method-note">${escapeHtml(challenge.referenceNotes || '')}</p>${referenceBlocks}</section>
      </div>
      <div>
        <section class="panel"><div class="panel-heading"><h3>Test contract</h3><small>${challenge.publicTests.length} PUBLIC ·  ${challenge.hiddenTestCount} HIDDEN</small></div><div class="test-list">${tests}</div><div class="hidden-note">Hidden tests are executed server-side and are not included in the challenge view. Their count is disclosed; their implementation is withheld.</div><div class="panel-heading" style="margin-top:17px"><h3>Test command</h3></div><div class="code-window"><div class="code-toolbar"><span>${challenge.language === 'python' ? 'PYTHON UNITTEST' : 'NODE TEST RUNNER'}</span></div><pre>${escapeHtml(challenge.testCommand)}</pre></div></section>
        <section class="panel"><div class="panel-heading"><h3>Validation evidence</h3><small>${result ? 'LATEST RUN' : 'NOT  RUN'}</small></div>${resultHtml}<button class="button button-primary verify-button" id="verifyButtonSecondary">${result ? 'Run checks again' : 'Verify reference solution'}</button></section>
        <section class="panel"><div class="panel-heading"><h3>Mutation testing</h3><small>TEST STRENGTH</small></div>${mutationSummary}<button  class="button button-secondary" id="mutationButton">Run mutation score</button><div id="mutationResults"></div></section>
        <section class="panel"><div class="panel-heading"><h3>Challenge quality scorecard</h3><small>0–100 · EVIDENCE 
BASED</small></div>${qualitySummary}<button class="button button-secondary" id="qualityButton">Calculate quality score</button><div  id="qualityResults"></div></section>
        <section class="panel"><div class="panel-heading"><h3>Compare AI models</h3><small>OPTIONAL · BYO SERVER KEYS</small></div><p  class="method-note">Mock mode demonstrates the comparison pipeline. Live mode uses server-configured Gemini/OpenAI-compatible API keys and sends task/source context to those providers. Candidate code is only executed in Docker.</p><label class="field"><span>COMPARISON MODE</span><select id="modelMode"><option value="mock">Offline mock demo (not real model results)</option><option value="live">Live configured providers</option></select></label><button class="button button-secondary" id="compareModelsButton">Compare AI models</button><div id="modelComparisonResults"></div></section>
        <section class="panel"><div class="panel-heading"><h3>Evaluate a candidate solution</h3><small>${state.sandboxReady ? 'DOCKER SANDBOX  READY' : 'DOCKER REQUIRED'}</small></div><p class="method-note">Submit complete contents for every target file. Candidate code runs in the restricted Docker runner; it is never executed on the host.</p>${solutionEditors}<button class="button button-primary verify-button" id="evaluateSolutionButton" ${state.sandboxReady ? '' : 'disabled'}>Evaluate submitted solution</button><div class="method-note sandbox-note">${state.sandboxReady ? 'Network disabled · memory/CPU/PID limits · read-only workspace · execution timeout' : 'Docker is unavailable on this host. Candidate execution remains disabled.'}</div><div id="solutionResult"></div></section>
      </div>
    </div>`;
  $('#verifyButton').addEventListener('click', verifyCurrentChallenge);
  $('#verifyButtonSecondary').addEventListener('click', verifyCurrentChallenge);
  $('#evaluateSolutionButton').addEventListener('click', evaluateCurrentSolution);
  $('#mutationButton').addEventListener('click', runMutationScore);
  $('#qualityButton').addEventListener('click', runQualityScore);
  $('#compareModelsButton').addEventListener('click', compareCurrentChallengeModels);
  $$('[data-copy-reference]').forEach((button) => button.addEventListener('click', async () => {
    await navigator.clipboard.writeText(referenceFiles[Number(button.dataset.copyReference)].content);
    toast('Reference code copied.');
  }));
  $('#downloadChallengeButton').addEventListener('click', () => downloadJson(`${challenge.id}.json`, {
    id: challenge.id, title: challenge.title, summary: challenge.summary, kind: challenge.kind,
    language: challenge.language || 'javascript', difficulty: challenge.difficulty, seed: challenge.seed,
    requirements: challenge.requirements, acceptanceCriteria: challenge.acceptanceCriteria,
    publicTests: challenge.publicTests, hiddenTestCount: challenge.hiddenTestCount,
    referenceFiles, testCommand: challenge.testCommand
  }));
  $('#downloadMarkdownButton').addEventListener('click', () => downloadText(`${challenge.id}.md`, challengeMarkdown(challenge)));
  $('#downloadPatchButton').addEventListener('click', () => downloadText(`${challenge.id}.patch`, challenge.patch || 'No reference patch is  available for this task.'));
  $('#downloadReferenceButton').addEventListener('click', () => referenceFiles.forEach((file) => downloadText(file.path.split('/').pop(),  file.content)));}function renderMutationResults(result) {
  const perFileHtml = Array.isArray(result.perFile) && result.perFile.length > 1
    ? `<div class="mutation-perfile">${result.perFile.map((f) => `<div class="result-line"><b>${escapeHtml(f.path)}</b><small>${f.killedMutants}/${f.totalMutants} killed (${f.mutationScore ?? 'N/A'}%)</small></div>`).join('')}</div>` : '';
  $('#mutationResults').innerHTML = `<div class="evidence-score"><strong>${result.mutationScore === null ? 'N/A' : 
`${result.mutationScore}%`}</strong><span>${result.killedMutants}/${result.totalMutants} mutants killed · ${result.survivingMutants}  survived</span></div><div class="mutation-list">${perFileHtml}${(result.results || []).map((item) => `<div class="result-line ${item.killed ? 'pass' : 'fail'}"><span class="result-symbol">${item.killed ? '✓' : '!'}</span><b>${escapeHtml(item.id)}</b><small>${item.killed ? 'KILLED' : 'SURVIVED'}</small></div>`).join('')}</div><p class="method-note">${escapeHtml(result.methodology)}</p>`;}function renderQualityResults(result) {
  $('#qualityResults').innerHTML = `<div class="evidence-score"><strong>${result.score}/100</strong><span>${escapeHtml(result.rating)} ·  ${result.complete ? 'All evidence available' : 'Some evidence unavailable'}</span></div><div class="score-component-list">${(result.components || []).map((item) => `<div class="score-component"><b>${escapeHtml(item.label)}</b><span>${item.earned}/${item.possible} · ${escapeHtml(item.status)}</span><small>${escapeHtml(item.evidence)}</small></div>`).join('')}</div><p class="method-note">${escapeHtml(result.methodology)}</p>`;}function formatUnifiedDiff(text) {
  return String(text || '').split('\n').map((line) => {
    const safe = escapeHtml(line);
    if (line.startsWith('+') && !line.startsWith('+++')) return `<span class="diff-add">${safe}</span>`;
    if (line.startsWith('-') && !line.startsWith('---')) return `<span class="diff-del">${safe}</span>`;
    if (line.startsWith('@@')) return `<span class="diff-hunk">${safe}</span>`;
    return safe;
  }).join('\n');
}
function renderModelComparison(result) {
  const cards = (result.results || []).map((item) => `<div class="model-result"><b>${escapeHtml(item.model)}</b><span class="pill ${item.passed === true ? 'easy' : item.passed === false ? 'hard' : 'medium'}">${item.passed === true ? 'PASS' : item.passed === false ? 'FAIL' : 'NOT RUN'}</span><small>${escapeHtml(item.error || item.note || item.execution || '')} · ${item.latencyMs == null ? 'latency N/A' : `${item.latencyMs} ms`}</small></div>`).join('');
  const diffs = (result.diffs || []).map((diff) => `<details class="diff-card" open><summary>${escapeHtml(diff.path)} ·  ${escapeHtml(diff.leftModel)} vs ${escapeHtml(diff.rightModel)}</summary><pre class="unified-diff">${formatUnifiedDiff(diff.unified)}</pre></details>`).join('');
  $('#modelComparisonResults').innerHTML = `<div class="evidence-score"><strong>${result.passRate === null ? 'N/A' : 
`${result.passRate}%`}</strong><span>Pass rate across executed comparisons · ${result.modelsExecuted}/${result.modelsRequested}  executed</span></div>${cards}<div class="model-diff-viewer"><b>Unified output diff</b>${diffs || '<p class="method-note">A diff appears when at least two model outputs are available.</p>'}</div><p class="method-note">${escapeHtml(result.warning || '')}</p>`;}function challengeMarkdown(challenge) {
  const list = (items) => (items || []).map((item) => `- ${item}`).join('\n');
  return `# ${challenge.title}\n\n${challenge.summary}\n\n- **Task ID:** ${challenge.id}\n- **Recipe:** ${challenge.recipeId}\n- **Category:**  ${challenge.kind}\n- **Difficulty:** ${challenge.difficulty}\n- **Seed:** ${challenge.seed}\n- **Language:** ${challenge.language || 'javascript'}\n- **Reference files:** ${(challenge.referencePaths || [challenge.referencePath]).join(', ')}\n\n## Requirements\n\n${list(challenge.requirements)}\n\n## Acceptance criteria\n\n${list(challenge.acceptanceCriteria)}\n\n## Public test contract\n\n${list(challenge.publicTests)}\n\nHidden tests: ${challenge.hiddenTestCount}\n\n## Verification\n\nRun \`${challenge.testCommand}\` in the configured trusted runner. Candidate code requires the optional Docker sandbox.\n`;}function renderDiagnostics(data) {
  state.diagnostics = data;
  const labels = { node: 'Node.js runtime', python: 'Python 3', git: 'Git client', docker: 'Docker + runner image', harbor: 'Harbor CLI (0.25.x)', sqlite: 'SQLite data store', llm: 'LLM provider keys' };
  const rows = Object.entries(labels).map(([key, label]) => {
    const check = data.checks?.[key] || {};
    let ok = check.ok;
    let detail = check.version || check.engine || '';
    if (key === 'llm') { ok = Boolean(check.gemini || check.openai); detail = `Gemini ${check.gemini ? 'configured' : 'not set'} · OpenAI  ${check.openai ? 'configured' : 'not set'}`; }
    if (key === 'docker') detail = check.runner || check.version || 'Runner image unavailable';
    if (key === 'sqlite') detail = check.writable ? 'Writable database directory' : 'Database directory not writable';
    return `<div class="diagnostic-row"><span class="diagnostic-state ${ok ? 'good' : 'warn'}">${ok ? '✓' : 
'!'}</span><span><b>${label}</b><small>${escapeHtml(detail || (ok ? 'Available' : 'Not available'))}</small></span><strong>${ok ? 'READY' :  'OPTIONAL / CHECK'}</strong></div>`;
  }).join('');
  $('#diagnosticsPanel').innerHTML = `${rows}<p class="method-note">Engine uptime: ${data.checks?.process?.uptimeSeconds ?? 'N/A'} seconds ·  Memory: ${data.checks?.process?.memoryMb ?? 'N/A'} MB. Core readiness: ${data.coreReady ? 'READY' : 'CHECK REQUIRED'} · Docker runner: ${data.runnerReady ? 'READY' : 'NOT AVAILABLE'}. Candidate execution is separately gated by Docker.</p>`;}function renderLeaderboard(data) {
  state.leaderboard = data.leaderboard || [];
  $('#modelLeaderboard').innerHTML = state.leaderboard.length ? state.leaderboard.map((item) => `<div class="leaderboard-row"><div><b>${escapeHtml(item.model)}</b><small>${escapeHtml(item.provider)} · ${item.attempts} attempts · ${item.evaluated} evaluated</small></div><div class="leaderboard-metrics"><span>${item.passRate == null ? 'N/A' : `${item.passRate}%`}<small>pass</small></span><span>${item.averageLatencyMs == null ? 'N/A' : `${item.averageLatencyMs} ms`}<small>latency</small></span><span>${item.mutationKillRate == null ? 'N/A' : `${item.mutationKillRate}%`}<small>linked mutation</small></span><span>${item.rejectedCount + item.refusalCount}<small>reject/refuse</small></span></div></div>`).join('') : '<div class="empty-state compact"><p>No persistent model results yet. Run a model comparison from a challenge to populate the leaderboard.</p></div>';}async function loadStage4Lab() {
  try {
    const [diagnostics, leaderboard, runs] = await Promise.all([api('/api/sandbox/status'), api('/api/models/leaderboard'),  api('/api/models/runs')]);
    renderDiagnostics(diagnostics);
    renderLeaderboard(leaderboard);
    $('#modelRunHistory').innerHTML = runs.length ? runs.slice(0, 12).map((run) => `<div class="history-row"><b>${escapeHtml(run.mode ||  'unknown').toUpperCase()}</b><span>${escapeHtml(run.challengeId || '')}</span><small>${escapeHtml(run.generatedAt || '')} · ${(run.results || []).length} model entries</small></div>`).join('') : '<div class="empty-state compact"><p>No model benchmark history yet.</p></div>';
  } catch (error) { $('#diagnosticsPanel').innerHTML = `<p class="result-line fail">${escapeHtml(error.message)}</p>`; } } async function loadHackathonHub() {
  try {
    const data = await api('/api/hackathon/repositories');
    state.hackathon.repositories = data.repositories || [];
    const select = $('#hackathonRepositorySelect');
    if (select) {
      const current = select.value;
      select.innerHTML = state.hackathon.repositories.map((repo) => `<option value="${escapeHtml(repo.id)}">${escapeHtml(repo.name)} ·  ${escapeHtml(repo.language)} · ${escapeHtml(repo.defaultBranch)}</option>`).join('');
      if (state.hackathon.repositories.some((repo) => repo.id === current)) select.value = current;
      else if (!current && state.hackathon.repositories.length) select.value = state.hackathon.repositories[0].id;
    }
    if (!state.hackathon.baseline) {
      const savedHack = state.projects.find((p) => p.hackathonRepository && p.hackathonRepository.commitVerified);
      if (savedHack) { state.hackathon.projectId = savedHack.id; state.hackathon.baseline = savedHack.hackathonRepository; }
    }
    renderHackathonBaseline();
  } catch (error) {
    $('#hackathonBaseline').innerHTML = `<p class="result-line fail">${escapeHtml(error.message)}</p>`;
  }
}
function renderHackathonBaseline() {
  const host = $('#hackathonBaseline');
  if (!host) return;
  const baseline = state.hackathon.baseline;
  if (!baseline) {
    host.innerHTML = '<div class="empty-state compact"><p>Choose one of the compulsory repositories and clone it to record a verified baseline  commit.</p></div>';
    $('#hackathonExportButton').disabled = true;
    return;
  }
  host.innerHTML = `<div class="baseline-card"><div class="baseline-status"><span class="diagnostic-state 
good">✓</span><b>${escapeHtml(baseline.repositoryName)}</b><span class="pill easy">BASELINE VERIFIED</span></div><div class="mono  baseline-sha">${escapeHtml(baseline.commitSha)}</div><div class="baseline-meta"><span>Branch: ${escapeHtml(baseline.branch)}</span><span>Imported
 files: ${baseline.collection?.fileCount ?? 'N/A'}</span><span>Working tree: ${baseline.workingTreeClean ? 'clean' : 'not  clean'}</span></div><small>Verified ${escapeHtml(baseline.verifiedAt || '')}</small></div>`;
  $('#hackathonExportButton').disabled = !state.hackathon.projectId;
}
async function importHackathonRepository() {
  const button = $('#hackathonImportButton');
  const repositoryId = $('#hackathonRepositorySelect').value;
  if (!repositoryId) return toast('Choose a compulsory repository first.', 'error');
  setBusy(button, true, 'Cloning and verifying commit…');
  $('#hackathonBaseline').innerHTML = '<div class="empty-state compact"><p>Cloning repository and verifying the exact Git commit. This requires network access on the machine running ForgeBench.</p></div>';
  try {
    const result = await api('/api/hackathon/repositories/import', { method: 'POST', body: JSON.stringify({ repositoryId }) });
    state.hackathon.projectId = result.id;
    state.hackathon.baseline = result.baseline;
    await loadData();
    renderHackathonBaseline();
    const suggested = state.hackathon.repositories.find((item) => item.id === repositoryId);
    $('#hackathonTaskTitle').value = suggested?.taskTitle || '';
    $('#hackathonExportFeedback').textContent = `${result.importedFileCount} supported text files imported into the ForgeBench workspace.`;
    toast(`Verified ${result.repository || result.name} at ${result.baseline.commitSha.slice(0, 12)}.`);
  } catch (error) {
    state.hackathon.baseline = null;
    state.hackathon.projectId = null;
    renderHackathonBaseline();
    $('#hackathonExportFeedback').textContent = error.message;
    toast(error.message, 'error');
  } finally { setBusy(button, false); }
}
async function downloadHarborTask() {
  const button = $('#hackathonExportButton');
  if (!state.hackathon.projectId || !state.hackathon.baseline?.commitVerified) return toast('Import a compulsory repository and verify its  baseline first.', 'error');
  setBusy(button, true, 'Packaging Harbor task…');
  $('#hackathonExportFeedback').textContent = 'Generating task.toml, Docker environment, reference implementation, verifier and synthetic SVG  fixture…';
  try {
    const headers = { 'Content-Type': 'application/json' };
    const sessionKey = window.sessionStorage.getItem('forgebench_api_key');
    if (sessionKey) headers.Authorization = `Bearer ${sessionKey}`;
    const response = await fetch('/api/hackathon/tasks/export', {
      method: 'POST', headers,
      body: JSON.stringify({ projectId: state.hackathon.projectId, title: $('#hackathonTaskTitle').value.trim(), seed: 
$('#hackathonTaskSeed').value.trim() })
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || `Harbor export failed (${response.status}).`);
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `ForgeBench_Harbor_${state.hackathon.baseline.repositoryId}.zip`;
    document.body.append(anchor); anchor.click(); anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
    const taskId = response.headers.get('X-ForgeBench-Task-Id') || 'Harbor task';
    $('#hackathonExportFeedback').textContent = `Downloaded ${taskId}. Baseline: ${state.hackathon.baseline.commitSha}. Run the package with  Harbor 0.25.x and Docker before submission.`;
    toast('Harbor task ZIP generated. External Harbor/Docker execution is still required.');
  } catch (error) {
    $('#hackathonExportFeedback').textContent = error.message;
    toast(error.message, 'error');
  } finally { setBusy(button, false); }
}
async function exportBenchmarkBundle() {
  const button = $('#exportBenchmarkButton');
  setBusy(button, true, 'Preparing JSONL + manifest…');
  try {
    const headers = {};
    const sessionKey = window.sessionStorage.getItem('forgebench_api_key');
    if (sessionKey) headers.Authorization = `Bearer ${sessionKey}`;
    const response = await fetch('/api/benchmarks/export.zip', { headers });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error || `Benchmark export failed (${response.status}).`);
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'forgebench-benchmark-bundle.zip';
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    toast('Downloaded one ZIP containing dataset.jsonl and manifest.json.');
  } catch (error) { toast(error.message, 'error'); }
  finally { setBusy(button, false); }
}
async function synthesizeUniversalTask() {
  const button = $('#synthesizeButton');
  const projectId = $('#projectSelect').value;
  if (!projectId) return toast('Load or import a repository first.', 'error');
  setBusy(button, true, 'Synthesizing from repository intelligence…');
  try {
    const challenge = await api('/api/challenges/synthesize', { method: 'POST', body: JSON.stringify({ projectId, seed:  $('#seedInput').value.trim() || 'forgebench-stage4' }) });
    await loadData();
    const fullChallenge = await api(`/api/challenges/${challenge.id}`);
    renderChallengeDetail(fullChallenge);
    navigate('challenge-detail');
    toast('Universal repository task synthesized. Verify the baseline/reference evidence next.');
  } catch (error) { toast(error.message, 'error'); }
  finally { setBusy(button, false); syncGeneratorEligibility(); }
}
function bytesToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}
async function importZip(file) {
  if (!file) return;
  if (file.size > 2 * 1024 * 1024) throw new Error('ZIP archive exceeds the 2 MB limit.');
  const feedback = $('#uploadFeedback');
  feedback.textContent = `Reading ${file.name}…`;
  const archiveBase64 = bytesToBase64(new Uint8Array(await file.arrayBuffer()));
  const project = await api('/api/projects/import-zip', {
    method: 'POST',
    body: JSON.stringify({ name: file.name.replace(/\.zip$/i, '') || 'Imported ZIP codebase', archiveBase64 })
  });
  await loadData();
  $('#projectSelect').value = project.id;
  $('#intelligenceProjectSelect').value = project.id;
  syncGeneratorEligibility();
  feedback.textContent = `ZIP inspected: ${project.analysis.fileCount} text files · ${project.compatibleRecipes.length} compatible recipes.`;
  toast('ZIP codebase imported. Files were inspected without executing uploaded code.');
}
function downloadText(filename, content) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = filename; anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function downloadJson(filename, value) {
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = filename; anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function loadData() {
  const [projects, challenges, stats, sandbox] = await Promise.all([
    api('/api/projects'), api('/api/challenges'), api('/api/stats'), api('/api/sandbox/status')
  ]);
  state.projects = projects;
  state.challenges = challenges;
  state.sandboxReady = sandbox.ready;
  updateProjectSelect();
  renderStats(stats);
  renderRecent();
}
async function loadSample() {
  const button = $('#loadSampleButton');
  setBusy(button, true, 'Loading sample…');
  try {
    const project = await api('/api/projects/sample', { method: 'POST', body: JSON.stringify({ slug: 'mini-shop-cart' }) });
    await loadData();
    $('#projectSelect').value = project.id;
    $('#intelligenceProjectSelect').value = project.id;
    syncGeneratorEligibility();
    toast('Mini Shop Cart loaded. Twelve compatible recipes are ready.');
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    setBusy(button, false);
  }
}
async function loadModularSample() {
  const button = $('#loadModularSampleButton');
  setBusy(button, true, 'Loading modules…');
  try {
    const project = await api('/api/projects/sample', { method: 'POST', body: JSON.stringify({ slug: 'modular-commerce-demo' }) });
    await loadData();
    $('#projectSelect').value = project.id;
    $('#intelligenceProjectSelect').value = project.id;
    syncGeneratorEligibility();
    $('#analyzeIntelligenceButton').disabled = false;
    navigate('intelligence');
    await runRepositoryIntelligence();
    toast('Modular Commerce Demo loaded. Explore its dependency map and metrics.');
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    setBusy(button, false);
  }
}
async function loadPythonSample() {
  const button = $('#loadPythonSampleButton');
  setBusy(button, true, 'Loading Python sample…');
  try {
    const project = await api('/api/projects/sample', { method: 'POST', body: JSON.stringify({ slug: 'python-mini-cart' }) });
    await loadData();
    $('#projectSelect').value = project.id;
    $('#intelligenceProjectSelect').value = project.id;
    syncGeneratorEligibility();
    toast('Python Mini Cart loaded. Generate the Python discount task from the main challenge button.');
  } catch (error) { toast(error.message, 'error'); }
  finally { setBusy(button, false); }
}
async function importGitHubRepository() {
  const input = $('#githubRepoUrl');
  const button = $('#importGithubButton');
  const repositoryUrl = input.value.trim();
  if (!repositoryUrl) return toast('Enter a public GitHub repository URL first.', 'error');
  setBusy(button, true, 'Cloning safely…');
  $('#uploadFeedback').textContent = 'Shallow-cloning the public repository and scanning supported text files…';
  try {
    const project = await api('/api/projects/import-git', { method: 'POST', body: JSON.stringify({ repositoryUrl }) });
    await loadData();
    $('#projectSelect').value = project.id;
    $('#intelligenceProjectSelect').value = project.id;
    syncGeneratorEligibility();
    $('#uploadFeedback').textContent = `Imported ${project.importedFileCount} files from ${project.repository}.`;
    toast('GitHub repository imported. Source was scanned but not executed.');
  } catch (error) {
    $('#uploadFeedback').textContent = error.message;
    toast(error.message, 'error');
  } finally { setBusy(button, false); }
}
async function importFolder(fileList) {
  const feedback = $('#uploadFeedback');
  const files = [...fileList];
  const skipped = [];
  const allowedExtensions = new Set(['.js', '.cjs', '.mjs', '.jsx', '.ts', '.tsx', '.py', '.java', '.go', '.rs', '.php', '.rb', '.cs', '.cpp',  '.cc', '.c', '.json', '.md', '.txt', '.html', '.css', '.yml', '.yaml', '.toml']);
  const textFiles = [];
  let totalBytes = 0;
  for (const file of files) {
    const rawPath = file.webkitRelativePath || file.name;
    const relativePath = file.webkitRelativePath
      ? rawPath.split('/').slice(1).join('/') || file.name
      : (file.name === 'cart.js' ? 'src/cart.js' : file.name);
    const parts = relativePath.split('/');
    const extension = `.${file.name.split('.').pop().toLowerCase()}`;
    if (parts.some((part) => ['node_modules', '.git'].includes(part)) || file.name.startsWith('.env')) { skipped.push(file.name); continue; }
    if (!allowedExtensions.has(extension)) { skipped.push(file.name); continue; }
    if (file.size > 250 * 1024) { skipped.push(`${file.name} (over 250 KB)`); continue; }
    totalBytes += file.size;
    if (totalBytes > 2 * 1024 * 1024) throw new Error('Selected text files exceed the 2 MB import limit.');
    textFiles.push({ path: relativePath, content: await file.text() });
    if (textFiles.length >= 120) break;
  }
  if (!textFiles.length) throw new Error('No supported text source files were found.');
  feedback.textContent = `Inspecting ${textFiles.length} files${skipped.length ? ` · skipped ${skipped.length} non-source/large files` : ''}…`;
  const projectName = files[0]?.webkitRelativePath?.split('/')[0] || 'Imported files';
  const project = await api('/api/projects/import', { method: 'POST', body: JSON.stringify({ name: projectName, files: textFiles }) });
  await loadData();
  $('#projectSelect').value = project.id;
  $('#intelligenceProjectSelect').value = project.id;
  syncGeneratorEligibility();
  feedback.textContent = `Imported ${project.analysis.fileCount} files. ${project.compatibleRecipes.length} compatible starter recipes  detected.`;
  toast('Codebase analyzed. No uploaded code was executed.');
}
function downloadTextFile(filename, content, mimeType = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function generateBenchmarkProof() {
  const button = $('#benchmarkProofButton');
  const projectId = $('#projectSelect').value;
  if (!projectId) return toast('Load or import a compatible codebase first.', 'error');
  setBusy(button, true, 'Checking all recipes…');
  try {
    const proof = await api('/api/challenges/benchmark-proof', {
      method: 'POST',
      body: JSON.stringify({ projectId, seed: $('#seedInput').value.trim() || 'forgebench-proof-001' })
    });
    const safeName = String(proof.project?.name || 'project').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project';
    downloadTextFile(`forgebench-proof-${safeName}.json`, JSON.stringify(proof, null, 2), 'application/json;charset=utf-8');
    downloadTextFile(`forgebench-proof-${safeName}.md`, proof.markdown, 'text/markdown;charset=utf-8');
    const baselineLabel = proof.baselineProofApplicable ? (proof.baselineFailsAsExpected ? 'PASS — trusted baseline failed as expected' : 'FAIL — baseline did not fail') : 'NOT CHECKED — imported repo requires Docker';
    const proofCard = $('#benchmarkProofSummary');
    proofCard.hidden = false;
    proofCard.innerHTML = `<div class="panel-heading"><h3>Stage 2.2 baseline &amp; repeatability proof</h3><span class="pill ${proof.overall ?  'easy' : 'medium'}">${proof.overall ? 'PROOF PASSED' : 'REVIEW REQUIRED'}</span></div><div class="proof-summary-grid"><div><b>${proof.distinctRecipes}/${proof.compatibleRecipeCount}</b><small>Distinct recipes</small></div><div><b>${proof.repeatability ? 'PASS' : 'FAIL'}</b><small>Same-seed repeatability</small></div><div><b>${proof.referencesPass ? 'PASS' : 'FAIL'}</b><small>Reference validity</small></div><div><b>${proof.baselineProofApplicable ? (proof.baselineFailsAsExpected ? 'PASS' : 'FAIL') : 'N/A'}</b><small>Baseline gap</small></div></div><p class="method-note">${escapeHtml(baselineLabel)}. JSON and Markdown evidence files were downloaded.</p>`;
    toast(proof.overall ? `Proof passed: ${proof.distinctRecipes} distinct recipes, repeatable outputs and passing references.` : 'Proof  exported with failures. Review the report before submission.', proof.overall ? 'success' : 'error');
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    setBusy(button, false);
  }
}
async function generateChallenge() {
  const button = $('#generateButton');
  const payload = {
    projectId: $('#projectSelect').value,
    kind: $('#kindSelect').value,
    difficulty: $('#difficultySelect').value,
    seed: $('#seedInput').value.trim() || 'forgebench-demo'
  };
  if (!payload.projectId) return toast('Load or import a codebase first.', 'error');
  setBusy(button, true, 'Generating task…');
  try {
    const challenge = await api('/api/challenges/generate', { method: 'POST', body: JSON.stringify(payload) });
    await loadData();
    const fullChallenge = await api(`/api/challenges/${challenge.id}`);
    renderChallengeDetail(fullChallenge);
    navigate('challenge-detail');
    toast('Challenge generated from a compatible repository structure.');
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    setBusy(button, false);
  }
}
async function generateMultiFileChallenge() {
  const button = $('#generateMultiFileButton');
  const projectId = $('#projectSelect').value;
  if (!projectId) return toast('Load Modular Commerce Demo first.', 'error');
  setBusy(button, true, 'Generating cross-module task…');
  try {
    const challenge = await api('/api/challenges/generate-multifile', {
      method: 'POST', body: JSON.stringify({ projectId, seed: $('#seedInput').value.trim() || 'forgebench-multifile-001' })
    });
    await loadData();
    renderChallengeDetail(await api(`/api/challenges/${challenge.id}`));
    navigate('challenge-detail');
    toast('Multi-file task generated. It checks cart and inventory regressions.');
  } catch (error) { toast(error.message, 'error'); }
  finally { setBusy(button, false); }
}
async function openChallenge(id) {
  try {
    const challenge = await api(`/api/challenges/${id}`);
    renderChallengeDetail(challenge);
    navigate('challenge-detail');
  } catch (error) { toast(error.message, 'error'); }
}
async function verifyCurrentChallenge() {
  if (!state.currentChallenge) return;
  const buttons = [$('#verifyButton'), $('#verifyButtonSecondary')].filter(Boolean);
  buttons.forEach((button) => setBusy(button, true, 'Running checks…'));
  try {
    const result = await api(`/api/challenges/${state.currentChallenge.id}/verify`, { method: 'POST', body: '{}' });
    const challenge = await api(`/api/challenges/${state.currentChallenge.id}`);
    challenge.lastVerification = result;
    state.currentChallenge = challenge;
    await loadData();
    renderChallengeDetail(challenge, result);
    toast(result.overall ? 'Baseline failed and reference passed. Integrity check verified.' : 'Validation completed; inspect the failure  output.', result.overall ? 'success' : 'error');
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    // The detail is re-rendered after a completed run; restore only if controls remain mounted.
    buttons.forEach((button) => { if (button.isConnected) setBusy(button, false); });
  }
}
async function evaluateCurrentSolution() {
  if (!state.currentChallenge) return;
  const files = $$('.solution-file-editor').map((editor) => ({ path: editor.dataset.path, content: editor.value }));
  if (!files.length || files.some((file) => !file.content.trim())) return toast('Fill in every target source file before submitting.', 'error');
  const button = $('#evaluateSolutionButton');
  setBusy(button, true, 'Running in sandbox…');
  $('#solutionResult').innerHTML = '';
  try {
    const result = await api(`/api/challenges/${state.currentChallenge.id}/evaluate`, { method: 'POST', body: JSON.stringify({ files }) });
    $('#solutionResult').innerHTML = `<div class="result-line ${result.passed ? 'pass' : 'fail'}"><span class="result-symbol">${result.passed ? '✓' : '!'}</span><b>${result.passed ? 'Candidate passed the challenge tests' : 'Candidate did not pass all challenge tests'}</b></div><pre class="result-log">${escapeHtml((result.stdout || '') + (result.stderr || ''))}</pre>`;
  } catch (error) {
    $('#solutionResult').innerHTML = `<div class="result-line fail">${escapeHtml(error.message)}</div>`;
    toast(error.message, 'error');
  } finally { setBusy(button, false); }
}
async function runMutationScore() {
  if (!state.currentChallenge) return;
  const button = $('#mutationButton');
  setBusy(button, true, 'Injecting mutations…');
  try {
    const result = await api(`/api/challenges/${state.currentChallenge.id}/mutation-score`, { method: 'POST', body: '{}' });
    renderMutationResults(result);
    toast(`Mutation score: ${result.mutationScore ?? 'N/A'}%`, 'success');
  } catch (error) { toast(error.message, 'error'); }
  finally { setBusy(button, false); }
}
async function runQualityScore() {
  if (!state.currentChallenge) return;
  const button = $('#qualityButton');
  setBusy(button, true, 'Scoring evidence…');
  try {
    const result = await api(`/api/challenges/${state.currentChallenge.id}/quality-score`, { method: 'POST', body: '{}' });
    renderQualityResults(result);
    toast(`Challenge quality score: ${result.score}/100`, 'success');
  } catch (error) { toast(error.message, 'error'); }
  finally { setBusy(button, false); }
}
async function compareCurrentChallengeModels() {
  if (!state.currentChallenge) return;
  const button = $('#compareModelsButton');
  setBusy(button, true, 'Comparing providers…');
  try {
    const result = await api(`/api/challenges/${state.currentChallenge.id}/compare-models`, { method: 'POST', body: JSON.stringify({ mode:  $('#modelMode').value }) });
    renderModelComparison(result);
    if (result.mode === 'mock') toast('Offline demonstration completed. These are not real model results.', 'success');
    else toast('Live model comparison completed. Check sandbox execution status.', 'success');
  } catch (error) { toast(error.message, 'error'); }
  finally { setBusy(button, false); }
}
function attachEvents() {
  $$('.nav-item').forEach((button) => button.addEventListener('click', () => navigate(button.dataset.view)));
  $$('[data-go]').forEach((button) => button.addEventListener('click', () => navigate(button.dataset.go)));
  $('#loadSampleButton').addEventListener('click', loadSample);
  $('#loadModularSampleButton').addEventListener('click', loadModularSample);
  $('#loadPythonSampleButton').addEventListener('click', loadPythonSample);
  $('#importGithubButton').addEventListener('click', importGitHubRepository);
  $('#generateButton').addEventListener('click', generateChallenge);
  $('#synthesizeButton').addEventListener('click', synthesizeUniversalTask);
  $('#generateMultiFileButton').addEventListener('click', generateMultiFileChallenge);
  $('#benchmarkProofButton').addEventListener('click', generateBenchmarkProof);
  $('#analyzeIntelligenceButton').addEventListener('click', runRepositoryIntelligence);
  $('#preflightButton').addEventListener('click', () => navigate('stage4'));
  $('#refreshDiagnosticsButton').addEventListener('click', loadStage4Lab);
  $('#hackathonImportButton').addEventListener('click', importHackathonRepository);
  $('#hackathonExportButton').addEventListener('click', downloadHarborTask);
  $('#exportBenchmarkButton').addEventListener('click', exportBenchmarkBundle);
  $('#intelligenceProjectSelect').addEventListener('change', () => {
    $('#analyzeIntelligenceButton').disabled = !$('#intelligenceProjectSelect').value;
    state.currentIntelligence = null;
    $('#intelligenceResults').innerHTML = '<div class="empty-state"><span>◎</span><p>Run Repository Intelligence for the selected  codebase.</p></div>'
  });
  $('#projectSelect').addEventListener('change', (event) => { if ($('#intelligenceProjectSelect')) $('#intelligenceProjectSelect').value =  event.target.value; syncGeneratorEligibility(); });
  const handleFileSelection = async (event) => {
    try { await importFolder(event.target.files); }
    catch (error) { $('#uploadFeedback').textContent = error.message; toast(error.message, 'error'); }
    finally { event.target.value = ''; }
  };
  $('#projectFolderInput').addEventListener('change', handleFileSelection);
  $('#projectFilesInput').addEventListener('change', handleFileSelection);
  $('#chooseFilesButton').addEventListener('click', () => $('#projectFilesInput').click());
  $('#projectZipInput').addEventListener('change', async (event) => {
    try { await importZip(event.target.files?.[0]); }
    catch (error) { $('#uploadFeedback').textContent = error.message; toast(error.message, 'error'); }
    finally { event.target.value = ''; }
  });
  $('#chooseZipButton').addEventListener('click', () => $('#projectZipInput').click());
  $('#challengeSearch').addEventListener('input', renderChallenges);
  $('#helpButton').addEventListener('click', () => $('#helpDialog').showModal());
  if ($('#generateVisualTaskButton')) $('#generateVisualTaskButton').addEventListener('click', generateVisualTaskUi);
  if ($('#verifyVisualPredictionButton')) $('#verifyVisualPredictionButton').addEventListener('click', () => verifyVisualPredictionUi());
  if ($('#testVisualOracleButton')) $('#testVisualOracleButton').addEventListener('click', () => currentVisualTask && verifyVisualPredictionUi(currentVisualTask.groundTruth));
  if ($('#runVisualPipelineButton')) $('#runVisualPipelineButton').addEventListener('click', runVisualPipelineUi);
  if ($('#testVisualBaselineButton')) $('#testVisualBaselineButton').addEventListener('click', () => verifyVisualPredictionUi({ wrong: true, hallucinatedExtraField: 1 }));
  if ($('#exportVisualHarborButton')) $('#exportVisualHarborButton').addEventListener('click', async () => {
    const res = await fetch('/api/visual/export-harbor', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ category: $('#visualCategorySelect')?.value, difficulty: $('#visualDifficultySelect')?.value, seed: $('#visualSeedInput')?.value }) });
    const blob = await res.blob();
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'ForgeBench_Visual_Harbor_Task.zip'; a.click();
  });
  if ($('#exportAllThreeReposButton')) $('#exportAllThreeReposButton').addEventListener('click', async () => {
    const res = await fetch('/api/master/export-all', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) });
    const blob = await res.blob();
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'ForgeBench_MASTER_All_Tasks.zip'; a.click();
  });

  document.addEventListener('click', (event) => {
    const challengeButton = event.target.closest('[data-open-challenge]');
    if (challengeButton) openChallenge(challengeButton.dataset.openChallenge);
    const projectButton = event.target.closest('[data-select-project]');
    if (projectButton) {
      $('#projectSelect').value = projectButton.dataset.selectProject;
      if ($('#intelligenceProjectSelect')) $('#intelligenceProjectSelect').value = projectButton.dataset.selectProject;
      syncGeneratorEligibility();
      navigate('home');
      toast('Codebase selected for task generation.');
    }
  });
}

let currentVisualTask = null;
async function generateVisualTaskUi() {
  const category = $('#visualCategorySelect')?.value || 'architecture-diagram';
  const difficulty = $('#visualDifficultySelect')?.value || 'medium';
  const seed = $('#visualSeedInput')?.value || 'forgebench-visual-001';
  const res = await fetch('/api/visual/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ category, difficulty, seed })
  });
  const data = await res.json();
  if (!res.ok) return toast(data.error || 'Visual task generation failed', 'error');
  currentVisualTask = data.task;
  const preview = $('#visualTaskPreview');
  if (preview) {
    preview.innerHTML = `<div style="margin-bottom:8px;"><b>${data.task.title}</b> · <span class="mono">${data.task.id}</span></div><p>${data.task.prompt}</p><div style="overflow:auto;background:#0f172a;padding:10px;border-radius:10px;">${data.task.svg}</div>`;
  }
  if ($('#visualPredictionInput')) $('#visualPredictionInput').value = JSON.stringify(data.task.groundTruth, null, 2);
  toast('Visual task generated.');
}
async function verifyVisualPredictionUi(overridePred) {
  if (!currentVisualTask) await generateVisualTaskUi();
  const prediction = overridePred !== undefined ? overridePred : ($('#visualPredictionInput')?.value || '{}');
  const res = await fetch('/api/visual/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ task: currentVisualTask, prediction })
  });
  const data = await res.json();
  if ($('#visualVerificationResult')) {
    $('#visualVerificationResult').innerHTML = `<div class="panel" style="padding:12px;"><b>Status:</b> ${data.passed ? 'PASS' : 'FAIL'} · <b>Accuracy:</b> ${data.accuracyScore}% (${data.exactMatches}/${data.totalChecks}) · <b>Hallucinated keys:</b> ${data.hallucinatedKeys.length}</div>`;
  }
}


async function runVisualPipelineUi() {
  const category = $('#visualCategorySelect')?.value || 'architecture-diagram';
  const difficulty = $('#visualDifficultySelect')?.value || 'medium';
  const seed = $('#visualSeedInput')?.value || 'forgebench-visual-001';
  const res = await fetch('/api/visual/pipeline', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ category, difficulty, seed })
  });
  const data = await res.json();
  if (!res.ok) return toast(data.error || 'Pipeline failed', 'error');
  currentVisualTask = data.task;
  if ($('#visualTaskPreview')) {
    $('#visualTaskPreview').innerHTML = `<div style="margin-bottom:8px;"><b>${data.task.title}</b> · <span class="mono">${data.task.id}</span></div><p>${data.task.prompt}</p><div style="overflow:auto;background:#0f172a;padding:10px;border-radius:10px;">${data.task.svg}</div>`;
  }
  if ($('#visualVerificationResult')) {
    const rows = data.comparison.leaderboard.map((m) => `<li><b>${m.modelId}</b>: ${m.accuracyScore}% (${m.passed ? 'PASS' : 'FAIL'}, evidence: ${m.evidenceSupported ? 'YES' : 'NO'})</li>`).join('');
    $('#visualVerificationResult').innerHTML = `<div class="panel" style="padding:12px;"><b>7-Agent Pipeline Complete</b> · Disagreements: ${data.comparison.disagreementCount} · Manifest Sig: <span class="mono">${data.manifestSignature.slice(0, 12)}...</span><ul>${rows}</ul></div>`;
  }
}

async function boot() {
  attachEvents();
  try {
    await loadData();
  } catch (error) {
    toast(`Cannot reach local engine: ${error.message}`, 'error');
  }
}
document.addEventListener('DOMContentLoaded', boot);
