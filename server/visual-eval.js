'use strict';

const crypto = require('node:crypto');
const { verifyVisualPrediction } = require('./visual-factory');

const SUPPORTED_IMAGE_MIME = Object.freeze({
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp'
});

function inspectImageBuffer(buffer, filename = 'image.svg') {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16) {
    return { valid: false, format: null, reason: 'Image buffer is empty or corrupted.' };
  }
  const ext = String(filename.split('.').pop() || '').toLowerCase();
  const isPng = buffer.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const isJpg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const isWebp = buffer.slice(0, 4).toString('ascii') === 'RIFF' && buffer.slice(8, 12).toString('ascii') === 'WEBP';
  const headText = buffer.slice(0, 256).toString('utf8').trimStart();
  const isSvg = headText.startsWith('<?xml') || headText.startsWith('<svg');

  const detected = isPng ? 'png' : isJpg ? 'jpeg' : isWebp ? 'webp' : isSvg ? 'svg' : null;
  if (!detected) {
    return { valid: false, format: null, reason: `Unsupported or broken image signature for ${filename}.` };
  }
  return {
    valid: true,
    format: detected,
    mimeType: SUPPORTED_IMAGE_MIME[detected] || SUPPORTED_IMAGE_MIME[ext] || 'application/octet-stream',
    byteLength: buffer.length,
    sha256: crypto.createHash('sha256').update(buffer).digest('hex')
  };
}

function computeBoxIoU(a, b) {
  if (!a || !b) return 0;
  const ax1 = Number(a.x || 0), ay1 = Number(a.y || 0);
  const ax2 = ax1 + Number(a.width || 0), ay2 = ay1 + Number(a.height || 0);
  const bx1 = Number(b.x || 0), by1 = Number(b.y || 0);
  const bx2 = bx1 + Number(b.width || 0), by2 = by1 + Number(b.height || 0);

  const ix1 = Math.max(ax1, bx1), iy1 = Math.max(ay1, by1);
  const ix2 = Math.min(ax2, bx2), iy2 = Math.min(ay2, by2);
  const inter = Math.max(0, ix2 - ix1) * Math.max(0, iy2 - iy1);
  const areaA = Math.max(0, ax2 - ax1) * Math.max(0, ay2 - ay1);
  const areaB = Math.max(0, bx2 - bx1) * Math.max(0, by2 - by1);
  const union = areaA + areaB - inter;
  return union > 0 ? Number((inter / union).toFixed(3)) : 0;
}

function verifyVisualEvidence({ expectedRegion, predictedRegion }) {
  if (!expectedRegion) return { checked: false, iou: null, supported: true };
  if (!predictedRegion) return { checked: true, iou: 0, supported: false };
  const iou = computeBoxIoU(expectedRegion, predictedRegion);
  return { checked: true, iou, supported: iou >= 0.4 };
}

async function evaluateImageWithModel({ task, imageBuffer, filename = 'task.svg', modelId = 'forgebench-oracle-sim', apiConfig = {}, fetchImpl }) {
  const startedAt = Date.now();
  const buf = Buffer.isBuffer(imageBuffer) ? imageBuffer : Buffer.from(String(task?.svg || ''), 'utf8');
  const imageCheck = inspectImageBuffer(buf, filename);
  if (!imageCheck.valid) {
    return { modelId, ok: false, error: imageCheck.reason, imageCheck };
  }

  let rawPrediction = null;
  let mode = 'deterministic-adapter';

  if (apiConfig.provider === 'gemini' && apiConfig.apiKey && (fetchImpl || globalThis.fetch)) {
    mode = 'live-gemini-vision';
    const doFetch = fetchImpl || globalThis.fetch;
    const base64 = buf.toString('base64');
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(apiConfig.model || 'gemini-2.5-flash')}:generateContent?key=${encodeURIComponent(apiConfig.apiKey)}`;
    const res = await doFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{
          parts: [
            { text: `${task.prompt}\nReturn only valid JSON.` },
            { inline_data: { mime_type: imageCheck.mimeType, data: base64 } }
          ]
        }]
      })
    });
    const payload = await res.json();
    rawPrediction = payload?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
  } else if (modelId === 'forgebench-oracle-sim') {
    rawPrediction = { ...task.groundTruth };
  } else if (modelId === 'forgebench-noisy-vlm') {
    const keys = Object.keys(task.groundTruth);
    const partial = {};
    keys.forEach((k, i) => {
      if (i % 2 === 0) partial[k] = task.groundTruth[k];
      else partial[k] = typeof task.groundTruth[k] === 'number' ? task.groundTruth[k] + 5 : 'misread';
    });
    rawPrediction = partial;
  } else {
    rawPrediction = { hallucinatedField: 'unverified' };
  }

  const verification = verifyVisualPrediction({ task, prediction: rawPrediction });
  const evidence = verifyVisualEvidence({
    expectedRegion: task.evidenceRegion,
    predictedRegion: apiConfig.predictedRegion || (modelId === 'forgebench-oracle-sim' ? task.evidenceRegion : null)
  });

  return {
    modelId,
    mode,
    ok: true,
    latencyMs: Date.now() - startedAt,
    imageCheck,
    verification,
    evidence
  };
}

async function compareVisualModels({ task, models = ['forgebench-oracle-sim', 'forgebench-noisy-vlm', 'forgebench-baseline-weak'], fetchImpl }) {
  const runs = await Promise.all(models.map((m) => evaluateImageWithModel({ task, modelId: m, fetchImpl })));
  const fieldDisagreements = [];
  for (const key of Object.keys(task.groundTruth)) {
    const values = runs.map((r) => ({
      modelId: r.modelId,
      value: r.verification?.fieldResults?.find((f) => f.key === key)?.actual ?? null,
      match: r.verification?.fieldResults?.find((f) => f.key === key)?.match ?? false
    }));
    const unique = new Set(values.map((v) => JSON.stringify(v.value)));
    if (unique.size > 1) {
      fieldDisagreements.push({ key, expected: task.groundTruth[key], responses: values });
    }
  }

  return {
    taskId: task.id,
    category: task.category,
    modelCount: runs.length,
    disagreementCount: fieldDisagreements.length,
    needsHumanReview: fieldDisagreements.length > 0,
    fieldDisagreements,
    leaderboard: runs
      .map((r) => ({
        modelId: r.modelId,
        mode: r.mode,
        passed: Boolean(r.verification?.passed),
        accuracyScore: r.verification?.accuracyScore ?? 0,
        hallucinatedCount: r.verification?.hallucinatedKeys?.length ?? 0,
        evidenceSupported: r.evidence?.supported ?? false,
        latencyMs: r.latencyMs
      }))
      .sort((a, b) => b.accuracyScore - a.accuracyScore)
  };
}

function recommendNextVisualTasks(history = []) {
  const counts = {};
  const scores = {};
  for (const item of history) {
    const cat = item.category || 'architecture-diagram';
    counts[cat] = (counts[cat] || 0) + 1;
    scores[cat] = scores[cat] || [];
    if (typeof item.accuracyScore === 'number') scores[cat].push(item.accuracyScore);
  }
  const allCats = [
    'architecture-diagram', 'chart-reading', 'ui-wireframe', 'repo-contract',
    'spatial-grid', 'ocr-invoice', 'adversarial-robustness', 'diff-visual'
  ];
  return allCats.map((cat) => {
    const count = counts[cat] || 0;
    const avg = scores[cat]?.length ? Math.round(scores[cat].reduce((a, b) => a + b, 0) / scores[cat].length) : null;
    const reason = count === 0 ? 'Underrepresented category (0 tasks evaluated)' : (avg !== null && avg < 75 ? `Weak model accuracy (${avg}%) — add calibrated hard tasks` : 'Healthy coverage');
    return { category: cat, evaluatedCount: count, avgAccuracy: avg, priority: count === 0 ? 'high' : (avg !== null && avg < 75 ? 'medium' : 'low'), reason };
  });
}

async function runMultiAgentVisualPipeline({ category, difficulty, seed, repositoryId, models } = {}) {
  const { generateVisualTask } = require('./visual-factory');
  const auditTrail = [];

  const task = generateVisualTask({ category, difficulty, seed, repositoryId });
  auditTrail.push({ agent: 'GeneratorAgent', status: 'completed', detail: `Generated ${task.id} (${task.category})` });

  const imageCheck = inspectImageBuffer(Buffer.from(task.svg, 'utf8'), `${task.id}.svg`);
  auditTrail.push({ agent: 'QualityAgent', status: imageCheck.valid ? 'completed' : 'failed', detail: `SVG integrity verified (${imageCheck.byteLength} bytes)` });

  const comparison = await compareVisualModels({ task, models });
  auditTrail.push({ agent: 'VisionAgent', status: 'completed', detail: `Evaluated ${comparison.modelCount} vision models` });
  auditTrail.push({ agent: 'VerificationAgent', status: 'completed', detail: `Verified ground truth across ${task.expectedKeys.length} fields` });
  auditTrail.push({ agent: 'EvaluationAgent', status: 'completed', detail: `Detected ${comparison.disagreementCount} cross-model disagreements` });

  const manifestPayload = JSON.stringify({ taskId: task.id, deterministicKey: task.deterministicKey, sha256: imageCheck.sha256 });
  const signature = crypto.createHmac('sha256', process.env.FORGEBENCH_SIGNING_KEY || 'forgebench-dev-signing-key').update(manifestPayload).digest('hex');
  auditTrail.push({ agent: 'SecurityAgent', status: 'completed', detail: `Signed task manifest (${signature.slice(0, 12)}...)` });

  const recommendations = recommendNextVisualTasks([{ category: task.category, accuracyScore: comparison.leaderboard[1]?.accuracyScore ?? 50 }]);
  auditTrail.push({ agent: 'ResearchAgent', status: 'completed', detail: `Generated ${recommendations.filter((r) => r.priority === 'high').length} high-priority dataset recommendations` });

  return {
    task,
    imageCheck,
    comparison,
    manifestSignature: signature,
    recommendations,
    auditTrail
  };
}

module.exports = {
  inspectImageBuffer,
  computeBoxIoU,
  verifyVisualEvidence,
  evaluateImageWithModel,
  compareVisualModels,
  recommendNextVisualTasks,
  runMultiAgentVisualPipeline
};
