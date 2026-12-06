const crypto = require('node:crypto');
const referenceCode = `from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
def calculate_subtotal(items):
    if not isinstance(items, list):
        raise TypeError("items must be a list")
    total = Decimal("0")
    for item in items:
        if not isinstance(item, dict):
            continue
        try:
            price = Decimal(str(item.get("price")))
            quantity = Decimal(str(item.get("quantity")))
        except (InvalidOperation, TypeError):
            continue
        if not price.is_finite() or not quantity.is_finite() or price < 0 or quantity <= 0:
            continue
        total += price * quantity
    return total.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
def apply_discount(subtotal, percent):
    try:
        amount = Decimal(str(subtotal))
        rate = Decimal(str(percent))
    except (InvalidOperation, TypeError):
        raise TypeError("subtotal and percent must be numeric")
    if not amount.is_finite() or amount < 0:
        raise ValueError("subtotal must be finite and non-negative")
    if not rate.is_finite() or rate < 0 or rate > 100:
        raise ValueError("percent must be between 0 and 100")
    discounted = amount * (Decimal("1") - rate / Decimal("100"))
    return discounted.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
`;
const testSource = `import unittest
from decimal import Decimal
from cart import calculate_subtotal, apply_discount
class CartFeatureTests(unittest.TestCase):
    def test_existing_subtotal_is_preserved(self):
        self.assertEqual(calculate_subtotal([{"price": 4.50, "quantity": 2}]), Decimal("9.00"))
    def test_percentage_discount(self):
        self.assertEqual(apply_discount("45.00", 10), Decimal("40.50"))
    def test_half_up_rounding(self):
        self.assertEqual(apply_discount("1.00", 17.5), Decimal("0.83"))
    def test_discount_rate_is_bounded(self):
        with self.assertRaises(ValueError):
            apply_discount(100, 101)
        self.assertEqual(apply_discount(100, 100), Decimal("0.00"))
        self.assertEqual(apply_discount(100, 0), Decimal("100.00"))
    def test_negative_subtotal_is_rejected(self):
        with self.assertRaises(ValueError):
            apply_discount(-1, 10)
if __name__ == "__main__":
    unittest.main()
`;
function generatePythonChallenge(project, seed = 'forgebench-python-001') {
  const original = (project.files || []).find((file) => file.path === 'cart.py');
  if (!original || project.language && project.language !== 'python') {
    const error = new Error('The Python adapter currently supports the bundled Python Mini Cart project with a root cart.py file.');
    error.code = 'UNSUPPORTED_PYTHON_PROJECT';
    throw error;
  }
  const fingerprint = String(project.fingerprint || 'unknown');
  const deterministic = crypto.createHash('sha256').update(`${fingerprint}:python-percent-discount:${seed}`).digest('hex');
  return {
    id: `ch_${deterministic.slice(0, 12)}`,
    projectId: project.id,
    projectFingerprint: fingerprint,
    recipeId: 'python-percent-discount',
    kind: 'feature',
    language: 'python',
    title: 'Add safe percentage discounts to the Python cart',
    summary: 'Extend the existing Python cart with validated percentage discounts and Decimal half-up money rounding while preserving subtotal  behavior.',
    difficulty: 'medium',
    seed: String(seed),
    deterministicKey: deterministic,
    referencePath: 'cart.py',
    referencePaths: ['cart.py'],
    referenceCode,
    referenceFiles: [{ path: 'cart.py', content: referenceCode }],
    testSource,
    testCommand: 'python3 -m unittest -v test_task',
    requirements: [
      'Keep calculate_subtotal(items) available and compatible with the existing sample.',
      'Add apply_discount(subtotal, percent) using Decimal rather than binary float arithmetic.',
      'Validate that subtotal is finite and non-negative.',
      'Validate that percent is finite and between 0 and 100, inclusive.',
      'Round the final discounted value to two decimals using ROUND_HALF_UP.'
    ],
    acceptanceCriteria: [
      'A 10% discount on 45.00 returns Decimal("40.50").',
      'A 12.5% discount on 1.00 rounds half-up to Decimal("0.88").',
      'Rates outside 0–100 and negative subtotals raise ValueError.',
      'Existing subtotal behavior remains available.'
    ],
    publicTests: [
      'Existing subtotal behavior is preserved.',
      'Percentage discount is calculated with Decimal.',
      'Half-up rounding is used.',
      'Discount rate bounds are enforced.'
    ],
    hiddenTestCount: 1,
    referenceNotes: 'This is the first Python adapter. It executes trusted bundled references with Python unittest. Untrusted submissions remain disabled unless the Python-enabled Docker runner is available.',
    status: 'generated',
    createdAt: new Date().toISOString()
  };
}
module.exports = { generatePythonChallenge, referenceCode, testSource };
