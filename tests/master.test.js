'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const {
  formatSolveScript,
  generateSvgVisualContract,
  buildStarterKitProject,
  listStarterKits,
  getMasterDiagnostics,
  verifyRemoteCommit,
  exportCombinedThreeRepoHarborZip
} = require('../server/master');
const { synthesizeUniversalChallenge } = require('../server/synthesizer');
const { scoreMutations } = require('../server/mutator');

function listZipEntries(zipBuffer) {
  const entries = [];
  let offset = 0;
  while (offset + 30 <= zipBuffer.length) {
    const sig = zipBuffer.readUInt32LE(offset);
    if (sig !== 0x04034b50) break;
    const method = zipBuffer.readUInt16LE(offset + 8);
    const compSize = zipBuffer.readUInt32LE(offset + 18);
    const nameLen = zipBuffer.readUInt16LE(offset + 26);
    const extraLen = zipBuffer.readUInt16LE(offset + 28);
    const name = zipBuffer.slice(offset + 30, offset + 30 + nameLen).toString('utf8');
    const dataStart = offset + 30 + nameLen + extraLen;
    const rawPayload = zipBuffer.slice(dataStart, dataStart + compSize);
    const content = method === 8 ? zlib.inflateRawSync(rawPayload).toString('utf8') : rawPayload.toString('utf8');
    entries.push({ name, content });
    offset = dataStart + compSize;
  }
  return entries;
}

test('Click, Zod, and JsonCpp starter kits are ready to run without TODO exit 1', () => {
  const kits = listStarterKits();
  assert.deepEqual(kits.map((k) => k.id), ['click', 'zod', 'jsoncpp']);
  for (const kit of kits) {
    assert.ok(kit.taskId.startsWith(`${kit.id}__`));
    assert.ok(/^[a-f0-9]{40}$/.test(kit.starterCommitSha));
    assert.ok(!kit.testCommand.includes('TODO'));
  }
});

test('Generated SVG visual contracts are valid repo-specific SVG documents', () => {
  for (const repoId of ['click', 'zod', 'jsoncpp']) {
    const svg = generateSvgVisualContract(repoId);
    assert.ok(svg.startsWith('<?xml version="1.0"'));
    assert.ok(svg.includes('<svg '));
    assert.ok(svg.includes('</svg>'));
    assert.ok(svg.includes(repoId));
  }
});

test('Optional remote commit verification handles invalid, offline, and mocked remote checks', async () => {
  const bad = await verifyRemoteCommit('click', 'short-sha');
  assert.equal(bad.verified, false);
  assert.equal(bad.mode, 'invalid-format');

  const sha = 'a'.repeat(40);
  const offline = await verifyRemoteCommit('zod', sha, { allowNetwork: false });
  assert.equal(offline.verified, true);
  assert.equal(offline.remoteChecked, false);

  const remote = await verifyRemoteCommit('jsoncpp', sha, {
    allowNetwork: true,
    execCommand: async () => ({ ok: true, stdout: `${sha}\tHEAD`, stderr: '' })
  });
  assert.equal(remote.verified, true);
  assert.equal(remote.matchesRemoteHead, true);
  assert.equal(remote.mode, 'remote-verified');
});

test('Harbor CLI version diagnostics reports Harbor v0.25.x and Docker availability', async () => {
  const diag = await getMasterDiagnostics({
    execCommand: async (cmd) => {
      if (cmd === 'harbor') return { ok: true, stdout: 'harbor 0.25.2', stderr: '' };
      if (cmd === 'docker') return { ok: true, stdout: 'Docker version 27.0.3', stderr: '' };
      return { ok: true, stdout: 'Python 3.12.2', stderr: '' };
    }
  });
  assert.equal(diag.masterVersion, '2.1.0');
  assert.equal(diag.harborAvailable, true);
  assert.equal(diag.harborV025Compatible, true);
  assert.equal(diag.dockerAvailable, true);
});

test('Double-shebang correction preserves existing shebang without duplicating it', () => {
  const withShebang = formatSolveScript('#!/usr/bin/env bash\necho ok\n');
  assert.equal((withShebang.match(/^#!/gm) || []).length, 1);
  const withoutShebang = formatSolveScript('echo ok');
  assert.ok(withoutShebang.startsWith('#!/usr/bin/env bash\nset -euo pipefail\necho ok\n'));
});

test('TypeScript .ts synthesis produces a valid .ts module and test suite', () => {
  const tsProject = {
    id: 'proj-ts-master',
    name: 'ts-starter',
    language: 'typescript',
    files: [
      { path: 'src/config.ts', content: 'export interface AppConfig { name: string; retries?: number; }\nexport function loadConfig(c: AppConfig) { return c.name.trim(); }\n' },
      { path: 'package.json', content: '{"name":"ts-starter","version":"1.0.0"}' }
    ]
  };
  const ch = synthesizeUniversalChallenge(tsProject, 'master-ts-seed');
  assert.equal(ch.language, 'typescript');
  assert.ok(ch.referencePath.endsWith('.ts'));
  assert.ok(ch.referenceCode.includes('export '));
  assert.ok(ch.testSource.includes('node:test'));
});

test('Multi-file mutation scoring targets all provided targetPaths', async () => {
  const res = await scoreMutations({
    files: [
      { path: 'a.js', content: 'exports.a = (x) => x > 0;' },
      { path: 'b.js', content: 'exports.b = (y) => y === 1;' }
    ],
    targetPath: 'a.js',
    targetPaths: ['a.js', 'b.js'],
    referenceCode: 'exports.a = (x) => x > 0;',
    testSource: '',
    language: 'javascript',
    run: async () => ({ passed: false })
  });
  assert.ok(res.totalMutants >= 2);
  assert.equal(res.killedMutants, res.totalMutants);
  assert.equal(res.mutationScore, 100);
});

test('No hardcoded personal name remains in server, public, or tests', () => {
  const root = path.resolve(__dirname, '..');
  for (const dir of ['server', 'public', 'tests']) {
    for (const file of fs.readdirSync(path.join(root, dir))) {
      if (!file.endsWith('.js') && !file.endsWith('.html')) continue;
      const content = fs.readFileSync(path.join(root, dir, file), 'utf8');
      assert.ok(!/alan\s*benny/i.test(content), `Unexpected personal name in ${dir}/${file}`);
    }
  }
});

test('Combined three-repository export packages Click, Zod, and JsonCpp Harbor tasks cleanly', () => {
  const exported = exportCombinedThreeRepoHarborZip();
  assert.equal(exported.filename, 'ForgeBench_MASTER_All_Tasks.zip');
  assert.equal(exported.tasks.length, 3);
  const entries = listZipEntries(exported.archive);
  const names = entries.map((e) => e.name);
  assert.ok(names.includes('README.md'));
  assert.ok(names.includes('submission-manifest.json'));
  assert.ok(names.some((n) => n.startsWith('tasks/click__') && n.endsWith('/task.toml')));
  assert.ok(names.some((n) => n.startsWith('tasks/zod__') && n.endsWith('/task.toml')));
  assert.ok(names.some((n) => n.startsWith('tasks/jsoncpp__') && n.endsWith('/task.toml')));
  assert.ok(names.some((n) => n.endsWith('/environment/visual-fixtures/config-contract.svg')));
  assert.ok(names.some((n) => n.endsWith('/verify_both.sh')));
  for (const entry of entries) {
    if (entry.name.endsWith('/solution/solve.sh')) {
      assert.equal((entry.content.match(/^#!/gm) || []).length, 1, `Double shebang in ${entry.name}`);
    }
    assert.ok(!entry.content.includes('TODO: exit 1'), `Found TODO exit 1 in ${entry.name}`);
  }
});
