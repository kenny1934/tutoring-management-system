import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within, act } from "@testing-library/react";
import { MotionGlobalConfig } from "framer-motion";
import type { Session, SessionExercise } from "@/types";
import type { LessonInkPageIn } from "@/lib/api";
import type { PageAnnotations, Stroke } from "@/hooks/useAnnotations";
import type { AnnotationTools } from "@/hooks/useAnnotationTools";
import type { PrintStampInfo } from "@/lib/pdf-utils";
import type { Ref } from "react";
import type { PdfViewerHandle } from "./PdfPageViewer";
import { LessonResumeProvider } from "@/components/design-preview/LessonResumeMemory";

// These tests pin down what the two lesson views do today, so the work of
// moving their shared parts into hooks can't change it without a test
// failing. Everything a view reaches outside itself is replaced below: the
// files it loads, the answer key search, the ink saved to the server,
// printing, and the heavier panels. PdfPageViewer needs a canvas that jsdom
// doesn't have, so a stub stands in for it and reports what the view handed it.

const h = vi.hoisted(() => ({
  showToast: vi.fn(),
  loadExercisePdf: vi.fn(),
  prefetchPdfs: vi.fn(),
  searchAnswerFile: vi.fn(),
  inkRead: vi.fn(),
  inkSave: vi.fn(),
  inkSaveOnExit: vi.fn(),
  printFile: vi.fn(),
  printBlob: vi.fn(),
  bulkPrint: vi.fn(),
  saveAnnotatedPdf: vi.fn(),
  downloadBlob: vi.fn(),
  buildZip: vi.fn(),
  routerPush: vi.fn(),
  markHomework: vi.fn(),
  noHomework: new Map(),
}));

vi.mock("@/contexts/ToastContext", () => ({ useToast: () => ({ showToast: h.showToast }) }));
vi.mock("@/contexts/ConfirmContext", () => ({ useConfirm: () => async () => true }));
vi.mock("@/contexts/LocationContext", () => ({ useLocation: () => ({ selectedLocation: "MSA" }) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { email: "tutor@example.com" } }) }));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  lessonInkAPI: { read: h.inkRead, save: h.inkSave, saveOnExit: h.inkSaveOnExit },
}));
vi.mock("@/lib/hooks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/hooks")>()),
  useStudentHomework: () => ({ byExercise: h.noHomework }),
  useHomeworkToCheck: () => ({ bySession: h.noHomework }),
}));
vi.mock("@/components/homework/useHomeworkMarked", () => ({ useHomeworkMarked: () => h.markHomework }));
vi.mock("@/lib/lesson-pdf-loader", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/lesson-pdf-loader")>()),
  loadExercisePdf: h.loadExercisePdf,
  prefetchPdfs: h.prefetchPdfs,
}));
vi.mock("@/lib/answer-file-utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/answer-file-utils")>()),
  searchAnswerFile: h.searchAnswerFile,
}));
vi.mock("@/lib/file-system", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/file-system")>()),
  printFileFromPathWithFallback: h.printFile,
  printPdfBlob: h.printBlob,
}));
vi.mock("@/lib/bulk-exercise-download", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/bulk-exercise-download")>()),
  bulkPrintAllStudents: h.bulkPrint,
}));
vi.mock("@/lib/pdf-annotation-save", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/pdf-annotation-save")>()),
  saveAnnotatedPdf: h.saveAnnotatedPdf,
}));
vi.mock("@/lib/geometry-utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/geometry-utils")>()),
  downloadBlob: h.downloadBlob,
}));
vi.mock("@/lib/annotated-zip", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/annotated-zip")>()),
  buildAnnotatedZip: h.buildZip,
}));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ push: h.routerPush, replace: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
}));

interface ViewerProps {
  exerciseLabel?: string;
  isLoading: boolean;
  error: string | null;
  stamp?: PrintStampInfo;
  annotations?: PageAnnotations;
  onPageStrokesChange?: (pageIndex: number, strokes: Stroke[]) => void;
  tools?: AnnotationTools;
  answerKeyAvailable?: boolean;
  answerKeySearching?: boolean;
  onRetry?: () => void;
  onDraftToggle?: () => void;
  ref?: Ref<PdfViewerHandle>;
}

// The worksheet viewer is the one that takes ink, and the answer key's doesn't.
// Each stub keeps a zoom that the view's keys can change through its ref.
vi.mock("./PdfPageViewer", async () => {
  const { useImperativeHandle, useState } = await import("react");
  return {
    PAGE_BAR_HEIGHT: 49,
    toolbarRow: "",
    tbBtn: "",
    tbBtnIdle: "",
    tbBtnOn: "",
    // The Draft's zoom buttons show nothing here, so their zoom level can't be mistaken for the worksheet's.
    ZoomControls: () => null,
    PdfPageViewer: (props: ViewerProps) => {
      const [zoom, setZoom] = useState(100);
      useImperativeHandle(props.ref, () => ({
        zoomIn: () => setZoom((z) => z + 25),
        zoomOut: () => setZoom((z) => z - 25),
      }));
      const onStrokes = props.onPageStrokesChange;
      const strokes = props.annotations?.[0] ?? [];
      const stroke: Stroke = { points: [[10, 10, 0.5], [20, 20, 0.5]], color: "#000000", size: 3 };
      return (
        <section data-testid={onStrokes ? "worksheet" : "answer-key"}>
          <p>{props.exerciseLabel}</p>
          {props.isLoading && <p>Loading</p>}
          {props.error && <p>{props.error}</p>}
          {props.stamp && <p>Stamped for {props.stamp.studentName}</p>}
          {onStrokes && <p>Strokes on the first page: {strokes.length}</p>}
          {onStrokes && <p>{props.tools?.drawingEnabled ? "Drawing" : "On the Hand"}</p>}
          {props.answerKeySearching && <p>Looking for the answer key</p>}
          {props.answerKeyAvailable && <p>Answer key found</p>}
          <p>Zoom {zoom}%</p>
          {onStrokes && <button onClick={() => onStrokes(0, [...strokes, stroke])}>Draw a stroke</button>}
          {props.onRetry && <button onClick={props.onRetry}>Try again</button>}
          {props.onDraftToggle && <button onClick={props.onDraftToggle}>Open the Draft</button>}
        </section>
      );
    },
  };
});
vi.mock("./WolframPanel", () => ({
  WolframPanel: ({ isOpen }: { isOpen: boolean }) => (isOpen ? <div data-testid="wolfram" /> : null),
}));
vi.mock("@/components/sessions/ExerciseModal", () => ({
  ExerciseModal: ({ session, exerciseType, readOnly, onClose }: {
    session: Session; exerciseType: string; readOnly?: boolean; onClose: () => void;
  }) => (
    <div data-testid="exercise-editor">
      {`${exerciseType} for ${session.student_name}${readOnly ? ", read only" : ""}`}
      <button onClick={onClose}>Close the editor</button>
    </div>
  ),
}));
vi.mock("@/components/sessions/BulkExerciseModal", () => ({ BulkExerciseModal: () => null }));
vi.mock("./SummerCoursewarePanel", () => ({
  SummerCoursewarePanel: ({ session, onPreview }: { session: Session; onPreview: (exercise: SessionExercise) => void }) => <button onClick={() => onPreview({ id: -1, session_id: session.id, exercise_type: "CW", created_by: "preview", pdf_name: "Algebra\\Quadratics 1.pdf" })}>Preview parallel courseware</button>,
  summerAssignButtonClass: "",
  SummerAssignIcon: () => null,
  ParallelChipsRow: () => null,
}));
vi.mock("./SummerCoursewareWidePanel", () => ({ SummerCoursewareWidePanel: () => null }));

import { LessonMode } from "./LessonMode";
import { LessonWideMode } from "./LessonWideMode";

// --- The lessons ---

const LINEAR = "Algebra\\Linear equations 3.pdf";
const QUADRATICS = "Algebra\\Quadratics 1.pdf";
const FACTORISING = "Algebra\\Factorising 2.pdf";
const LINEAR_ANSWERS = "Algebra\\ANS Linear equations 3.pdf";

function exercise(id: number, sessionId: number, type: "CW" | "HW", pdfName: string): SessionExercise {
  return {
    id, session_id: sessionId, exercise_type: type, pdf_name: pdfName,
    page_start: null, page_end: null, remarks: null,
  } as unknown as SessionExercise;
}

function lesson(id: number, name: string, schoolId: string, exercises: SessionExercise[]): Session {
  return {
    id, student_id: id + 800, student_name: name, school_student_id: schoolId,
    grade: "F2", lang_stream: "E", lesson_number: 12, location: "MSA",
    session_date: "2026-09-11", time_slot: "16:45 - 18:15", tutor_name: "Ms Lee",
    exercises, homework_completion: [], previous_session: undefined,
  } as unknown as Session;
}

const chan = lesson(100, "Chan Tai Man", "1234", [
  exercise(1001, 100, "CW", LINEAR),
  exercise(1002, 100, "CW", QUADRATICS),
  exercise(1003, 100, "HW", FACTORISING),
]);
const wong = lesson(101, "Wong Siu Ming", "1235", [
  exercise(2001, 101, "CW", LINEAR),
  exercise(2002, 101, "HW", FACTORISING),
]);
/** A lesson with classwork and no homework. */
const lee = lesson(102, "Lee Ka Yan", "1236", [exercise(3001, 102, "CW", LINEAR)]);
/** A lesson whose only exercise is a video link. */
const VIDEO = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
const ho = lesson(103, "Ho Wing Kei", "1237", [{ ...exercise(4001, 103, "CW", ""), url: VIDEO } as SessionExercise]);

function renderOneStudent({ session = chan, resumeScope, ...props }: { isReadOnly?: boolean; session?: Session; resumeScope?: string } = {}) {
  const onExit = vi.fn();
  const lesson = <LessonMode session={session} onExit={onExit} onSessionDataChange={() => {}} {...props} />;
  const view = render(resumeScope ? <LessonResumeProvider scope={resumeScope} ready>{lesson}</LessonResumeProvider> : lesson);
  return { ...view, onExit };
}

function renderSlot({ sessions = [chan, wong], slotSessionIds, resumeScope, ...props }: {
  resumeScope?: string;
  initialSessionId?: number;
  isReadOnly?: boolean;
  sessions?: Session[];
  /** Every lesson in the slot, whatever its status. It's the listed lessons unless a test says otherwise. */
  slotSessionIds?: number[];
} = {}) {
  const lesson = <LessonWideMode
      sessions={sessions}
      slotSessionIds={slotSessionIds ?? sessions.map((s) => s.id)}
      date="2026-09-11"
      slot="16:45 - 18:15"
      tutorId={7}
      onSessionDataChange={() => {}}
      {...props}
    />;
  return render(resumeScope ? <LessonResumeProvider scope={resumeScope} ready>{lesson}</LessonResumeProvider> : lesson);
}

// --- Helpers ---

const press = (key: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(window, { key, ...init });
const worksheet = () => screen.getByTestId("worksheet");
const opened = (name: string) => waitFor(() => expect(worksheet()).toHaveTextContent(name));
/** Drawing waits until the lesson's ink has loaded, which the header reports. */
const inkLoaded = () => screen.findByText("Ink saved");
const drawAStroke = () => fireEvent.click(within(worksheet()).getByRole("button", { name: "Draw a stroke" }));
const strokesShown = () => within(worksheet()).getByText(/Strokes on the first page/).textContent;

/** Every worksheet has an answer file named after it. */
const answersByName = async (pdfName: string) => ({ path: `ANS ${pdfName}`, source: "local" as const });

/** Makes one file's load wait until the test lets it finish, as a slow drive or Paperless would. */
function holdLoad(pdfName: string) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const loadAtOnce = h.loadExercisePdf.getMockImplementation()!;
  h.loadExercisePdf.mockImplementation(async (name: string, onProgress?: (message: string) => void) => {
    if (name === pdfName) await gate;
    return loadAtOnce(name, onProgress);
  });
  return release;
}

/** The server takes every page it's sent, as it does when all is well. */
const saveEverything = async (pages: LessonInkPageIn[]) => ({
  saved: pages.map((page) => ({
    session_id: page.session_id, target_key: page.target_key, page_index: page.page_index, version: 1,
  })),
  dropped: [],
});

beforeAll(() => {
  // Panels that animate away would otherwise linger for a moment after closing.
  MotionGlobalConfig.skipAnimations = true;
});

beforeEach(() => {
  h.loadExercisePdf.mockReset().mockImplementation(async () => ({ data: new ArrayBuffer(8) }));
  h.prefetchPdfs.mockReset().mockReturnValue(() => {});
  h.searchAnswerFile.mockReset().mockResolvedValue(null);
  h.inkRead.mockReset().mockResolvedValue({ pages: [] });
  h.inkSave.mockReset().mockImplementation(saveEverything);
  h.inkSaveOnExit.mockReset();
  h.printFile.mockReset().mockResolvedValue(null);
  h.bulkPrint.mockReset().mockResolvedValue(null);
  h.saveAnnotatedPdf.mockReset().mockResolvedValue(new Blob());
  h.downloadBlob.mockReset();
  h.buildZip.mockReset().mockResolvedValue({ zip: new Blob(["zip"]), saved: 1, failed: 0 });
  h.routerPush.mockReset();
  h.showToast.mockReset();
  sessionStorage.clear();
  localStorage.clear();
  // A desktop screen, unless a test says it's a phone.
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1024 });
  // jsdom would really close its window, which ends the test run.
  vi.spyOn(window, "close").mockImplementation(() => {});
});

afterEach(() => {

  vi.restoreAllMocks();
});

// --- What both views already do the same way ---

describe.each([
  {
    view: "the one-student view",
    mount: (lessons?: Session[]) => void renderOneStudent(lessons ? { session: lessons[0] } : {}),
    printMenu: "Print exercises",
    everyone: ["Chan Tai Man"],
  },
  {
    view: "the multi-student view",
    mount: (lessons?: Session[]) => renderSlot(lessons ? { sessions: lessons } : {}),
    printMenu: "Print all exercises",
    everyone: ["Chan Tai Man", "Wong Siu Ming"],
  },
])("In $view", ({ mount, printMenu, everyone }) => {
  it("opens the first worksheet and loads its file", async () => {
    mount();
    await opened("Linear equations 3");
    expect(h.loadExercisePdf).toHaveBeenCalledWith(LINEAR, expect.any(Function));
    await waitFor(() => expect(worksheet()).not.toHaveTextContent("Loading"));
  });

  it("stops showing Loading when it goes back to a file it has while another is still loading", async () => {
    holdLoad(QUADRATICS);
    mount();
    await opened("Linear equations 3");
    await waitFor(() => expect(worksheet()).not.toHaveTextContent("Loading"));
    press("j");
    await opened("Quadratics 1");
    expect(worksheet()).toHaveTextContent("Loading");

    press("k");
    await opened("Linear equations 3");
    expect(worksheet()).not.toHaveTextContent("Loading");
  });

  it("loads the file again when Try again is pressed after it failed", async () => {
    h.loadExercisePdf.mockResolvedValueOnce({ error: "fetch_failed" });
    mount();
    await waitFor(() => expect(worksheet()).toHaveTextContent("Failed to download PDF"));
    fireEvent.click(within(worksheet()).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(worksheet()).not.toHaveTextContent("Failed to download PDF"));
    expect(h.loadExercisePdf.mock.calls.filter(([name]) => name === LINEAR)).toHaveLength(2);
  });

  it("undoes the last stroke with z and brings it back with Shift+Z", async () => {
    mount();
    await inkLoaded();
    drawAStroke();
    drawAStroke();
    expect(strokesShown()).toBe("Strokes on the first page: 2");
    press("z");
    expect(strokesShown()).toBe("Strokes on the first page: 1");
    press("Z", { shiftKey: true });
    expect(strokesShown()).toBe("Strokes on the first page: 2");
  });

  it("leaves keys held with Ctrl, Cmd or Alt to the browser, apart from undo", async () => {
    mount();
    await opened("Linear equations 3");
    await inkLoaded();
    press("j", { metaKey: true });
    press("f", { ctrlKey: true });
    press("w", { altKey: true });
    expect(worksheet()).toHaveTextContent("Linear equations 3");
    expect(screen.getByRole("button", { name: "Focus mode" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByTestId("wolfram")).toBeNull();

    drawAStroke();
    press("z", { ctrlKey: true });
    expect(strokesShown()).toBe("Strokes on the first page: 0");
  });

  it("prints the open worksheet at p, stamped with its student's name", async () => {
    mount();
    await opened("Linear equations 3");
    press("p");
    await waitFor(() => expect(h.printFile).toHaveBeenCalledWith(
      LINEAR, null, null, undefined, expect.objectContaining({ studentName: "Chan Tai Man" }), undefined,
    ));
  });

  it("prints everyone's classwork from the print menu, and closes the menu", async () => {
    mount();
    await opened("Linear equations 3");
    fireEvent.click(screen.getByRole("button", { name: printMenu }));
    fireEvent.click(screen.getByText("Print all CW"));
    await waitFor(() => expect(h.bulkPrint).toHaveBeenCalledTimes(1));
    const groups = h.bulkPrint.mock.calls[0][0] as { studentName: string }[];
    expect(groups.map((group) => group.studentName)).toEqual(everyone);
    await waitFor(() => expect(screen.queryByText("Print all CW")).toBeNull());
  });

  it("says so when there's no homework to print, and prints nothing", async () => {
    mount([lee]);
    await opened("Linear equations 3");
    fireEvent.click(screen.getByRole("button", { name: printMenu }));
    fireEvent.click(screen.getByText("Print all HW"));
    await waitFor(() => expect(h.showToast).toHaveBeenCalledWith("No HW exercises found", "info"));
    expect(h.bulkPrint).not.toHaveBeenCalled();
  });

  it("opens the answer key with a once one has been found, and closes it with a", async () => {
    h.searchAnswerFile.mockResolvedValue({ path: LINEAR_ANSWERS, source: "local" });
    mount();
    await within(await screen.findByTestId("worksheet")).findByText("Answer key found");

    press("a");
    const answers = await screen.findByTestId("answer-key");
    expect(answers).toHaveTextContent("ANS: Linear equations 3");
    expect(h.loadExercisePdf).toHaveBeenCalledWith(LINEAR_ANSWERS);

    press("a");
    expect(screen.queryByTestId("answer-key")).toBeNull();
  });

  it("says the answer key failed to load when its load throws, and stops showing Loading", async () => {
    h.searchAnswerFile.mockResolvedValue({ path: LINEAR_ANSWERS, source: "local" });
    const loadAtOnce = h.loadExercisePdf.getMockImplementation()!;
    h.loadExercisePdf.mockImplementation(async (name: string, onProgress?: (message: string) => void) => {
      if (name === LINEAR_ANSWERS) throw new Error("The network went away");
      return loadAtOnce(name, onProgress);
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    mount();
    await within(await screen.findByTestId("worksheet")).findByText("Answer key found");

    press("a");
    const answers = await screen.findByTestId("answer-key");
    await waitFor(() => expect(answers).toHaveTextContent("Failed to load answer key"));
    expect(answers).not.toHaveTextContent("Loading");
  });

  it("stops showing Loading on an answer key it already has while another is still loading", async () => {
    h.searchAnswerFile.mockImplementation(answersByName);
    holdLoad(`ANS ${LINEAR}`);
    mount();
    await opened("Linear equations 3");

    // Quadratics' answer key is opened and loaded first, so it's in memory.
    press("j");
    await opened("Quadratics 1");
    await within(worksheet()).findByText("Answer key found");
    press("a");
    await waitFor(() => expect(screen.getByTestId("answer-key")).toHaveTextContent("ANS: Quadratics 1"));
    await waitFor(() => expect(screen.getByTestId("answer-key")).not.toHaveTextContent("Loading"));

    // Linear equations' answer key is opened, and its load hangs.
    press("k");
    await opened("Linear equations 3");
    await within(worksheet()).findByText("Answer key found");
    press("a");
    await waitFor(() => expect(screen.getByTestId("answer-key")).toHaveTextContent("Loading"));

    // Back to Quadratics, whose answer key was left open and is already here.
    press("j");
    await opened("Quadratics 1");
    await waitFor(() => expect(screen.getByTestId("answer-key")).toHaveTextContent("ANS: Quadratics 1"));
    expect(screen.getByTestId("answer-key")).not.toHaveTextContent("Loading");
  });

  it("doesn't open the last worksheet's answer key while the new one's is still being looked for", async () => {
    let finishSearch!: () => void;
    const searchGate = new Promise<void>((resolve) => { finishSearch = resolve; });
    h.searchAnswerFile.mockImplementation(async (name: string) => {
      if (name !== QUADRATICS) return answersByName(name);
      await searchGate;
      return null;
    });
    mount();
    await within(await screen.findByTestId("worksheet")).findByText("Answer key found");

    press("j");
    await opened("Quadratics 1");
    press("a");
    expect(screen.queryByTestId("answer-key")).toBeNull();
    expect(h.loadExercisePdf).not.toHaveBeenCalledWith(`ANS ${LINEAR}`);
    finishSearch();
  });

  it("does nothing with a while no answer key has been found", async () => {
    mount();
    await opened("Linear equations 3");
    await waitFor(() => expect(worksheet()).not.toHaveTextContent("Looking for the answer key"));
    press("a");
    expect(screen.queryByTestId("answer-key")).toBeNull();
  });

  it("toggles the pen with d and the eraser with e, going back to the Hand each time", async () => {
    mount();
    await inkLoaded();
    expect(worksheet()).toHaveTextContent("On the Hand");
    press("d");
    expect(worksheet()).toHaveTextContent("Drawing");
    press("d");
    expect(worksheet()).toHaveTextContent("On the Hand");
    press("e");
    expect(worksheet()).toHaveTextContent("Drawing");
    press("e");
    expect(worksheet()).toHaveTextContent("On the Hand");
  });

  it("starts each drag of the sidebar's edge from the width the last one left", async () => {
    mount();
    await opened("Linear equations 3");
    const handle = document.querySelector(".cursor-col-resize") as HTMLElement;
    const sidebar = handle.previousElementSibling as HTMLElement;
    expect(sidebar.style.width).toBe("320px");

    const dragBy = async (distance: number, expected: number) => {
      fireEvent.mouseDown(handle, { clientX: 400 });
      fireEvent.mouseMove(document, { clientX: 400 + distance });
      await waitFor(() => expect(sidebar.style.width).toBe(`${expected}px`));
      fireEvent.mouseUp(document);
    };
    await dragBy(50, 370);
    await dragBy(50, 420);
    expect(localStorage.getItem("lesson-sidebar-width")).toBe("420");
  });

  it("ignores f on a phone, where nothing on screen could leave focus mode", async () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 500 });
    mount();
    await opened("Linear equations 3");
    press("f");
    expect(screen.getByRole("button", { name: "Focus mode" })).toHaveAttribute("aria-pressed", "false");
  });

  it("brings the sidebar back from the left edge in focus mode, and closes it at a tap off it", async () => {
    mount();
    await opened("Linear equations 3");
    press("f");
    const tapOffLayer = () => document.querySelector(".bg-black\\/10");
    expect(tapOffLayer()).toBeNull();

    fireEvent.mouseMove(document, { clientX: 10, clientY: 300 });
    await waitFor(() => expect(tapOffLayer()).not.toBeNull());
    fireEvent.pointerDown(tapOffLayer()!);
    await waitFor(() => expect(tapOffLayer()).toBeNull());
  });

  it("brings the header back from the top edge in focus mode", async () => {
    mount();
    await opened("Linear equations 3");
    press("f");
    expect(screen.queryByTitle("Exit focus mode (Esc)")).toBeNull();
    fireEvent.mouseMove(document, { clientX: 600, clientY: 2 });
    expect(await screen.findByTitle("Exit focus mode (Esc)")).toBeInTheDocument();
  });

  it("opens the Draft beside the worksheet, and closes it again", async () => {
    mount();
    await opened("Linear equations 3");
    await inkLoaded();
    fireEvent.click(within(worksheet()).getByRole("button", { name: "Open the Draft" }));
    expect(await screen.findByRole("region", { name: "Draft" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close the draft" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Draft" })).toBeNull());
  });

  it("puts the worksheet and the answer key on tabs on a phone", async () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 500 });
    h.searchAnswerFile.mockResolvedValue({ path: LINEAR_ANSWERS, source: "local" });
    mount();
    await within(await screen.findByTestId("worksheet")).findByText("Answer key found");
    press("a");
    fireEvent.click(await screen.findByRole("button", { name: "Answer Key" }));
    expect(await screen.findByTestId("answer-key")).toBeInTheDocument();
    expect(screen.queryByTestId("worksheet")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Exercise" }));
    expect(await screen.findByTestId("worksheet")).toBeInTheDocument();
    expect(screen.queryByTestId("answer-key")).toBeNull();
  });

  it("shows a link exercise in a frame, without loading a file for it", async () => {
    mount([ho]);
    await waitFor(() => expect(document.querySelector("iframe")).toHaveAttribute(
      "src", "https://www.youtube.com/embed/dQw4w9WgXcQ",
    ));
    expect(screen.queryByTestId("worksheet")).toBeNull();
    expect(h.loadExercisePdf).not.toHaveBeenCalled();
  });

  it("lists the keys in its help panel, including the ones the two views used to differ on", async () => {
    mount();
    await opened("Linear equations 3");
    press("?");
    expect(screen.getByText("Keyboard Shortcuts")).toBeInTheDocument();
    expect(screen.getByText("Save annotated PDF")).toBeInTheDocument();
    expect(screen.getByText("Edit CW / HW")).toBeInTheDocument();
  });

  it("claims a key from the browser only when it does something", async () => {
    mount();
    await opened("Linear equations 3");
    await inkLoaded();
    // fireEvent returns false when the view called preventDefault.
    expect(press("s")).toBe(true);
    expect(press("a")).toBe(true);
    expect(press("d")).toBe(false);
    expect(press("Escape")).toBe(false);
    expect(worksheet()).toHaveTextContent("On the Hand");
  });

  it("zooms the worksheet with + and -, and leaves the answer key beside it at its own zoom", async () => {
    h.searchAnswerFile.mockResolvedValue({ path: LINEAR_ANSWERS, source: "local" });
    mount();
    await within(await screen.findByTestId("worksheet")).findByText("Answer key found");
    press("a");
    const answerKey = await screen.findByTestId("answer-key");
    expect(press("+")).toBe(false);
    press("=");
    press("-");
    expect(worksheet()).toHaveTextContent("Zoom 125%");
    expect(answerKey).toHaveTextContent("Zoom 100%");
  });

  it("ignores its keys while an exercise editor is open", async () => {
    mount();
    await opened("Linear equations 3");
    await waitFor(() => expect(worksheet()).not.toHaveTextContent("Loading"));
    // The sidebar's edit button for the first student's classwork.
    fireEvent.click(screen.getAllByTitle(/^Edit (CW|Classwork)$/)[0]);
    expect(screen.getByTestId("exercise-editor")).toBeInTheDocument();
    press("j");
    press("w");
    press("+");
    expect(worksheet()).toHaveTextContent("Linear equations 3");
    expect(worksheet()).toHaveTextContent("Zoom 100%");
    expect(screen.queryByTestId("wolfram")).toBeNull();
  });
});

// --- The one-student view ---

describe("The one-student view", () => {
  it("keeps a deliberate parallel preview on screen without saving it as an assignment to resume", async () => {
    const session = { ...chan, lesson_number: 1 };
    const view = renderOneStudent({ session, resumeScope: "viewer" });
    await opened("Linear equations 3");
    fireEvent.click(screen.getByRole("button", { name: "Preview parallel courseware" }));
    await opened("Quadratics 1");
    expect(worksheet()).not.toHaveTextContent("Stamped for");
    view.unmount();
    renderOneStudent({ session, resumeScope: "viewer" });
    await opened("Linear equations 3");
  });

  it("resumes previous work in the same tab independently of the wide lesson", async () => {
    const previous = { ...lee, exercises: [exercise(3001, lee.id, "CW", FACTORISING)] };
    const session = { ...chan, previous_session: previous };
    const first = renderOneStudent({ session, resumeScope: "viewer" });
    await opened("Linear equations 3");
    fireEvent.click(screen.getByRole("button", { name: /Previous Session/ }));
    fireEvent.click(first.container.querySelector('[data-native-lesson-exercise="3001"]')!);
    await opened("Factorising 2");
    first.unmount();
    const wide = renderSlot({ resumeScope: "viewer" });
    await opened("Linear equations 3");
    fireEvent.click(wide.container.querySelector('[data-native-lesson-exercise="2002"]')!);
    await opened("Factorising 2");
    wide.unmount();
    const reopened = renderOneStudent({ session, resumeScope: "viewer" });
    await opened("Factorising 2");
    expect(worksheet()).toHaveTextContent("Stamped for Chan Tai Man");
    reopened.unmount();
    const other = renderOneStudent({ session, resumeScope: "another viewer" });
    await opened("Linear equations 3");
    other.unmount();
  });

  it("falls back to current work when a saved previous exercise is removed", async () => {
    const session = { ...chan, previous_session: lee };
    const first = renderOneStudent({ session, resumeScope: "viewer" });
    await opened("Linear equations 3");
    fireEvent.click(screen.getByRole("button", { name: /Previous Session/ }));
    fireEvent.click(first.container.querySelector('[data-native-lesson-exercise="3001"]')!);
    await waitFor(() => expect(first.container.querySelector('[data-native-lesson-exercise="3001"]')).toHaveAttribute("aria-current", "true"));
    first.unmount();
    const reopened = renderOneStudent({ session: { ...session, previous_session: undefined }, resumeScope: "viewer" });
    await opened("Linear equations 3");
    reopened.unmount();
  });

  it.each(["Exercise list", "Lesson tools"])("dismisses the phone %s sheet on host Back before leaving", async (control) => {
    const prior = window.location.href;
    const parent = { postMessage: vi.fn() } as unknown as Window;
    vi.spyOn(window, "parent", "get").mockReturnValue(parent);
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
    window.history.replaceState(null, "", "/sessions/100?lesson=true&lesson_frame=single-phone");
    const back = () => fireEvent(window, new MessageEvent("message", { source: parent, origin: window.location.origin, data: { type: "csm-wide-exit-request", token: "single-phone" } }));
    try {
      await act(async () => { renderOneStudent(); });
      await inkLoaded();
      const before = worksheet();
      fireEvent.click(screen.getByRole("button", { name: control }));
      expect(await screen.findByRole("dialog", { name: control === "Exercise list" ? "Exercises" : "Lesson tools" })).toBeInTheDocument();
      expect(document.querySelector<HTMLElement>("[data-native-single-lesson]")!.inert).toBe(true);
      back();
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(worksheet()).toBe(before);
      expect(document.querySelector<HTMLElement>("[data-native-single-lesson]")!.inert).not.toBe(true);
      expect(parent.postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: "csm-wide-closed" }), expect.anything());
      back();
      await waitFor(() => expect(parent.postMessage).toHaveBeenCalledWith({ type: "csm-wide-closed", token: "single-phone" }, window.location.origin));
    } finally { window.history.replaceState(null, "", prior); }
  });

  it("keeps the single lesson open for unsaved ink and cancels host navigation on Stay", async () => {
    const prior = window.location.href;
    const parent = { postMessage: vi.fn() } as unknown as Window;
    vi.spyOn(window, "parent", "get").mockReturnValue(parent);
    window.history.replaceState(null, "", "/sessions/100?lesson=true&lesson_frame=single-ink");
    h.inkSave.mockRejectedValue(new Error("offline"));
    const navigate = () => fireEvent(window, new MessageEvent("message", { source: parent, origin: window.location.origin, data: { type: "csm-wide-navigate-request", token: "single-ink" } }));
    try {
      const { onExit } = renderOneStudent();
      await inkLoaded();
      drawAStroke();
      navigate();
      expect(await screen.findByText("Some ink isn't saved yet")).toBeInTheDocument();
      expect(onExit).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Stay" }));
      expect(parent.postMessage).toHaveBeenCalledWith({ type: "csm-wide-navigation-cancelled", token: "single-ink" }, window.location.origin);
      navigate();
      fireEvent.click(await screen.findByRole("button", { name: "Exit anyway" }));
      await waitFor(() => expect(parent.postMessage).toHaveBeenCalledWith({ type: "csm-wide-closed", token: "single-ink" }, window.location.origin));
      expect(onExit).not.toHaveBeenCalled();
    } finally { window.history.replaceState(null, "", prior); }
  });

  it("moves through the lesson's exercises with j and k, and stops at each end", async () => {
    renderOneStudent();
    await opened("Linear equations 3");
    press("k");
    expect(worksheet()).toHaveTextContent("Linear equations 3");
    press("j");
    await opened("Quadratics 1");
    press("ArrowDown");
    await opened("Factorising 2");
    press("j");
    expect(worksheet()).toHaveTextContent("Factorising 2");
    press("ArrowUp");
    await opened("Quadratics 1");
  });

  it("opens the classwork editor with c and the homework editor with h", async () => {
    renderOneStudent();
    await opened("Linear equations 3");
    press("c");
    expect(screen.getByTestId("exercise-editor")).toHaveTextContent("CW for Chan Tai Man");
    fireEvent.click(screen.getByRole("button", { name: "Close the editor" }));
    press("h");
    expect(screen.getByTestId("exercise-editor")).toHaveTextContent("HW for Chan Tai Man");
  });

  it("opens the editor read only for a read-only user", async () => {
    renderOneStudent({ isReadOnly: true });
    await opened("Linear equations 3");
    press("c");
    expect(screen.getByTestId("exercise-editor")).toHaveTextContent("CW for Chan Tai Man, read only");
  });

  it("saves the open worksheet as a PDF with s once it has ink", async () => {
    renderOneStudent();
    await inkLoaded();
    await waitFor(() => expect(worksheet()).not.toHaveTextContent("Loading"));
    press("s");
    expect(h.saveAnnotatedPdf).not.toHaveBeenCalled();

    drawAStroke();
    press("s");
    await waitFor(() => expect(h.downloadBlob).toHaveBeenCalledTimes(1));
    expect(h.downloadBlob.mock.calls[0][1]).toBe("annotated-Linear equations 3.pdf");
  });

  it("uses Escape to close Wolfram, the print menu and the help, then the pen, then focus mode, then to leave", async () => {
    const { onExit } = renderOneStudent();
    await inkLoaded();

    press("w");
    expect(screen.getByTestId("wolfram")).toBeInTheDocument();
    press("Escape");
    expect(screen.queryByTestId("wolfram")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Print exercises" }));
    expect(screen.getByText("Print all CW")).toBeInTheDocument();
    press("Escape");
    await waitFor(() => expect(screen.queryByText("Print all CW")).toBeNull());

    press("?");
    expect(screen.getByText("Keyboard Shortcuts")).toBeInTheDocument();
    press("Escape");
    await waitFor(() => expect(screen.queryByText("Keyboard Shortcuts")).toBeNull());

    press("d");
    expect(worksheet()).toHaveTextContent("Drawing");
    press("Escape");
    expect(worksheet()).toHaveTextContent("On the Hand");

    press("f");
    expect(screen.queryByRole("button", { name: "Exit lesson mode" })).toBeNull();
    press("Escape");
    expect(screen.getByRole("button", { name: "Exit lesson mode" })).toBeInTheDocument();

    expect(onExit).not.toHaveBeenCalled();
    press("Escape");
    await waitFor(() => expect(onExit).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("Some ink isn't saved yet")).toBeNull();
  });

  it("sends waiting ink before leaving, and leaves without asking once it's saved", async () => {
    const { onExit } = renderOneStudent();
    await inkLoaded();
    drawAStroke();
    fireEvent.click(screen.getByRole("button", { name: "Exit lesson mode" }));

    await waitFor(() => expect(onExit).toHaveBeenCalledTimes(1));
    expect(h.inkSave).toHaveBeenCalledTimes(1);
    expect(h.inkSave.mock.calls[0][0]).toEqual([
      expect.objectContaining({ session_id: 100, target_key: "ex:1001", page_index: 0 }),
    ]);
    expect(screen.queryByText("Some ink isn't saved yet")).toBeNull();
  });

  it("asks before leaving while some ink can't reach the server", async () => {
    h.inkSave.mockRejectedValue(new Error("offline"));
    const { onExit } = renderOneStudent();
    await inkLoaded();
    drawAStroke();
    press("Escape");

    expect(await screen.findByText("Some ink isn't saved yet")).toBeInTheDocument();
    expect(onExit).not.toHaveBeenCalled();
  });

  it("leaves at Exit anyway, and closes the dialog", async () => {
    h.inkSave.mockRejectedValue(new Error("offline"));
    const { onExit } = renderOneStudent();
    await inkLoaded();
    drawAStroke();
    press("Escape");
    fireEvent.click(await screen.findByRole("button", { name: "Exit anyway" }));

    expect(onExit).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByText("Some ink isn't saved yet")).toBeNull());
  });

  it("downloads all the ink and leaves at Download all and exit", async () => {
    h.inkSave.mockRejectedValue(new Error("offline"));
    const { onExit } = renderOneStudent();
    await inkLoaded();
    drawAStroke();
    press("Escape");
    fireEvent.click(await screen.findByRole("button", { name: "Download all and exit" }));

    await waitFor(() => expect(onExit).toHaveBeenCalledTimes(1));
    expect(h.downloadBlob.mock.calls[0][1]).toMatch(/^Annotations_MSA-1234_Chan-Tai-Man_.*\.zip$/);
  });
});

// --- The multi-student view ---

describe("The multi-student view", () => {
  it("reopens each student's last exercise even when both students have the file on screen", async () => {
    const { container } = renderSlot();
    await opened("Linear equations 3");
    fireEvent.click(container.querySelector('[data-native-lesson-exercise="1002"]')!);
    await opened("Quadratics 1");
    fireEvent.click(screen.getByRole("button", { name: "Next student" }));
    await opened("Stamped for Wong Siu Ming");
    await opened("Linear equations 3");
    fireEvent.click(screen.getByRole("button", { name: "Previous student" }));
    await opened("Stamped for Chan Tai Man");
    await opened("Quadratics 1");
  });

  it("steps through files in focus mode and keeps the selected copy's stamp", async () => {
    renderSlot();
    await opened("Linear equations 3");
    fireEvent.click(screen.getByRole("button", { name: "Files" }));
    await act(async () => { press("f"); });
    expect(screen.getByText("File 1 of 3")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox", { name: "Student copy" }), { target: { value: "2001" } });
    await opened("Stamped for Wong Siu Ming");
    fireEvent.click(screen.getByRole("button", { name: "Previous file" }));
    await opened("Factorising 2");
    await opened("Stamped for Wong Siu Ming");
    fireEvent.click(screen.getByRole("button", { name: "Previous file" }));
    await opened("Quadratics 1");
    await opened("Stamped for Chan Tai Man");
    fireEvent.click(screen.getByRole("button", { name: "Next file" }));
    await opened("Factorising 2");
    await opened("Stamped for Chan Tai Man");
  });

  it("keeps an embedded lesson open for unsaved ink and tells its host to close only after the tutor accepts", async () => {
    const prior = window.location.href;
    const parent = { postMessage: vi.fn() } as unknown as Window;
    vi.spyOn(window, "parent", "get").mockReturnValue(parent);
    window.history.replaceState(null, "", "/sessions/lesson?ui-preview=motion&lesson_frame=test-frame");
    h.inkSave.mockRejectedValue(new Error("offline"));
    try {
      await act(async () => { renderSlot(); });
      await inkLoaded();
      drawAStroke();
      fireEvent(window, new MessageEvent("message", { source: parent, origin: window.location.origin, data: { type: "csm-wide-exit-request", token: "test-frame" } }));
      expect(await screen.findByText("Some ink isn't saved yet")).toBeInTheDocument();
      expect(parent.postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: "csm-wide-closed" }), expect.anything());
      fireEvent.click(screen.getByRole("button", { name: "Exit anyway" }));
      await waitFor(() => expect(parent.postMessage).toHaveBeenCalledWith({ type: "csm-wide-closed", token: "test-frame" }, window.location.origin));
      expect(window.close).not.toHaveBeenCalled();
      expect(h.routerPush).not.toHaveBeenCalled();
    } finally { window.history.replaceState(null, "", prior); }
  });

  it("uses Back to close a phone materials sheet before asking to leave the lesson", async () => {
    const prior = window.location.href;
    const width = Object.getOwnPropertyDescriptor(window, "innerWidth")!;
    const parent = { postMessage: vi.fn() } as unknown as Window;
    vi.spyOn(window, "parent", "get").mockReturnValue(parent);
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
    window.history.replaceState(null, "", "/sessions/lesson?ui-preview=motion&lesson_frame=phone-frame");
    const back = () => fireEvent(window, new MessageEvent("message", { source: parent, origin: window.location.origin, data: { type: "csm-wide-exit-request", token: "phone-frame" } }));
    try {
      await act(async () => { renderSlot(); });
      await inkLoaded();
      const worksheet = screen.getByTestId("worksheet");
      fireEvent.click(screen.getByRole("button", { name: "Exercise list" }));
      expect(await screen.findByRole("dialog", { name: "Exercises" })).toBeInTheDocument();
      expect(document.querySelector<HTMLElement>("[data-native-wide-lesson]")!.inert).toBe(true);
      back();
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Exercises" })).toBeNull());
      expect(screen.getByTestId("worksheet")).toBe(worksheet);
      expect(document.querySelector<HTMLElement>("[data-native-wide-lesson]")!.inert).not.toBe(true);
      expect(parent.postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: "csm-wide-closed" }), expect.anything());
      back();
      await waitFor(() => expect(parent.postMessage).toHaveBeenCalledWith({ type: "csm-wide-closed", token: "phone-frame" }, window.location.origin));
    } finally { Object.defineProperty(window, "innerWidth", width); window.history.replaceState(null, "", prior); }
  });

  it("opens the Dashboard student's worksheet in Motion and retains it and its ink through focus mode", async () => {
    sessionStorage.setItem("csm.native-preview.v1", "motion");
    await act(async () => { renderSlot({ initialSessionId: wong.id }); });
    await opened("Stamped for Wong Siu Ming");
    await inkLoaded();
    const before = worksheet();
    drawAStroke();
    await act(async () => { press("f"); });
    expect(worksheet()).toBe(before);
    expect(strokesShown()).toBe("Strokes on the first page: 1");
    await act(async () => { press("f"); });
    expect(worksheet()).toBe(before);
    expect(worksheet()).toHaveTextContent("Stamped for Wong Siu Ming");
    expect(strokesShown()).toBe("Strokes on the first page: 1");
  });

  it("honours an explicit student without requiring a preview choice", async () => {
    renderSlot({ initialSessionId: wong.id });
    await opened("Stamped for Wong Siu Ming");
  });

  it("opens the first student's first worksheet, stamped with their name", async () => {
    renderSlot();
    await opened("Linear equations 3");
    expect(worksheet()).toHaveTextContent("Stamped for Chan Tai Man");
  });

  it("keeps the slot's Draft with the lowest id of every lesson in the slot, and fetches its ink even when that lesson isn't listed", async () => {
    // Lesson 99 is in the slot but not listed, as a student marked absent part way through the lesson isn't.
    renderSlot({ slotSessionIds: [99, chan.id, wong.id] });
    await opened("Linear equations 3");
    await waitFor(() => expect(h.inkRead).toHaveBeenCalledWith(expect.arrayContaining([99, chan.id, wong.id])));
  });

  it("moves through every student's worksheets in turn with j and k, and stops at each end", async () => {
    renderSlot();
    await opened("Linear equations 3");
    press("k");
    expect(worksheet()).toHaveTextContent("Stamped for Chan Tai Man");
    press("j");
    await opened("Quadratics 1");
    press("j");
    await opened("Factorising 2");
    press("ArrowDown");
    await opened("Stamped for Wong Siu Ming");
    expect(worksheet()).toHaveTextContent("Linear equations 3");
    press("j");
    await opened("Factorising 2");
    press("j");
    expect(worksheet()).toHaveTextContent("Stamped for Wong Siu Ming");
    expect(worksheet()).toHaveTextContent("Factorising 2");
    press("ArrowUp");
    await opened("Linear equations 3");
  });

  it("steps through the students on the same worksheet with Tab, going round", async () => {
    renderSlot();
    await opened("Stamped for Chan Tai Man");
    press("Tab");
    await opened("Stamped for Wong Siu Ming");
    expect(worksheet()).toHaveTextContent("Linear equations 3");
    press("Tab");
    await opened("Stamped for Chan Tai Man");
    press("Tab", { shiftKey: true });
    await opened("Stamped for Wong Siu Ming");
  });

  it("saves the open worksheet as a PDF with s once it has ink", async () => {
    renderSlot();
    await inkLoaded();
    await waitFor(() => expect(worksheet()).not.toHaveTextContent("Loading"));
    press("s");
    expect(h.saveAnnotatedPdf).not.toHaveBeenCalled();

    drawAStroke();
    press("s");
    await waitFor(() => expect(h.downloadBlob).toHaveBeenCalledTimes(1));
    expect(h.downloadBlob.mock.calls[0][1]).toBe("annotated-Chan Tai Man-Linear equations 3.pdf");
  });

  it("uses Escape to close Wolfram and the help, then the pen, then focus mode, and never closes the tab", async () => {
    renderSlot();
    await inkLoaded();

    press("w");
    expect(screen.getByTestId("wolfram")).toBeInTheDocument();
    press("Escape");
    expect(screen.queryByTestId("wolfram")).toBeNull();

    press("?");
    expect(screen.getByText("Keyboard Shortcuts")).toBeInTheDocument();
    press("Escape");
    await waitFor(() => expect(screen.queryByText("Keyboard Shortcuts")).toBeNull());

    press("d");
    press("Escape");
    expect(worksheet()).toHaveTextContent("On the Hand");

    press("f");
    expect(screen.queryByRole("button", { name: "Close lesson tab" })).toBeNull();
    press("Escape");
    expect(screen.getByRole("button", { name: "Close lesson tab" })).toBeInTheDocument();

    press("Escape");
    // Leaving waits on the ink being sent, so give it the moment it would take.
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(window.close).not.toHaveBeenCalled();
    expect(screen.queryByText("Some ink isn't saved yet")).toBeNull();
  });

  it("sends waiting ink before closing the tab, and closes it without asking once it's saved", async () => {
    renderSlot();
    await inkLoaded();
    drawAStroke();
    fireEvent.click(screen.getByRole("button", { name: "Close lesson tab" }));

    await waitFor(() => expect(window.close).toHaveBeenCalledTimes(1));
    expect(h.inkSave.mock.calls[0][0]).toEqual([
      expect.objectContaining({ session_id: 100, target_key: "ex:1001", page_index: 0 }),
    ]);
  });

  it("asks before closing the tab while some ink can't reach the server", async () => {
    h.inkSave.mockRejectedValue(new Error("offline"));
    renderSlot();
    await inkLoaded();
    drawAStroke();
    fireEvent.click(screen.getByRole("button", { name: "Close lesson tab" }));

    expect(await screen.findByText("Some ink isn't saved yet")).toBeInTheDocument();
    expect(window.close).not.toHaveBeenCalled();
  });

  // A browser only lets a page close a tab that a page opened. This view's
  // tab normally is, but one from a bookmark or a restored session isn't.
  it("opens the classwork editor with c and the homework editor with h, for the student on screen", async () => {
    renderSlot();
    await opened("Stamped for Chan Tai Man");
    press("c");
    expect(screen.getByTestId("exercise-editor")).toHaveTextContent("CW for Chan Tai Man");
    fireEvent.click(screen.getByRole("button", { name: "Close the editor" }));
    press("Tab");
    await opened("Stamped for Wong Siu Ming");
    press("h");
    expect(screen.getByTestId("exercise-editor")).toHaveTextContent("HW for Wong Siu Ming");
  });

  it("opens the editor read only for a read-only user", async () => {
    renderSlot({ isReadOnly: true });
    await opened("Linear equations 3");
    press("c");
    expect(screen.getByTestId("exercise-editor")).toHaveTextContent("CW for Chan Tai Man, read only");
  });

  it("closes the print menu with Escape", async () => {
    renderSlot();
    await opened("Linear equations 3");
    fireEvent.click(screen.getByRole("button", { name: "Print all exercises" }));
    expect(screen.getByText("Print all CW")).toBeInTheDocument();
    press("Escape");
    await waitFor(() => expect(screen.queryByText("Print all CW")).toBeNull());
  });

  it("prints one student's classwork from that student's own print button", async () => {
    renderSlot();
    await opened("Linear equations 3");
    fireEvent.click(screen.getByTitle("Print all CW (2)"));
    await waitFor(() => expect(h.bulkPrint).toHaveBeenCalledTimes(1));
    const groups = h.bulkPrint.mock.calls[0][0] as { studentName: string }[];
    expect(groups.map((group) => group.studentName)).toEqual(["Chan Tai Man"]);
  });

  it("goes to the sessions page when the browser won't close the tab", async () => {
    renderSlot();
    await inkLoaded();
    fireEvent.click(screen.getByRole("button", { name: "Close lesson tab" }));

    await waitFor(() => expect(window.close).toHaveBeenCalledTimes(1));
    expect(h.routerPush).toHaveBeenCalledWith("/sessions");
  });

  it("goes nowhere else when the browser does close the tab", async () => {
    vi.mocked(window.close).mockImplementation(() => {
      Object.defineProperty(window, "closed", { configurable: true, value: true });
    });
    try {
      renderSlot();
      await inkLoaded();
      fireEvent.click(screen.getByRole("button", { name: "Close lesson tab" }));
      await waitFor(() => expect(window.close).toHaveBeenCalledTimes(1));
      expect(h.routerPush).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(window, "closed", { configurable: true, value: false });
    }
  });

  it("closes the dialog and leaves at Exit anyway, even when the browser won't close the tab", async () => {
    h.inkSave.mockRejectedValue(new Error("offline"));
    renderSlot();
    await inkLoaded();
    drawAStroke();
    fireEvent.click(screen.getByRole("button", { name: "Close lesson tab" }));
    fireEvent.click(await screen.findByRole("button", { name: "Exit anyway" }));

    await waitFor(() => expect(screen.queryByText("Some ink isn't saved yet")).toBeNull());
    expect(window.close).toHaveBeenCalledTimes(1);
    expect(h.routerPush).toHaveBeenCalledWith("/sessions");
  });

  it("downloads all the ink and closes the tab at Download all and exit", async () => {
    h.inkSave.mockRejectedValue(new Error("offline"));
    renderSlot();
    await inkLoaded();
    drawAStroke();
    fireEvent.click(screen.getByRole("button", { name: "Close lesson tab" }));
    fireEvent.click(await screen.findByRole("button", { name: "Download all and exit" }));

    await waitFor(() => expect(window.close).toHaveBeenCalledTimes(1));
    // Each run of spaces becomes one hyphen, so the slot's " - " comes out as three.
    expect(h.downloadBlob.mock.calls[0][1]).toBe("Annotations_2026-09-11_16:45---18:15.zip");
  });
});


describe("reopening a wide lesson in the same tab", () => {
  it("returns to the selected student and file, while respecting a later explicit student choice", async () => {

    const first = renderSlot({ resumeScope: "viewer" });
    await opened("Linear equations 3");
    fireEvent.click(first.container.querySelector('[data-native-lesson-exercise="1002"]')!);
    await opened("Quadratics 1");
    fireEvent.click(first.container.querySelector('[data-native-lesson-exercise="2002"]')!);
    await opened("Factorising 2");
    fireEvent.click(screen.getByRole("button", { name: "Files" }));
    first.unmount();
    const reopened = renderSlot({ resumeScope: "viewer" });
    await opened("Factorising 2");
    expect(worksheet()).toHaveTextContent("Stamped for Wong Siu Ming");
    expect(screen.getByRole("button", { name: "Files" })).toHaveAttribute("aria-pressed", "true");
    reopened.unmount();
    const requested = renderSlot({ resumeScope: "viewer", initialSessionId: 100 });
    await opened("Quadratics 1");
    expect(worksheet()).toHaveTextContent("Stamped for Chan Tai Man");
    requested.unmount();
  });

  it("uses the current roster after a saved worksheet is removed and isolates another viewer", async () => {

    const first = renderSlot({ resumeScope: "viewer" });
    await opened("Linear equations 3");
    fireEvent.click(first.container.querySelector('[data-native-lesson-exercise="2002"]')!);
    await opened("Factorising 2"); first.unmount();
    const reopened = renderSlot({ resumeScope: "viewer", sessions: [chan, { ...wong, exercises: wong.exercises!.slice(0, 1) }] });
    await opened("Linear equations 3");
    expect(worksheet()).toHaveTextContent("Stamped for Wong Siu Ming"); reopened.unmount();
    const other = renderSlot({ resumeScope: "another viewer" });
    await opened("Linear equations 3");
    expect(worksheet()).toHaveTextContent("Stamped for Chan Tai Man"); other.unmount();
  });
});


describe.each(["single", "wide"] as const)("%s phone sheet rotation", mode => {
  it.each(["Exercise list", "Lesson tools"])("does not reopen %s when returning from a desktop layout", async control => {
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 390 });
    if (mode === "single") renderOneStudent(); else renderSlot();
    await inkLoaded();
    fireEvent.click(screen.getByRole("button", { name: control }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    act(() => { window.innerWidth = 1024; window.dispatchEvent(new Event("resize")); });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    act(() => { window.innerWidth = 390; window.dispatchEvent(new Event("resize")); });
    await waitFor(() => expect(screen.getByRole("button", { name: control })).toHaveAttribute("aria-expanded", "false"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
