const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { analyzeProject } = require('./analyzer');
const ROOT = path.resolve(__dirname, '..');
const SAMPLE_DIRS = {
  'mini-shop-cart': path.join(ROOT, 'sample-projects', 'mini-shop-cart'),
  'modular-commerce-demo': path.join(ROOT, 'sample-projects', 'modular-commerce-demo'),
  'python-mini-cart': path.join(ROOT, 'sample-projects', 'python-mini-cart')
};
const COLLECTIONS = ['projects', 'challenges', 'runs', 'modelRuns'];
const TABLES = { projects: 'projects', challenges: 'challenges', runs: 'runs', modelRuns: 'model_runs' };
let db = null;
let activeDbPath = null;
function getDataDir() {
  return path.resolve(process.env.FORGEBENCH_DATA_DIR || path.join(ROOT, 'data'));
}
function getDb() {
  const dataDir = getDataDir();
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, 'forgebench.sqlite');
  if (db && activeDbPath !== dbPath) {
    try { db.close(); } catch {}
    db = null;
  }
  if (!db) {
    db = new DatabaseSync(dbPath);
    activeDbPath = dbPath;
    db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    db.exec(`
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        data_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS challenges (
        id TEXT PRIMARY KEY,
        data_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY,
        data_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS model_runs (
        id TEXT PRIMARY KEY,
        data_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS metadata (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
    migrateLegacyJson(db, dataDir);
  }
  return db;
}
function migrateLegacyJson(database, dataDir) {
  const marker = database.prepare("SELECT value FROM metadata WHERE key = 'json_migration_v1'").get();
  if (marker) return;
  const legacyPath = path.join(dataDir, 'store.json');
  if (fs.existsSync(legacyPath)) {
    try {
      const legacy = JSON.parse(fs.readFileSync(legacyPath, 'utf8'));
      const isEmpty = COLLECTIONS.every((collection) => Number(database.prepare(`SELECT COUNT(*) AS count FROM 
${TABLES[collection]}`).get().count) === 0);
      if (isEmpty) writeStoreWith(database, legacy);
    } catch {
      // Preserve an unreadable legacy file for manual recovery; initialize an empty database.
    }
  }
  database.prepare("INSERT OR REPLACE INTO metadata(key, value) VALUES ('json_migration_v1', ?)").run(new Date().toISOString()); } function ensureStore() {
  getDb();
}
function readRows(database, collection) {
  return database.prepare(`SELECT data_json FROM ${collection} ORDER BY rowid ASC`).all().map((row) => JSON.parse(row.data_json)); } function readStore() {
  const database = getDb();
  return Object.fromEntries(COLLECTIONS.map((collection) => [collection, readRows(database, TABLES[collection])]));
}
function writeStoreWith(database, store) {
  database.exec('BEGIN IMMEDIATE');
  try {
    for (const collection of COLLECTIONS) {
      const table = TABLES[collection];
      const records = Array.isArray(store[collection]) ? store[collection] : [];
      const upsert = database.prepare(`INSERT INTO ${table}(id, data_json, created_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET  data_json=excluded.data_json, created_at=excluded.created_at`);
      const keep = new Set();
      for (const [index, record] of records.entries()) {
        const id = String(record.id || `${collection}_${index}_${crypto.randomUUID()}`);
        const createdAt = String(record.createdAt || record.verifiedAt || new Date().toISOString());
        keep.add(id);
        upsert.run(id, JSON.stringify(record), createdAt);
      }
      const existing = database.prepare(`SELECT id FROM ${table}`).all();
      const remove = database.prepare(`DELETE FROM ${table} WHERE id = ?`);
      for (const row of existing) if (!keep.has(row.id)) remove.run(row.id);
    }
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}
function writeStore(store) {
  writeStoreWith(getDb(), store);
}
function readSampleFiles(slug = 'mini-shop-cart') {
  const sampleDir = SAMPLE_DIRS[slug];
  if (!sampleDir) throw new Error(`Unknown sample project: ${slug}`);
  const result = [];
  function walk(folder, prefix = '') {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(path.join(folder, entry.name), path.join(prefix, entry.name));
      else if (entry.isFile()) {
        const filePath = path.join(prefix, entry.name).split(path.sep).join('/');
        result.push({ path: filePath, content: fs.readFileSync(path.join(folder, entry.name), 'utf8') });
      }
    }
  }
  walk(sampleDir);
  return result;
}
function fingerprintId(fingerprint) {
  return crypto.createHash('sha256').update(fingerprint).digest('hex').slice(0, 12);
}
function createProject({ name, files, source = 'upload', language = null, hackathonRepository = null }) {
  const analysis = analyzeProject(files);
  const now = new Date().toISOString();
  const id = `pr_${fingerprintId(`${name}:${analysis.fingerprint}:${now}`)}`;
  const project = {
    id,
    name: String(name || 'Imported codebase').slice(0, 80),
    source,
    language: language || (files.some((file) => /\.py$/i.test(file.path)) && !files.some((file) => /\.(?:js|cjs|mjs|jsx|ts|tsx)$/i.test(file.path)) ? 'python' : 'javascript'),
    ...(hackathonRepository ? { hackathonRepository } : {}),
    createdAt: now,
    files,
    analysis,
    fingerprint: analysis.fingerprint
  };
  const store = readStore();
  store.projects.unshift(project);
  store.projects = store.projects.slice(0, 30);
  writeStore(store);
  return project;
}
function createSampleProject(slug = 'mini-shop-cart') {
  const names = { 'mini-shop-cart': 'Mini Shop Cart', 'modular-commerce-demo': 'Modular Commerce Demo', 'python-mini-cart': 'Python Mini Cart' };
  if (!SAMPLE_DIRS[slug]) throw new Error(`Unknown sample project: ${slug}`);
  return createProject({ name: names[slug], files: readSampleFiles(slug), source: 'trusted-sample' });
}
function getProject(id) {
  return readStore().projects.find((project) => project.id === id) || null;
}
function listProjects() {
  return readStore().projects.map(({ files, ...project }) => project);
}
function saveChallenge(challenge) {
  const store = readStore();
  const existing = store.challenges.findIndex((entry) => entry.id === challenge.id);
  if (existing >= 0) store.challenges[existing] = challenge;
  else store.challenges.unshift(challenge);
  store.challenges = store.challenges.slice(0, 60);
  writeStore(store);
  return challenge;
}
function getChallenge(id) {
  return readStore().challenges.find((challenge) => challenge.id === id) || null;
}
function listChallenges() {
  return readStore().challenges.map(({ testSource, referenceCode, referenceFiles, ...challenge }) => challenge);
}
function saveRun(run) {
  const store = readStore();
  store.runs.unshift({ id: run.id || crypto.randomUUID(), ...run });
  store.runs = store.runs.slice(0, 100);
  writeStore(store);
}
function saveModelRun(run) {
  const store = readStore();
  store.modelRuns.unshift({ id: run.id || crypto.randomUUID(), ...run });
  store.modelRuns = store.modelRuns.slice(0, 500);
  writeStore(store);
}
function listModelRuns() {
  return readStore().modelRuns;
}
function getStats() {
  const store = readStore();
  const verified = store.runs.filter((run) => run.referencePasses).length;
  return {
    projects: store.projects.length,
    challenges: store.challenges.length,
    validationRuns: store.runs.length,
    verifiedReferences: verified
  };
}
module.exports = { ensureStore, readStore, writeStore, createProject, createSampleProject, getProject, listProjects, saveChallenge,  getChallenge, listChallenges, saveRun, saveModelRun, listModelRuns, getStats };
