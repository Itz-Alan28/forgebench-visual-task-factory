'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const { createZipArchive } = require('./zip-export');
const { collectRepositoryFiles } = require('./git-import');
const HACKATHON_REPOSITORIES = Object.freeze({
  click: Object.freeze({
    id: 'click', name: 'pallets/click', owner: 'pallets', repository: 'click',
    url: 'https://github.com/pallets/click.git', defaultBranch: 'main', language: 'python',
    taskTitle: 'Add a strict Click configuration parameter type'
  }),
  zod: Object.freeze({
    id: 'zod', name: 'colinhacks/zod', owner: 'colinhacks', repository: 'zod',
    url: 'https://github.com/colinhacks/zod.git', defaultBranch: 'main', language: 'typescript',
    taskTitle: 'Add a reusable strict configuration schema'
  }),
  jsoncpp: Object.freeze({
    id: 'jsoncpp', name: 'open-source-parsers/jsoncpp', owner: 'open-source-parsers', repository: 'jsoncpp',
    url: 'https://github.com/open-source-parsers/jsoncpp.git', defaultBranch: 'master', language: 'cpp',
    taskTitle: 'Add a strict JsonCpp configuration parser helper'
  })
});
function listHackathonRepositories() {
  return Object.values(HACKATHON_REPOSITORIES).map(({ id, name, url, defaultBranch, language, taskTitle }) => ({ id, name, url:  url.replace(/\.git$/, ''), defaultBranch, language, taskTitle }));}function run(command, args, options = {}) {
  const timeoutMs = options.timeoutMs || 120_000;
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', ...(options.env || {}) }
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    child.stdout.on('data', (chunk) => { if (stdout.length < 20_000) stdout += chunk.toString().slice(0, 20_000 - stdout.length); });
    child.stderr.on('data', (chunk) => { if (stderr.length < 20_000) stderr += chunk.toString().slice(0, 20_000 - stderr.length); });
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeoutMs);
    child.on('error', (error) => { clearTimeout(timer); reject(Object.assign(new Error(`${command} could not start: ${error.message}`), {  status: 503, code: 'DEPENDENCY_UNAVAILABLE' })); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) return reject(Object.assign(new Error(`${command} exceeded the ${Math.round(timeoutMs / 1000)}-second limit.`), { status:  408, code: 'COMMAND_TIMEOUT' }));
      if (code !== 0) return reject(Object.assign(new Error(stderr.trim().slice(-1800) || `${command} exited with status ${code}.`), { status:  400, code: 'COMMAND_FAILED' }));
      resolve({ stdout: stdout.trim(), stderr: stderr.trim() });
    });
  });
}
async function cloneApprovedRepository(repositoryId, options = {}) {
  const descriptor = HACKATHON_REPOSITORIES[String(repositoryId || '').toLowerCase()];
  if (!descriptor) throw Object.assign(new Error('Choose one of the three compulsory hackathon repositories.'), { status: 400, code:  'REPOSITORY_NOT_ALLOWED' });
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'forgebench-hackathon-'));
  const checkout = path.join(temporaryRoot, 'checkout');
  try {
    await (options.clone || run)(options.gitCommand || 'git', ['clone', '--depth', '1', '--single-branch', '--no-tags', descriptor.url,  checkout], { timeoutMs: options.timeoutMs || 120_000 });
    const commit = await (options.runGit || run)('git', ['rev-parse', 'HEAD'], { cwd: checkout, timeoutMs: 10_000 });
    const commitSha = commit.stdout.trim().toLowerCase();
    if (!/^[a-f0-9]{40}$/.test(commitSha)) throw Object.assign(new Error('Git did not return a full 40-character commit SHA.'), { status: 502,  code: 'BASELINE_UNVERIFIED' });
    await (options.runGit || run)('git', ['cat-file', '-e', `${commitSha}^{commit}`], { cwd: checkout, timeoutMs: 10_000 });
    const branchResult = await (options.runGit || run)('git', ['branch', '--show-current'], { cwd: checkout, timeoutMs: 10_000 });
    const statusResult = await (options.runGit || run)('git', ['status', '--porcelain'], { cwd: checkout, timeoutMs: 10_000 });
    if (statusResult.stdout) throw Object.assign(new Error('The cloned baseline has unexpected working-tree changes.'), { status: 502, code:  'BASELINE_DIRTY' });
    const files = (options.collectFiles || ((root) => collectRepositoryFiles(root, { maxFiles: 400, maxFileBytes: 512 * 1024, maxTotalBytes: 6 * 1024 * 1024 })))(checkout);
    const baseline = {
      repositoryId: descriptor.id,
      repositoryName: descriptor.name,
      repositoryUrl: descriptor.url.replace(/\.git$/, ''),
      branch: branchResult.stdout || descriptor.defaultBranch,
      commitSha,
      commitVerified: true,
      workingTreeClean: true,
      verifiedAt: new Date().toISOString(),
      collection: { fileCount: files.length, sourceBytes: files.reduce((sum, file) => sum + Buffer.byteLength(file.content), 0),  partialSnapshot: true }
    };
    return { descriptor, baseline, files };
  } finally {
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  }
}
function safeTaskId(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 44) || 'repository-task'; } function svgFixture() {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="1040" height="560" viewBox="0 0 1040 560"  role="img" aria-labelledby="title desc">\n<title id="title">ForgeBench strict configuration contract</title><desc id="desc">A synthetic configuration contract showing required name string, optional enabled boolean default true, optional labels array of strings default empty, and rejection of unknown properties.</desc>\n<rect width="1040" height="560" rx="28" fill="#101827"/><text x="56" y="78" fill="#f4f7fb" font-family="Arial,sans-serif" font-size="34" font-weight="700">Configuration contract</text><text x="56" y="116" fill="#9fb0c5" font-family="Arial,sans-serif" font-size="19">Synthetic multimodal task fixture · ForgeBench</text>\n<rect x="56" y="158" width="928" height="300" rx="18" fill="#172438" stroke="#36506d" stroke-width="2"/>\n<g font-family="Arial,sans-serif"><text x="92" y="210" fill="#80c7ff" font-size="20" font-weight="700">FIELD</text><text x="375" y="210" fill="#80c7ff" font-size="20" font-weight="700">TYPE</text><text x="640" y="210" fill="#80c7ff" font-size="20" font-weight="700">RULE</text>\n<path d="M84 232H956 M84 304H956 M84 376H956" stroke="#36506d" stroke-width="1"/>\n<text x="92" y="278" fill="#f4f7fb" font-size="24">name</text><text x="375" y="278" fill="#f4f7fb" font-size="22">string</text><text x="640" y="278" fill="#6ee7b7" font-size="21">required · non-empty</text>\n<text x="92" y="350" fill="#f4f7fb" font-size="24">enabled</text><text x="375" y="350" fill="#f4f7fb" font-size="22">boolean</text><text x="640" y="350" fill="#fcd34d" font-size="21">optional · defaults true</text>\n<text x="92" y="422" fill="#f4f7fb" font-size="24">labels</text><text x="375" y="422" fill="#f4f7fb" font-size="22">string[]</text><text x="640" y="422" fill="#fcd34d" font-size="21">optional · defaults []</text></g>\n<rect x="56" y="480" width="928" height="48" rx="12" fill="#3b1c2a" stroke="#9c455c"/><text x="82" y="511" fill="#fecdd3" font-family="Arial,sans-serif" font-size="19" font-weight="700">STRICT MODE: reject unknown properties and invalid field types.</text></svg>`;}function taskTemplate(project, options = {}) {
  const baseline = project.hackathonRepository;
  if (!baseline || !HACKATHON_REPOSITORIES[baseline.repositoryId]) throw Object.assign(new Error('This project was not imported through the  compulsory hackathon repository flow.'), { status: 422, code: 'NOT_HACKATHON_REPOSITORY' });
  if (baseline.commitVerified !== true || !/^[a-f0-9]{40}$/i.test(String(baseline.commitSha || ''))) throw Object.assign(new Error('A verified  full baseline commit is required before task generation.'), { status: 422, code: 'BASELINE_UNVERIFIED' });
  const descriptor = HACKATHON_REPOSITORIES[baseline.repositoryId];
  const taskTitle = String(options.title || descriptor.taskTitle).trim().slice(0, 100) || descriptor.taskTitle;
  const seed = String(options.seed || 'forgebench-innodata-001').trim().slice(0, 80) || 'forgebench-innodata-001';
  const key = crypto.createHash('sha256').update(`${baseline.repositoryId}:${baseline.commitSha}:${seed}:${taskTitle}`).digest('hex');
  const taskId = `${descriptor.id}__strict-config-${key.slice(0, 10)}`;
  const taskRoot = `tasks/${taskId}`;
  const fixture = svgFixture();
  const files = [];
  const add = (file, content) => files.push({ path: `${taskRoot}/${file}`, content });
  const dockerClone = `RUN git init /workspace/repo \\\n && git -C /workspace/repo remote add origin ${descriptor.url} \\\n && git -C  /workspace/repo fetch --depth 1 --no-tags origin ${baseline.commitSha} \\\n && git -C /workspace/repo checkout --detach FETCH_HEAD \\\n && test "$(git -C /workspace/repo rev-parse HEAD)" = "${baseline.commitSha}"`;
  let targetPath; let referenceCode; let testFile; let testScript; let dockerfile; let testCommand;
  if (descriptor.id === 'click') {
    targetPath = 'forgebench_config_param.py';
    referenceCode = `"""Strict JSON configuration payload type built on Click's parameter API."""\nimport json\nimport click\n\nclass  ConfigPayloadType(click.ParamType):\n    name = "config-json"\n\n    def convert(self, value, param, ctx):\n        try:\n            payload = json.loads(value) if isinstance(value, str) else value\n        except (TypeError, ValueError):\n            self.fail("must be valid JSON", param, ctx)\n        if not isinstance(payload, dict):\n            self.fail("must be a JSON object", param, ctx)\n        allowed = {"name", "enabled", "labels"}\n        unknown = sorted(set(payload) - allowed)\n        if unknown:\n            self.fail("unknown properties: " + ", ".join(unknown), param, ctx)\n        name = payload.get("name")\n        if not isinstance(name, str) or not name.strip():\n            self.fail("name must be a non-empty string", param, ctx)\n        enabled = payload.get("enabled", True)\n        if not isinstance(enabled, bool):\n            self.fail("enabled must be a boolean", param, ctx)\n        labels = payload.get("labels", [])\n        if not isinstance(labels, list) or any(not isinstance(label, str) for label in labels):\n            self.fail("labels must be an array of strings", param, ctx)\n        return {"name": name.strip(), "enabled": enabled, "labels": labels}\n\nCONFIG_PAYLOAD = ConfigPayloadType()\n`;
    testFile = `import unittest\nfrom forgebench_config_param import CONFIG_PAYLOAD\n\nclass ConfigPayloadTests(unittest.TestCase):\n    def  test_valid_payload_and_defaults(self):\n        self.assertEqual(CONFIG_PAYLOAD.convert('{"name":"Forge"}', None, None), {"name":"Forge","enabled":True,"labels":[]})\n    def test_explicit_values_are_preserved(self):\n        self.assertEqual(CONFIG_PAYLOAD.convert('{"name":"Forge","enabled":false,"labels":["fast"]}', None, None), {"name":"Forge","enabled":False,"labels":["fast"]})\n    def test_rejects_unknown_properties(self):\n        with self.assertRaises(Exception): CONFIG_PAYLOAD.convert('{"name":"Forge","debug":true}', None, None)\n    def test_rejects_invalid_name_and_field_types(self):\n        for value in ['{"name":" "}', '{"name":"Forge","enabled":"yes"}', '{"name":"Forge","labels":[1]}']:\n            with self.assertRaises(Exception): CONFIG_PAYLOAD.convert(value, None, None)\n    def test_rejects_non_object_json(self):\n        with self.assertRaises(Exception): CONFIG_PAYLOAD.convert('[]', None, None)\n\nif __name__ == '__main__': unittest.main()\n`;
    testCommand = 'python /tests/test_contract.py';
    dockerfile = `FROM python:3.12-slim\nENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1\nRUN apt-get update && apt-get install -y  --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*\n${dockerClone}\nWORKDIR /workspace/repo\nRUN pip install --no-cache-dir -e .\nCOPY visual-fixtures/ /workspace/repo/forgebench_assets/\n`;
    testScript = `#!/usr/bin/env bash\nset +e\ncd /workspace/repo\nPYTHONPATH="/workspace/repo/src:/workspace/repo:$PYTHONPATH" python  /tests/test_contract.py\nstatus=$?\nmkdir -p /logs/verifier\nif [ "$status" -eq 0 ]; then printf '1\\n' > /logs/verifier/reward.txt; else printf '0\\n' > /logs/verifier/reward.txt; fi\nexit "$status"\n`;
  } else if (descriptor.id === 'zod') {
    targetPath = 'packages/zod/src/forgebench-config.ts';
    referenceCode = `import { z } from "./index.js";\n\nexport const ForgeBenchConfigSchema = z.object({\n  name: z.string().trim().min(1),\n   enabled: z.boolean().default(true),\n  labels: z.array(z.string()).default([]),\n}).strict();\n\nexport type ForgeBenchConfig = z.infer<typeof ForgeBenchConfigSchema>;\n\nexport function parseForgeBenchConfig(input: unknown): ForgeBenchConfig {\n  return ForgeBenchConfigSchema.parse(input);\n}\n`;
    testFile = `import { describe, expect, it } from "vitest";\nimport { parseForgeBenchConfig, ForgeBenchConfigSchema } from  "./forgebench-config.js";\n\ndescribe("ForgeBench strict config schema", () => {\n  it("applies documented defaults", () => { expect(parseForgeBenchConfig({ name: " Forge " })).toEqual({ name: "Forge", enabled: true, labels: [] }); });\n  it("preserves explicit values", () => { expect(parseForgeBenchConfig({ name: "Forge", enabled: false, labels: ["fast"] })).toEqual({ name: "Forge", enabled: false, labels: ["fast"] }); });\n  it("rejects unknown keys", () => { expect(ForgeBenchConfigSchema.safeParse({ name: "Forge", debug: true }).success).toBe(false); });\n  it("rejects invalid fields", () => { expect(ForgeBenchConfigSchema.safeParse({ name: " " }).success).toBe(false); expect(ForgeBenchConfigSchema.safeParse({ name: "Forge", enabled: "yes" }).success).toBe(false); expect(ForgeBenchConfigSchema.safeParse({ name: "Forge", labels: [1] }).success).toBe(false); });\n});\n`;
    testCommand = 'cp /tests/forgebench-config.test.ts /workspace/repo/packages/zod/src/forgebench-config.test.ts && pnpm exec vitest run  packages/zod/src/forgebench-config.test.ts';
    dockerfile = `FROM node:22-bookworm-slim\nRUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf  /var/lib/apt/lists/*\n${dockerClone}\nWORKDIR /workspace/repo\nRUN corepack enable && pnpm install --frozen-lockfile\nCOPY visual-fixtures/ /workspace/repo/forgebench_assets/\n`;
    testScript = `#!/usr/bin/env bash\nset +e\ncd /workspace/repo\ncp /tests/forgebench-config.test.ts /workspace/repo/packages/zod/src/forgebench-config.test.ts\npnpm exec vitest run packages/zod/src/forgebench-config.test.ts\nstatus=$?\nmkdir -p /logs/verifier\nif [ "$status" -eq 0 ]; then printf '1\\n' > /logs/verifier/reward.txt; else printf '0\\n' > /logs/verifier/reward.txt; fi\nexit "$status"\n`;
  } else {
    targetPath = 'include/json/forgebench_config.h';
    referenceCode = `#pragma once\n#include <json/json.h>\n#include <memory>\n#include <stdexcept>\n#include <string>\n\ninline Json::Value  parseForgeBenchConfig(const std::string& text) {\n    Json::CharReaderBuilder builder;\n    builder["collectComments"] = false;\n    std::unique_ptr<Json::CharReader> reader(builder.newCharReader());\n    Json::Value input;\n    std::string errors;\n    if (!reader->parse(text.data(), text.data() + text.size(), &input, &errors) || !input.isObject()) {\n        throw std::invalid_argument("configuration must be a JSON object");\n    }\n    for (const auto& key : input.getMemberNames()) {\n        if (key != "name" && key != "enabled" && key != "labels") throw std::invalid_argument("unknown configuration property: " + key);\n    }\n    if (!input.isMember("name") || !input["name"].isString() || input["name"].asString().find_first_not_of(" \\t\\r\\n") == std::string::npos) {\n      
  throw std::invalid_argument("name must be a non-empty string");\n    }\n    Json::Value output(Json::objectValue);\n    const std::string rawName = input["name"].asString();\n    const size_t first = rawName.find_first_not_of(" \\t\\r\\n");\n    const size_t last = rawName.find_last_not_of(" \\t\\r\\n");\n    output["name"] = rawName.substr(first, last - first + 1);\n    output["enabled"] = input.isMember("enabled") ? input["enabled"] : Json::Value(true);\n    if (!output["enabled"].isBool()) throw std::invalid_argument("enabled must be a boolean");\n    output["labels"] = input.isMember("labels") ? input["labels"] : Json::Value(Json::arrayValue);\n    if (!output["labels"].isArray()) throw std::invalid_argument("labels must be an array of strings");\n    for (const auto& label : output["labels"]) if (!label.isString()) throw std::invalid_argument("labels must contain only strings");\n    return output;\n}\n`;
    testFile = `#include <cassert>\n#include <stdexcept>\n#include <string>\n#include "forgebench_config.h"\n\nint main() {\n    auto defaults = parseForgeBenchConfig(R"({"name":"  Forge  "})");\n    assert(defaults["name"].asString() == "Forge");\n    assert(defaults["enabled"].asBool() == true);\n    assert(defaults["labels"].isArray() && defaults["labels"].empty());\n    auto explicitValues = parseForgeBenchConfig(R"({"name":"Forge","enabled":false,"labels":["fast"]})");\n    assert(explicitValues["enabled"].asBool() == false && explicitValues["labels"][0].asString() == "fast");\n    bool rejected = false; try { (void)parseForgeBenchConfig(R"({"name":"Forge","debug":true})"); } catch (const std::invalid_argument&) { rejected = true; } assert(rejected);\n    rejected = false; try { (void)parseForgeBenchConfig(R"({"name":" ","enabled":"yes"})"); } catch (const std::invalid_argument&) { rejected = true; } assert(rejected);\n  
  return 0;\n}\n`;
    testCommand = 'g++ -std=c++17 -Wall -Wextra -Werror -I/usr/include/jsoncpp -I/workspace/repo/include/json /tests/test_contract.cpp -ljsoncpp -o /tmp/forgebench-test && /tmp/forgebench-test';
    dockerfile = `FROM debian:bookworm-slim\nRUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates g++  libjsoncpp-dev && rm -rf /var/lib/apt/lists/*\n${dockerClone}\nWORKDIR /workspace/repo\nCOPY visual-fixtures/ /workspace/repo/forgebench_assets/\n`;
    testScript = `#!/usr/bin/env bash\nset +e\ncd /workspace/repo\ng++ -std=c++17 -Wall -Wextra -Werror -I/usr/include/jsoncpp  -I/workspace/repo/include/json /tests/test_contract.cpp -ljsoncpp -o /tmp/forgebench-test && /tmp/forgebench-test\nstatus=$?\nmkdir -p /logs/verifier\nif [ "$status" -eq 0 ]; then printf '1\\n' > /logs/verifier/reward.txt; else printf '0\\n' > /logs/verifier/reward.txt; fi\nexit "$status"\n`;
  }
  const instruction = `# ${taskTitle}\n\n## Repository baseline\nYou are working in the compulsory hackathon repository **${descriptor.name}**  at the immutable baseline commit \`${baseline.commitSha}\`. The repository is available at \`/workspace/repo\`. Do not change unrelated files or alter the baseline metadata.\n\n## Feature requirement\nAdd the repository-specific configuration helper at \`${targetPath}\`. It must implement the contract shown in \`forgebench_assets/config-contract.svg\`: a required non-empty string \`name\`; optional boolean \`enabled\` defaulting to true; optional array of strings \`labels\` defaulting to an empty array; and strict rejection of unknown fields. Invalid JSON, wrong root types, empty names and invalid field types must be rejected clearly.\n\n## Constraints\n- Keep the implementation additive and compatible with the repository's language and public APIs.\n- Do not modify existing package metadata or unrelated source files.\n- Preserve the caller's explicit values; apply defaults only when fields are absent.\n- Use clear, maintainable names and handle invalid input deliberately.\n\n## Completion\nThe change is complete when the requested helper is implemented and the Harbor verifier passes. The verifier uses a binary reward (0 or 1); detailed diagnostics are printed separately.\n`;
  const taskToml = `schema_version = "1.0"\n\n[task]\nname = "forgebench/${taskId}"\nversion = "1.0.0"\nauthors = [{ name = "ForgeBench"  }]\nkeywords = ["${descriptor.id}", "repository-task", "configuration-validation", "innodata-hackathon"]\n\n[metadata]\nauthor_name = "ForgeBench"\ndifficulty = "medium"\ncategory = "programming"\ntags = ["${descriptor.id}", "${descriptor.language}", "repository-grounded", "multimodal-fixture"]\nrepository = "${descriptor.name}"\nbaseline_commit = "${baseline.commitSha}"\ndeterministic_key = "${key}"\n\n[verifier]\ntimeout_sec = 180.0\n\n[agent]\ntimeout_sec = 600.0\n\n[environment]\nbuild_timeout_sec = 900.0\ncpus = 2\nmemory_mb = 4096\nstorage_mb = 10240\nallow_internet = false\n`;
  add('task.toml', taskToml);
  add('instruction.md', instruction);
  add('environment/Dockerfile', dockerfile);
  add('environment/visual-fixtures/config-contract.svg', fixture);
  add('tests/test.sh', testScript);
  if (descriptor.id === 'click') add('tests/test_contract.py', testFile);
  else if (descriptor.id === 'zod') add('tests/forgebench-config.test.ts', testFile);
  else add('tests/test_contract.cpp', testFile);
  add('verify_both.sh', `#!/usr/bin/env bash\nset -euo pipefail\necho "[1/2] Running baseline negative control (expect 0)..."\nbash tests/test.sh || true\ncat /logs/verifier/reward.txt\necho "[2/2] Applying reference solution and verifying (expect 1)..."\nbash solution/solve.sh\nbash tests/test.sh\ncat /logs/verifier/reward.txt\n`);
  add('solution/solve.sh', `#!/usr/bin/env bash\nset -euo pipefail\nmkdir -p "$(dirname "/workspace/repo/${targetPath}")"\ninstall -m 0644  "/solution/reference/${targetPath}" "/workspace/repo/${targetPath}"\n`);
  add(`solution/reference/${targetPath}`, referenceCode);
  const manifest = {
    format: 'harbor-task-bundle', schemaVersion: '1.0', targetHarborVersion: '0.25.x',
    project: { id: project.id, name: project.name, language: descriptor.language, fingerprint: project.fingerprint },
    repository: baseline,
    task: { id: taskId, title: taskTitle, deterministicKey: key, targetPath, testCommand, rewardContract: 'tests/test.sh writes exactly 0 or 1  to /logs/verifier/reward.txt' },
    visualFixture: 'environment/visual-fixtures/config-contract.svg',
    createdAt: new Date().toISOString(),
    caveats: ['Repository snapshot imported into ForgeBench is bounded and used for local analysis; Harbor environment retrieves the complete  repository at the recorded commit.', 'The task generator uses a deterministic repository adapter template; model-authored task synthesis is not implied.', 'Run the Harbor CLI and Docker verifier in a separate supported environment before submitting.']
  };
  files.push({ path: 'submission-manifest.json', content: JSON.stringify(manifest, null, 2) });
  return { taskId, taskRoot, files, manifest, testCommand, targetPath };
}
function exportHarborTask(project, options = {}) {
  const generated = taskTemplate(project, options);
  const entries = [
    { path: 'README.md', content: `# ForgeBench Harbor task export\n\nTarget Harbor version: **0.25.x**\n\nTask: \`${generated.taskId}\`\n\nRun with a Harbor 0.25.x installation and Docker:\n\n\`\`\`bash\nharbor run -p tasks/${generated.taskId} -a oracle\n\`\`\`\n\nVerify the exact task configuration with the CLI version used by the hackathon. This export records its repository baseline in submission-manifest.json and task.toml. The task's tests write only binary rewards (0 or 1) to /logs/verifier/reward.txt.\n\nThe Docker image fetches the complete public repository at the exact baseline SHA. Network access is needed during image build; the task environment disables internet access for the agent phase.\n` },
    ...generated.files
  ];
  const archive = createZipArchive(entries, { maxTotalBytes: 10 * 1024 * 1024 });
  return { ...generated, archive, filename: `ForgeBench_Harbor_${generated.taskId}.zip` };
}
module.exports = {
  HACKATHON_REPOSITORIES,
  listHackathonRepositories,
  cloneApprovedRepository,
  taskTemplate,
  exportHarborTask,
  svgFixture
};
