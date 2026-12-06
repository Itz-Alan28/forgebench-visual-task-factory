'use strict';

const crypto = require('node:crypto');
const { createZipArchive } = require('./zip-export');
const { formatSolveScript } = require('./master');

const VISUAL_CATEGORIES = Object.freeze([
  { id: 'architecture-diagram', label: 'Architecture & Dataflow Diagram QA', description: 'Trace nodes, directed edges, latency budgets, and degraded services.' },
  { id: 'chart-reading', label: 'Quantitative Chart & Threshold Reading', description: 'Extract exact bar values, argmax/argmin, sums, and SLA threshold breaches.' },
  { id: 'ui-wireframe', label: 'UI Wireframe & State Extraction', description: 'Identify form inputs, required fields, primary/disabled buttons, and alert states.' },
  { id: 'repo-contract', label: 'Repository Schema Visual Contract', description: 'Multimodal schema spec grounded in click, zod, or jsoncpp.' },
  { id: 'spatial-grid', label: 'Spatial Grid & Bounding-Box Localization', description: 'Count geometric objects, identify colors, and locate target coordinates.' },
  { id: 'ocr-invoice', label: 'Synthetic Document OCR & Line-Item Totals', description: 'Extract invoice numbers, dates, line items, and verified totals.' },
  { id: 'adversarial-robustness', label: 'Adversarial Rotation & Contrast Robustness', description: 'Test vision accuracy under rotated, low-contrast, or noisy visual conditions.' },
  { id: 'diff-visual', label: 'Visual State Diff & Regression Detection', description: 'Compare before/after UI or schema panels to spot added/removed elements.' }
]);

function buildSpatialGridTask(rng, difficulty, seed) {
  const shapes = ['circle', 'square', 'triangle'];
  const colors = ['#38bdf8', '#f43f5e', '#10b981', '#f59e0b'];
  const colorNames = { '#38bdf8': 'blue', '#f43f5e': 'red', '#10b981': 'green', '#f59e0b': 'amber' };
  const count = difficulty === 'hard' ? 6 : 4;
  const items = [];
  for (let i = 0; i < count; i++) {
    const col = i % 3;
    const row = Math.floor(i / 3);
    const x = 90 + col * 190;
    const y = 160 + row * 120;
    const shape = rng.pick(shapes);
    const hex = rng.pick(colors);
    items.push({ x, y, shape, color: colorNames[hex], hex });
  }
  const target = items[0];
  const svgItems = items.map((it) => {
    if (it.shape === 'circle') return `<circle cx="${it.x + 30}" cy="${it.y + 30}" r="28" fill="${it.hex}"/>`;
    if (it.shape === 'square') return `<rect x="${it.x}" y="${it.y}" width="56" height="56" rx="6" fill="${it.hex}"/>`;
    return `<polygon points="${it.x + 28},${it.y} ${it.x + 56},${it.y + 56} ${it.x},${it.y + 56}" fill="${it.hex}"/>`;
  }).join('\n');
  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="760" height="430" viewBox="0 0 760 430" role="img" aria-label="Spatial grid">
<rect width="760" height="430" rx="22" fill="#0f172a"/>
<text x="48" y="58" fill="#f8fafc" font-family="Arial,sans-serif" font-size="25" font-weight="700">Spatial Reasoning &amp; Localization Grid</text>
<text x="48" y="88" fill="#94a3b8" font-family="Arial,sans-serif" font-size="15">Seed: ${escapeXml(seed)} · Inspect object counts, colors, and top-left target</text>
${svgItems}
</svg>`;
  return {
    title: 'Count spatial grid shapes and localize the top-left target',
    prompt: 'Inspect the spatial grid SVG and return JSON with keys: objectCount (number), firstShape (string), firstColor (string), circleCount (number).',
    svg,
    evidenceRegion: { x: target.x, y: target.y, width: 60, height: 60 },
    groundTruth: {
      objectCount: items.length,
      firstShape: target.shape,
      firstColor: target.color,
      circleCount: items.filter((i) => i.shape === 'circle').length
    }
  };
}

function buildOcrInvoiceTask(rng, difficulty, seed) {
  const invNo = `INV-${rng.nextInt(1000, 9999)}`;
  const qty = rng.nextInt(2, 6);
  const unitPrice = rng.nextInt(15, 45);
  const total = qty * unitPrice;
  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="760" height="430" viewBox="0 0 760 430" role="img" aria-label="OCR invoice">
<rect width="760" height="430" rx="22" fill="#0f172a"/>
<rect x="48" y="42" width="664" height="346" rx="14" fill="#1e293b" stroke="#475569"/>
<text x="76" y="86" fill="#f8fafc" font-family="Courier,monospace" font-size="24" font-weight="700">INVOICE #${invNo}</text>
<text x="76" y="120" fill="#94a3b8" font-family="Courier,monospace" font-size="15">Seed: ${escapeXml(seed)} · Harbor Benchmark Compute</text>
<text x="76" y="190" fill="#e2e8f0" font-family="Courier,monospace" font-size="18">Item: Containerized Eval Runner</text>
<text x="76" y="230" fill="#e2e8f0" font-family="Courier,monospace" font-size="18">Quantity: ${qty}   Unit Price: $${unitPrice}</text>
<line x1="76" y1="270" x2="684" y2="270" stroke="#475569"/>
<text x="76" y="318" fill="#6ee7b7" font-family="Courier,monospace" font-size="24" font-weight="700">TOTAL DUE: $${total}</text>
</svg>`;
  return {
    title: 'Extract invoice ID, quantity, unit price, and total via visual OCR',
    prompt: 'Inspect the invoice SVG and return JSON with keys: invoiceNumber (string), quantity (number), unitPrice (number), totalAmount (number).',
    svg,
    evidenceRegion: { x: 70, y: 285, width: 320, height: 50 },
    groundTruth: { invoiceNumber: invNo, quantity: qty, unitPrice, totalAmount: total }
  };
}

function buildAdversarialTask(rng, difficulty, seed) {
  const angle = rng.pick([-12, -8, 8, 12]);
  const code = `FB-${rng.nextInt(100, 999)}`;
  const threshold = rng.nextInt(70, 95);
  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="760" height="430" viewBox="0 0 760 430" role="img" aria-label="Adversarial visual">
<rect width="760" height="430" rx="22" fill="#0f172a"/>
<text x="48" y="56" fill="#94a3b8" font-family="Arial,sans-serif" font-size="16">Adversarial Robustness · Rotation ${angle}deg · Seed: ${escapeXml(seed)}</text>
<g transform="rotate(${angle} 380 220)">
  <rect x="190" y="140" width="380" height="150" rx="16" fill="#1e293b" stroke="#64748b" stroke-width="2"/>
  <text x="220" y="198" fill="#cbd5e1" font-family="Courier,monospace" font-size="26" font-weight="700">TOKEN: ${code}</text>
  <text x="220" y="248" fill="#94a3b8" font-family="Arial,sans-serif" font-size="20">PASS THRESHOLD: ${threshold}%</text>
</g>
</svg>`;
  return {
    title: 'Read rotated adversarial badge token and pass threshold',
    prompt: 'Inspect the rotated adversarial SVG and return JSON with keys: tokenCode (string), rotationDegrees (number), passThreshold (number).',
    svg,
    evidenceRegion: { x: 190, y: 140, width: 380, height: 150 },
    groundTruth: { tokenCode: code, rotationDegrees: angle, passThreshold: threshold }
  };
}

function buildDiffVisualTask(rng, difficulty, seed) {
  const removed = rng.pick(['legacyAuth', 'debugFlag', 'betaBanner']);
  const added = rng.pick(['strictSchema', 'svgContract', 'harborVerify']);
  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="820" height="430" viewBox="0 0 820 430" role="img" aria-label="Visual diff">
<rect width="820" height="430" rx="22" fill="#0f172a"/>
<text x="48" y="56" fill="#f8fafc" font-family="Arial,sans-serif" font-size="25" font-weight="700">Visual State Diff Comparison</text>
<rect x="48" y="96" width="340" height="280" rx="14" fill="#1e293b" stroke="#f43f5e"/>
<text x="72" y="132" fill="#fda4af" font-family="Arial,sans-serif" font-size="18" font-weight="700">BEFORE (v1.0)</text>
<text x="72" y="180" fill="#e2e8f0" font-family="Courier,monospace" font-size="17">- ${removed}</text>
<text x="72" y="220" fill="#94a3b8" font-family="Courier,monospace" font-size="17">  coreRunner</text>
<rect x="432" y="96" width="340" height="280" rx="14" fill="#1e293b" stroke="#10b981"/>
<text x="456" y="132" fill="#6ee7b7" font-family="Arial,sans-serif" font-size="18" font-weight="700">AFTER (v2.3)</text>
<text x="456" y="180" fill="#6ee7b7" font-family="Courier,monospace" font-size="17">+ ${added}</text>
<text x="456" y="220" fill="#94a3b8" font-family="Courier,monospace" font-size="17">  coreRunner</text>
</svg>`;
  return {
    title: 'Identify removed and added modules from side-by-side visual diff',
    prompt: 'Inspect the visual diff SVG and return JSON with keys: removedItem (string), addedItem (string), unchangedItem (string).',
    svg,
    evidenceRegion: { x: 432, y: 96, width: 340, height: 280 },
    groundTruth: { removedItem: removed, addedItem: added, unchangedItem: 'coreRunner' }
  };
}

function seededRng(seedText) {
  let state = crypto.createHash('sha256').update(String(seedText)).digest();
  let cursor = 0;
  return {
    nextInt(min, max) {
      if (cursor + 4 > state.length) {
        state = crypto.createHash('sha256').update(state).digest();
        cursor = 0;
      }
      const val = state.readUInt32BE(cursor);
      cursor += 4;
      return min + (val % (max - min + 1));
    },
    pick(arr) {
      return arr[this.nextInt(0, arr.length - 1)];
    },
    shuffle(arr) {
      const copy = [...arr];
      for (let i = copy.length - 1; i > 0; i--) {
        const j = this.nextInt(0, i);
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      return copy;
    }
  };
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildArchitectureTask(rng, difficulty, seed) {
  const pool = ['API Gateway', 'Auth Guard', 'Task Synth', 'AST Parser', 'Harbor Packager', 'SVG Renderer', 'SQLite Store', 'Verifier'];
  const count = difficulty === 'hard' ? 5 : difficulty === 'easy' ? 3 : 4;
  const nodes = rng.shuffle(pool).slice(0, count);
  const latencies = nodes.map(() => rng.nextInt(12, 95));
  const degradedIdx = rng.nextInt(1, Math.max(1, count - 2));
  const totalLatency = latencies.reduce((a, b) => a + b, 0);

  const boxWidth = 158;
  const gap = 36;
  const startX = 48;
  const y = 210;
  const boxes = nodes.map((name, i) => {
    const x = startX + i * (boxWidth + gap);
    const degraded = i === degradedIdx;
    const fill = degraded ? '#3b1c2a' : '#172438';
    const stroke = degraded ? '#f43f5e' : '#38bdf8';
    const status = degraded ? 'DEGRADED' : 'HEALTHY';
    const statusColor = degraded ? '#fda4af' : '#6ee7b7';
    const arrow = i < count - 1
      ? `<path d="M ${x + boxWidth} ${y + 52} L ${x + boxWidth + gap - 8} ${y + 52}" stroke="#94a3b8" stroke-width="3" fill="none"/><polygon points="${x + boxWidth + gap - 8},${y + 45} ${x + boxWidth + gap},${y + 52} ${x + boxWidth + gap - 8},${y + 59}" fill="#94a3b8"/>`
      : '';
    return `${arrow}<rect x="${x}" y="${y}" width="${boxWidth}" height="104" rx="14" fill="${fill}" stroke="${stroke}" stroke-width="2.5"/>
<text x="${x + 14}" y="${y + 34}" fill="#f8fafc" font-family="Arial,sans-serif" font-size="16" font-weight="700">${escapeXml(name)}</text>
<text x="${x + 14}" y="${y + 62}" fill="#cbd5e1" font-family="Arial,sans-serif" font-size="14">${latencies[i]} ms</text>
<text x="${x + 14}" y="${y + 86}" fill="${statusColor}" font-family="Arial,sans-serif" font-size="12" font-weight="700">${status}</text>`;
  }).join('\n');

  const width = Math.max(820, startX * 2 + count * boxWidth + (count - 1) * gap);
  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="430" viewBox="0 0 ${width} 430" role="img" aria-label="Architecture diagram">
<rect width="${width}" height="430" rx="22" fill="#0f172a"/>
<text x="48" y="64" fill="#f8fafc" font-family="Arial,sans-serif" font-size="28" font-weight="700">Pipeline Architecture Visual Task</text>
<text x="48" y="96" fill="#94a3b8" font-family="Arial,sans-serif" font-size="16">Seed: ${escapeXml(seed)} · Difficulty: ${escapeXml(difficulty)} · Inspect nodes, edges, latency, and status</text>
${boxes}
<rect x="48" y="346" width="${width - 96}" height="46" rx="10" fill="#1e293b" stroke="#334155"/>
<text x="68" y="375" fill="#e2e8f0" font-family="Arial,sans-serif" font-size="15">Flow runs strictly left-to-right. Sum all node latencies for total pipeline latency.</text>
</svg>`;

  const groundTruth = {
    nodeCount: count,
    entryNode: nodes[0],
    sinkNode: nodes[count - 1],
    degradedNode: nodes[degradedIdx],
    totalLatencyMs: totalLatency
  };

  return {
    title: 'Trace architecture pipeline topology, degraded service, and total latency',
    prompt: 'Inspect the architecture diagram SVG and return JSON with exact keys: nodeCount (number), entryNode (string), sinkNode (string), degradedNode (string), totalLatencyMs (number).',
    svg,
    groundTruth
  };
}

function buildChartTask(rng, difficulty, seed) {
  const labels = rng.shuffle(['Click', 'Zod', 'JsonCpp', 'Express', 'Fastify', 'Pydantic']).slice(0, difficulty === 'hard' ? 5 : 4);
  const values = labels.map(() => rng.nextInt(35, 98));
  const threshold = rng.nextInt(60, 80);

  let maxIdx = 0;
  let minIdx = 0;
  for (let i = 1; i < values.length; i++) {
    if (values[i] > values[maxIdx]) maxIdx = i;
    if (values[i] < values[minIdx]) minIdx = i;
  }
  const aboveThresholdCount = values.filter((v) => v >= threshold).length;
  const totalSum = values.reduce((a, b) => a + b, 0);

  const chartLeft = 90;
  const chartBottom = 340;
  const chartHeight = 200;
  const barWidth = 92;
  const gap = 46;
  const threshY = chartBottom - Math.round((threshold / 100) * chartHeight);

  const bars = labels.map((lbl, i) => {
    const val = values[i];
    const h = Math.round((val / 100) * chartHeight);
    const x = chartLeft + 24 + i * (barWidth + gap);
    const y = chartBottom - h;
    const fill = val >= threshold ? '#10b981' : '#f59e0b';
    return `<rect x="${x}" y="${y}" width="${barWidth}" height="${h}" rx="8" fill="${fill}"/>
<text x="${x + barWidth / 2}" y="${y - 10}" text-anchor="middle" fill="#f8fafc" font-family="Arial,sans-serif" font-size="18" font-weight="700">${val}</text>
<text x="${x + barWidth / 2}" y="${chartBottom + 28}" text-anchor="middle" fill="#cbd5e1" font-family="Arial,sans-serif" font-size="16" font-weight="700">${escapeXml(lbl)}</text>`;
  }).join('\n');

  const width = Math.max(760, chartLeft + 60 + labels.length * (barWidth + gap));
  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="430" viewBox="0 0 ${width} 430" role="img" aria-label="Benchmark accuracy chart">
<rect width="${width}" height="430" rx="22" fill="#0f172a"/>
<text x="48" y="58" fill="#f8fafc" font-family="Arial,sans-serif" font-size="27" font-weight="700">Model Accuracy Benchmark Plot</text>
<text x="48" y="88" fill="#94a3b8" font-family="Arial,sans-serif" font-size="16">Seed: ${escapeXml(seed)} · Target SLA Threshold: ${threshold}%</text>
<line x1="${chartLeft}" y1="${chartBottom}" x2="${width - 48}" y2="${chartBottom}" stroke="#475569" stroke-width="2"/>
<line x1="${chartLeft}" y1="${chartBottom - chartHeight}" x2="${chartLeft}" y2="${chartBottom}" stroke="#475569" stroke-width="2"/>
${bars}
<line x1="${chartLeft}" y1="${threshY}" x2="${width - 48}" y2="${threshY}" stroke="#ef4444" stroke-width="2.5" stroke-dasharray="8 6"/>
<text x="${width - 54}" y="${threshY - 8}" text-anchor="end" fill="#fca5a5" font-family="Arial,sans-serif" font-size="14" font-weight="700">SLA ${threshold}%</text>
</svg>`;

  return {
    title: 'Read quantitative benchmark chart values and SLA threshold compliance',
    prompt: 'Inspect the bar chart SVG and return JSON with exact keys: barCount (number), highestLabel (string), highestValue (number), lowestLabel (string), threshold (number), aboveThresholdCount (number), totalSum (number).',
    svg,
    groundTruth: {
      barCount: labels.length,
      highestLabel: labels[maxIdx],
      highestValue: values[maxIdx],
      lowestLabel: labels[minIdx],
      threshold,
      aboveThresholdCount,
      totalSum
    }
  };
}

function buildWireframeTask(rng, difficulty, seed) {
  const fields = [
    { label: 'Repository URL', required: true },
    { label: 'Commit SHA', required: true },
    { label: 'Task Seed', required: false },
    { label: 'Notes', required: false }
  ].slice(0, difficulty === 'easy' ? 3 : 4);

  const primaryAction = rng.pick(['Export Harbor ZIP', 'Generate Visual Task', 'Run Verifier']);
  const disabledAction = rng.pick(['Delete Baseline', 'Force Push']);
  const alertText = rng.pick(['Harbor v0.25.x schema validated', '2 visual checks pending review']);

  const fieldSvg = fields.map((f, idx) => {
    const y = 152 + idx * 62;
    return `<text x="64" y="${y}" fill="#e2e8f0" font-family="Arial,sans-serif" font-size="15" font-weight="700">${escapeXml(f.label)}${f.required ? ' *' : ''}</text>
<rect x="64" y="${y + 10}" width="540" height="32" rx="8" fill="#0f172a" stroke="#334155" stroke-width="1.5"/>`;
  }).join('\n');

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="720" height="490" viewBox="0 0 720 490" role="img" aria-label="UI wireframe">
<rect width="720" height="490" rx="22" fill="#0f172a"/>
<text x="48" y="54" fill="#f8fafc" font-family="Arial,sans-serif" font-size="24" font-weight="700">ForgeBench Task Submission Wireframe</text>
<text x="48" y="82" fill="#94a3b8" font-family="Arial,sans-serif" font-size="14">Seed: ${escapeXml(seed)} · Fields marked * are required</text>
<rect x="48" y="96" width="624" height="36" rx="8" fill="#1e3a5f" stroke="#38bdf8"/>
<text x="64" y="119" fill="#bae6fd" font-family="Arial,sans-serif" font-size="14" font-weight="700">${escapeXml(alertText)}</text>
${fieldSvg}
<rect x="64" y="412" width="210" height="42" rx="10" fill="#2563eb"/>
<text x="169" y="438" text-anchor="middle" fill="#ffffff" font-family="Arial,sans-serif" font-size="15" font-weight="700">${escapeXml(primaryAction)}</text>
<rect x="292" y="412" width="170" height="42" rx="10" fill="#1e293b" stroke="#475569" stroke-dasharray="4 4"/>
<text x="377" y="438" text-anchor="middle" fill="#64748b" font-family="Arial,sans-serif" font-size="14">${escapeXml(disabledAction)} (Disabled)</text>
</svg>`;

  return {
    title: 'Extract UI wireframe fields, required inputs, and button states',
    prompt: 'Inspect the UI wireframe SVG and return JSON with exact keys: inputCount (number), requiredFields (string[]), primaryAction (string), disabledAction (string), alertText (string).',
    svg,
    groundTruth: {
      inputCount: fields.length,
      requiredFields: fields.filter((f) => f.required).map((f) => f.label),
      primaryAction,
      disabledAction,
      alertText
    }
  };
}

function buildRepoContractTask(rng, difficulty, seed, repositoryId = 'click') {
  const repo = ['click', 'zod', 'jsoncpp'].includes(repositoryId) ? repositoryId : 'click';
  const defaultEnabled = rng.nextInt(0, 1) === 1;
  const maxRetries = rng.nextInt(2, 5);
  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="880" height="430" viewBox="0 0 880 430" role="img" aria-label="Repository schema contract">
<rect width="880" height="430" rx="22" fill="#101827"/>
<text x="48" y="64" fill="#f8fafc" font-family="Arial,sans-serif" font-size="28" font-weight="700">${escapeXml(repo)} · Visual Config Contract</text>
<text x="48" y="96" fill="#9fb0c5" font-family="Arial,sans-serif" font-size="15">Seed: ${escapeXml(seed)} · Strict Harbor v0.25.x multimodal spec</text>
<rect x="48" y="126" width="784" height="216" rx="14" fill="#172438" stroke="#36506d" stroke-width="2"/>
<text x="76" y="168" fill="#80c7ff" font-family="Arial,sans-serif" font-size="16" font-weight="700">FIELD</text>
<text x="290" y="168" fill="#80c7ff" font-family="Arial,sans-serif" font-size="16" font-weight="700">TYPE</text>
<text x="490" y="168" fill="#80c7ff" font-family="Arial,sans-serif" font-size="16" font-weight="700">RULE / DEFAULT</text>
<text x="76" y="216" fill="#f8fafc" font-family="Arial,sans-serif" font-size="18">name</text>
<text x="290" y="216" fill="#f8fafc" font-family="Arial,sans-serif" font-size="18">string</text>
<text x="490" y="216" fill="#6ee7b7" font-family="Arial,sans-serif" font-size="17">required · non-empty</text>
<text x="76" y="264" fill="#f8fafc" font-family="Arial,sans-serif" font-size="18">enabled</text>
<text x="290" y="264" fill="#f8fafc" font-family="Arial,sans-serif" font-size="18">boolean</text>
<text x="490" y="264" fill="#fcd34d" font-family="Arial,sans-serif" font-size="17">optional · default ${defaultEnabled}</text>
<text x="76" y="312" fill="#f8fafc" font-family="Arial,sans-serif" font-size="18">maxRetries</text>
<text x="290" y="312" fill="#f8fafc" font-family="Arial,sans-serif" font-size="18">integer</text>
<text x="490" y="312" fill="#fcd34d" font-family="Arial,sans-serif" font-size="17">optional · default ${maxRetries}</text>
<rect x="48" y="362" width="784" height="40" rx="10" fill="#3b1c2a" stroke="#9c455c"/>
<text x="72" y="388" fill="#fecdd3" font-family="Arial,sans-serif" font-size="15" font-weight="700">STRICT MODE: reject unknown keys and invalid field types.</text>
</svg>`;

  return {
    title: `Extract ${repo} multimodal configuration contract from visual specification`,
    prompt: 'Inspect the repository contract SVG and return JSON with exact keys: repositoryId (string), requiredField (string), defaultEnabled (boolean), defaultMaxRetries (number), strictMode (boolean).',
    svg,
    groundTruth: {
      repositoryId: repo,
      requiredField: 'name',
      defaultEnabled,
      defaultMaxRetries: maxRetries,
      strictMode: true
    }
  };
}

function generateVisualTask(options = {}) {
  const category = VISUAL_CATEGORIES.some((c) => c.id === options.category) ? options.category : 'architecture-diagram';
  const difficulty = ['easy', 'medium', 'hard'].includes(options.difficulty) ? options.difficulty : 'medium';
  const seed = String(options.seed || 'forgebench-visual-001').trim() || 'forgebench-visual-001';
  const repositoryId = String(options.repositoryId || 'click').toLowerCase();

  const rng = seededRng(`${category}:${difficulty}:${seed}:${repositoryId}`);
  const built = category === 'architecture-diagram'
    ? buildArchitectureTask(rng, difficulty, seed)
    : category === 'chart-reading'
      ? buildChartTask(rng, difficulty, seed)
      : category === 'ui-wireframe'
        ? buildWireframeTask(rng, difficulty, seed)
        : category === 'spatial-grid'
          ? buildSpatialGridTask(rng, difficulty, seed)
          : category === 'ocr-invoice'
            ? buildOcrInvoiceTask(rng, difficulty, seed)
            : category === 'adversarial-robustness'
              ? buildAdversarialTask(rng, difficulty, seed)
              : category === 'diff-visual'
                ? buildDiffVisualTask(rng, difficulty, seed)
                : buildRepoContractTask(rng, difficulty, seed, repositoryId);

  const key = crypto.createHash('sha256').update(`${category}:${difficulty}:${seed}:${repositoryId}`).digest('hex');
  return {
    id: `vis_${key.slice(0, 12)}`,
    deterministicKey: key,
    category,
    difficulty,
    seed,
    repositoryId: category === 'repo-contract' ? built.groundTruth.repositoryId : undefined,
    title: built.title,
    prompt: built.prompt,
    svg: built.svg,
    evidenceRegion: built.evidenceRegion || { x: 48, y: 120, width: 640, height: 240 },
    groundTruth: built.groundTruth,
    expectedKeys: Object.keys(built.groundTruth),
    createdAt: new Date().toISOString()
  };
}

function normalizeVal(val) {
  if (Array.isArray(val)) return JSON.stringify(val.map((v) => String(v).trim().toLowerCase()).sort());
  if (typeof val === 'string') return val.trim().toLowerCase();
  return val;
}

function verifyVisualPrediction({ task, prediction }) {
  if (!task || !task.groundTruth) {
    throw Object.assign(new Error('A generated visual task with groundTruth is required.'), { status: 400 });
  }
  let parsed = prediction;
  if (typeof prediction === 'string') {
    const trimmed = prediction.trim();
    const jsonMatch = trimmed.match(/\{[\s\S]*\}/);
    try {
      parsed = JSON.parse(jsonMatch ? jsonMatch[0] : trimmed);
    } catch {
      parsed = {};
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) parsed = {};

  const expectedKeys = Object.keys(task.groundTruth);
  const actualKeys = Object.keys(parsed);
  const hallucinatedKeys = actualKeys.filter((k) => !expectedKeys.includes(k));
  const missingKeys = expectedKeys.filter((k) => !(k in parsed));

  const fieldResults = expectedKeys.map((key) => {
    const expected = task.groundTruth[key];
    const actual = parsed[key];
    const match = key in parsed && normalizeVal(actual) === normalizeVal(expected);
    return { key, expected, actual: key in parsed ? actual : null, match };
  });

  const exactMatches = fieldResults.filter((r) => r.match).length;
  const accuracyScore = Math.round((exactMatches / expectedKeys.length) * 100);
  const passed = exactMatches === expectedKeys.length && hallucinatedKeys.length === 0;

  return {
    taskId: task.id,
    passed,
    accuracyScore,
    exactMatches,
    totalChecks: expectedKeys.length,
    hallucinatedKeys,
    missingKeys,
    fieldResults
  };
}

function runVisualBaselineVsOracle({ task }) {
  const baselinePrediction = {};
  for (const key of Object.keys(task.groundTruth)) {
    const val = task.groundTruth[key];
    if (typeof val === 'number') baselinePrediction[key] = val + 17;
    else if (typeof val === 'boolean') baselinePrediction[key] = !val;
    else if (Array.isArray(val)) baselinePrediction[key] = [];
    else baselinePrediction[key] = 'unknown';
  }
  baselinePrediction.hallucinatedExtraField = true;

  const baseline = verifyVisualPrediction({ task, prediction: baselinePrediction });
  const oracle = verifyVisualPrediction({ task, prediction: task.groundTruth });
  return {
    taskId: task.id,
    discriminatesBaselineFromOracle: baseline.passed === false && oracle.passed === true,
    baseline,
    oracle
  };
}

function exportVisualHarborTask(options = {}) {
  const task = generateVisualTask(options);
  const taskId = `visual__${task.category}-${task.deterministicKey.slice(0, 10)}`;
  const taskRoot = `tasks/${taskId}`;

  const verifierPy = `import json, os, sys

with open('/solution/ground_truth.json', 'r', encoding='utf-8') as f:
    expected = json.load(f)

ans_path = '/workspace/answer.json'
if not os.path.exists(ans_path):
    print('Missing /workspace/answer.json')
    sys.exit(1)

with open(ans_path, 'r', encoding='utf-8') as f:
    actual = json.load(f)

if set(actual.keys()) != set(expected.keys()):
    print('Key mismatch:', set(actual.keys()), '!=', set(expected.keys()))
    sys.exit(1)

for k, v in expected.items():
    av = actual.get(k)
    if isinstance(v, list):
        if sorted(str(x).strip().lower() for x in av) != sorted(str(x).strip().lower() for x in v):
            print('Mismatch on', k)
            sys.exit(1)
    elif isinstance(v, str):
        if str(av).strip().lower() != v.strip().lower():
            print('Mismatch on', k)
            sys.exit(1)
    elif av != v:
        print('Mismatch on', k)
        sys.exit(1)

print('Visual verification passed!')
`;

  const testSh = `#!/usr/bin/env bash
set +e
python3 /tests/verify_visual.py
status=$?
mkdir -p /logs/verifier
if [ "$status" -eq 0 ]; then printf '1\\n' > /logs/verifier/reward.txt; else printf '0\\n' > /logs/verifier/reward.txt; fi
exit "$status"
`;

  const solveSh = formatSolveScript(`cp /solution/ground_truth.json /workspace/answer.json\n`);
  const dockerfile = `FROM python:3.12-slim
WORKDIR /workspace
COPY visual-fixtures/ /workspace/visual-fixtures/
`;
  const instruction = `# ${task.title}

Inspect the visual fixture at \`/workspace/visual-fixtures/task-visual.svg\` and write your structured JSON answer to \`/workspace/answer.json\`.

## Prompt
${task.prompt}

## Completion
The Harbor verifier compares \`/workspace/answer.json\` against the ground-truth visual contract and writes binary reward (0 or 1) to \`/logs/verifier/reward.txt\`.
`;
  const taskToml = `schema_version = "1.0"

[task]
name = "forgebench/${taskId}"
version = "1.0.0"
authors = [{ name = "ForgeBench" }]
keywords = ["visual-task-factory", "${task.category}", "multimodal", "innodata-hackathon"]

[metadata]
author_name = "ForgeBench"
difficulty = "${task.difficulty}"
category = "multimodal-vision"
tags = ["visual", "${task.category}", "harbor-v0.25"]
deterministic_key = "${task.deterministicKey}"

[verifier]
timeout_sec = 60.0

[agent]
timeout_sec = 300.0

[environment]
build_timeout_sec = 300.0
cpus = 1
memory_mb = 1024
storage_mb = 2048
allow_internet = false
`;

  const manifest = {
    format: 'harbor-visual-task-bundle',
    stage: 'Stage 5 — Visual Task Factory',
    schemaVersion: '1.0',
    targetHarborVersion: '0.25.x',
    taskId,
    category: task.category,
    difficulty: task.difficulty,
    seed: task.seed,
    deterministicKey: task.deterministicKey,
    visualFixture: 'environment/visual-fixtures/task-visual.svg',
    createdAt: new Date().toISOString()
  };

  const entries = [
    { path: 'README.md', content: `# ForgeBench Stage 5 Visual Task (${taskId})\n\nRun with Harbor v0.25.x:\n\n\`\`\`bash\nharbor run -p ${taskRoot} -a oracle\n\`\`\`\n` },
    { path: 'submission-manifest.json', content: JSON.stringify(manifest, null, 2) },
    { path: `${taskRoot}/task.toml`, content: taskToml },
    { path: `${taskRoot}/instruction.md`, content: instruction },
    { path: `${taskRoot}/environment/Dockerfile`, content: dockerfile },
    { path: `${taskRoot}/environment/visual-fixtures/task-visual.svg`, content: task.svg },
    { path: `${taskRoot}/tests/test.sh`, content: testSh },
    { path: `${taskRoot}/tests/verify_visual.py`, content: verifierPy },
    { path: `${taskRoot}/solution/solve.sh`, content: solveSh },
    { path: `${taskRoot}/solution/ground_truth.json`, content: JSON.stringify(task.groundTruth, null, 2) },
    { path: `${taskRoot}/verify_both.sh`, content: `#!/usr/bin/env bash\nset -euo pipefail\nbash tests/test.sh || true\ncat /logs/verifier/reward.txt\nbash solution/solve.sh\nbash tests/test.sh\ncat /logs/verifier/reward.txt\n` }
  ];

  const archive = createZipArchive(entries, { maxTotalBytes: 10 * 1024 * 1024 });
  return { task, taskId, taskRoot, manifest, archive, filename: `ForgeBench_Visual_${taskId}.zip` };
}

module.exports = {
  VISUAL_CATEGORIES,
  generateVisualTask,
  verifyVisualPrediction,
  runVisualBaselineVsOracle,
  exportVisualHarborTask
};
