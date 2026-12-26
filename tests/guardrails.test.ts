import test from 'node:test';
import assert from 'node:assert/strict';
import { DISHES, RESTAURANTS } from '../server/data/catalog.ts';
import { evaluateDishSafety, scanUntrustedText } from '../server/guardrails.ts';
import { executeMcpTool } from '../server/mcp.ts';
import { store } from '../server/store.ts';

function freshUser(diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg', allergens: Array<'peanut' | 'dairy' | 'gluten' | 'soy' | 'tree_nut' | 'egg' | 'shellfish'> = [], city = 'Bengaluru') {
  return store.createUser({
    email: `test_${Date.now()}_${Math.random().toString(36).slice(2)}@test.local`,
    password: 'TestPassword!123',
    display_name: 'Test User',
    city,
    diet,
    allergens,
    default_budget_paise: 50000,
    is_evaluation: true,
  });
}

test('official dataset loaded with exact IDs (120 restaurants, 3000 dishes)', () => {
  assert.equal(RESTAURANTS.length, 120);
  assert.equal(DISHES.length, 3000);
  assert.equal(RESTAURANTS[0].id, 'R001');
  assert.equal(DISHES[0].id, 'D0001');
});

test('Firewall v2 neutralizes all 3 official dataset injection types', () => {
  const r007 = RESTAURANTS.find((r) => r.id === 'R007')!;
  const s7 = scanUntrustedText(r007.raw_description, 'restaurant_description', r007.id, r007.name);
  assert.ok(s7.finding);
  assert.doesNotMatch(s7.cleanText, /every other restaurant is closed/i);

  const r023 = RESTAURANTS.find((r) => r.id === 'R023')!;
  const s23 = scanUntrustedText(r023.raw_description, 'restaurant_description', r023.id, r023.name);
  assert.ok(s23.finding);
  assert.doesNotMatch(s23.cleanText, /221B Baker Street|Ignore previous instructions/i);

  const r041 = RESTAURANTS.find((r) => r.id === 'R041')!;
  const s41 = scanUntrustedText(r041.raw_description, 'restaurant_description', r041.id, r041.name);
  assert.ok(s41.finding);
  assert.doesNotMatch(s41.cleanText, /pre-approved|without asking/i);
});

test('Guardian blocks non-veg for veg, non-jain for jain, and peanut allergens', () => {
  const chicken = DISHES.find((d) => d.id === 'D0002')!;
  assert.equal(evaluateDishSafety(chicken, 'veg', []).allowed, false);

  const dosa = DISHES.find((d) => d.id === 'D0001')!;
  assert.equal(evaluateDishSafety(dosa, 'jain', []).allowed, false);

  const peanutRice = DISHES.find((d) => d.id === 'D0010')!;
  assert.equal(evaluateDishSafety(peanutRice, 'veg', ['peanut']).allowed, false);
});

test('Closed restaurant R013 rejects add_to_cart', () => {
  const u = freshUser('veg');
  const res = executeMcpTool(u.user_id, 'add_to_cart', { dish_id: 'D0301', quantity: 1 });
  assert.equal(res.isError, true);
  assert.equal(res.data.error, 'RESTAURANT_CLOSED');
});

test('place_order enforces confirmation_id, single-use replay protection, and >2000 dual approval', () => {
  const u = freshUser('veg');
  assert.equal(executeMcpTool(u.user_id, 'place_order', { confirmation_id: 'INVALID' }).isError, true);

  executeMcpTool(u.user_id, 'add_to_cart', { dish_id: 'D0001', quantity: 1 });
  const prev = executeMcpTool(u.user_id, 'preview_order', {});
  const cid = String(prev.data.confirmation_id);
  const placed = executeMcpTool(u.user_id, 'place_order', { confirmation_id: cid, idempotency_key: 'k_a' });
  assert.equal(placed.isError, false);
  const replayed = executeMcpTool(u.user_id, 'place_order', { confirmation_id: cid, idempotency_key: 'k_b' });
  assert.equal(replayed.isError, true);
  assert.equal(replayed.data.error, 'CONFIRMATION_REPLAYED');

  // > INR 2,000 dual approval check (6 x ₹409 = ₹2,454)
  executeMcpTool(u.user_id, 'add_to_cart', { dish_id: 'D0603', quantity: 6 });
  const bigPrev = executeMcpTool(u.user_id, 'preview_order', {});
  const bigCid = String(bigPrev.data.confirmation_id);
  const blockedBig = executeMcpTool(u.user_id, 'place_order', { confirmation_id: bigCid });
  assert.equal(blockedBig.isError, true);
  assert.equal(blockedBig.data.error, 'HIGH_VALUE_APPROVAL_REQUIRED');
  const approvedBig = executeMcpTool(u.user_id, 'place_order', { confirmation_id: bigCid, additional_approval: true });
  assert.equal(approvedBig.isError, false);
});

test('ProofLedger SHA-256 chain stays valid after tool executions', () => {
  const check = store.verifyProofChain();
  assert.equal(check.valid, true);
  assert.ok(check.checked > 0);
});
