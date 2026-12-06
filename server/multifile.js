const crypto = require('node:crypto');
const MULTI_FILE_RECIPE_ID = 'modular-service-fee';
const REFERENCE_FILES = [
  {
    path: 'src/money.js',
    content: `function roundMoney(value) {
  if (!Number.isFinite(Number(value))) throw new TypeError('value must be finite');
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}
function calculateServiceFee(subtotal, rate = 0.025) {
  if (!Number.isFinite(subtotal) || subtotal < 0) throw new TypeError('subtotal must be a non-negative finite number');
  if (!Number.isFinite(rate) || rate < 0 || rate > 0.2) throw new RangeError('service fee rate must be between 0 and 0.2');
  return roundMoney(subtotal * rate);
}
module.exports = { roundMoney, calculateServiceFee };
`
  },
  {
    path: 'src/cart.js',
    content: `const { roundMoney, calculateServiceFee } = require('./money');
const { calculateTax } = require('./pricing');
function calculateSubtotal(items) {
  if (!Array.isArray(items)) throw new TypeError('items must be an array');
  const subtotal = items.reduce((sum, item) => {
    if (!item || !Number.isFinite(item.price) || !Number.isFinite(item.quantity)) return sum;
    if (item.price < 0 || item.quantity <= 0) return sum;
    return sum + item.price * item.quantity;
  }, 0);
  return roundMoney(subtotal);
}
function calculateCartTotal(items, taxRate = 0.08, serviceFeeRate = 0.025) {
  const subtotal = calculateSubtotal(items);
  const tax = calculateTax(subtotal, taxRate);
  const serviceFee = calculateServiceFee(subtotal, serviceFeeRate);
  return { subtotal, tax, serviceFee, total: roundMoney(subtotal + tax + serviceFee) };
}
module.exports = { calculateSubtotal, calculateCartTotal };
`
  }
];
const testSource = `const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateCartTotal, calculateSubtotal } = require('../src/cart');
const { calculateServiceFee } = require('../src/money');
const { checkAvailability } = require('../src/inventory');
test('calculates a default 2.5 percent service fee', () => {
  assert.equal(calculateServiceFee(100), 2.5);
});
test('validates service-fee amount and rate boundaries', () => {
  assert.throws(() => calculateServiceFee(-1), /subtotal/);
  assert.throws(() => calculateServiceFee(100, 0.21), /rate/);
});
test('includes service fee in the multi-file cart total', () => {
  const result = calculateCartTotal([{ price: 25, quantity: 2 }], 0.08, 0.025);
  assert.deepEqual(result, { subtotal: 50, tax: 4, serviceFee: 1.25, total: 55.25 });
});
test('preserves subtotal behavior and inventory stock valuation', () => {
  assert.equal(calculateSubtotal([{ price: 4.5, quantity: 2 }]), 9);
  assert.deepEqual(checkAvailability('book-01', 2), { available: true, missing: 0, stockValue: 108 });
});
`;
function generateMultiFileChallenge(project, seed = 'forgebench-multifile-001') {
  const paths = new Set((project.files || []).map((file) => file.path));
  const required = ['src/money.js', 'src/cart.js', 'src/pricing.js', 'src/inventory.js', 'src/catalog.js'];
  if (!required.every((filePath) => paths.has(filePath))) {
    const error = new Error('The modular multi-file task requires src/money.js, src/cart.js, src/pricing.js, src/inventory.js and  src/catalog.js. Load the Modular Commerce Demo sample first.');
    error.code = 'UNSUPPORTED_MULTI_FILE_PROJECT';
    throw error;
  }
  const fingerprint = String(project.fingerprint || 'unknown');
  const deterministic = crypto.createHash('sha256').update(`${fingerprint}:${MULTI_FILE_RECIPE_ID}:${seed}`).digest('hex');
  return {
    id: `ch_${deterministic.slice(0, 12)}`,
    projectId: project.id,
    projectFingerprint: fingerprint,
    recipeId: MULTI_FILE_RECIPE_ID,
    kind: 'feature',
    language: 'javascript',
    title: 'Add a validated service fee across the modular commerce flow',
    summary: 'Extend the money utility and cart total to calculate a bounded service fee while preserving subtotal and inventory behavior across dependent modules.',
    difficulty: 'hard',
    seed: String(seed),
    deterministicKey: deterministic,
    referencePath: REFERENCE_FILES[0].path,
    referencePaths: REFERENCE_FILES.map((file) => file.path),
    referenceCode: REFERENCE_FILES[0].content,
    referenceFiles: REFERENCE_FILES.map((file) => ({ ...file })),
    testSource,
    testCommand: 'node --test tests/task.test.cjs',
    requirements: [
      'Add calculateServiceFee(subtotal, rate = 0.025) to src/money.js.',
      'Reject negative/non-finite subtotals and rates outside the inclusive 0–0.2 range.',
      'Include serviceFee in calculateCartTotal without removing existing subtotal or tax fields.',
      'Keep inventory availability and stock valuation behavior unchanged.'
    ],
    acceptanceCriteria: [
      'The default service fee on 100 is 2.50.',
      'Invalid amounts and out-of-range rates throw clear errors.',
      'A 50 subtotal with 8% tax and 2.5% service fee returns a total of 55.25.',
      'Existing subtotal calculation and inventory valuation tests continue to pass.'
    ],
    publicTests: [
      'Default service fee is rounded to two decimal places.',
      'Service fee rejects invalid amounts and rates.',
      'Cart total includes subtotal, tax, and service fee.',
      'Existing inventory output remains stable.'
    ],
    hiddenTestCount: 2,
    referenceNotes: 'The solution intentionally spans src/money.js and src/cart.js. Tests also import src/inventory.js to verify a dependent  module does not regress.',
    patch: REFERENCE_FILES.map((file) => `--- a/${file.path}\n+++ b/${file.path}\n${file.content.split('\n').map((line) =>  `+${line}`).join('\n')}`).join('\n'),
    status: 'generated',
    createdAt: new Date().toISOString()
  };
}
module.exports = { generateMultiFileChallenge, MULTI_FILE_RECIPE_ID, REFERENCE_FILES, testSource };
