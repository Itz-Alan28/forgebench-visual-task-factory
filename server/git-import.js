const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const DEFAULT_LIMITS = Object.freeze({ maxFiles: 120, maxFileBytes: 250 * 1024, maxTotalBytes: 2 * 1024 * 1024 });
const ALLOWED_TEXT = /\.(?:js|cjs|mjs|jsx|ts|tsx|py|json|md|txt|rst|html|css|yml|yaml|toml|ini|cfg|sh|sql|xml|svg|c|cc|cpp|cxx|h|hh|hpp|cmake|mk)$/i;function normalizeGitHubUrl(input) {
  let url;
  try { url = new URL(String(input || '')); }
  catch { throw Object.assign(new Error('Enter a valid public GitHub HTTPS repository URL.'), { status: 400, code: 'INVALID_REPOSITORY_URL' }); }
  if (url.protocol !== 'https:' || url.hostname.toLowerCase() !== 'github.com' || url.username || url.password || url.search || url.hash) {
    throw Object.assign(new Error('Only public https://github.com/owner/repository URLs are supported.'), { status: 400, code:  'UNSUPPORTED_REPOSITORY_URL' });
  }
  const segments = url.pathname.split('/').filter(Boolean);
  if (segments.length !== 2 || !/^[A-Za-z0-9_.-]{1,100}$/.test(segments[0]) || !/^[A-Za-z0-9_.-]{1,100}(?:\.git)?$/.test(segments[1])) {
    throw Object.assign(new Error('Use a repository URL in the form https://github.com/owner/repository.'), { status: 400, code:  'INVALID_REPOSITORY_URL' });
  }
  const repository = segments[1].replace(/\.git$/i, '');
  if (repository === '.' || repository === '..') throw Object.assign(new Error('Repository name is invalid.'), { status: 400 });
  return { owner: segments[0], repository, url: `https://github.com/${segments[0]}/${repository}.git` };
}
function runGitClone(repositoryUrl, destination, timeoutMs = 30_000) {
  return new Promise((resolve, reject) => {
    const child = spawn('git', ['clone', '--depth', '1', '--single-branch', '--no-tags', repositoryUrl, destination], {
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH || '', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1' }
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    child.stdout.on('data', (chunk) => { if (stdout.length < 4000) stdout += chunk.toString().slice(0, 4000 - stdout.length); });
    child.stderr.on('data', (chunk) => { if (stderr.length < 4000) stderr += chunk.toString().slice(0, 4000 - stderr.length); });
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeoutMs);
    child.on('error', (error) => { clearTimeout(timer); reject(Object.assign(new Error(`Git clone could not start: ${error.message}`), { code:  'GIT_UNAVAILABLE', status: 503 })); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) return reject(Object.assign(new Error('Repository clone exceeded the 30-second limit.'), { code: 'CLONE_TIMEOUT', status:  408 }));
      if (code !== 0) return reject(Object.assign(new Error(`Git clone failed: ${stderr.trim().slice(-1200) || `exit ${code}`}`), { code:  'CLONE_FAILED', status: 400 }));
      resolve({ stdout, stderr });
    });
  });
}
function collectRepositoryFiles(root, limits = {}) {
  const maxFiles = Number(limits.maxFiles || DEFAULT_LIMITS.maxFiles);
  const maxFileBytes = Number(limits.maxFileBytes || DEFAULT_LIMITS.maxFileBytes);
  const maxTotalBytes = Number(limits.maxTotalBytes || DEFAULT_LIMITS.maxTotalBytes);
  const files = [];
  let total = 0;
  function walk(folder, relative = '') {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      if (['.git', 'node_modules', '.next', 'dist', 'build', '__pycache__', '.venv', 'venv'].includes(entry.name)) continue;
      const absolute = path.join(folder, entry.name);
      const childRelative = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) { walk(absolute, childRelative); continue; }
      if (!entry.isFile() || !ALLOWED_TEXT.test(entry.name)) continue;
      const stat = fs.statSync(absolute);
      if (stat.size > maxFileBytes) continue;
      if (files.length >= maxFiles) throw Object.assign(new Error(`Repository exceeds the ${maxFiles}-file import limit.`), { status: 413, code: 'REPOSITORY_TOO_LARGE' });
      total += stat.size;
      if (total > maxTotalBytes) throw Object.assign(new Error(`Repository exceeds the ${Math.round(maxTotalBytes / (1024 * 1024))} MB text  import limit.`), { status: 413, code: 'REPOSITORY_TOO_LARGE' });
      const content = fs.readFileSync(absolute, 'utf8');
      if (content.includes('\0')) continue;
      files.push({ path: childRelative.replace(/\\/g, '/'), content });
    }
  }
  walk(root);
  if (!files.length) throw Object.assign(new Error('No supported text source files were found in this repository.'), { status: 422, code:  'NO_SUPPORTED_FILES' });
  return files;
}
async function importGitHubRepository(input, options = {}) {
  const repository = normalizeGitHubUrl(input);
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'forgebench-git-'));
  const checkout = path.join(temporaryRoot, 'checkout');
  try {
    await (options.clone || runGitClone)(repository.url, checkout, options.timeoutMs || 30_000);
    const files = collectRepositoryFiles(checkout);
    return { repository, files, importedFileCount: files.length };
  } finally {
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  }
}
module.exports = { normalizeGitHubUrl, runGitClone, collectRepositoryFiles, importGitHubRepository };
