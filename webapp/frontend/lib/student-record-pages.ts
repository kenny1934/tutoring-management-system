// A student record needs the complete list before grouping or copying dates.
export async function loadStudentRecords<T extends { id: number }>(
  studentId: number,
  fetchPage: (params: { student_id: number; limit: number; offset: number }) => Promise<T[]>,
  limit = 100,
) {
  const records = new Map<number, T>();
  for (let offset = 0; ; offset += limit) {
    const page = await fetchPage({ student_id: studentId, limit, offset });
    const previous = records.size;
    for (const item of page) records.set(item.id, item);
    if (page.length < limit) return Array.from(records.values());
    if (records.size === previous) throw new Error('Could not load the next page of student records.');
  }
}
