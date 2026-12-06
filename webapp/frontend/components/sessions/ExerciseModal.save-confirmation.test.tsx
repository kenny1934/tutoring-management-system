import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmProvider } from "@/contexts/ConfirmContext";
import { ExerciseModal } from "./ExerciseModal";
import { BulkExerciseModal } from "./BulkExerciseModal";
import type { Session } from "@/types";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), save: vi.fn(), cache: vi.fn(), close: vi.fn(), toast: vi.fn() }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: mocks.auth }));
vi.mock("@/contexts/LocationContext", () => ({ useLocation: () => ({ selectedLocation: "Main Center" }) }));
vi.mock("@/contexts/ToastContext", () => ({ useToast: () => ({ showToast: mocks.toast }) }));
vi.mock("@/lib/useHaptic", () => ({ useHaptic: () => ({ trigger: () => {} }) }));
vi.mock("@/lib/hooks", () => ({ useSession: () => ({ data: undefined, isLoading: false }) }));
vi.mock("@/lib/api", () => ({ sessionsAPI: { saveExercises: mocks.save, getExerciseHistory: async () => ({ sessions: [], has_more: false }) } }));
vi.mock("@/lib/session-cache", () => ({ updateSessionInCache: mocks.cache }));
vi.mock("@/lib/file-system", () => ({ isFileSystemAccessSupported: () => false }));
vi.mock("@/lib/paperless-utils", () => ({ searchPaperlessByPath: vi.fn() }));
vi.mock("@/components/ui/folder-tree-modal", () => ({ FolderTreeModal: () => null }));
vi.mock("@/components/ui/paperless-search-modal", () => ({
  PaperlessSearchModal: ({ isOpen, onMultiSelect, onClose }: {
    isOpen: boolean; onMultiSelect: (selections: { path: string }[]) => void; onClose: () => void;
  }) => isOpen && <button onClick={() => { onMultiSelect([{ path: "Whole.pdf" }]); onClose(); }}>Pick whole PDF</button>,
}));
vi.mock("@/components/ui/file-search-modal", () => ({ FileSearchModal: () => null }));
vi.mock("./ExerciseHistoryPanel", () => ({ ExerciseHistoryPanel: () => null }));
vi.mock("./TrendingCoursewareSection", () => ({ TrendingCoursewareSection: () => null }));
vi.mock("./CurriculumSuggestionSection", () => ({ CurriculumSuggestionSection: () => null }));
vi.mock("./SummerMaterialsSection", () => ({ SummerMaterialsSection: () => null, SummerBulkAssignSection: () => null }));
vi.mock("@/components/homework/useHomeworkMarked", () => ({ useHomeworkMarked: () => vi.fn() }));
vi.mock("@/components/homework/HomeworkCheckList", () => ({ HomeworkCheckList: () => null }));
vi.mock("./RecapExerciseItem", () => ({ RecapExerciseItem: () => null }));

vi.mock("./PlaygroundPicker", () => ({ PlaygroundPicker: ({ sessions, onSelect }: { sessions: Session[]; onSelect: (items: { url: string; title: string }[]) => void }) => <button onClick={() => onSelect([
  { url: "https://playground.mathconcept.workers.dev/activities/base-ten/", title: "Base-ten blocks" },
  { url: "https://playground.mathconcept.workers.dev/activities/fraction-strips/", title: "Fraction strips" },
])}>Choose activities for {sessions.length} students</button> }));

const session = {
  id: 100, tutor_id: 2, tutor_name: "Assigned Tutor", student_id: 1,
  student_name: "Test Student", school_student_id: "001", session_date: "2026-10-29",
  time_slot: "15:00 - 16:30", location: "Main Center", exercises: [],
} as Session;
const show = () => render(<ConfirmProvider><ExerciseModal session={session} exerciseType="CW" isOpen onClose={mocks.close} /></ConfirmProvider>);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockReturnValue({ user: { id: 3 }, effectiveRole: "Tutor", isReadOnly: false, impersonatedTutor: null });
  mocks.save.mockResolvedValue(session);
});

const confirmation = () => screen.getByText("Save exercises for another tutor?");
const assertNotSaved = () => {
  expect(mocks.save).not.toHaveBeenCalled();
  expect(mocks.cache).not.toHaveBeenCalled();
  expect(mocks.close).not.toHaveBeenCalled();
};

describe("exercise modal backdrop", () => {
  it("keeps unsaved changes open without sending the backdrop click to the session row", async () => {
    const openSession = vi.fn();
    render(<div onClick={openSession}>
      <ConfirmProvider>
        <ExerciseModal session={session} exerciseType="CW" isOpen onClose={mocks.close} />
      </ConfirmProvider>
    </div>);
    fireEvent.click(screen.getAllByRole("button", { name: /Add classwork/i })[0]);
    fireEvent.click(screen.getByRole("dialog").previousElementSibling!);
    expect(await screen.findByText("You have unsaved changes. Discard them?")).toBeVisible();
    expect(openSession).not.toHaveBeenCalled();
    expect(mocks.close).not.toHaveBeenCalled();
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it.each(["CW", "HW"] as const)("closes %s without opening its parent session row", async (exerciseType) => {
    const openSession = vi.fn();
    render(<div onClick={openSession}>
      <ConfirmProvider>
        <ExerciseModal session={session} exerciseType={exerciseType} isOpen onClose={mocks.close} />
      </ConfirmProvider>
    </div>);
    const dialog = screen.getByRole("dialog");
    const backdrop = dialog.previousElementSibling;
    expect(backdrop).toBeInstanceOf(HTMLElement);
    fireEvent.click(backdrop!);
    await waitFor(() => expect(mocks.close).toHaveBeenCalledTimes(1));
    expect(openSession).not.toHaveBeenCalled();
    expect(mocks.save).not.toHaveBeenCalled();
  });
});

describe("saving exercises with a tutor mismatch", () => {
  it("waits for explicit confirmation before changing the cache, closing or saving", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(confirmation()).toBeVisible());
    assertNotSaved();
    fireEvent.click(screen.getByRole("button", { name: "Save anyway" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledWith(100, "CW", []));
    expect(mocks.close).toHaveBeenCalledTimes(1);
  });

  it.each(["button", "Escape"])("cancels without saving using %s", async (action) => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    const confirmButton = screen.getByRole("button", { name: "Save anyway" });
    if (action === "Escape") fireEvent.keyDown(document, { key: "Escape" });
    else fireEvent.click(within(confirmButton.parentElement!).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByText("Save exercises for another tutor?")).not.toBeInTheDocument());
    assertNotSaved();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeEnabled();
  });

  it.each(["s", "Enter"])("uses the same confirmation for Ctrl+%s and does not bypass it with repeated shortcuts", async (key) => {
    show();
    fireEvent.keyDown(document, { key, ctrlKey: true });
    await waitFor(() => expect(confirmation()).toBeVisible());
    fireEvent.keyDown(document, { key, ctrlKey: true });
    assertNotSaved();
  });

  it("saves an own lesson without an extra confirmation", async () => {
    mocks.auth.mockReturnValue({ user: { id: 2 }, effectiveRole: "Tutor", isReadOnly: false, impersonatedTutor: null });
    show();
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("Save exercises for another tutor?")).not.toBeInTheDocument();
  });
});


describe("bulk assignment confirmation", () => {
  it("shows the tutor warning before any session is saved", async () => {
    render(<ConfirmProvider><BulkExerciseModal sessions={[session, { ...session, id: 101, tutor_id: 3 }]} exerciseType="CW" isOpen onClose={mocks.close} /></ConfirmProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Add classwork" }));
    fireEvent.change(screen.getByPlaceholderText("PDF path or URL (drag & drop supported)"), { target: { value: "Prepared.pdf" } });
    fireEvent.click(screen.getByRole("button", { name: "Assign to 2 sessions" }));
    const heading = screen.getByText("Confirm bulk assignment");
    expect(within(heading.parentElement!).getByRole("alert")).toHaveTextContent("1 of the selected sessions is assigned to another tutor.");
    assertNotSaved();
    fireEvent.click(within(heading.parentElement!).getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
  });
});

it('adds a material draft once without replacing existing classwork or saving before review', async () => {
  mocks.auth.mockReturnValue({ user: { id: 2 }, effectiveRole: 'Tutor', isReadOnly: false, impersonatedTutor: null });
  const current = { ...session, exercises: [{ id: 9, session_id: 100, exercise_type: 'CW', pdf_name: '[Center]\\existing.pdf' }] } as Session;
  const draft = { pdf_name: '[MSA Staff]\\scan\\new.pdf', pages: '1-2,4' };
  const view = render(<ConfirmProvider><ExerciseModal session={current} exerciseType="CW" isOpen onClose={mocks.close} initialExercise={draft} /></ConfirmProvider>);
  expect(screen.getByRole('button', { name: 'Edit existing.pdf' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Edit new.pdf' })).toBeInTheDocument();
  expect(screen.getByDisplayValue('1-2,4')).toBeInTheDocument();
  expect(mocks.save).not.toHaveBeenCalled();
  view.rerender(<ConfirmProvider><ExerciseModal session={{ ...current }} exerciseType="CW" isOpen onClose={mocks.close} initialExercise={{ ...draft }} /></ConfirmProvider>);
  expect(screen.getAllByRole('button', { name: 'Edit new.pdf' })).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalled());
  const sent = mocks.save.mock.calls[0][2];
  expect(sent).toHaveLength(2);
  expect(sent[0].pdf_name).toBe('[Center]\\existing.pdf');
  expect(sent[1]).toMatchObject({ pdf_name: draft.pdf_name, remarks: 'Pages: 1-2,4' });
});

it("clears the old page selection when adding a whole PDF from search", async () => {
  mocks.auth.mockReturnValue({ user: { id: 2 }, effectiveRole: "Tutor", isReadOnly: false, impersonatedTutor: null });
  const current = { ...session, exercises: [{
    id: 7, exercise_type: "CW", pdf_name: "Previous.pdf", remarks: "Pages: 1,3 || For revision",
  }] } as Session;
  render(<ConfirmProvider><ExerciseModal session={current} exerciseType="CW" isOpen onClose={mocks.close} /></ConfirmProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Edit Previous.pdf" }));
  fireEvent.click(screen.getByRole("button", { name: "Search courseware" }));
  fireEvent.click(screen.getByRole("button", { name: "Pick whole PDF" }));
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith(100, "CW", [expect.objectContaining({
    pdf_name: "Whole.pdf", page_start: null, page_end: null, remarks: "For revision",
  })]));
});

describe("saving filename summaries", () => {
  it.each(["CW", "HW"] as const)("preserves the full %s source, pages and answers", async (exerciseType) => {
    mocks.auth.mockReturnValue({ user: { id: 2 }, effectiveRole: "Tutor", isReadOnly: false, impersonatedTutor: null });
    const path = String.raw`[Courseware]\Secondary\F2\Algebra\Practice worksheet.pdf`;
    const answer = String.raw`[Courseware]\Secondary\F2\Answers\Practice answers.pdf`;
    const populated = { ...session, exercises: [{
      id: 7, exercise_type: exerciseType, pdf_name: path,
      page_start: 4, page_end: 6, remarks: "Independent practice",
      answer_pdf_name: answer, answer_page_start: 12, answer_page_end: 13,
    }] } as Session;
    render(<ConfirmProvider><ExerciseModal session={populated} exerciseType={exerciseType} isOpen onClose={mocks.close} /></ConfirmProvider>);
    await waitFor(() => expect(screen.getByRole("button", { name: "Edit Practice worksheet.pdf" })).toBeVisible());
    fireEvent.click(screen.getByRole("button", { name: "Show full path" }));
    expect(screen.getByText(path)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledWith(100, exerciseType, [expect.objectContaining({
      id: 7, pdf_name: path, page_start: 4, page_end: 6,
      remarks: "Independent practice", answer_pdf_name: answer,
      answer_page_start: 12, answer_page_end: 13,
    })]));
  });
});

vi.mock("@/lib/answer-file-utils", () => ({ searchAnswerFile: vi.fn(async () => null), openAnswerFileWithFallback: vi.fn(), downloadAnswerFileWithFallback: vi.fn() }));


it.each([false, true])("adds multiple Playground activities to a draft with bulk=%s", async bulk => {
  render(<ConfirmProvider>{bulk
    ? <BulkExerciseModal sessions={[session, { ...session, id: 101, student_id: 2 }]} exerciseType="CW" isOpen onClose={mocks.close} />
    : <ExerciseModal session={session} exerciseType="CW" isOpen onClose={mocks.close} />}
  </ConfirmProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Add classwork" }));
  fireEvent.click(screen.getByRole("button", { name: "Browse educational resources" }));
  fireEvent.click(screen.getByRole("link", { name: /MathConcept Playground/ }));
  if (bulk) fireEvent.keyDown(window, { key: "s", ctrlKey: true });
  expect(screen.queryByText("Confirm bulk assignment")).toBeNull();
  assertNotSaved();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: `Choose activities for ${bulk ? 2 : 1} students` })); });
  expect(screen.getByDisplayValue("https://playground.mathconcept.workers.dev/activities/base-ten/")).toBeInTheDocument();
  expect(screen.getByDisplayValue("https://playground.mathconcept.workers.dev/activities/fraction-strips/")).toBeInTheDocument();
  expect(screen.getAllByPlaceholderText("PDF path or URL (drag & drop supported)")).toHaveLength(2);
  assertNotSaved();
});


it.each([false, true])("keeps delete confirmation separate from row layout and handles cancel with bulk=%s", async bulk => {
  render(<ConfirmProvider>{bulk
    ? <BulkExerciseModal sessions={[session, { ...session, id: 101, student_id: 2 }]} exerciseType="CW" isOpen onClose={mocks.close} />
    : <ExerciseModal session={session} exerciseType="CW" isOpen onClose={mocks.close} />}
  </ConfirmProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Add classwork" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove exercise" }));
  const cancel = screen.getByRole("button", { name: "Cancel delete" });
  await waitFor(() => expect(cancel).toHaveFocus());
  fireEvent.keyDown(cancel, { key: "Enter" });
  expect(screen.getByLabelText("Remove exercise")).toBeInTheDocument();
  fireEvent.keyDown(cancel, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("button", { name: "Confirm delete" })).toBeNull());
  expect(screen.getByRole("button", { name: "Remove exercise" })).toBeInTheDocument();
  expect(screen.queryByText("You have unsaved changes. Discard them?")).toBeNull();
  assertNotSaved();
});


it.each([false, true])("dims only the selected exercise and cancels through its veil with bulk=%s", async bulk => {
  render(<ConfirmProvider>{bulk
    ? <BulkExerciseModal sessions={[session, { ...session, id: 101, student_id: 2 }]} exerciseType="CW" isOpen onClose={mocks.close} />
    : <ExerciseModal session={session} exerciseType="CW" isOpen onClose={mocks.close} />}
  </ConfirmProvider>);
  await act(async () => { fireEvent.click(screen.getAllByRole("button", { name: "Add classwork" })[0]); });
  await act(async () => { fireEvent.click(screen.getAllByRole("button", { name: "Add classwork" })[0]); });
  const bins = screen.getAllByRole("button", { name: "Remove exercise" });
  const firstRow = bins[0].closest('[data-exercise-row]')!, secondRow = bins[1].closest('[data-exercise-row]')!;
  fireEvent.click(bins[0]);
  const veil = screen.getByLabelText("Cancel exercise deletion");
  expect(firstRow).toContainElement(veil);
  expect(secondRow.querySelector('[data-exercise-delete-veil]')).toBeNull();
  fireEvent.pointerDown(veil);
  fireEvent.click(veil);
  await waitFor(() => expect(screen.queryByRole("button", { name: "Confirm delete" })).toBeNull());
  expect(screen.getAllByRole("button", { name: "Remove exercise" })).toHaveLength(2);
  assertNotSaved();
});
