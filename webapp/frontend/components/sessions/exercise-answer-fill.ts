import type { ExerciseFormItemBase } from "@/lib/exercise-utils";

/** Apply a lookup to the same draft row only, without replacing a tutor's answer. */
export function fillExerciseAnswer<T extends ExerciseFormItemBase>(rows: T[], clientId: string, source: string, answerPath: string): T[] {
  const row = rows.find(item => item.clientId === clientId);
  if (!row || row.pdf_name !== source || row.answer_pdf_name) return rows;
  const hasAnswerPages = row.answer_page_mode === "custom" || !!(row.answer_page_start || row.answer_page_end || row.answer_complex_pages);
  return rows.map(item => item !== row ? item : {
    ...item,
    answer_pdf_name: answerPath,
    ...(!hasAnswerPages && {
      answer_page_mode: item.page_mode,
      answer_page_start: item.page_start,
      answer_page_end: item.page_end,
      answer_complex_pages: item.complex_pages,
    }),
  });
}
