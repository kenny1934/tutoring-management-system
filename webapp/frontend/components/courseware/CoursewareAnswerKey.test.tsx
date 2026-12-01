import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { CoursewareAnswerKey } from './CoursewareAnswerKey';

const mocks = vi.hoisted(() => ({ pair: vi.fn(), search: vi.fn(), pdf: vi.fn() }));
vi.mock('@/lib/api', () => ({ fetchAPI: mocks.pair }));
vi.mock('@/lib/answer-file-utils', () => ({ searchAnswerFile: mocks.search }));
vi.mock('@/hooks/useCoursewarePdf', () => ({ useCoursewarePdf: mocks.pdf }));
vi.mock('./CanvasPdfPreview', () => ({ CanvasPdfPreview: () => <div>PDF viewer</div> }));
const worksheet = String.raw`[Courseware Developer 中學]\Secondary\School A\Rev1.pdf`;
const key = { path: String.raw`[Courseware Developer 中學]\Secondary\School B\Rev1_ANS.pdf`, fileId: 4, source: 'mckb' };
beforeEach(() => { vi.resetAllMocks(); mocks.pdf.mockReturnValue({}); });

it('uses an explicit catalogue pairing first and opens the bytes only on demand', async () => {
  mocks.pair.mockResolvedValue({ answer: key });
  render(<CoursewareAnswerKey path={worksheet} scope="fixture" />);
  const button = await screen.findByRole('button', { name: 'Open answer key' });
  expect(mocks.search).not.toHaveBeenCalled();
  expect(mocks.pdf).not.toHaveBeenCalled();
  fireEvent.click(button);
  await waitFor(() => expect(screen.getByText('PDF viewer')).toBeVisible());
  expect(mocks.pdf).toHaveBeenCalledWith(key.path, 4, 'fixture');
});

it('shows the folder before opening a filename-only match for an ordinary worksheet', async () => {
  mocks.search.mockResolvedValue({ ...key, filenameOnly: true });
  render(<CoursewareAnswerKey path={String.raw`[Center]\Some school\Rev1.pdf`} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Possible answer key' }));
  await waitFor(() => expect(screen.getByText(key.path)).toBeVisible());
  expect(mocks.pdf).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Open this PDF' }));
  await waitFor(() => expect(screen.getByText('PDF viewer')).toBeVisible());
  expect(mocks.pair).not.toHaveBeenCalled();
});

it('hides the previous key on file change and skips answer PDFs', async () => {
  mocks.pair.mockResolvedValue({ answer: null });
  mocks.search.mockResolvedValue(key);
  const view = render(<CoursewareAnswerKey path={worksheet} />);
  await screen.findByRole('button', { name: 'Open answer key' });
  view.rerender(<CoursewareAnswerKey path={key.path} />);
  await waitFor(() => expect(screen.queryByRole('button')).toBeNull());
  expect(mocks.pair).toHaveBeenCalledTimes(1);
});
