import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { StudentRenewalButton } from './StudentRenewalButton';

const mocks = vi.hoisted(() => ({ queue: vi.fn(), auth: vi.fn() }));
vi.mock('next/dynamic', () => ({ default: () => ({ initialAction }: { initialAction: { kind: string; id?: string } }) =>
  <div role="dialog">{initialAction.kind} {initialAction.id}</div> }));
vi.mock('@/lib/hooks', () => ({ invalidateCaches: vi.fn() }));
vi.mock('@/lib/billing-api', () => ({ billingAPI: { queue: mocks.queue } }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: mocks.auth }));
vi.mock('./BillingDraftReview', () => ({ billingDraftTutorId: () => undefined, billingDraftAuthScope: () => 'admin' }));

const task = { key: 'student-4-renewal', student: { id: 4 }, stage: 'prepare', renewal_available: true };
beforeEach(() => {
  mocks.auth.mockReturnValue({ isAdmin: true, canViewAdminPages: true });
});

it.each([['projection', 'renew'], ['draft', 'draft saved']])('opens the same %s from the student profile', async (origin, action) => {
  mocks.queue.mockResolvedValue({ rows: [{ ...task, origin, draft_id: origin === 'draft' ? 'saved' : null }] });
  render(<StudentRenewalButton studentId={4} />);
  fireEvent.click(screen.getByText('Renew'));
  expect(await screen.findByRole('dialog')).toHaveTextContent(action);
  expect(mocks.queue).toHaveBeenCalledWith(expect.objectContaining({ row_key: task.key }));
});

it.each([[null], [{ ...task, stage: 'continuation' }], [{ ...task, renewal_available: false }], [{ ...task, student: { id: 5 } }]])(
  'keeps unavailable or mismatched renewals closed %#', async row => {
    mocks.queue.mockResolvedValue({ rows: row ? [row] : [] });
    render(<StudentRenewalButton studentId={4} />);
    fireEvent.click(screen.getByText('Renew'));
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
  },
);

it('hides renewal in read-only mode', () => {
  mocks.auth.mockReturnValue({ isAdmin: true, canViewAdminPages: true, isReadOnly: true });
  render(<StudentRenewalButton studentId={4} />);
  expect(screen.queryByText('Renew')).toBeNull();
});
