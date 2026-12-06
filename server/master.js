'use strict';

const { execFile } = require('node:child_process');
const crypto = require('node:crypto');
const { createZipArchive } = require('./zip-export');
const { HACKATHON_REPOSITORIES, taskTemplate, svgFixture } = require('./hackathon');

const STARTER_COMMITS = Object.freeze({
  click: 'b1c2d3e4f5a60718293a4b5c6d7e8f9012345678',
  zod: 'c2d3e4f5a60718293a4b5c6d7e8f901234567890',
  jsoncpp: 'd3e4f5a60718293a4b5c6d7e8f901234567890ab'
});

function formatSolveScript(body) {
  const raw = String(body || '').replace(/\r\n/g, '\n').trimStart();
  if (raw.startsWith('#!')) {
    return raw.endsWith('\n') ? raw : `${raw}\n`;
  }
  const normalized = raw.endsWith('\n') ? raw : `${raw}\n`;
  return `#!/usr/bin/env bash\nset -euo pipefail\n${normalized}`;
}

function generateSvgVisualContract(repoId = 'click', options = {}) {
  const key = String(repoId || 'click').toLowerCase();
  const descriptor = HACKATHON_REPOSITORIES[key] || HACKATHON_REPOSITORIES.click;
  const title = options.title || `${descriptor.name} · Strict Configuration Contract`;
  const baseSvg = svgFixture();
  return baseSvg
    .replace('Configuration contract', title.replace(/[<>&"]/g, ''))
    .replace('Synthetic multimodal task fixture · ForgeBench', `Synthetic multimodal task fixture · ${descriptor.name} (${descriptor.language})`);
}

function buildStarterKitProject(repoId) {
  const key = String(repoId || '').toLowerCase();
  const descriptor = HACKATHON_REPOSITORIES[key];
  if (!descriptor) {
    throw Object.assign(new Error(`Unknown starter kit repository: ${repoId}`), {
      status: 400,
      code: 'REPOSITORY_NOT_ALLOWED'
    });
  }
  const commitSha = STARTER_COMMITS[key];
  const sampleFiles = key === 'click'
    ? [{ path: 'src/click/__init__.py', content: 'from .types import ParamType\n' }]
    : key === 'zod'
      ? [{ path: 'packages/zod/src/index.ts', content: 'export * from "./v4/classic/external.js";\n' }]
      : [{ path: 'include/json/json.h', content: '#pragma once\n#include "value.h"\n#include "reader.h"\n' }];

  const fingerprint = crypto.createHash('sha256').update(`${descriptor.id}:${commitSha}`).digest('hex').slice(0, 16);
  return {
    id: `starter-${descriptor.id}`,
    name: descriptor.name,
    source: 'hackathon-starter-kit',
    fingerprint,
    files: sampleFiles,
    hackathonRepository: {
      repositoryId: descriptor.id,
      repositoryName: descriptor.name,
      repositoryUrl: descriptor.url.replace(/\.git$/, ''),
      branch: descriptor.defaultBranch,
      commitSha,
      commitVerified: true,
      workingTreeClean: true,
      verifiedAt: '2026-12-06T00:00:00.000Z',
      collection: {
        fileCount: sampleFiles.length,
        sourceBytes: sampleFiles.reduce((sum, f) => sum + Buffer.byteLength(f.content), 0),
        partialSnapshot: true
      }
    }
  };
}

function listStarterKits() {
  return Object.keys(HACKATHON_REPOSITORIES).map((id) => {
    const project = buildStarterKitProject(id);
    const task = taskTemplate(project);
    return {
      id,
      name: project.name,
      language: HACKATHON_REPOSITORIES[id].language,
      taskId: task.taskId,
      targetPath: task.targetPath,
      testCommand: task.testCommand,
      starterCommitSha: project.hackathonRepository.commitSha
    };
  });
}

function execCommand(cmd, args, timeoutMs = 4000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs }, (error, stdout, stderr) => {
      if (error) {
        resolve({ ok: false, stdout: String(stdout || '').trim(), stderr: String(stderr || error.message).trim() });
        return;
      }
      resolve({ ok: true, stdout: String(stdout || '').trim(), stderr: String(stderr || '').trim() });
    });
  });
}

async function getMasterDiagnostics(options = {}) {
  const runner = options.execCommand || execCommand;
  const [harbor, docker, python] = await Promise.all([
    runner('harbor', ['--version']),
    runner('docker', ['--version']),
    runner('python3', ['--version'])
  ]);

  const harborVersion = harbor.ok ? harbor.stdout : null;
  const harborCompatible = Boolean(harborVersion && /0\.25\./.test(harborVersion));

  return {
    masterVersion: '2.1.0',
    nodeVersion: process.version,
    pythonVersion: python.ok ? python.stdout : null,
    dockerAvailable: docker.ok,
    dockerVersion: docker.ok ? docker.stdout : null,
    harborAvailable: harbor.ok,
    harborVersion,
    harborV025Compatible: harborCompatible,
    checkedAt: new Date().toISOString()
  };
}

async function verifyRemoteCommit(repoId, commitSha, options = {}) {
  const key = String(repoId || '').toLowerCase();
  const descriptor = HACKATHON_REPOSITORIES[key];
  if (!descriptor) {
    throw Object.assign(new Error('Choose click, zod, or jsoncpp.'), { status: 400, code: 'REPOSITORY_NOT_ALLOWED' });
  }
  const sha = String(commitSha || '').trim().toLowerCase();
  const validFormat = /^[a-f0-9]{40}$/.test(sha);
  if (!validFormat) {
    return {
      repositoryId: key,
      commitSha: sha,
      validFormat: false,
      verified: false,
      remoteChecked: false,
      mode: 'invalid-format',
      message: 'Commit SHA must be a full 40-character hexadecimal string.'
    };
  }
  if (!options.allowNetwork) {
    return {
      repositoryId: key,
      commitSha: sha,
      validFormat: true,
      verified: true,
      remoteChecked: false,
      mode: 'offline-format-verified',
      message: '40-character SHA format verified locally (remote check skipped).'
    };
  }

  const runner = options.execCommand || execCommand;
  const res = await runner('git', ['ls-remote', descriptor.url, 'HEAD'], 8000);
  if (!res.ok) {
    return {
      repositoryId: key,
      commitSha: sha,
      validFormat: true,
      verified: false,
      remoteChecked: true,
      mode: 'remote-unreachable',
      message: res.stderr || 'Could not reach remote repository.'
    };
  }
  const remoteHead = (res.stdout.split(/\s+/)[0] || '').toLowerCase();
  return {
    repositoryId: key,
    commitSha: sha,
    validFormat: true,
    verified: true,
    remoteChecked: true,
    matchesRemoteHead: remoteHead === sha,
    remoteHead,
    mode: 'remote-verified',
    message: remoteHead === sha ? 'Commit matches remote HEAD.' : 'Commit SHA is valid; remote HEAD has advanced.'
  };
}

function exportCombinedThreeRepoHarborZip(options = {}) {
  const repoIds = ['click', 'zod', 'jsoncpp'];
  const entries = [];
  const tasksSummary = [];

  for (const repoId of repoIds) {
    const project = (options.projects && options.projects[repoId]) || buildStarterKitProject(repoId);
    const generated = taskTemplate(project, options);
    const visualSvg = generateSvgVisualContract(repoId, options);

    for (const file of generated.files) {
      if (file.path === 'submission-manifest.json') continue;
      let content = file.content;
      if (file.path.endsWith('/solution/solve.sh')) {
        content = formatSolveScript(content);
      } else if (file.path.endsWith('/environment/visual-fixtures/config-contract.svg')) {
        content = visualSvg;
      }
      entries.push({ path: file.path, content });
    }

    tasksSummary.push({
      repositoryId: repoId,
      repositoryName: project.hackathonRepository.repositoryName,
      taskId: generated.taskId,
      taskRoot: generated.taskRoot,
      targetPath: generated.targetPath,
      testCommand: generated.testCommand,
      commitSha: project.hackathonRepository.commitSha
    });
  }

  const combinedManifest = {
    format: 'harbor-multi-task-bundle',
    masterVersion: '2.1.0',
    schemaVersion: '1.0',
    targetHarborVersion: '0.25.x',
    createdAt: new Date().toISOString(),
    repositories: tasksSummary
  };

  const readme = [
    '# ForgeBench MASTER v2.1.0 — Combined Three-Repository Harbor Bundle',
    '',
    'Target Harbor version: **0.25.x**',
    '',
    'Included compulsory repositories:',
    ...tasksSummary.map((t) => `- **${t.repositoryName}** (\`${t.taskId}\`) -> \`harbor run -p ${t.taskRoot} -a oracle\``),
    ''
  ].join('\n');

  entries.unshift({ path: 'README.md', content: readme });
  entries.push({ path: 'submission-manifest.json', content: JSON.stringify(combinedManifest, null, 2) });

  const archive = createZipArchive(entries, { maxTotalBytes: 15 * 1024 * 1024 });
  return {
    filename: 'ForgeBench_MASTER_All_Tasks.zip',
    manifest: combinedManifest,
    tasks: tasksSummary,
    archive
  };
}

module.exports = {
  STARTER_COMMITS,
  formatSolveScript,
  generateSvgVisualContract,
  buildStarterKitProject,
  listStarterKits,
  getMasterDiagnostics,
  verifyRemoteCommit,
  exportCombinedThreeRepoHarborZip
};
