import test from 'node:test';
import assert from 'node:assert/strict';
import { computeTotalCents } from '../server/pricing.js';

const product = (over) => ({
  pricingMethod: 'per_thousand',
  unitPriceCents: 5000, // 50.00 EGP per 1000 units
  minQuantity: 1,
  maxQuantity: 10_000_000,
  ...over,
});

test('per_thousand pricing matches the 10,000 / 55,000 / 100,000 examples', () => {
  assert.equal(computeTotalCents(product(), 10_000).totalCents, 50_000);
  assert.equal(computeTotalCents(product(), 55_000).totalCents, 275_000);
  assert.equal(computeTotalCents(product(), 100_000).totalCents, 500_000);
  assert.equal(computeTotalCents(product(), '55000').quantity, 55_000);
});

test('per_unit pricing multiplies the unit price', () => {
  const p = product({ pricingMethod: 'per_unit', unitPriceCents: 250 });
  assert.equal(computeTotalCents(p, 3).totalCents, 750);
});

test('per_order pricing is flat and only accepts quantity 1', () => {
  const p = product({ pricingMethod: 'per_order', unitPriceCents: 12_000 });
  assert.equal(computeTotalCents(p, 1).totalCents, 12_000);
  assert.throws(() => computeTotalCents(p, 2), (e) => e.code === 'quantity_must_be_one');
});

test('quantity validation rejects zero, negative, fractional and out-of-range values', () => {
  for (const bad of [0, -5, 1.5, 'abc', null, '']) {
    assert.throws(() => computeTotalCents(product(), bad), (e) => ['invalid_quantity', 'quantity_too_small'].includes(e.code));
  }
  const bounded = product({ minQuantity: 100, maxQuantity: 500 });
  assert.throws(() => computeTotalCents(bounded, 50), (e) => e.code === 'quantity_too_small');
  assert.throws(() => computeTotalCents(bounded, 501), (e) => e.code === 'quantity_too_large');
});

test('invalid product data fails closed', () => {
  assert.throws(() => computeTotalCents(product({ unitPriceCents: -1 }), 1000), (e) => e.code === 'invalid_product_price');
  assert.throws(() => computeTotalCents(product({ pricingMethod: 'weird' }), 1000), (e) => e.code === 'invalid_pricing_method');
});
