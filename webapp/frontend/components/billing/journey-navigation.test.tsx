import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { rememberStudent, useJourneyReturn, useJourneySource } from './journey-navigation';

function Source({ scope = 'staff' }: { scope?: string }) {
  const { capture, saved } = useJourneySource('auto', scope);
  return (
    <div
      onClickCapture={capture({
        month: '2027-03',
        search: 'Lee',
        stage: 'ready',
        page: { scope: 'March', offset: 25 },
        details: 'row-4',
      })}
    >
      <a href="/billing/students/4?view=payments&payment=p" onClick={(event) => event.preventDefault()}>
        Review
      </a>
      <output>{saved ? [saved.month, saved.search, saved.page.offset, saved.details].join('/') : 'Default'}</output>
    </div>
  );
}
function Target() {
  return <button>{useJourneyReturn() ?? 'Fallback'}</button>;
}
afterEach(() => history.replaceState({}, '', '/'));

it.each([false, true])('resumes the source with filters, offset and dialog key, touch overlay %s', (overlay) => {
  history.replaceState({ preserved: true }, '', '/admin/autopay');
  const start = render(<Source />);
  const entry = history.state;
  expect(entry.preserved).toBe(true);
  if (overlay) history.pushState({ csmOverlay: 1 }, '');
  fireEvent.click(screen.getByText('Review'));
  start.unmount();
  history.pushState({}, '', '/billing/students/4?view=payments&payment=p');
  const target = render(<Target />);
  expect(screen.getByRole('button')).toHaveTextContent('Autopay');
  target.unmount();
  history.replaceState(entry, '', '/admin/autopay');
  const returned = render(<Source />);
  expect(screen.getByText('2027-03/Lee/25/row-4')).toBeVisible();
  returned.unmount();
  render(<Source scope="other staff" />);
  expect(screen.getByText('Default')).toBeVisible();
});

it('keeps modified clicks and copied links independent', () => {
  const source = render(<Source />);
  fireEvent.click(screen.getByText('Review'), { ctrlKey: true });
  source.unmount();
  history.replaceState({}, '', '/billing/students/4?view=payments&payment=p');
  render(<Target />);
  expect(screen.getByRole('button')).toHaveTextContent('Fallback');
});

it('names the originating student tab and ignores a different destination', () => {
  history.replaceState({}, '', '/students/4?tab=sessions');
  const source = render(
    <a href="/billing/students/4" onClick={event => {
      rememberStudent(event, 'Example Student / Sessions');
      event.preventDefault();
    }}>Review</a>,
  );
  fireEvent.click(screen.getByText('Review'));
  source.unmount();
  history.pushState({}, '', '/billing/students/4');
  const target = render(<Target />);
  expect(screen.getByRole('button')).toHaveTextContent('Example Student / Sessions');
  target.unmount();
  history.replaceState(history.state, '', '/billing/students/5');
  render(<Target />);
  expect(screen.getByRole('button')).toHaveTextContent('Fallback');
});

it.each(['plans', 'renew'] as const)('restores %s filters and the selected workspace on return', source => {
  const origin = source === 'plans' ? '/billing' : '/admin/renewals';
  const state = { search: 'Lee', page: { scope: 'list', offset: 25 } };
  function List() {
    const plans = useJourneySource('plans', 'staff');
    const renew = useJourneySource('renew', 'staff');
    const capture = source === 'plans'
      ? plans.capture({ ...state, basis: 'paid_only', filter: 'manual' })
      : renew.capture({
          ...state, month: '2027-03', stage: 'prepare', preparationFilter: 'checking', collapsed: new Set(),
          weekday: 'Fri', timeSlot: '16:00', expiresFrom: '', expiresTo: '', sort: 'expiry', display: 'cards',
          workspace: { key: 'row-4', studentId: 4 },
        });
    return <div onClickCapture={capture}>
      <a href="/billing/students/4" onClick={event => event.preventDefault()}>Review</a>
      <output>{source === 'plans'
        ? [plans.saved?.filter, plans.saved?.basis, plans.saved?.page.offset].join('/')
        : [renew.saved?.month, renew.saved?.weekday, renew.saved?.workspace?.key].join('/')}</output>
    </div>;
  }
  history.replaceState({}, '', origin);
  const start = render(<List />);
  fireEvent.click(screen.getByText('Review'));
  const entry = history.state;
  start.unmount();
  history.pushState({}, '', '/billing/students/4');
  const target = render(<Target />);
  expect(screen.getByRole('button')).toHaveTextContent(source === 'plans' ? 'Payment plans' : 'Enrollment renewals');
  target.unmount();
  history.replaceState(entry, '', origin);
  render(<List />);
  expect(screen.getByRole('status')).toHaveTextContent(source === 'plans' ? 'manual/paid_only/25' : '2027-03/Fri/row-4');
});
