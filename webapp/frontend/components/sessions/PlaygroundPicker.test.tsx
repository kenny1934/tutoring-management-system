import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PlaygroundPicker } from './PlaygroundPicker';
import { PLAYGROUND_ORIGIN } from '@/lib/playground';
import type { Session } from '@/types';
const fixture = vi.hoisted(() => ({
  immersive: false,
  vocab: [{ id: 1, codes: [{ code_space: 'HK_NEW', code: '808' }] }, { id: 2, codes: [{ code_space: 'HK_NEW', code: '902' }] }],
  reports: {
    1: { suggestions: [{ concept_id: 1, name_en: 'Simultaneous equations', name_zh: null }] },
    2: { suggestions: [{ concept_id: 2, name_en: 'Quadratics', name_zh: null }] },
  } as Record<number, unknown>,
}));
vi.mock('@/lib/hooks', () => ({
  useCurriculumConcepts: () => ({ data: fixture.vocab }),
  useCurriculumSuggestions: (id: number) => ({ data: fixture.reports[id] }),
}));
vi.mock('next-themes', () => ({ useTheme: () => ({ resolvedTheme: 'dark' }) }));
vi.mock('@/components/curriculum/CurriculumModalShell', () => ({ CurriculumModalShell: ({ children, beforeBody, headerActions, immersive }: { children: React.ReactNode; beforeBody: React.ReactNode; headerActions: React.ReactNode; immersive: boolean }) => { fixture.immersive = immersive; return <div><header>{headerActions}</header>{beforeBody}{children}</div>; } }));
const sessions = [
  { student_id: 1, session_date: '2026-12-06', grade: 'F2', school: 'Synthetic school' },
  { student_id: 2, session_date: '2026-12-06', grade: 'F3', school: 'Synthetic school' },
] as Session[];

describe('Playground picker host', () => {
  it('combines cached topics and grades without sending student identities', async () => {
    render(<PlaygroundPicker sessions={sessions} onSelect={vi.fn()} onClose={vi.fn()} />);
    const frame = screen.getByTitle('Playground activity picker') as HTMLIFrameElement;
    const send = vi.spyOn(frame.contentWindow!, 'postMessage');
    fireEvent.load(frame);
    await waitFor(() => expect(send).toHaveBeenCalled());
    const payload = send.mock.calls.at(-1)![0];
    expect(payload.context.grades).toEqual(['F2', 'F3']);
    expect(payload.context.topics.map((t: { name_en: string }) => t.name_en)).toEqual(['Simultaneous equations', 'Quadratics']);
    expect(payload.context.topics[0].codes).toEqual([{ code_space: 'HK_NEW', code: '808' }]);
    expect(JSON.stringify(payload)).not.toContain('student_id');
  });
  it('accepts selection only from its own frame at the Playground origin', () => {
    const select = vi.fn();
    render(<PlaygroundPicker sessions={sessions} onSelect={select} onClose={vi.fn()} />);
    const frame = screen.getByTitle('Playground activity picker') as HTMLIFrameElement;
    const data = { type: 'playground:select', activities: [{ url: `${PLAYGROUND_ORIGIN}/activities/base-ten/`, title: 'Blocks' }] };
    fireEvent(window, new MessageEvent('message', { origin: 'https://evil.example', source: frame.contentWindow, data }));
    fireEvent(window, new MessageEvent('message', { origin: PLAYGROUND_ORIGIN, source: window, data }));
    expect(select).not.toHaveBeenCalled();
    fireEvent(window, new MessageEvent('message', { origin: PLAYGROUND_ORIGIN, source: frame.contentWindow, data }));
    expect(select).toHaveBeenCalledWith(data.activities);
  });
});


it("offers a manual activity link when the picker does not answer, and accepts a late recovery", () => {
  vi.useFakeTimers();
  try {
    const close = vi.fn();
    render(<PlaygroundPicker sessions={sessions} onSelect={vi.fn()} onClose={close} />);
    const frame = screen.getByTitle('Playground activity picker') as HTMLIFrameElement;
    act(() => { vi.advanceTimersByTime(10000); });
    expect(screen.getByRole('alert')).toHaveTextContent('The activity picker hasn’t responded.');
    expect(screen.getByRole('button', { name: 'Use an activity link' })).toBeInTheDocument();
    fireEvent(window, new MessageEvent('message', { origin: PLAYGROUND_ORIGIN, source: frame.contentWindow,
      data: { type: 'playground:ready', version: 1 } }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(frame).not.toHaveClass('invisible');
  } finally { vi.useRealTimers(); }
});


it('expands preview only for its trusted picker and returns without remounting the catalogue', () => {
  const close = vi.fn();
  render(<PlaygroundPicker sessions={sessions} onSelect={vi.fn()} onClose={close} />);
  const frame = screen.getByTitle('Playground activity picker') as HTMLIFrameElement;
  const post = vi.spyOn(frame.contentWindow!, 'postMessage');
  const data = { type: 'playground:preview-state', open: true };
  fireEvent(window, new MessageEvent('message', { origin: 'https://evil.example', source: frame.contentWindow, data }));
  expect(fixture.immersive).toBe(false);
  fireEvent(window, new MessageEvent('message', { origin: PLAYGROUND_ORIGIN, source: frame.contentWindow, data }));
  expect(fixture.immersive).toBe(true);
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(post).toHaveBeenCalledWith({ type: 'csm:close-preview', version: 1 }, PLAYGROUND_ORIGIN);
  expect(fixture.immersive).toBe(false);
  expect(screen.getByTitle('Playground activity picker')).toBe(frame);
  expect(close).not.toHaveBeenCalled();
});


it('provides a separate sign-in action and an explicit picker reload', () => {
  render(<PlaygroundPicker sessions={sessions} onSelect={vi.fn()} onClose={vi.fn()} />);
  const signIn = screen.getByRole('link', { name: 'Sign in to Playground' });
  expect(signIn).toHaveAttribute('href', PLAYGROUND_ORIGIN);
  expect(signIn).toHaveAttribute('target', '_blank');
  expect(signIn).toHaveAttribute('rel', 'noopener noreferrer');
  const original = screen.getByTitle('Playground activity picker');
  const reload = screen.getByRole('button', { name: 'Reload picker' });
  fireEvent.click(reload);
  expect(screen.getByTitle('Playground activity picker')).not.toBe(original);
  expect(reload).toHaveAttribute('aria-busy', 'true');
});
