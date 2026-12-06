const crypto = require('node:crypto');
const path = require('node:path');
const couponReference = `function roundMoney(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}
function calculateSubtotal(items) {
  if (!Array.isArray(items)) {
    throw new TypeError('items must be an array');
  }
  return roundMoney(items.reduce((sum, item) => {
    if (!item || !Number.isFinite(item.price) || !Number.isFinite(item.quantity)) {
      return sum;
    }
    if (item.price < 0 || item.quantity <= 0) {
      return sum;
    }
    return sum + item.price * item.quantity;
  }, 0));
}
function applyCoupon(subtotal, coupon, now = new Date()) {
  if (!coupon) {
    return { applied: false, discount: 0, reason: 'NOT_FOUND' };
  }
  if (coupon.expiresAt && new Date(coupon.expiresAt).getTime() < now.getTime()) {
    return { applied: false, discount: 0, reason: 'EXPIRED' };
  }
  if (!['percentage', 'fixed'].includes(coupon.type) ||
      !Number.isFinite(coupon.value) || coupon.value <= 0 ||
      (coupon.type === 'percentage' && coupon.value > 100)) {
    return { applied: false, discount: 0, reason: 'INVALID' };
  }
  const rawDiscount = coupon.type === 'percentage'
    ? subtotal * coupon.value / 100
    : coupon.value;
  const discount = roundMoney(Math.min(subtotal, Math.max(0, rawDiscount)));
  return { applied: true, discount, reason: 'APPLIED' };
}
function calculateTotal(items, couponCode, coupons = {}, now = new Date()) {
  const subtotal = calculateSubtotal(items);
  const coupon = couponCode ? coupons[couponCode] : null;
  const result = applyCoupon(subtotal, coupon, now);
  const discount = result.discount;
  return {
    subtotal,
    discount,
    total: roundMoney(Math.max(0, subtotal - discount)),
    couponApplied: result.applied,
    reason: result.reason
  };
}
module.exports = { calculateSubtotal, applyCoupon, calculateTotal, roundMoney };
`;
const validationReference = `function calculateSubtotal(items) {
  if (!Array.isArray(items)) {
    throw new TypeError('items must be an array');
  }
  return items.reduce((sum, item) => {
    if (!item || typeof item !== 'object') return sum;
    const { price, quantity } = item;
    if (!Number.isFinite(price) || !Number.isFinite(quantity)) return sum;
    if (price < 0 || quantity <= 0) return sum;
    return sum + price * quantity;
  }, 0);
}
module.exports = { calculateSubtotal };
`;
const roundingReference = `function roundMoney(value) {
  if (!Number.isFinite(value)) {
    throw new TypeError('value must be a finite number');
  }
  return Math.round((value + Number.EPSILON) * 100) / 100;
}
function calculateSubtotal(items) {
  if (!Array.isArray(items)) {
    throw new TypeError('items must be an array');
  }
  const total = items.reduce((sum, item) => {
    return sum + item.price * item.quantity;
  }, 0);
  return roundMoney(total);
}
module.exports = { calculateSubtotal, roundMoney };
`;
const recipes = [
  {
    id: 'discount-codes',
    kind: 'feature',
    title: 'Add reliable discount-code support to the shopping cart',
    summary: 'Extend the cart with percentage and fixed-value coupons while keeping totals safe and predictable.',
    difficulty: 'medium',
    compatible: (files) => files.some((file) => /(^|\/)src\/cart\.js$/.test(file.path) && file.content.includes('calculateSubtotal')),
    referencePath: 'src/cart.js',
    referenceCode: couponReference,
    testSource: `const test = require('node:test');
const assert = require('node:assert/strict');
const cart = require('../src/cart');
const items = [{ price: 20, quantity: 2 }, { price: 5, quantity: 1 }];
test('keeps subtotal calculation available', () => {
  assert.equal(cart.calculateSubtotal(items), 45);
});
test('applies a percentage coupon', () => {
  const result = cart.calculateTotal(items, 'SAVE10', {
    SAVE10: { type: 'percentage', value: 10, expiresAt: '2099-12-31' }
  }, new Date('2026-01-01'));
  assert.deepEqual(result, { subtotal: 45, discount: 4.5, total: 40.5, couponApplied: true, reason: 'APPLIED' });
});
test('caps fixed discounts at the subtotal', () => {
  const result = cart.calculateTotal([{ price: 4, quantity: 1 }], 'BIG', {
    BIG: { type: 'fixed', value: 99 }
  });
  assert.equal(result.discount, 4);
  assert.equal(result.total, 0);
});
test('rejects expired and unknown coupons without discounting', () => {
  const expired = cart.calculateTotal(items, 'OLD', {
    OLD: { type: 'fixed', value: 10, expiresAt: '2020-01-01' }
  }, new Date('2026-01-01'));
  const unknown = cart.calculateTotal(items, 'MISSING', {}, new Date('2026-01-01'));
  assert.equal(expired.reason, 'EXPIRED');
  assert.equal(expired.total, 45);
  assert.equal(unknown.reason, 'NOT_FOUND');
  assert.equal(unknown.total, 45);
});
test('rejects malformed coupon values', () => {
  const result = cart.calculateTotal(items, 'BAD', {
    BAD: { type: 'percentage', value: 150 }
  });
  assert.equal(result.reason, 'INVALID');
  assert.equal(result.total, 45);
});
`,
    requirements: [
      'Add a calculateTotal(items, couponCode, coupons, now) function without breaking calculateSubtotal.',
      'Support percentage and fixed-value coupons.',
      'Reject unknown, expired, malformed, non-positive, and over-100% coupons.',
      'Never allow a discount larger than the subtotal or a negative final total.',
      'Return subtotal, discount, total, couponApplied, and a stable reason code.'
    ],
    acceptanceCriteria: [
      'Existing subtotal behavior remains available.',
      'A 10% discount on a 45.00 subtotal returns 40.50.',
      'A fixed discount larger than the subtotal is capped at the subtotal.',
      'Expired, unknown and invalid coupons apply no discount.',
      'The result uses two-decimal money rounding and stable reason codes.'
    ],
    publicTests: [
      'Subtotal compatibility',
      'Percentage coupon calculation',
      'Fixed coupon cannot exceed subtotal',
      'Expired and unknown coupon behavior'
    ],
    hiddenTestCount: 1,
    referenceNotes: 'The reference implementation validates coupon type/value/expiry, caps discounts, rounds money, and returns a structured  result.'
  },
  {
    id: 'cart-input-validation',
    kind: 'bugfix',
    title: 'Prevent invalid cart entries from corrupting totals',
    summary: 'Harden the cart subtotal calculation against malformed, negative, and non-finite line items.',
    difficulty: 'easy',
    compatible: (files) => files.some((file) => /(^|\/)src\/cart\.js$/.test(file.path) && file.content.includes('calculateSubtotal')),
    referencePath: 'src/cart.js',
    referenceCode: validationReference,
    testSource: `const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateSubtotal } = require('../src/cart');
test('keeps valid entries in the subtotal', () => {
  assert.equal(calculateSubtotal([{ price: 10, quantity: 2 }]), 20);
});
test('ignores negative, zero-quantity and malformed entries', () => {
  const items = [
    { price: 10, quantity: 2 },
    { price: -5, quantity: 1 },
    { price: 10, quantity: 0 },
    { price: '8', quantity: 1 },
    null,
    { price: 3, quantity: Infinity }
  ];
  assert.equal(calculateSubtotal(items), 20);
});
test('requires an array', () => {
  assert.throws(() => calculateSubtotal(null), TypeError);
});
test('returns zero for an empty cart', () => {
  assert.equal(calculateSubtotal([]), 0);
});
test('ignores objects missing price or quantity', () => {
  assert.equal(calculateSubtotal([{ price: 5 }, { quantity: 4 }, { price: 2, quantity: 3 }]), 6);
});
`,
    requirements: [
      'Keep the calculateSubtotal(items) public API.',
      'Ignore null/non-object entries and entries with non-finite price or quantity.',
      'Ignore negative prices and quantities less than or equal to zero.',
      'Throw a TypeError when items is not an array.'
    ],
    acceptanceCriteria: [
      'Valid line items still contribute price × quantity.',
      'Malformed and invalid line items do not change the subtotal.',
      'The function rejects a non-array input with TypeError.'
    ],
    publicTests: [
      'Valid cart entry calculation',
      'Invalid entry filtering',
      'Non-array input rejection'
    ],
    hiddenTestCount: 2,
    referenceNotes: 'The reference keeps the original function name and filters invalid line items before summing.'
  },
  {
    id: 'money-rounding',
    kind: 'refactor',
    title: 'Make cart totals deterministic to two decimal places',
    summary: 'Centralize monetary rounding so floating-point arithmetic does not leak into displayed totals.',
    difficulty: 'medium',
    compatible: (files) => files.some((file) => /(^|\/)src\/cart\.js$/.test(file.path) && file.content.includes('calculateSubtotal')),
    referencePath: 'src/cart.js',
    referenceCode: roundingReference,
    testSource: `const test = require('node:test');
const assert = require('node:assert/strict');
const cart = require('../src/cart');
test('exports a reusable roundMoney helper', () => {
  assert.equal(cart.roundMoney(1.005), 1.01);
  assert.equal(cart.roundMoney(12.345), 12.35);
});
test('rounds the subtotal once to two decimal places', () => {
  const total = cart.calculateSubtotal([
    { price: 0.1, quantity: 3 },
    { price: 0.2, quantity: 3 }
  ]);
  assert.equal(total, 0.9);
  assert.equal(String(total), '0.9');
});
test('rejects non-finite values passed to roundMoney', () => {
  assert.throws(() => cart.roundMoney(Infinity), TypeError);
});
`,
    requirements: [
      'Add and export a roundMoney(value) helper.',
      'Use a consistent two-decimal rounding strategy.',
      'Apply rounding to the final subtotal rather than rounding each input field independently.',
      'Reject non-finite values passed directly to roundMoney.'
    ],
    acceptanceCriteria: [
      'roundMoney(1.005) returns 1.01.',
      'roundMoney(12.345) returns 12.35.',
      'A subtotal of 0.1 × 3 plus 0.2 × 3 returns 0.9.',
      'roundMoney rejects Infinity and NaN with TypeError.'
    ],
    publicTests: [
      'Rounding helper export and half-cent behavior',
      'Floating-point subtotal normalization'
    ],
    hiddenTestCount: 1,
    referenceNotes: 'The reference uses Number.EPSILON and rounds the aggregate subtotal once.'
  }
];
recipes.push(...require('./stage2-recipes'));
function validateRecipeRegistry(recipeList) {
  const ids = new Set();
  for (const recipe of recipeList) {
    const validId = typeof recipe.id === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(recipe.id);
    const validPath = typeof recipe.referencePath === 'string' && !recipe.referencePath.startsWith('/') && 
!recipe.referencePath.split('/').some((part) => !part || part === '.' || part === '..');
    if (!validId || ids.has(recipe.id)) throw new Error(`Recipe registry has an invalid or duplicate ID: ${recipe.id}`);
    if (!['feature', 'bugfix', 'refactor'].includes(recipe.kind) || !['easy', 'medium', 'hard'].includes(recipe.difficulty)) throw new  Error(`Recipe ${recipe.id} has an invalid category or difficulty.`);
    if (!recipe.title || recipe.title.length < 12 || !recipe.summary || recipe.summary.length < 20) throw new Error(`Recipe ${recipe.id} needs a clear title and summary.`);
    if (!validPath || !recipe.referenceCode || !recipe.testSource) throw new Error(`Recipe ${recipe.id} is missing a safe reference path,  implementation or tests.`);
    if (!Array.isArray(recipe.requirements) || recipe.requirements.length < 2 || !Array.isArray(recipe.acceptanceCriteria) ||  recipe.acceptanceCriteria.length < 2 || !Array.isArray(recipe.publicTests) || recipe.publicTests.length < 1) throw new Error(`Recipe ${recipe.id} is missing task criteria.`);
    if (!Number.isInteger(recipe.hiddenTestCount) || recipe.hiddenTestCount < 1 || recipe.hiddenTestCount > 50 || !recipe.referenceNotes) throw new Error(`Recipe ${recipe.id} has invalid hidden-test metadata or reference notes.`);
    ids.add(recipe.id);
  }
  return true;
}
validateRecipeRegistry(recipes);
function hash(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}
function seededIndex(seed, max) {
  const digest = hash(seed);
  return parseInt(digest.slice(0, 8), 16) % max;
}
function getCompatibleRecipes(files) {
  return recipes.filter((recipe) => recipe.compatible(files));
}
function generateChallenge({ project, kind = 'auto', difficulty = 'medium', seed = 'forgebench-demo', recipeId = null }) {
  const compatible = getCompatibleRecipes(project.files);
  if (!compatible.length) {
    const error = new Error('No starter recipe matches this codebase yet. ForgeBench currently needs a JavaScript project with src/cart.js  exporting calculateSubtotal.');
    error.code = 'NO_COMPATIBLE_RECIPE';
    throw error;
  }
  const kindMatches = kind === 'auto' ? compatible : compatible.filter((recipe) => recipe.kind === kind);
  const categoryPool = kindMatches.length ? kindMatches : compatible;
  let recipe;
  if (recipeId) {
    recipe = categoryPool.find((entry) => entry.id === recipeId);
    if (!recipe) {
      const error = new Error(`Recipe ${recipeId} is not compatible with this codebase and category.`);
      error.code = 'NO_COMPATIBLE_RECIPE';
      throw error;
    }
  } else {
    const requestedDifficulty = ['easy', 'medium', 'hard'].includes(difficulty) ? difficulty : null;
    const difficultyMatches = requestedDifficulty
      ? categoryPool.filter((entry) => entry.difficulty === requestedDifficulty)
      : [];
    // Do not mislabel an easy recipe as hard (or vice versa). When the
    // selected category has no recipe at the requested level, fall back to
    // the available category pool and report the recipe's real difficulty.
    const pool = difficultyMatches.length ? difficultyMatches : categoryPool;
    recipe = pool[seededIndex(`${seed}:${project.fingerprint}:${kind}:${difficulty}`, pool.length)];
  }
  const normalizedDifficulty = recipe.difficulty;
  const id = `ch_${hash(`${project.fingerprint}:${recipe.id}:${normalizedDifficulty}:${seed}`).slice(0, 14)}`;
  const sourceFile = project.files.find((file) => recipe.compatible([file]));
  const referencePath = sourceFile?.path || recipe.referencePath;
  const baselineCode = sourceFile?.content || '';
  const relativeModulePath = path.posix.relative('tests', referencePath).replace(/\\/g, '/');
  const modulePath = relativeModulePath.startsWith('.') ? relativeModulePath : `./${relativeModulePath}`;
  const testSource = recipe.testSource
    .replaceAll("require('../src/cart')", `require('${modulePath}')`)
    .replaceAll('require("../src/cart")', `require('${modulePath}')`);
  const patchLines = (value) => String(value).replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n$/, '').split('\n');
  const beforeLines = patchLines(baselineCode);
  const afterLines = patchLines(recipe.referenceCode);
  const patch = [
    `--- a/${referencePath}`,
    `+++ b/${referencePath}`,
    `@@ -1,${beforeLines.length} +1,${afterLines.length} @@`,
    ...beforeLines.map((line) => `-${line}`),
    ...afterLines.map((line) => `+${line}`)
  ].join('\n') + '\n';
  return {
    id,
    projectId: project.id,
    projectName: project.name,
    recipeId: recipe.id,
    tags: [recipe.kind, recipe.id, normalizedDifficulty],
    kind: recipe.kind,
    title: recipe.title,
    summary: recipe.summary,
    difficulty: normalizedDifficulty,
    seed: String(seed),
    deterministicKey: hash(`${project.fingerprint}:${recipe.id}:${normalizedDifficulty}:${seed}`),
    generatedAt: new Date().toISOString(),
    requirements: recipe.requirements,
    acceptanceCriteria: recipe.acceptanceCriteria,
    publicTests: recipe.publicTests,
    hiddenTestCount: recipe.hiddenTestCount,
    referenceNotes: recipe.referenceNotes,
    referencePath,
    referenceCode: recipe.referenceCode,
    patch,
    testSource,
    testCommand: 'node --test tests/task.test.cjs',
    status: 'generated'
  };
}
function findRecipe(recipeId) {
  return recipes.find((recipe) => recipe.id === recipeId) || null;
}
module.exports = { recipes, getCompatibleRecipes, generateChallenge, findRecipe, hash, validateRecipeRegistry };
