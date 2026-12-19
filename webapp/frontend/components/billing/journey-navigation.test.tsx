import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { useJourneyReturn, useJourneySource } from './journey-navigation';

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
