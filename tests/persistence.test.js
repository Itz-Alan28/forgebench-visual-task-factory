const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
test('SQLite store creates durable tables and migrates legacy JSON without deleting the source file', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'forgebench-sqlite-migration-'));
  const legacyPath = path.join(dataDir, 'store.json');
  const legacy = {
    projects: [{ id: 'legacy_project', name: 'Legacy project', files: [], createdAt: '2026-01-01T00:00:00.000Z' }],
    challenges: [{ id: 'legacy_challenge', projectId: 'legacy_project', title: 'Old challenge' }],
    runs: [{ id: 'legacy_run', challengeId: 'legacy_challenge', referencePasses: true }]
  };
  fs.writeFileSync(legacyPath, JSON.stringify(legacy));
  const previous = process.env.FORGEBENCH_DATA_DIR;
  process.env.FORGEBENCH_DATA_DIR = dataDir;
  try {
    const store = require('../server/store');
    const loaded = store.readStore();
    assert.equal(loaded.projects[0].id, 'legacy_project');
    assert.equal(loaded.challenges[0].id, 'legacy_challenge');
    assert.equal(loaded.runs[0].id, 'legacy_run');
    const dbPath = path.join(dataDir, 'forgebench.sqlite');
    assert.ok(fs.existsSync(dbPath));
    assert.ok(fs.existsSync(legacyPath));
    const db = new DatabaseSync(dbPath);
    const projectCount = db.prepare('SELECT COUNT(*) AS count FROM projects').get().count;
    const migrationMarker = db.prepare("SELECT value FROM metadata WHERE key = 'json_migration_v1'").get();
    assert.equal(Number(projectCount), 1);
    assert.ok(migrationMarker);
    db.close();
  } finally {
    if (previous === undefined) delete process.env.FORGEBENCH_DATA_DIR;
    else process.env.FORGEBENCH_DATA_DIR = previous;
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
