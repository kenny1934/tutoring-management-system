import { beforeEach, expect, it, vi } from 'vitest';
import { billingAPI } from './billing-api';
const mocks = vi.hoisted(() => ({ fetchAPI: vi.fn(), fetchResponse: vi.fn() }));
vi.mock('@/lib/api', () => mocks);
beforeEach(() => vi.clearAllMocks());
it('routes ordinary autopay collection through the guarded review endpoint', async () => {
  const body = { expected_version: 2, idempotency_key: 'reviewed-autopay', amount: 2900, method: 'autopay' as const, payment_date: '2026-11-21' };
  const signal = new AbortController().signal;
  await billingAPI.recordPayment('payment/one', body, signal);
  expect(mocks.fetchAPI).toHaveBeenCalledExactlyOnceWith('/billing/payments/payment%2Fone/reviewed-paid', { method: 'POST', body: JSON.stringify(body), signal });
});
it('retains the existing manual-only endpoint for manual batches', async () => {
  const body = { expected_version: 2, idempotency_key: 'manual', amount: 2900, method: 'bank_transfer' as const, payment_date: '2026-11-21' };
  await billingAPI.recordManualPayment('payment/one', body);
  expect(mocks.fetchAPI).toHaveBeenCalledExactlyOnceWith('/billing/payments/payment%2Fone/manual-paid', { method: 'POST', body: JSON.stringify(body), signal: undefined });
});

it('uses a separate versioned correction endpoint for undoing a payment', async () => {
  const body = { expected_version: 2, reason: 'Wrong payment', idempotency_key: 'undo-test' };
  await billingAPI.undoPayment('payment/one', body);
  expect(mocks.fetchAPI).toHaveBeenCalledExactlyOnceWith('/billing/payments/payment%2Fone/undo-payment',
    { method: 'POST', body: JSON.stringify(body), signal: undefined });
});
