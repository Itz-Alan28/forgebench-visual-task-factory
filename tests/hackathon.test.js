const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { parseZip } = require('../server/zip-import');
const { listHackathonRepositories, cloneApprovedRepository, taskTemplate, exportHarborTask } = require('../server/hackathon'); const { createServer } = require('../server/index');const sha = '0123456789abcdef0123456789abcdef01234567';function sampleProject(repositoryId, language) {
  const repo = listHackathonRepositories().find((item) => item.id === repositoryId);
  return {
    id: `project-${repositoryId}`, name: repo.name, language,
    fingerprint: `fingerprint-${repositoryId}`,
    files: [{ path: 'README.md', content: '# Fixture repository\n' }],
    hackathonRepository: {
      repositoryId, repositoryName: repo.name, repositoryUrl: repo.url,
      branch: repo.defaultBranch, commitSha: sha, commitVerified: true,
      workingTreeClean: true, verifiedAt: '2026-12-04T00:00:00.000Z',
      collection: { fileCount: 1, sourceBytes: 22, partialSnapshot: true }
    }
  };
}
test('hackathon repository catalog is exactly the three compulsory URLs', () => {
  const repos = listHackathonRepositories();
  assert.deepEqual(repos.map((item) => item.id), ['click', 'zod', 'jsoncpp']);
  assert.equal(repos[0].url, 'https://github.com/pallets/click');
  assert.equal(repos[1].url, 'https://github.com/colinhacks/zod');
  assert.equal(repos[2].url, 'https://github.com/open-source-parsers/jsoncpp');
});
test('Harbor task package pins baseline commit and contains required standard paths for each language', () => {
  const expectations = [
    ['click', 'python', 'forgebench_config_param.py', 'tests/test_contract.py', 'python:3.12-slim'],
    ['zod', 'typescript', 'packages/zod/src/forgebench-config.ts', 'tests/forgebench-config.test.ts', 'node:22-bookworm-slim'],
    ['jsoncpp', 'cpp', 'include/json/forgebench_config.h', 'tests/test_contract.cpp', 'debian:bookworm-slim']
  ];
  for (const [repo, language, target, testPath, image] of expectations) {
    const project = sampleProject(repo, language);
    const task = taskTemplate(project, { seed: 'same-seed' });
    const map = new Map(task.files.map((file) => [file.path, String(file.content)]));
    const root = `tasks/${task.taskId}/`;
    assert.ok(map.has(`${root}task.toml`));
    assert.ok(map.has(`${root}instruction.md`));
    assert.ok(map.has(`${root}environment/Dockerfile`));
    assert.ok(map.has(`${root}tests/test.sh`));
    assert.ok(map.has(`${root}${testPath}`));
    assert.ok(map.has(`${root}solution/solve.sh`));
    assert.ok(map.has(`${root}solution/reference/${target}`));
    assert.ok(map.has(`${root}environment/visual-fixtures/config-contract.svg`));
    assert.match(map.get(`${root}task.toml`), /schema_version = "1\.0"/);
    assert.ok(map.get(`${root}task.toml`).includes(sha));
    assert.ok(map.get(`${root}environment/Dockerfile`).includes(image));
    assert.ok(map.get(`${root}environment/Dockerfile`).includes(`fetch --depth 1 --no-tags origin ${sha}`));
    assert.match(map.get(`${root}tests/test.sh`), /\/logs\/verifier\/reward\.txt/);
    assert.match(map.get(`${root}tests/test.sh`), /printf '1\\n'/);
    assert.match(map.get(`${root}tests/test.sh`), /printf '0\\n'/);
    assert.ok(map.get(`${root}instruction.md`).includes(target));
    assert.ok(map.get(`${root}environment/visual-fixtures/config-contract.svg`).includes('<svg'));
  }
});
test('Harbor export is a valid ZIP and rejects missing or unverified provenance', () => {
  const project = sampleProject('click', 'python');
  const result = exportHarborTask(project, { seed: 'export-test' });
  const files = parseZip(result.archive);
  const names = new Set(files.map((item) => item.path));
  assert.ok(names.has('README.md'));
  assert.ok(names.has('submission-manifest.json'));
  assert.ok([...names].some((name) => name.endsWith('/task.toml')));
  assert.ok(result.filename.endsWith('.zip'));
  assert.throws(() => taskTemplate({ files: [] }), /not imported through the compulsory/);
  assert.throws(() => taskTemplate({ ...project, hackathonRepository: { ...project.hackathonRepository, commitVerified: false } }), /verified  full baseline commit/);});test('Hackathon API exposes allowlist, pins imported provenance and streams task ZIP', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'forgebench-hackathon-test-'));
  const previous = process.env.FORGEBENCH_DATA_DIR;
  process.env.FORGEBENCH_DATA_DIR = dataDir;
  const repo = listHackathonRepositories()[0];
  const baseline = sampleProject('click', 'python').hackathonRepository;
  const server = createServer({
    cloneApprovedRepository: async (id) => {
      assert.equal(id, 'click');
      return { descriptor: { id: 'click', name: repo.name, language: 'python' }, baseline, files: [{ path: 'README.md', content: '# fixture' }] };
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const list = await fetch(`${baseUrl}/api/hackathon/repositories`).then((response) => response.json());
    assert.deepEqual(list.repositories.map((item) => item.id), ['click', 'zod', 'jsoncpp']);
    const importedResponse = await fetch(`${baseUrl}/api/hackathon/repositories/import`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ repositoryId: 'click' })
    });
    assert.equal(importedResponse.status, 201);
    const imported = await importedResponse.json();
    assert.equal(imported.baseline.commitSha, sha);
    assert.equal(imported.hackathonRepository.commitVerified, true);
    const exportResponse = await fetch(`${baseUrl}/api/hackathon/tasks/export`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId: imported.id, seed: 'api-test' })
    });
    assert.equal(exportResponse.status, 200);
    assert.match(exportResponse.headers.get('content-type'), /application\/zip/);
    const zip = Buffer.from(await exportResponse.arrayBuffer());
    assert.equal(zip.readUInt32LE(0), 0x04034B50);
    assert.ok(exportResponse.headers.get('x-forgebench-baseline-commit').includes(sha));
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (previous === undefined) delete process.env.FORGEBENCH_DATA_DIR; else process.env.FORGEBENCH_DATA_DIR = previous;
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
test('repository importer pins a full Git object SHA and records a clean detached baseline', async () => {
  const calls = [];
  const result = await cloneApprovedRepository('click', {
    clone: async (command, args) => {
      calls.push([command, ...args]);
      fs.mkdirSync(args.at(-1), { recursive: true });
      return { stdout: '', stderr: '' };
    },
    runGit: async (command, args) => {
      calls.push([command, ...args]);
      if (args[0] === 'rev-parse') return { stdout: sha, stderr: '' };
      if (args[0] === 'branch') return { stdout: 'main', stderr: '' };
      return { stdout: '', stderr: '' };
    },
    collectFiles: () => [{ path: 'src/click/core.py', content: '# bounded snapshot' }]
  });
  assert.equal(result.baseline.commitSha, sha);
  assert.equal(result.baseline.commitVerified, true);
  assert.equal(result.baseline.workingTreeClean, true);
  assert.equal(result.baseline.collection.partialSnapshot, true);
  assert.match(calls[0].join(' '), /--depth 1 --single-branch --no-tags/);
  assert.ok(calls.some((call) => call.join(' ').includes(`cat-file -e ${sha}^{commit}`)));
});
test('repository importer rejects a dirty baseline and non-approved repositories', async () => {
  await assert.rejects(() => cloneApprovedRepository('unapproved'), /three compulsory hackathon repositories/);
  await assert.rejects(() => cloneApprovedRepository('click', {
    clone: async (_command, args) => { fs.mkdirSync(args.at(-1), { recursive: true }); return { stdout: '', stderr: '' }; },
    runGit: async (_command, args) => {
      if (args[0] === 'rev-parse') return { stdout: sha, stderr: '' };
      if (args[0] === 'branch') return { stdout: 'main', stderr: '' };
      if (args[0] === 'status') return { stdout: ' M src/click/core.py', stderr: '' };
      return { stdout: '', stderr: '' };
    },
    collectFiles: () => []
  }), /unexpected working-tree changes/);
});
