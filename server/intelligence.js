const path = require('node:path').posix;
const crypto = require('node:crypto');
const SOURCE_EXTENSIONS = new Map([
  ['.js', 'JavaScript'], ['.cjs', 'JavaScript'], ['.mjs', 'JavaScript'],
  ['.jsx', 'JavaScript / JSX'], ['.ts', 'TypeScript'], ['.tsx', 'TypeScript / JSX']
]);
const RESOLVE_EXTENSIONS = ['.js', '.cjs', '.mjs', '.jsx', '.ts', '.tsx', '.json'];
function countMatches(text, regex) {
  return [...text.matchAll(regex)].length;
}
function stripJavaScriptComments(source) {
  const text = String(source || '');
  let output = '';
  let index = 0;
  let state = 'code';
  let quote = '';
  let escaped = false;
  let previousSignificant = '';
  while (index < text.length) {
    const char = text[index];
    const next = text[index + 1];
    if (state === 'line-comment') {
      if (char === '\n') { output += '\n'; state = 'code'; }
      else output += ' ';
      index += 1;
      continue;
    }
    if (state === 'block-comment') {
      if (char === '*' && next === '/') { output += '  '; index += 2; state = 'code'; }
      else { output += char === '\n' ? '\n' : ' '; index += 1; }
      continue;
    }
    if (state === 'single' || state === 'double' || state === 'template') {
      output += char;
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if ((state === 'single' && char === "'") || (state === 'double' && char === '"') || (state === 'template' && char === '`')) state =  'code';
      index += 1;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') {
      state = char === "'" ? 'single' : char === '"' ? 'double' : 'template';
      output += char;
      index += 1;
      previousSignificant = 'v';
      continue;
    }
    if (char === '/' && next === '/') {
      output += '  ';
      index += 2;
      state = 'line-comment';
      continue;
    }
    if (char === '/' && next === '*') {
      output += '  ';
      index += 2;
      state = 'block-comment';
      continue;
    }
    output += char;
    if (!/\s/.test(char)) previousSignificant = char;
    index += 1;
  }
  return output;
}
function extractImports(source) {
  const cleanSource = stripJavaScriptComments(source);
  const values = new Set();
  const patterns = [
    /\brequire\s*\(\s*(['"])([^'"]+)\1\s*\)/g,
    /\bimport\s+(?:type\s+)?(?:[^'";\n]+?\s+from\s*)?(['"])([^'"]+)\1/g,
    /\bexport\s+(?:[^'";\n]+?\s+from\s*)\s*(['"])([^'"]+)\1/g,
    /\bimport\s*\(\s*(['"])([^'"]+)\1\s*\)/g
  ];
  for (const pattern of patterns) {
    for (const match of cleanSource.matchAll(pattern)) values.add(match[2]);
  }
  return [...values];
}
function resolveLocalImport(fromPath, specifier, knownPaths) {
  if (!specifier.startsWith('.')) return null;
  const base = path.normalize(path.join(path.dirname(fromPath), specifier));
  if (base === '..' || base.startsWith('../') || path.isAbsolute(base)) return null;
  const candidates = [base];
  if (!path.extname(base)) {
    for (const extension of RESOLVE_EXTENSIONS) candidates.push(`${base}${extension}`);
    for (const extension of RESOLVE_EXTENSIONS) candidates.push(path.join(base, `index${extension}`));
  }
  return candidates.find((candidate) => knownPaths.has(candidate)) || null;
}
function findCycles(adjacency) {
  let nextIndex = 0;
  const indexByNode = new Map();
  const lowLink = new Map();
  const stack = [];
  const onStack = new Set();
  const cycles = [];
  function visit(node) {
    indexByNode.set(node, nextIndex);
    lowLink.set(node, nextIndex);
    nextIndex += 1;
    stack.push(node);
    onStack.add(node);
    for (const neighbor of adjacency.get(node) || []) {
      if (!indexByNode.has(neighbor)) {
        visit(neighbor);
        lowLink.set(node, Math.min(lowLink.get(node), lowLink.get(neighbor)));
      } else if (onStack.has(neighbor)) {
        lowLink.set(node, Math.min(lowLink.get(node), indexByNode.get(neighbor)));
      }
    }
    if (lowLink.get(node) === indexByNode.get(node)) {
      const component = [];
      let member;
      do {
        member = stack.pop();
        onStack.delete(member);
        component.push(member);
      } while (member !== node);
      if (component.length > 1 || (adjacency.get(node) || []).includes(node)) {
        cycles.push(component.sort());
      }
    }
  }
  for (const node of adjacency.keys()) if (!indexByNode.has(node)) visit(node);
  return cycles.sort((a, b) => a[0].localeCompare(b[0]));
}
function analyzeRepository(files) {
  const normalizedFiles = Array.isArray(files)
    ? files.filter((file) => file && typeof file.path === 'string' && typeof file.content === 'string')
    : [];
  const sourceFiles = normalizedFiles.filter((file) => SOURCE_EXTENSIONS.has(path.extname(file.path).toLowerCase()));
  const knownPaths = new Set(normalizedFiles.map((file) => path.normalize(file.path)));
  const sourcePaths = new Set(sourceFiles.map((file) => path.normalize(file.path)));
  const contentByPath = new Map(normalizedFiles.map((file) => [path.normalize(file.path), file.content]));
  const nodes = new Map();
  const adjacency = new Map();
  const allSignals = [];
  let totalLines = 0;
  let totalBytes = 0;
  let totalTodos = 0;
  let longFileCount = 0;
  let unresolvedRelativeImports = 0;
  let totalImports = 0;
  const packageFile = normalizedFiles.find((file) => path.normalize(file.path) === 'package.json')
    || normalizedFiles.find((file) => path.basename(file.path) === 'package.json');
  let packageInfo = null;
  if (packageFile) {
    try {
      const parsed = JSON.parse(packageFile.content);
      packageInfo = { name: parsed.name || null, version: parsed.version || null, main: parsed.main || null, scripts: Object.keys(parsed.scripts || {}) };
    } catch {
      packageInfo = { error: 'A package.json file could not be parsed.' };
    }
  }
  for (const file of sourceFiles) {
    const filePath = path.normalize(file.path);
    const cleanSource = stripJavaScriptComments(file.content);
    const lines = file.content.split(/\r?\n/);
    const codeLines = lines.filter((line) => line.trim()).length;
    const imports = extractImports(cleanSource);
    const localImports = imports.filter((item) => item.startsWith('.'));
    const functions = countMatches(cleanSource, /\bfunction\s*\*?\s*[A-Za-z_$]*\s*\(|\b(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/g);
    const classes = countMatches(cleanSource, /\bclass\s+[A-Za-z_$][\w$]*/g);
    const branching = countMatches(cleanSource, /\b(?:if|for|while|case|catch)\b|&&|\|\||\?\?/g);
    const todoCount = countMatches(file.content, /\b(?:TODO|FIXME|XXX)\b/g);
    const longLines = lines.filter((line) => line.length > 120).length;
    const fileSignals = [];
    const addSignal = (id, severity, title, explanation) => {
      const signal = { id, severity, title, explanation, file: filePath };
      fileSignals.push(signal);
      allSignals.push(signal);
    };
    if (/\beval\s*\(/.test(cleanSource) || /\bnew\s+Function\s*\(/.test(cleanSource)) {
      addSignal('dynamic-evaluation', 'high', 'Dynamic code evaluation', 'Review dynamic evaluation carefully; it can execute strings as code.  This is a manual-review signal, not proof of an exploit.');
    }
    if (/\b(?:child_process\s*\.\s*(?:exec|execSync|spawn|spawnSync)|execSync\s*\(|spawnSync\s*\()/.test(cleanSource)) {
      addSignal('process-execution', 'high', 'Process execution API', 'Review command construction and input handling wherever operating-system processes are started.');
    }
    if (/\binnerHTML\s*=/.test(cleanSource)) {
      addSignal('html-injection-surface', 'medium', 'Direct innerHTML assignment', 'Confirm that untrusted strings are escaped or inserted using safer DOM APIs.');
    }
    if (/\b(?:api[_-]?key|access[_-]?token|client[_-]?secret)\s*[:=]\s*['"][A-Za-z0-9_\-]{12,}['"]/i.test(cleanSource)) {
      addSignal('possible-hardcoded-secret', 'high', 'Possible hard-coded credential', 'Check this string and rotate it if it is a real  credential. The pattern can produce false positives.');
    }
    const resolvedImports = [];
    for (const specifier of localImports) {
      const resolved = resolveLocalImport(filePath, specifier, knownPaths);
      if (resolved && sourcePaths.has(resolved)) resolvedImports.push(resolved);
      else if (!resolved) unresolvedRelativeImports += 1;
    }
    const uniqueResolved = [...new Set(resolvedImports)];
    totalImports += imports.length;
    totalLines += lines.length;
    totalBytes += Buffer.byteLength(file.content);
    totalTodos += todoCount;
    if (lines.length > 400) longFileCount += 1;
    nodes.set(filePath, {
      path: filePath,
      language: SOURCE_EXTENSIONS.get(path.extname(filePath).toLowerCase()),
      lines: lines.length,
      codeLines,
      bytes: Buffer.byteLength(file.content),
      functionCount: functions,
      classCount: classes,
      branchingHint: branching,
      todoCount,
      longLines,
      imports: imports.length,
      resolvedImports: uniqueResolved,
      fanIn: 0,
      fanOut: uniqueResolved.length,
      riskSignals: fileSignals
    });
    adjacency.set(filePath, uniqueResolved);
  }
  for (const dependencies of adjacency.values()) {
    for (const dependency of dependencies) {
      if (nodes.has(dependency)) nodes.get(dependency).fanIn += 1;
    }
  }
  const entryCandidates = new Set();
  for (const nodePath of nodes.keys()) {
    if (/(^|\/)(index|main|app|server)\.(?:js|cjs|mjs|jsx|ts|tsx)$/.test(nodePath)) entryCandidates.add(nodePath);
  }
  if (packageInfo?.main) {
    const manifestMain = path.normalize(packageInfo.main);
    if (nodes.has(manifestMain)) entryCandidates.add(manifestMain);
    else if (!path.extname(manifestMain)) {
      for (const extension of RESOLVE_EXTENSIONS) if (nodes.has(`${manifestMain}${extension}`)) entryCandidates.add(`${manifestMain}${extension}`);
    }
  }
  const cycles = findCycles(adjacency);
  const orphans = [...nodes.values()].filter((node) => node.fanIn === 0 && !entryCandidates.has(node.path)).map((node) => node.path).sort();
  const hotspots = [...nodes.values()]
    .map((node) => ({ path: node.path, fanIn: node.fanIn, fanOut: node.fanOut, connections: node.fanIn + node.fanOut, lines: node.lines }))
    .sort((a, b) => b.connections - a.connections || b.lines - a.lines || a.path.localeCompare(b.path))
    .slice(0, 8);
  const penalties = {
    dependencyCycles: Math.min(24, cycles.length * 8),
    unresolvedImports: Math.min(15, unresolvedRelativeImports * 3),
    highRiskSignals: Math.min(24, allSignals.filter((signal) => signal.severity === 'high').length * 8),
    mediumRiskSignals: Math.min(12, allSignals.filter((signal) => signal.severity === 'medium').length * 4),
    largeFiles: Math.min(12, longFileCount * 3),
    todoMarkers: Math.min(8, totalTodos)
  };
  const healthIndex = nodes.size ? Math.max(0, 100 - Object.values(penalties).reduce((sum, value) => sum + value, 0)) : null;
  const label = healthIndex === null ? 'Insufficient source data' : healthIndex >= 90 ? 'Strong static signals' : healthIndex >= 75 ? 'Some  review recommended' : healthIndex >= 60 ? 'Several review items' : 'Substantial review recommended';
  const recommendations = [];
  if (cycles.length) recommendations.push({ priority: 'high', title: 'Review circular module dependencies', detail: `${cycles.length} dependency cycle group(s) were detected. Consider extracting shared logic into a separate module.` });
  if (unresolvedRelativeImports) recommendations.push({ priority: 'high', title: 'Resolve local import paths', detail: 
`${unresolvedRelativeImports} relative import(s) did not match a source file in the uploaded project.` });
  if (allSignals.some((signal) => signal.severity === 'high')) recommendations.push({ priority: 'high', title: 'Review high-priority code  signals', detail: 'Inspect the flagged dynamic evaluation, process execution or possible credential patterns manually.' });
  if (allSignals.some((signal) => signal.id === 'html-injection-surface')) recommendations.push({ priority: 'medium', title: 'Review HTML  insertion points', detail: 'Prefer textContent or safe DOM construction for untrusted values.' });
  if (longFileCount) recommendations.push({ priority: 'medium', title: 'Consider splitting large modules', detail: `${longFileCount} source  file(s) exceed 400 lines; review whether responsibilities can be separated.` });
  if (totalTodos) recommendations.push({ priority: 'low', title: 'Convert TODO markers into tracked work', detail: `${totalTodos} TODO/FIXME/XXX marker(s) were found.` });
  if (orphans.length) recommendations.push({ priority: 'low', title: 'Review unreferenced modules', detail: `${orphans.length} source file(s)  are not imported by another detected source file and are not recognized entrypoints. They may still be loaded by a framework or build system.` });
  if (!nodes.size) recommendations.push({ priority: 'info', title: 'No JavaScript/TypeScript source files detected', detail: 'This view  currently builds dependency graphs for JavaScript and TypeScript only. The general project analyzer may still recognize other source languages.' });
  else if (!recommendations.length) recommendations.push({ priority: 'info', title: 'No rule-based review findings', detail: 'The current static rules did not find any of their configured review signals. This is not a guarantee that the code is bug-free or secure.' });
  const languageCounts = new Map();
  for (const node of nodes.values()) languageCounts.set(node.language, (languageCounts.get(node.language) || 0) + 1);
  const fingerprintInput = [...contentByPath.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([filePath, content]) =>  `${filePath}\0${content}`).join('\0');
  const fingerprint = crypto.createHash('sha256').update(fingerprintInput).digest('hex');
  return {
    engine: 'ForgeBench Repository Intelligence',
    engineVersion: '1.1.0',
    packageManifest: packageInfo,
    generatedAt: new Date().toISOString(),
    fingerprint,
    scope: 'Static inspection only. Uploaded source is not executed.',
    summary: {
      sourceFiles: nodes.size,
      totalLines,
      totalBytes,
      totalImports,
      resolvedLocalImports: [...adjacency.values()].reduce((sum, list) => sum + list.length, 0),
      unresolvedRelativeImports,
      dependencyCycles: cycles.length,
      orphanFiles: orphans.length,
      riskSignals: allSignals.length,
      todoMarkers: totalTodos,
      healthIndex,
      healthLabel: label
    },
    languageBreakdown: [...languageCounts.entries()].map(([language, count]) => ({ language, count })).sort((a, b) => b.count - a.count),
    entrypoints: [...entryCandidates].sort(),
    nodes: [...nodes.values()].sort((a, b) => a.path.localeCompare(b.path)),
    edges: [...adjacency.entries()].flatMap(([from, targets]) => targets.map((to) => ({ from, to }))).sort((a, b) => 
a.from.localeCompare(b.from) || a.to.localeCompare(b.to)),
    dependencyCycles: cycles,
    orphanFiles: orphans,
    hotspots,
    riskSignals: allSignals,
    recommendations,
    methodology: {
      healthIndex: 'Starts at 100. Penalties: dependency cycles 8 each (max 24); unresolved relative imports 3 each (max 15); high-risk signals 8 each (max 24); medium-risk signals 4 each (max 12); source files over 400 lines 3 each (max 12); TODO/FIXME/XXX markers 1 each (max 8). Floor is 0.',
      limitations: [
        'This is a transparent heuristic, not a formal code-quality, security or correctness certification.',
        'Dependency graph resolution currently covers static relative imports in JavaScript and TypeScript source files.',
        'Framework aliases, dynamic imports built at runtime, generated modules and package export maps may not resolve.',
        'Function and branching counts are lexical hints and are not full AST metrics or formal cyclomatic complexity.'
      ]
    }
  };
}
function intelligenceMarkdown(project, report) {
  const rows = [
    '# ForgeBench Repository Intelligence Report', '',
    `- Project: ${String(project.name || 'Unnamed project').replace(/[\r\n|]/g, ' ')}`,
    `- Generated: ${report.generatedAt}`,
    `- Fingerprint: ${report.fingerprint}`,
    `- Static health index: ${report.summary.healthIndex === null || report.summary.healthIndex === undefined ? 'N/A' :  `${report.summary.healthIndex}/100`} — ${report.summary.healthLabel}`,
    '', '## Overview', '',
    `- Source files: ${report.summary.sourceFiles}`,
    `- Lines of source: ${report.summary.totalLines}`,
    `- Resolved local imports: ${report.summary.resolvedLocalImports}`,
    `- Unresolved relative imports: ${report.summary.unresolvedRelativeImports}`,
    `- Dependency cycle groups: ${report.summary.dependencyCycles}`,
    `- Review signals: ${report.summary.riskSignals}`,
    '', '## Dependency hotspots', '',
    '| File | Fan-in | Fan-out | Lines |', '|---|---:|---:|---:|',
    ...report.hotspots.map((item) => `| ${item.path.replace(/[|\r\n]/g, ' ')} | ${item.fanIn} | ${item.fanOut} | ${item.lines} |`),
    '', '## Recommendations', '',
    ...report.recommendations.map((item) => `- **${item.priority.toUpperCase()} — ${item.title}:** ${item.detail}`),
    '', '## Scope and limitations', '', report.scope,
    ...report.methodology.limitations.map((item) => `- ${item}`), '',
    'The static health index is a heuristic summary only. It is not proof that the project is bug-free or secure.', ''
  ];
  return rows.join('\n');
}
module.exports = { analyzeRepository, intelligenceMarkdown, extractImports, resolveLocalImport, findCycles, stripJavaScriptComments };
