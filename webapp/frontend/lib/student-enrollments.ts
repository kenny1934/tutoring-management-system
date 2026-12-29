import type { Enrollment } from '@/types';

// The student record and its popovers share a cache key. Keep the whole list
// together so a later page can still supply a payment or an older session.
export async function loadStudentEnrollments(
  studentId: number,
  fetchPage: (params: { student_id: number; limit: number; offset: number }) => Promise<Enrollment[]>,
) {
  const limit = 100;
  const records = new Map<number, Enrollment>();
  for (let offset = 0; ; offset += limit) {
    const page = await fetchPage({ student_id: studentId, limit, offset });
    const previous = records.size;
    for (const item of page) records.set(item.id, item);
    if (page.length < limit) return Array.from(records.values());
    if (records.size === previous) throw new Error('Could not load the next enrollment page.');
  }
}
