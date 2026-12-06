'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { generateVisualTask } = require('../server/visual-factory');
const {
  inspectImageBuffer,
  computeBoxIoU,
  verifyVisualEvidence,
  evaluateImageWithModel,
  compareVisualModels,
  recommendNextVisualTasks,
  runMultiAgentVisualPipeline
} = require('../server/visual-eval');

test('inspectImageBuffer validates PNG, JPEG, WEBP, SVG and rejects corrupted payloads', () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]);
  assert.equal(inspectImageBuffer(png, 'a.png').format, 'png');

  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(16)]);
  assert.equal(inspectImageBuffer(jpg, 'a.jpg').format, 'jpeg');

  const webp = Buffer.from('RIFF\x00\x00\x00\x00WEBPextra-bytes');
  assert.equal(inspectImageBuffer(webp, 'a.webp').format, 'webp');

  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  assert.equal(inspectImageBuffer(svg, 'a.svg').format, 'svg');

  const broken = Buffer.from('not-an-image-at-all');
  assert.equal(inspectImageBuffer(broken, 'bad.png').valid, false);
});

test('Bounding-box IoU and visual evidence verifier validate supporting image regions', () => {
  const box = { x: 100, y: 100, width: 200, height: 100 };
  assert.equal(computeBoxIoU(box, box), 1);
  assert.equal(verifyVisualEvidence({ expectedRegion: box, predictedRegion: box }).supported, true);
  assert.equal(verifyVisualEvidence({ expectedRegion: box, predictedRegion: { x: 800, y: 800, width: 50, height: 50 } }).supported, false);
});

test('Live Gemini Vision adapter parses multimodal API response and verifies image accuracy', async () => {
  const task = generateVisualTask({ category: 'ocr-invoice', seed: 'gemini-vision-test' });
  const result = await evaluateImageWithModel({
    task,
    modelId: 'gemini-2.5-flash',
    apiConfig: { provider: 'gemini', apiKey: 'test-key', predictedRegion: task.evidenceRegion },
    fetchImpl: async () => ({
      json: async () => ({
        candidates: [{ content: { parts: [{ text: JSON.stringify(task.groundTruth) }] } }]
      })
    })
  });
  assert.equal(result.mode, 'live-gemini-vision');
  assert.equal(result.verification.passed, true);
  assert.equal(result.evidence.supported, true);
});

test('Cross-model disagreement engine compares models and flags disagreements for review', async () => {
  const task = generateVisualTask({ category: 'spatial-grid', seed: 'disagree-seed' });
  const comparison = await compareVisualModels({ task });
  assert.equal(comparison.modelCount, 3);
  assert.ok(comparison.disagreementCount >= 1);
  assert.equal(comparison.needsHumanReview, true);
  assert.equal(comparison.leaderboard[0].accuracyScore, 100);
});

test('Self-improving recommender prioritizes underrepresented and weak categories', () => {
  const recs = recommendNextVisualTasks([{ category: 'chart-reading', accuracyScore: 50 }]);
  assert.equal(recs.length, 8);
  const chart = recs.find((r) => r.category === 'chart-reading');
  assert.equal(chart.priority, 'medium');
  const grid = recs.find((r) => r.category === 'spatial-grid');
  assert.equal(grid.priority, 'high');
});

test('7-agent orchestration pipeline runs end-to-end with HMAC manifest signature', async () => {
  const res = await runMultiAgentVisualPipeline({ category: 'diff-visual', difficulty: 'medium', seed: 'agent-7' });
  assert.equal(res.auditTrail.length, 7);
  assert.ok(/^[a-f0-9]{64}$/.test(res.manifestSignature));
  assert.equal(res.imageCheck.valid, true);
});
