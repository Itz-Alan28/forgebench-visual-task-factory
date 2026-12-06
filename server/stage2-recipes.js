'use strict';
// Additional reviewed task contracts for the Mini Shop Cart adapter.
// Each reference implementation is intentionally small and has executable tests.
function makeRecipe({ id, kind, title, summary, difficulty, referenceCode, testSource, requirements, acceptanceCriteria, publicTests,  hiddenTestCount = 1, referenceNotes }) {
  return {
    id, kind, title, summary, difficulty,
    compatible: (files) => files.some((file) => /(^|\/)src\/cart\.js$/.test(file.path) && file.content.includes('calculateSubtotal')),
    referencePath: 'src/cart.js', referenceCode, testSource,
    requirements, acceptanceCriteria, publicTests, hiddenTestCount, referenceNotes
  };
}
const recipes = [
  makeRecipe({
    id: 'quantity-cap', kind: 'feature', difficulty: 'medium',
    title: 'Add a safe per-item quantity cap',
    summary: 'Allow callers to cap accepted cart quantities without changing the existing subtotal API.',
    referenceCode: `function calculateSubtotal(items, options = {}) {
  if (!Array.isArray(items)) throw new TypeError('items must be an array');
  const rawCap = options && options.maxQuantity;
  const cap = Number.isFinite(rawCap) && rawCap > 0 ? rawCap : Infinity;
  return items.reduce((sum, item) => {
    if (!item || !Number.isFinite(item.price) || !Number.isFinite(item.quantity)) return sum;
    if (item.price < 0 || item.quantity <= 0) return sum;
    return sum + item.price * Math.min(item.quantity, cap);
  }, 0);
}
module.exports = { calculateSubtotal };
`,
    testSource: `const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateSubtotal } = require('../src/cart');
test('keeps the original subtotal call compatible', () => assert.equal(calculateSubtotal([{price: 4, quantity: 3}]), 12)); test('caps each valid item quantity', () => assert.equal(calculateSubtotal([{price: 4, quantity: 5}], {maxQuantity: 2}), 8));test('does not cap below one or with an invalid setting', () => assert.equal(calculateSubtotal([{price: 4, quantity: 3}], {maxQuantity: 0}), 12));test('still ignores malformed entries', () => assert.equal(calculateSubtotal([{price: 4, quantity: 3}, null], {maxQuantity: 2}), 8));`,
    requirements: ['Keep calculateSubtotal(items) compatible with existing callers.', 'Accept an optional options.maxQuantity positive finite  value.', 'Cap each valid item quantity independently.', 'Ignore malformed cart entries and reject non-array input.'],
    acceptanceCriteria: ['Without options, valid quantities are unchanged.', 'A quantity of 5 with a cap of 2 contributes only 2 units.',  'Invalid cap values do not corrupt the subtotal.', 'Malformed entries are ignored.'],
    publicTests: ['Backward-compatible subtotal', 'Per-item quantity cap', 'Invalid cap fallback'],
    referenceNotes: 'The reference adds an optional cap while keeping the original single-argument API intact.'
  }),
  makeRecipe({
    id: 'tax-breakdown', kind: 'feature', difficulty: 'easy',
    title: 'Add a transparent cart tax breakdown',
    summary: 'Calculate tax from a subtotal and return a predictable subtotal, tax and total breakdown.',
    referenceCode: `function roundMoney(value) {
  if (!Number.isFinite(value)) throw new TypeError('value must be finite');
  return Math.round((value + Number.EPSILON) * 100) / 100;
}
function calculateTax(subtotal, taxRate) {
  if (!Number.isFinite(subtotal) || !Number.isFinite(taxRate) || subtotal < 0 || taxRate < 0 || taxRate > 100) {
    throw new RangeError('subtotal and tax rate are outside the supported range');
  }
  const normalizedSubtotal = roundMoney(subtotal);
  const tax = roundMoney(normalizedSubtotal * taxRate / 100);
  return { subtotal: normalizedSubtotal, tax, total: roundMoney(normalizedSubtotal + tax) };
}
module.exports = { calculateTax, roundMoney };
`,
    testSource: `const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateTax } = require('../src/cart');
test('calculates a five percent tax breakdown', () => assert.deepEqual(calculateTax(100, 5), {subtotal:100, tax:5, total:105})); test('supports zero tax', () => assert.deepEqual(calculateTax(45, 0), {subtotal:45, tax:0, total:45}));test('rounds the tax to two decimal places', () => assert.equal(calculateTax(19.99, 5).tax, 1));test('rejects negative subtotal and out-of-range tax', () => { assert.throws(() => calculateTax(-1, 5), RangeError); assert.throws(() => calculateTax(10, 101), RangeError); });`,
    requirements: ['Export calculateTax(subtotal, taxRate), where taxRate is a percentage from 0 to 100.', 'Return a stable object containing  subtotal, tax and total.', 'Round monetary outputs to two decimal places.', 'Reject invalid and out-of-range inputs.'],
    acceptanceCriteria: ['100 at 5% returns subtotal 100, tax 5 and total 105.', 'A zero rate adds no tax.', 'Tax is rounded to two decimal  places.', 'Negative subtotal and tax rates above 100 are rejected.'],
    publicTests: ['Standard tax calculation', 'Zero-rate calculation', 'Tax rounding'],
    referenceNotes: 'The reference exposes a pure tax calculation function and a stable breakdown shape.'
  }),
  makeRecipe({
    id: 'free-shipping-threshold', kind: 'feature', difficulty: 'easy',
    title: 'Introduce threshold-based free shipping',
    summary: 'Calculate a standard shipping fee and waive it when the cart reaches a configured threshold.',
    referenceCode: `function roundMoney(value) { return Math.round((value + Number.EPSILON) * 100) / 100; }
function calculateShipping(subtotal, options = {}) {
  const threshold = options.freeShippingThreshold ?? 50;
  const standardFee = options.standardFee ?? 5;
  if (!Number.isFinite(subtotal) || subtotal < 0 || !Number.isFinite(threshold) || threshold < 0 || !Number.isFinite(standardFee) || standardFee < 0) {
    throw new RangeError('shipping inputs must be finite and non-negative');
  }
  const freeShipping = subtotal >= threshold;
  return { fee: freeShipping ? 0 : roundMoney(standardFee), freeShipping };
}
module.exports = { calculateShipping };
`,
    testSource: `const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateShipping } = require('../src/cart');
test('charges the standard fee below threshold', () => assert.deepEqual(calculateShipping(49), {fee:5, freeShipping:false})); test('waives shipping at the threshold', () => assert.deepEqual(calculateShipping(50), {fee:0, freeShipping:true}));test('supports custom threshold and fee', () => assert.deepEqual(calculateShipping(75, {freeShippingThreshold:100, standardFee:7.5}), {fee:7.5, freeShipping:false}));test('rejects negative shipping configuration', () => assert.throws(() => calculateShipping(20, {standardFee:-1}), RangeError));`,
    requirements: ['Export calculateShipping(subtotal, options).', 'Default the free-shipping threshold to 50 and standard fee to 5.', 'Waive  the fee when subtotal is greater than or equal to the threshold.', 'Reject negative or non-finite inputs.'],
    acceptanceCriteria: ['A subtotal below 50 incurs the default fee of 5.', 'A subtotal of exactly 50 qualifies for free shipping.', 'Callers  can override threshold and fee.', 'Invalid configuration is rejected.'],
    publicTests: ['Below-threshold fee', 'Boundary threshold', 'Custom shipping settings'],
    referenceNotes: 'The reference handles the threshold boundary explicitly and returns both fee and eligibility.'
  }),
  makeRecipe({
    id: 'merge-duplicate-items', kind: 'refactor', difficulty: 'medium',
    title: 'Merge duplicate products into single cart lines',
    summary: 'Normalize repeated product lines into one stable item per product ID.',
    referenceCode: `function mergeCartItems(items) {
  if (!Array.isArray(items)) throw new TypeError('items must be an array');
  const merged = new Map();
  for (const item of items) {
    if (!item || typeof item.id !== 'string' || !item.id.trim() || !Number.isFinite(item.price) || !Number.isFinite(item.quantity) || item.price < 0 || item.quantity <= 0) continue;
    const id = item.id.trim();
    if (!merged.has(id)) merged.set(id, { id, price: item.price, quantity: item.quantity });
    else merged.get(id).quantity += item.quantity;
  }
  return [...merged.values()];
}
module.exports = { mergeCartItems };
`,
    testSource: `const test = require('node:test');
const assert = require('node:assert/strict');
const { mergeCartItems } = require('../src/cart');
test('merges duplicate IDs and sums their quantities', () => assert.deepEqual(mergeCartItems([{id:'A',price:3,quantity:1},{id:'A',price:3,quantity:2}]), [{id:'A',price:3,quantity:3}]));test('preserves first-seen product order', () => assert.deepEqual(mergeCartItems([{id:'B',price:2,quantity:1},{id:'A',price:4,quantity:1},{id:'B',price:2,quantity:1}]).map(x=>x.id), ['B','A']));test('ignores malformed product lines', () => assert.deepEqual(mergeCartItems([{id:'A',price:3,quantity:1},null,{id:'',price:2,quantity:1}]).length, 1));test('requires an array', () => assert.throws(() => mergeCartItems(null), TypeError));`,
    requirements: ['Export mergeCartItems(items).', 'Merge lines sharing the same trimmed, non-empty string ID.', 'Sum quantities while  retaining the first valid price and stable first-seen order.', 'Ignore malformed entries and reject non-array input.'],
    acceptanceCriteria: ['Two lines for the same ID become one line with summed quantity.', 'Different IDs remain separate.', 'Output order  follows each ID first appearing.', 'Malformed entries do not crash the merge.'],
    publicTests: ['Duplicate ID aggregation', 'Stable first-seen order', 'Malformed line filtering'],
    referenceNotes: 'The reference uses an insertion-ordered Map to merge duplicate IDs deterministically.'
  }),
  makeRecipe({
    id: 'normalize-cart-item', kind: 'bugfix', difficulty: 'easy',
    title: 'Validate and normalize cart item input',
    summary: 'Create one predictable cart-item shape and reject malformed values before they enter the cart.',
    referenceCode: `function normalizeCartItem(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) throw new TypeError('item must be an object');
  if (typeof item.id !== 'string' || !item.id.trim()) throw new TypeError('id is required');
  if (!Number.isFinite(item.price) || !Number.isFinite(item.quantity)) throw new TypeError('price and quantity must be finite numbers');
  if (item.price < 0 || !Number.isInteger(item.quantity) || item.quantity <= 0) throw new RangeError('price or quantity is outside the supported range');
  return { id: item.id.trim(), price: Math.round((item.price + Number.EPSILON) * 100) / 100, quantity: item.quantity };
}
module.exports = { normalizeCartItem };
`,
    testSource: `const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeCartItem } = require('../src/cart');
test('trims ID and rounds price', () => assert.deepEqual(normalizeCartItem({id:' A1 ',price:1.005,quantity:2}), 
{id:'A1',price:1.01,quantity:2}));
test('rejects missing IDs and non-object values', () => { assert.throws(() => normalizeCartItem(null), TypeError); assert.throws(() =>  normalizeCartItem({id:' ',price:1,quantity:1}), TypeError); });test('rejects non-finite and negative values', () => { assert.throws(() => normalizeCartItem({id:'A',price:NaN,quantity:1}), TypeError); assert.throws(() => normalizeCartItem({id:'A',price:1,quantity:0}), RangeError); });test('does not coerce numeric strings', () => assert.throws(() => normalizeCartItem({id:'A',price:'2',quantity:1}), TypeError));`,
    requirements: ['Export normalizeCartItem(item).', 'Require a plain object, non-empty string ID, and finite numeric price and quantity.',  'Trim the ID and round price to two decimals.', 'Require non-negative price and positive integer quantity; do not coerce strings.'],
    acceptanceCriteria: ['Valid input returns a normalized three-field object.', 'Whitespace around IDs is removed.', 'Price rounding is  deterministic.', 'Missing, malformed and out-of-range values produce the specified errors.'],
    publicTests: ['ID and price normalization', 'Required ID validation', 'Numeric and range validation'],
    referenceNotes: 'The reference validates before normalizing and intentionally avoids implicit type coercion.'
  }),
  makeRecipe({
    id: 'inventory-availability', kind: 'feature', difficulty: 'medium',
    title: 'Check cart quantities against available inventory',
    summary: 'Report stock shortages without mutating cart lines or inventory data.',
    referenceCode: `function validateInventory(items, inventory) {
  if (!Array.isArray(items) || !inventory || typeof inventory !== 'object' || Array.isArray(inventory)) throw new TypeError('items and inventory are required');
  const issues = [];
  for (const item of items) {
    if (!item || typeof item.id !== 'string' || !item.id.trim() || !Number.isFinite(item.quantity) || item.quantity <= 0) continue;
    const id = item.id.trim();
    const available = Number.isFinite(inventory[id]) && inventory[id] >= 0 ? inventory[id] : 0;
    if (item.quantity > available) issues.push({ id, requested: item.quantity, available });
  }
  return { valid: issues.length === 0, issues };
}
module.exports = { validateInventory };
`,
    testSource: `const test = require('node:test');
const assert = require('node:assert/strict');
const { validateInventory } = require('../src/cart');
test('accepts cart quantities within inventory', () => assert.deepEqual(validateInventory([{id:'A',quantity:2}], {A:3}),  {valid:true,issues:[]}));test('reports shortages with stable details', () => assert.deepEqual(validateInventory([{id:'A',quantity:4}], {A:2}), {valid:false,issues:[{id:'A',requested:4,available:2}]}));test('treats missing stock as zero', () => assert.deepEqual(validateInventory([{id:'B',quantity:1}], {}), {valid:false,issues:[{id:'B',requested:1,available:0}]}));test('does not mutate supplied values', () => { const items=[{id:'A',quantity:2}]; const stock={A:1}; validateInventory(items,stock); assert.deepEqual(items,[{id:'A',quantity:2}]); assert.deepEqual(stock,{A:1}); });`,
    requirements: ['Export validateInventory(items, inventory).', 'Require an array of cart lines and a plain inventory object.', 'Treat missing or invalid stock as zero.', 'Return { valid, issues } and include id, requested and available for every shortage.', 'Do not mutate caller-owned inputs.'],
    acceptanceCriteria: ['Sufficient stock returns valid true with no issues.', 'A shortage produces a deterministic issue record.', 'Missing  stock is treated as zero.', 'Input arrays and objects remain unchanged.'],
    publicTests: ['Sufficient inventory', 'Shortage report', 'Missing inventory'],
    referenceNotes: 'The reference reports shortages as data and leaves cart and inventory inputs untouched.'
  }),
  makeRecipe({
    id: 'cart-line-total', kind: 'refactor', difficulty: 'easy',
    title: 'Extract a reusable cart line-total calculation',
    summary: 'Centralize line-item validation and money rounding in a reusable helper.',
    referenceCode: `function calculateLineTotal(item) {
  if (!item || typeof item !== 'object' || !Number.isFinite(item.price) || !Number.isFinite(item.quantity)) throw new TypeError('valid item  required');
  if (item.price < 0 || item.quantity < 0) throw new RangeError('price and quantity must be non-negative');
  return Math.round((item.price * item.quantity + Number.EPSILON) * 100) / 100;
}
module.exports = { calculateLineTotal };
`,
    testSource: `const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateLineTotal } = require('../src/cart');
test('multiplies price and quantity', () => assert.equal(calculateLineTotal({price:12,quantity:3}),36));
test('rounds line totals to two decimal places', () => assert.equal(calculateLineTotal({price:1.005,quantity:1}),1.01)); test('allows a zero quantity', () => assert.equal(calculateLineTotal({price:5,quantity:0}),0));test('rejects malformed and negative input', () => { assert.throws(() => calculateLineTotal(null), TypeError); assert.throws(() => calculateLineTotal({price:-1,quantity:2}), RangeError); });`,
    requirements: ['Export calculateLineTotal(item).', 'Require finite numeric price and quantity.', 'Reject negative price or quantity but  allow zero quantity.', 'Return a two-decimal rounded line total.'],
    acceptanceCriteria: ['Price multiplied by quantity returns the line total.', 'Floating-point edge cases are rounded to two decimals.', 'Zero quantity returns zero.', 'Malformed and negative inputs are rejected.'],
    publicTests: ['Basic line total', 'Money rounding', 'Zero quantity'],
    referenceNotes: 'The reference isolates one line calculation so callers can reuse a single validated money operation.'
  }),
  makeRecipe({
    id: 'tiered-volume-pricing', kind: 'feature', difficulty: 'hard',
    title: 'Implement deterministic tiered volume pricing',
    summary: 'Apply quantity-break price multipliers per cart line with strict tier validation and stable money rounding.',
    referenceCode: `function calculateSubtotal(items) {
  if (!Array.isArray(items)) throw new TypeError('items must be an array');
  return items.reduce((sum, item) => {
    if (!item || !Number.isFinite(item.price) || !Number.isFinite(item.quantity)) return sum;
    if (item.price < 0 || !Number.isInteger(item.quantity) || item.quantity <= 0) return sum;
    return sum + item.price * item.quantity;
  }, 0);
}
function calculateTieredSubtotal(items, tiers) {
  if (!Array.isArray(items) || !Array.isArray(tiers)) throw new TypeError('items and tiers must be arrays');
  const normalized = tiers.map((tier) => {
    if (!tier || !Number.isInteger(tier.minQuantity) || tier.minQuantity < 1 || !Number.isFinite(tier.priceMultiplier) || tier.priceMultiplier  <= 0 || tier.priceMultiplier > 1) {
      throw new RangeError('each tier needs a positive integer minQuantity and a multiplier in (0, 1]');
    }
    return { minQuantity: tier.minQuantity, priceMultiplier: tier.priceMultiplier };
  }).sort((a, b) => a.minQuantity - b.minQuantity);
  if (new Set(normalized.map((tier) => tier.minQuantity)).size !== normalized.length) throw new RangeError('tier quantities must be unique');
  const total = items.reduce((sum, item) => {
    if (!item || !Number.isFinite(item.price) || !Number.isInteger(item.quantity) || item.price < 0 || item.quantity <= 0) return sum;
    let multiplier = 1;
    for (const tier of normalized) if (item.quantity >= tier.minQuantity) multiplier = tier.priceMultiplier;
    return sum + item.price * item.quantity * multiplier;
  }, 0);
  return Math.round((total + Number.EPSILON) * 100) / 100;
}
module.exports = { calculateSubtotal, calculateTieredSubtotal };
`,
    testSource: `const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateTieredSubtotal } = require('../src/cart');
const tiers = [{minQuantity: 10, priceMultiplier: 0.8}, {minQuantity: 5, priceMultiplier: 0.9}];
test('applies the highest eligible tier independently to each line', () => {
  assert.equal(calculateTieredSubtotal([{price:10,quantity:4},{price:10,quantity:5},{price:10,quantity:12}], tiers), 181); }); test('tier ordering does not change the result', () => {
  assert.equal(calculateTieredSubtotal([{price:7,quantity:10}], tiers), calculateTieredSubtotal([{price:7,quantity:10}], [...tiers].reverse()));});test('uses the undiscounted price below the first tier', () => {
  assert.equal(calculateTieredSubtotal([{price:12,quantity:2}], tiers), 24);
});
test('ignores malformed lines and rounds the aggregate once', () => {
  assert.equal(calculateTieredSubtotal([{price:1.005,quantity:1},{price:2,quantity:2},null,{price:-1,quantity:4}], []), 5.01); }); test('rejects duplicate thresholds and invalid tier multipliers', () => {
  assert.throws(() => calculateTieredSubtotal([], [{minQuantity:2,priceMultiplier:0.9},{minQuantity:2,priceMultiplier:0.8}]), RangeError);
  assert.throws(() => calculateTieredSubtotal([], [{minQuantity:1,priceMultiplier:1.2}]), RangeError);
});
test('rejects non-array inputs', () => assert.throws(() => calculateTieredSubtotal(null, []), TypeError));
`,
    requirements: [
      'Export calculateTieredSubtotal(items, tiers) while preserving calculateSubtotal(items).',
      'Each tier has a unique positive integer minQuantity and a priceMultiplier greater than zero and at most one.',
      'Sort tiers by minQuantity and apply the highest eligible tier independently to each valid cart line.',
      'Ignore malformed cart lines, reject invalid tier definitions, and round the aggregate total to two decimals.'
    ],
    acceptanceCriteria: [
      'A line with quantity 4 receives no tier, quantity 5 receives the 5-unit tier, and quantity 12 receives the 10-unit tier.',
      'Tier input order does not affect the calculated result.',
      'Duplicate thresholds and invalid multipliers are rejected with RangeError.',
      'Malformed lines do not corrupt totals and the result uses deterministic two-decimal rounding.'
    ],
    publicTests: ['Per-line tier selection', 'Order-independent tier normalization', 'Tier boundary behavior', 'Invalid tier rejection'],
    hiddenTestCount: 3,
    referenceNotes: 'The reference normalizes tiers once, applies the last eligible threshold per line, and rounds only the final aggregate.'
  }),
  makeRecipe({
    id: 'promotion-stack-engine', kind: 'bugfix', difficulty: 'hard',
    title: 'Build a safe deterministic promotion stacking engine',
    summary: 'Resolve competing promotions by priority while enforcing eligibility, expiry, duplicate-code, per-promotion and global discount  caps.',
    referenceCode: `function calculateSubtotal(items) {
  if (!Array.isArray(items)) throw new TypeError('items must be an array');
  return items.reduce((sum, item) => {
    if (!item || !Number.isFinite(item.price) || !Number.isFinite(item.quantity) || item.price < 0 || item.quantity <= 0) return sum;
    return sum + item.price * item.quantity;
  }, 0);
}
function roundMoney(value) { return Math.round((value + Number.EPSILON) * 100) / 100; }
function calculatePromotionalTotal(items, promotions, options = {}) {
  if (!Array.isArray(items) || !Array.isArray(promotions)) throw new TypeError('items and promotions must be arrays');
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw new TypeError('options must be an object');
  const now = options.now === undefined ? new Date() : new Date(options.now);
  if (!Number.isFinite(now.getTime())) throw new TypeError('options.now must be a valid date');
  const subtotal = roundMoney(calculateSubtotal(items));
  const maxTotalDiscount = options.maxTotalDiscount === undefined ? subtotal : options.maxTotalDiscount;
  if (!Number.isFinite(maxTotalDiscount) || maxTotalDiscount < 0) throw new RangeError('maxTotalDiscount must be a non-negative finite number');
  const ranked = promotions.map((promotion, index) => ({ promotion, index })).sort((a, b) => {
    const ap = Number.isFinite(a.promotion?.priority) ? a.promotion.priority : 0;
    const bp = Number.isFinite(b.promotion?.priority) ? b.promotion.priority : 0;
    return bp - ap || (String(a.promotion?.code || '').toUpperCase().localeCompare(String(b.promotion?.code || '').toUpperCase()) ||  (String(a.promotion?.code || '') < String(b.promotion?.code || '') ? -1 : String(a.promotion?.code || '') > String(b.promotion?.code || '') ? 1 : 0)) || a.index - b.index;
  });
  let total = subtotal;
  let discount = 0;
  const seen = new Set();
  const appliedCodes = [];
  const rejected = [];
  for (const { promotion } of ranked) {
    const code = typeof promotion?.code === 'string' ? promotion.code.trim() : '';
    const key = code.toUpperCase();
    if (!code || !['percentage', 'fixed'].includes(promotion.type) || !Number.isFinite(promotion.value) || promotion.value <= 0 ||  (promotion.type === 'percentage' && promotion.value > 100) || (promotion.minSubtotal !== undefined && (!Number.isFinite(promotion.minSubtotal) || promotion.minSubtotal < 0)) || (promotion.maxDiscount !== undefined && (!Number.isFinite(promotion.maxDiscount) || promotion.maxDiscount < 0)) || (promotion.priority !== undefined && !Number.isFinite(promotion.priority)) || (promotion.expiresAt !== undefined && !Number.isFinite(new Date(promotion.expiresAt).getTime()))) {
      rejected.push({ code: code || '(unknown)', reason: 'INVALID' });
      continue;
    }
    if (seen.has(key)) { rejected.push({ code, reason: 'DUPLICATE' }); continue; }
    seen.add(key);
    if (promotion.expiresAt !== undefined && new Date(promotion.expiresAt).getTime() < now.getTime()) { rejected.push({ code, reason: 'EXPIRED' }); continue; }
    if (subtotal < (promotion.minSubtotal || 0)) { rejected.push({ code, reason: 'MIN_SUBTOTAL' }); continue; }
    const raw = promotion.type === 'percentage' ? total * promotion.value / 100 : promotion.value;
    const remainingGlobalCap = Math.max(0, maxTotalDiscount - discount);
    const perPromotionCap = promotion.maxDiscount === undefined ? Infinity : promotion.maxDiscount;
    const applied = roundMoney(Math.min(total, raw, perPromotionCap, remainingGlobalCap));
    if (applied <= 0) { rejected.push({ code, reason: 'CAP_REACHED' }); continue; }
    discount = roundMoney(discount + applied);
    total = roundMoney(Math.max(0, subtotal - discount));
    appliedCodes.push(code);
  }
  return { subtotal, discount, total, appliedCodes, rejected };
}
module.exports = { calculateSubtotal, calculatePromotionalTotal };
`,
    testSource: `const test = require('node:test');
const assert = require('node:assert/strict');
const { calculatePromotionalTotal } = require('../src/cart');
const items = [{price:50,quantity:2}];
test('applies promotions by descending priority and calculates each against the remaining total', () => {
  const result = calculatePromotionalTotal(items, [
    {code:'FIX5',type:'fixed',value:5,priority:1},
    {code:'PCT10',type:'percentage',value:10,priority:2}
  ], {now:'2026-01-01'});
  assert.deepEqual(result, {subtotal:100,discount:15,total:85,appliedCodes:['PCT10','FIX5'],rejected:[]});
});
test('caps each promotion and the entire promotion stack', () => {
  const result = calculatePromotionalTotal(items, [
    {code:'BIG',type:'fixed',value:80,maxDiscount:30,priority:2},
    {code:'NEXT',type:'fixed',value:50,priority:1}
  ], {maxTotalDiscount:40,now:'2026-01-01'});
  assert.equal(result.discount,40);
  assert.equal(result.total,60);
});
test('checks minimum subtotal against the original subtotal', () => {
  const result = calculatePromotionalTotal(items, [{code:'MIN',type:'fixed',value:10,minSubtotal:101}], {now:'2026-01-01'});
  assert.deepEqual(result.rejected, [{code:'MIN',reason:'MIN_SUBTOTAL'}]);
  assert.equal(result.total,100);
});
test('rejects expired, malformed and duplicate codes with stable reasons', () => {
  const result = calculatePromotionalTotal(items, [
    {code:'OLD',type:'fixed',value:10,expiresAt:'2020-01-01'},
    {code:'BAD',type:'percentage',value:150},
    {code:'SAVE',type:'fixed',value:5},
    {code:'save',type:'fixed',value:4}
  ], {now:'2026-01-01'});
  assert.ok(result.rejected.some((item) => item.code === 'OLD' && item.reason === 'EXPIRED'));
  assert.ok(result.rejected.some((item) => item.code === 'BAD' && item.reason === 'INVALID'));
  assert.ok(result.rejected.some((item) => item.code === 'save' && item.reason === 'DUPLICATE'));
});
test('produces stable results when priority ties are supplied in a different order', () => {
  const a = [{code:'B',type:'fixed',value:2,priority:1},{code:'A',type:'fixed',value:3,priority:1}];
  const b = [...a].reverse();
  assert.deepEqual(calculatePromotionalTotal(items,a,{now:'2026-01-01'}), calculatePromotionalTotal(items,b,{now:'2026-01-01'})); }); test('rejects invalid global caps and invalid dates', () => {
  assert.throws(() => calculatePromotionalTotal(items, [], {maxTotalDiscount:-1}), RangeError);
  assert.throws(() => calculatePromotionalTotal(items, [], {now:'not-a-date'}), TypeError);
});
`,
    requirements: [
      'Export calculatePromotionalTotal(items, promotions, options) and preserve calculateSubtotal(items).',
      'Support fixed and percentage promotions with optional minSubtotal, maxDiscount, priority, and expiresAt fields.',
      'Apply higher-priority promotions first, then break priority ties by code in a deterministic order.',
      'Reject duplicate codes, expired or malformed promotions, and promotions below the original subtotal threshold.',
      'Enforce per-promotion and maxTotalDiscount caps and return subtotal, discount, total, appliedCodes and rejected reasons.'
    ],
    acceptanceCriteria: [
      'A 10% promotion followed by a fixed 5 promotion on a 100 subtotal produces a 15.00 total discount.',
      'The global cap is never exceeded and the final total cannot become negative.',
      'Eligibility thresholds use the original subtotal, regardless of earlier promotions.',
      'Duplicate, expired, malformed and ineligible promotions return stable rejection codes.',
      'Equal-priority promotions produce the same result regardless of input order.'
    ],
    publicTests: ['Priority-ordered stacking', 'Per-promotion and global caps', 'Eligibility and expiry handling', 'Duplicate and invalid  promotion rejection'],
    hiddenTestCount: 4,
    referenceNotes: 'The reference validates contracts before applying promotions, sorts deterministically, evaluates eligibility against the  original subtotal, and caps every discount layer.'
  })
];
module.exports = recipes;
