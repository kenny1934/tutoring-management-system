import { useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { searchAnswerFile } from "@/lib/answer-file-utils";
import { ExerciseAnswerSection } from "./ExerciseAnswerSection";

vi.mock("@/lib/answer-file-utils", () => ({ searchAnswerFile: vi.fn(), openAnswerFileWithFallback: vi.fn(), downloadAnswerFileWithFallback: vi.fn() }));
vi.mock("@/contexts/ToastContext", () => ({ useToast: () => ({ showToast: vi.fn() }) }));
function Form({ source }: { source: string }) {
  const [answer, setAnswer] = useState({ answer_pdf_name: "", answer_page_mode: "simple", answer_page_start: "", answer_page_end: "", answer_complex_pages: "" });
  return <ExerciseAnswerSection clientId="row" index={0} radioNamePrefix="test" pdfName={source}
    exercisePageMode="simple" exercisePageStart="4" exercisePageEnd="6" exerciseComplexPages=""
    answerPdfName={answer.answer_pdf_name} answerPageMode={answer.answer_page_mode as "simple" | "custom"} answerPageStart={answer.answer_page_start} answerPageEnd={answer.answer_page_end} answerComplexPages={answer.answer_complex_pages}
    onAnswerChange={(field, value) => setAnswer(previous => ({ ...previous, [field]: value }))} canBrowseFiles={false} autoSearch />;
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(searchAnswerFile).mockImplementation(async source => ({ path: source.replace('.pdf', '_ANS.pdf'), source: 'mckb' }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); });
const find = () => act(async () => { await vi.advanceTimersByTimeAsync(500); });

it("keeps automatic answers collapsed and refreshes them when the worksheet is replaced", async () => {
  const view = render(<Form source="First.pdf" />);
  await find();
  expect(screen.getByText('First_ANS', { exact: true })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Show the answer' })).toHaveAttribute('aria-expanded', 'false');
  view.rerender(<Form source="Second.pdf" />);
  await find();
  expect(screen.getByText('Second_ANS', { exact: true })).toBeVisible();
  expect(screen.queryByText('First_ANS', { exact: true })).not.toBeInTheDocument();
});

it("preserves a tutor's replacement answer across worksheet changes", async () => {
  const view = render(<Form source="First.pdf" />);
  await find();
  fireEvent.click(screen.getByRole('button', { name: 'Show the answer' }));
  fireEvent.click(screen.getByRole('button', { name: 'Edit answer pdf path' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Answer PDF path' }), { target: { value: 'Chosen.pdf' } });
  view.rerender(<Form source="Second.pdf" />);
  await find();
  expect(searchAnswerFile).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('textbox', { name: 'Answer PDF path' })).toHaveValue('Chosen.pdf');
});
