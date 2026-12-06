const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const MAX_OUTPUT = 24_000;
const TIMEOUT_MS = 8_000;
function safeRelativePath(input) {
  const normalized = String(input || '').replace(/\\/g, '/');
  if (!normalized || normalized.startsWith('/') || /^[a-zA-Z]:\//.test(normalized) || normalized.includes('\0')) return null;
  const segments = normalized.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) return null;
  if (segments.some((segment) => ['node_modules', '.git'].includes(segment)) || segments.some((segment) => segment.startsWith('.env'))) return  null;
  return segments.join(path.sep);
}
function writeFiles(root, files) {
  for (const file of files) {
    const relative = safeRelativePath(file.path);
    if (!relative) throw new Error(`Unsafe file path: ${file.path}`);
    const destination = path.resolve(root, relative);
    if (!destination.startsWith(`${root}${path.sep}`)) throw new Error('File path escaped the workspace');
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, String(file.content), { encoding: 'utf8', mode: 0o600 });
  }
}
function setTreePermissions(root, directoryMode, fileMode) {
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const target = path.join(root, entry.name);
    if (entry.isDirectory()) {
      setTreePermissions(target, directoryMode, fileMode);
      fs.chmodSync(target, directoryMode);
    } else if (entry.isFile()) {
      fs.chmodSync(target, fileMode);
    }
  }
  fs.chmodSync(root, directoryMode);
}
function runProcess(command, args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH || '', NODE_ENV: 'test' }
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const collect = (target, chunk) => {
      const text = chunk.toString();
      if (target.value.length < MAX_OUTPUT) target.value += text.slice(0, MAX_OUTPUT - target.value.length);
    };
    const out = { value: '' };
    const err = { value: '' };
    child.stdout.on('data', (chunk) => collect(out, chunk));
    child.stderr.on('data', (chunk) => collect(err, chunk));
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, options.timeout || TIMEOUT_MS);
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ passed: false, exitCode: null, stdout: '', stderr: error.message, timedOut: false });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      stdout = out.value;
      stderr = err.value;
      const testCounts = [...stdout.matchAll(/^# tests (\d+)$/gm)].map((match) => Number(match[1]));
      const passCounts = [...stdout.matchAll(/^# pass (\d+)$/gm)].map((match) => Number(match[1]));
      const failCounts = [...stdout.matchAll(/^# fail (\d+)$/gm)].map((match) => Number(match[1]));
      const testsRun = testCounts.at(-1) ?? null;
      const passes = passCounts.at(-1) ?? null;
      const failures = failCounts.at(-1) ?? null;
      const expectedNames = options.expectedTestNames || [];
      const allNamedTestsReported = expectedNames.every((name) => stdout.includes(`# Subtest: ${name}`));
      const summaryMatches = options.requireTestSummary
        ? testsRun === options.expectedTestCount && passes === options.expectedTestCount && failures === 0 && allNamedTestsReported
        : true;
      resolve({
        passed: code === 0 && !timedOut && summaryMatches,
        exitCode: code, stdout, stderr, timedOut, testsRun, passedCount: passes, failures,
        ...(options.requireTestSummary ? { expectedTestCount: options.expectedTestCount } : {})
      });
    });
  });
}
async function runTrustedFiles(files, testSource) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forgebench-trusted-'));
  try {
    writeFiles(root, files);
    fs.mkdirSync(path.join(root, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(root, 'tests', 'task.test.cjs'), testSource, 'utf8');
    const expectedTestCount = (testSource.match(/\btest\s*\(/g) || []).length;
    const expectedTestNames = [...testSource.matchAll(/\btest\s*\(\s*(['"])(.*?)\1/g)].map((match) => match[2]);
    return await runProcess(process.execPath, ['--test', 'tests/task.test.cjs'], { cwd: root, timeout: TIMEOUT_MS, requireTestSummary: true,  expectedTestCount, expectedTestNames });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
async function dockerAvailable() {
  const result = await runProcess('docker', ['image', 'inspect', 'forgebench-runner:local'], { timeout: 2_000 });
  return result.passed;
}
async function runUntrustedFiles(files, testSource) {
  if (!(await dockerAvailable())) {
    const error = new Error('Secure evaluation is unavailable. Install Docker and build docker/Runner.Dockerfile before executing untrusted  code.');
    error.code = 'SANDBOX_UNAVAILABLE';
    throw error;
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forgebench-untrusted-'));
  try {
    writeFiles(root, files);
    fs.mkdirSync(path.join(root, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(root, 'tests', 'task.test.cjs'), testSource, 'utf8');
    setTreePermissions(root, 0o555, 0o444);
    const args = [
      'run', '--rm', '--network=none', '--memory=192m', '--cpus=0.5', '--pids-limit=48',
      '--read-only', '--security-opt=no-new-privileges', '--cap-drop=ALL', '--user=65534:65534',
      '--tmpfs', '/tmp:rw,noexec,nosuid,size=16m',
      '-v', `${root}:/workspace:ro`, '-w', '/workspace',
      'forgebench-runner:local', 'node', '--test', 'tests/task.test.cjs'
    ];
    const expectedTestCount = (testSource.match(/\btest\s*\(/g) || []).length;
    const expectedTestNames = [...testSource.matchAll(/\btest\s*\(\s*(['"])(.*?)\1/g)].map((match) => match[2]);
    return await runProcess('docker', args, { timeout: 5_000, requireTestSummary: true, expectedTestCount, expectedTestNames });
  } finally {
    if (fs.existsSync(root)) {
      try { setTreePermissions(root, 0o755, 0o644); } catch {}
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
}
async function runTrustedPythonFiles(files, testSource) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forgebench-python-trusted-'));
  try {
    writeFiles(root, files);
    fs.writeFileSync(path.join(root, 'test_task.py'), testSource, 'utf8');
    const result = await runProcess(process.env.PYTHON || 'python3', ['-m', 'unittest', '-v', 'test_task'], { cwd: root, timeout: TIMEOUT_MS });
    const output = `${result.stdout || ''}\n${result.stderr || ''}`;
    const match = output.match(/Ran (\d+) tests?/);
    return { ...result, testsRun: match ? Number(match[1]) : null, passedCount: result.passed && match ? Number(match[1]) : null, failures:  result.passed ? 0 : 1 };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
async function runUntrustedPythonFiles(files, testSource) {
  if (!(await dockerAvailable())) {
    const error = new Error('Secure Python evaluation is unavailable. Install Docker and rebuild docker/Runner.Dockerfile with its Python  runtime before executing untrusted code.');
    error.code = 'SANDBOX_UNAVAILABLE';
    throw error;
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forgebench-python-untrusted-'));
  try {
    writeFiles(root, files);
    fs.writeFileSync(path.join(root, 'test_task.py'), testSource, 'utf8');
    setTreePermissions(root, 0o555, 0o444);
    const args = [
      'run', '--rm', '--network=none', '--memory=192m', '--cpus=0.5', '--pids-limit=48',
      '--read-only', '--security-opt=no-new-privileges', '--cap-drop=ALL', '--user=65534:65534',
      '--tmpfs', '/tmp:rw,noexec,nosuid,size=16m',
      '-v', `${root}:/workspace:ro`, '-w', '/workspace',
      'forgebench-runner:local', 'python3', '-m', 'unittest', '-v', 'test_task'
    ];
    const result = await runProcess('docker', args, { timeout: 5_000 });
    const output = `${result.stdout || ''}\n${result.stderr || ''}`;
    const match = output.match(/Ran (\d+) tests?/);
    return { ...result, testsRun: match ? Number(match[1]) : null, passedCount: result.passed && match ? Number(match[1]) : null, failures:  result.passed ? 0 : 1 };
  } finally {
    if (fs.existsSync(root)) {
      try { setTreePermissions(root, 0o755, 0o644); } catch {}
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
}
module.exports = { safeRelativePath, writeFiles, runTrustedFiles, runUntrustedFiles, runTrustedPythonFiles, runUntrustedPythonFiles,  dockerAvailable, setTreePermissions };
