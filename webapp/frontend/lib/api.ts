import type {
  DepartureLoad,
  EmploymentOverrun,
  EmploymentSyncResult,
  HomeworkCompletion,
  HomeworkCount,
  HomeworkStatus,
  SessionHomework,
  Tutor,
  TutorUpdate,
  Student,
  StudentCreate,
  Discount,
  StudentCouponResponse,
  Enrollment,
  RosterEnrollment,
  EnrollmentCreate,
  Session,
  SessionUpdate,
  DashboardStats,
  StudentFilters,
  SessionFilters,
  UpcomingTestAlert,
  CalendarEvent,
  CalendarEventCreate,
  CalendarEventUpdate,
  ActivityEvent,
  MonthlyRevenueSummary,
  SessionRevenueDetail,
  CoursewarePopularity,
  CoursewareUsageDetail,
  Holiday,
  TerminatedStudent,
  TerminationRecordUpdate,
  TerminationRecordResponse,
  TerminationStatsResponse,
  QuarterOption,
  QuarterTrendPoint,
  StatDetailStudent,
  TerminationReviewCount,
  OverdueEnrollment,
  UncheckedAttendanceReminder,
  UncheckedAttendanceCount,
  AgedPendingMakeupsCount,
  Message,
  MessageThread,
  MessageCreate,
  MessageCategory,
  PaginatedThreadsResponse,
  MakeupSlotSuggestion,
  ScheduleMakeupRequest,
  ScheduleMakeupResponse,
  MakeupProposal,
  MakeupProposalCreate,
  PendingProposalCount,
  ProposalStatus,
  ExamRevisionSlot,
  ExamRevisionSlotDetail,
  ExamRevisionSlotCreate,
  EligibleStudent,
  EnrollStudentRequest,
  EnrollStudentResponse,
  ExamWithRevisionSlots,
  ExtensionRequest,
  ExtensionRequestDetail,
  ExtensionRequestCreate,
  ExtensionRequestApprove,
  ExtensionRequestReject,
  PendingExtensionRequestCount,
  ExtensionRequestStatus,
  BatchRenewCheckResponse,
  MessageResponse,
  SuccessResponse,
  CountResponse,
  BatchUpdateResponse,
  CalendarSyncResponse,
  EnrollmentCancelResponse,
  FeeMessageResponse,
  SchoolInfoResponse,
  NextIdResponse,
  CheckDuplicatesResponse,
  LocationRevenueSummary,
  TutorYearMatrixResponse,
  ActiveStudent,
  ToggleLikeResponse,
  ArchiveResponse,
  PinResponse,
  BulkDeleteResponse,
  DebugBulkUpdateResponse,
  // Enrollment preview & renewal types
  SessionPreview,
  StudentConflict,
  PotentialRenewalLink,
  EnrollmentPreviewResponse,
  RenewalDataResponse,
  RenewalListItem,
  RenewalCountsResponse,
  TrialListItem,
  PendingMakeupSession,
  EnrollmentDetailResponse,
  // Schedule change types
  ScheduleChangeRequest,
  UnchangeableSession,
  UpdatableSession,
  ScheduleChangePreviewResponse,
  ApplyScheduleChangeRequest,
  ScheduleChangeResult,
  // Search types
  SearchResults,
  // Paperless types
  PaperlessDocument,
  PaperlessSearchResponse,
  PaperlessStatus,
  PaperlessTag,
  PaperlessTagsResponse,
  PaperlessSearchMode,
  PaperlessTagMatchMode,
  // Path aliases types
  PathAliasDefinition,
  // Document processing types
  ProcessingMode,
  HandwritingRemovalOptions,
  HandwritingRemovalResponse,
  DocumentProcessingStatus,
  // Parent communications types
  ParentCommunication,
  StudentContactStatus,
  ParentCommunicationStats,
  LocationSettings,
  ParentCommunicationCreate,
  // WeCom types
  WecomWebhook,
  WecomWebhookAdmin,
  WecomWebhookUpdate,
  WecomSendRequest,
  WecomSendResponse,
  WecomMessageLog,
  // Tutor memo types
  UnlistedLesson,
  UnlistedLessonInput,
  ExerciseHistoryResponse,
  SummerCourseFormConfig,
  SummerApplicationCreate,
  SummerApplicationSubmitResponse,
  SummerApplicationStatusResponse,
  SummerApplicationEditRequest,
  SummerApplicationEditEntry,
  RegularCourseFormConfig,
  RegularApplicationCreate,
  RegularApplicationSubmitResponse,
  RegularApplicationStatusResponse,
  RegularApplicationEditRequest,
  RegularApplicationEditEntry,
  RegularCourseConfig,
  RegularApplication,
  RegularApplicationUpdate,
  RegularApplicationStats,
  RegularApplicationMessages,
  RegularDemandResponse,
  RegularSlot,
  RegularSlotCreate,
  RegularSlotUpdate,
  RegularSuggestResponse,
  RegularPublishRequest,
  RegularPublishResponse,
  RegularPublishBatchResponse,
  RegularUnpublishResponse,
  SummerSiblingInfo,
  SiblingVerificationStatus,
  SummerCourseConfig,
  SummerApplication,
  SummerApplicationUpdate,
  SummerApplicationStats,
  SummerSlot,
  SummerSlotCreate,
  SummerSlotUpdate,
  SummerMakeupSlotCreate,
  SummerMakeupSlotCreateResponse,
  SummerSession,
  SummerSessionCreate,
  SummerSessionStatusUpdate,
  SummerSessionLessonNumberUpdate,
  SummerPublishResponse,
  SummerUnpublishResponse,
  SummerPublishBatchRequest,
  SummerPublishBatchResponse,
  SummerDemandResponse,
  SummerSuggestRequest,
  SummerSuggestResponse,
  TutorDuty,
  TutorDutyItem,
  ActiveTutorOption,
  SummerLesson,
  SummerLessonUpdate,
  SummerLessonCalendarResponse,
  SummerFindSlotResult,
  SummerStudentLessonsResponse,
  SummerCoursewareIndexResponse,
  PrimaryProspect,
  PrimaryProspectBulkCreate,
  PrimaryProspectStats,
  PrimaryProspectMatchResult,
  ProspectCourse,
  BuddyMember,
  BuddyMemberCreate,
  BuddyMemberUpdate,
  BuddyGroupLookup,
  StudentProgress,
  RadarChartConfig,
  SavedReportSummary,
  SavedReportDetail,
  WaitlistEntry,
  WaitlistEntryCreate,
  WaitlistEntryBulkItem,
  WaitlistEntryUpdate,
  CurriculumSuggestionsResponse,
  FeatureEventIn,
  CurriculumExamsResponse,
  CurriculumRevisionPackResponse,
  CurriculumObservationResult,
  CurriculumTimelineResponse,
  CurriculumCoverageRow,
  CurriculumConceptVocab,
  CurriculumSearchResponse,
  CurriculumGradeCheckResponse,
} from "@/types";

// Re-export types for backward compatibility
export type {
  StudentCreate,
  EnrollmentCreate,
  SessionUpdate,
  SessionPreview,
  StudentConflict,
  PotentialRenewalLink,
  EnrollmentPreviewResponse,
  RenewalDataResponse,
  RenewalListItem,
  RenewalCountsResponse,
  TrialListItem,
  PendingMakeupSession,
  EnrollmentDetailResponse,
  ScheduleChangeRequest,
  UnchangeableSession,
  UpdatableSession,
  ScheduleChangePreviewResponse,
  ApplyScheduleChangeRequest,
  ScheduleChangeResult,
  SearchResults,
  PaperlessDocument,
  PaperlessSearchResponse,
  PaperlessStatus,
  PaperlessTag,
  PaperlessTagsResponse,
  PaperlessSearchMode,
  PaperlessTagMatchMode,
  PathAliasDefinition,
  ProcessingMode,
  HandwritingRemovalOptions,
  HandwritingRemovalResponse,
  DocumentProcessingStatus,
  ParentCommunication,
  StudentContactStatus,
  ParentCommunicationStats,
  LocationSettings,
  ParentCommunicationCreate,
} from "@/types";
import type {
  DebugTable,
  DebugTableSchema,
  DebugRow,
  DebugQueryParams,
  PaginatedRows,
  DebugAuditLog,
  PaginatedAuditLogs,
  AuditLogQueryParams,
  SqlQueryResponse,
  RevertResponse,
} from "@/types/debug";
import type { Stroke } from "@/hooks/useAnnotations";
import { pickableForOpenEndedWork } from "./employment";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || "/api";

// Direct backend URL for iframe sources
// In production, goes through the same Cloudflare Worker proxy as API calls
const BACKEND_DIRECT_URL = process.env.NEXT_PUBLIC_BACKEND_URL || "/api";

// Token refresh state to prevent concurrent refreshes
let isRefreshing = false;
let refreshPromise: Promise<boolean> | null = null;

/**
 * Attempt to refresh the authentication token
 * Returns true if refresh was successful
 */
async function refreshToken(): Promise<boolean> {
  // If already refreshing, wait for that to complete
  if (isRefreshing && refreshPromise) {
    return refreshPromise;
  }

  isRefreshing = true;
  refreshPromise = (async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/auth/refresh`, {
        method: "POST",
        credentials: "include",
      });

      if (response.ok) {
        return true;
      }
      return false;
    } catch (error) {
      return false;
    } finally {
      isRefreshing = false;
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

// Error thrown by fetchAPI on a non-OK response. Carries the HTTP status and
// the parsed `detail` payload so callers can branch on structured errors (e.g.
// a 409 with detail.code === "early_bird_deadline_passed") instead of string
// matching. `message` is unchanged from before, so existing `e.message` callers
// keep working.
export class ApiError extends Error {
  status: number;
  detail: unknown;
  constructor(message: string, status: number, detail: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
}

// Generic fetch wrapper with error handling and automatic token refresh
export async function fetchAPI<T>(endpoint: string, options?: RequestInit, isRetry = false): Promise<T> {
  const response = await fetchResponse(endpoint, options, isRetry);
  if (response.status === 204) return undefined as T;
  return await response.json();
}

/** Use the same authenticated request path for files and JSON responses. */
export async function fetchResponse(endpoint: string, options?: RequestInit, isRetry = false): Promise<Response> {
  try {
    // Build headers with optional impersonation role. A multipart body has to
    // set its own Content-Type, boundary included, so leave it to the browser.
    const isMultipart =
      typeof FormData !== "undefined" && options?.body instanceof FormData;
    const headers: Record<string, string> = isMultipart
      ? {}
      : { "Content-Type": "application/json" };

    // Add impersonation header if Super Admin is impersonating another role
    if (typeof window !== "undefined") {
      const effectiveRole = sessionStorage.getItem("csm_impersonated_role");
      if (effectiveRole) {
        headers["X-Effective-Role"] = effectiveRole;
      }
      const prospectPin = sessionStorage.getItem("prospect_pin");
      if (prospectPin && endpoint.startsWith("/prospects") && !endpoint.includes("/admin")) {
        headers["X-Branch-Pin"] = prospectPin;
      }
      const buddyPin = sessionStorage.getItem("buddy_pin");
      if (buddyPin && endpoint.startsWith("/buddy-tracker") && !endpoint.includes("/verify-pin")) {
        headers["X-Branch-Pin"] = buddyPin;
      }
    }

    const response = await fetch(`${API_BASE_URL}${endpoint}`, {
      credentials: "include", // Include cookies for authentication
      headers: {
        ...headers,
        ...options?.headers,
      },
      ...options,
    });

    // Handle 401 with automatic token refresh (but don't retry refresh endpoint itself)
    if (response.status === 401 && !isRetry && !endpoint.includes("/auth/refresh")) {
      const refreshed = await refreshToken();
      if (refreshed) {
        // Retry the original request
        return fetchResponse(endpoint, options, true);
      }
      // Refresh failed, throw to trigger logout
      throw new Error("Session expired. Please log in again.");
    }

    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: "Unknown error" }));
      // Handle both string and object detail (structured errors like ENROLLMENT_DEADLINE_EXCEEDED)
      const detailMessage = typeof error.detail === 'object'
        ? (error.detail.message || JSON.stringify(error.detail))
        : error.detail;
      throw new ApiError(
        detailMessage || `HTTP error! status: ${response.status}`,
        response.status,
        error.detail,
      );
    }

    return response;
  } catch (error) {
    throw error;
  }
}

// Helper to build query params from an object, filtering out null/undefined/empty values
function buildQueryParams(obj: Record<string, unknown>): string {
  const params = new URLSearchParams();
  Object.entries(obj).forEach(([key, value]) => {
    if (value != null && value !== '') {
      params.append(key, String(value));
    }
  });
  return params.toString();
}

// Helper to build query string with location/tutor filtering (the most common API pattern)
function buildLocationQuery(params: Record<string, unknown> = {}, location?: string, tutorId?: number): string {
  const obj: Record<string, unknown> = { ...params };
  if (location && location !== "All Locations") obj.location = location;
  if (tutorId) obj.tutor_id = tutorId;
  const qs = buildQueryParams(obj);
  return qs ? `?${qs}` : '';
}

// Tutors API
export const tutorsAPI = {
  // The roster is cached by the browser for five minutes (the endpoint sets
  // Cache-Control itself), which is right for a list of eleven people that
  // barely changes. Pass fresh when something has just been written to it and
  // the next screen has to see the change now: that skips the cached copy and
  // replaces it, so every other page picks the new roster up as well.
  getAll: (opts?: { fresh?: boolean }) => {
    return fetchAPI<Tutor[]>("/tutors", opts?.fresh ? { cache: "reload" } : undefined);
  },

  getById: (id: number) => {
    return fetchAPI<Tutor>(`/tutors/${id}`);
  },

  update: (id: number, data: TutorUpdate) => {
    return fetchAPI<Tutor>(`/tutors/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    });
  },
};

// Students API
export const studentsAPI = {
  getAll: (filters?: StudentFilters) => {
    const { grades, schools, ...rest } = filters ?? {};
    const params = new URLSearchParams(buildQueryParams(rest));
    grades?.forEach((value) => params.append("grades", value));
    schools?.forEach((value) => params.append("schools", value));
    const qs = params.toString();
    return fetchAPI<Student[]>(`/students${qs ? `?${qs}` : ""}`);
  },

  getById: (id: number) => {
    return fetchAPI<Student>(`/students/${id}`);
  },

  getSchools: () => {
    return fetchAPI<string[]>("/students/schools");
  },

  update: (id: number, data: Partial<Student>) => {
    return fetchAPI<Student>(`/students/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  },

  create: (data: StudentCreate) => {
    return fetchAPI<Student>('/students', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  getSchoolInfo: (schoolName: string) => {
    return fetchAPI<SchoolInfoResponse>(`/students/school-info/${encodeURIComponent(schoolName)}`);
  },

  getNextId: (location: string) => {
    return fetchAPI<NextIdResponse>(`/students/next-id/${encodeURIComponent(location)}`);
  },

  checkDuplicates: (studentName: string, location: string, phone?: string) => {
    const params = new URLSearchParams({ student_name: studentName, location });
    if (phone) params.append("phone", phone);
    return fetchAPI<CheckDuplicatesResponse>(`/students/check-duplicates?${params}`);
  },

  getCoupon: (studentId: number) => {
    return fetchAPI<StudentCouponResponse>(`/students/${studentId}/coupon`);
  },

  getProgress: (studentId: number, opts?: { startDate?: string; endDate?: string; generateInsights?: boolean; language?: string; forceRefresh?: boolean; excludeFromAI?: string }) => {
    const params = new URLSearchParams();
    if (opts?.startDate) params.set("start_date", opts.startDate);
    if (opts?.endDate) params.set("end_date", opts.endDate);
    if (opts?.generateInsights) params.set("generate_insights", "true");
    if (opts?.forceRefresh) params.set("force_refresh", "true");
    if (opts?.excludeFromAI) params.set("exclude_from_ai", opts.excludeFromAI);
    if (opts?.language) params.set("language", opts.language);
    const qs = params.toString();
    return fetchAPI<StudentProgress>(`/students/${studentId}/progress${qs ? `?${qs}` : ""}`);
  },

  getRadarConfig: (studentId: number) => {
    return fetchAPI<{ student_id: number; config: RadarChartConfig; updated_at?: string }>(
      `/students/${studentId}/radar-config`
    );
  },

  saveRadarConfig: (studentId: number, config: RadarChartConfig) => {
    return fetchAPI<{ ok: boolean }>(`/students/${studentId}/radar-config`, {
      method: "PUT",
      body: JSON.stringify(config),
    });
  },
};

// Report Shares API
export const reportSharesAPI = {
  create: (payload: { report_data: Record<string, unknown>; student_id?: number }) => {
    return fetchAPI<{ token: string; expires_at: string }>("/report-shares", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  get: async (token: string) => {
    const res = await fetch(`/api/report-shares/${token}`);
    if (!res.ok) throw new Error("Report not found or expired");
    return res.json() as Promise<{ report_data: Record<string, unknown>; created_at: string; expires_at: string }>;
  },

  revoke: (token: string) => {
    return fetchAPI<void>(`/report-shares/${token}`, { method: "DELETE" });
  },
};

// Saved Reports API
export const savedReportsAPI = {
  save: (studentId: number, payload: { report_data: Record<string, unknown>; label?: string }) => {
    return fetchAPI<SavedReportSummary>(`/students/${studentId}/saved-reports`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  list: (studentId: number) => {
    return fetchAPI<SavedReportSummary[]>(`/students/${studentId}/saved-reports`);
  },

  get: (reportId: number) => {
    return fetchAPI<SavedReportDetail>(`/saved-reports/${reportId}`);
  },

  delete: (reportId: number) => {
    return fetchAPI<void>(`/saved-reports/${reportId}`, { method: "DELETE" });
  },
};

// Discounts API
export const discountsAPI = {
  getAll: () => {
    return fetchAPI<Discount[]>('/discounts');
  },
};

// Enrollments API
export const enrollmentsAPI = {
  getAll: (paramsOrStudentId?: number | {
    student_id?: number;
    tutor_id?: number;
    location?: string;
    payment_status?: string;
    enrollment_type?: string;
    limit?: number;
    offset?: number;
  }) => {
    if (typeof paramsOrStudentId === "number") {
      return fetchAPI<Enrollment[]>(`/enrollments?student_id=${paramsOrStudentId}`);
    }
    const searchParams = new URLSearchParams();
    if (paramsOrStudentId) {
      const p = paramsOrStudentId;
      if (p.student_id) searchParams.set("student_id", p.student_id.toString());
      if (p.tutor_id) searchParams.set("tutor_id", p.tutor_id.toString());
      if (p.location) searchParams.set("location", p.location);
      if (p.payment_status) searchParams.set("payment_status", p.payment_status);
      if (p.enrollment_type) searchParams.set("enrollment_type", p.enrollment_type);
      if (p.limit) searchParams.set("limit", p.limit.toString());
      if (p.offset) searchParams.set("offset", p.offset.toString());
    }
    const qs = searchParams.toString();
    return fetchAPI<Enrollment[]>(`/enrollments${qs ? `?${qs}` : ""}`);
  },

  getActive: (location?: string) => {
    return fetchAPI<Enrollment[]>(`/enrollments/active${buildLocationQuery({}, location)}`);
  },

  getById: (id: number) => {
    return fetchAPI<Enrollment>(`/enrollments/${id}`);
  },

  update: (id: number, data: Partial<Enrollment> & { acknowledge_discount_loss?: boolean }) => {
    return fetchAPI<Enrollment>(`/enrollments/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  },

  updateExtension: (id: number, data: { deadline_extension_weeks: number; reason: string }) => {
    return fetchAPI<Enrollment>(`/enrollments/${id}/extension`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  },

  setDiscountOverride: (id: number, data: { code: string; reason: string }) => {
    return fetchAPI<Enrollment>(`/enrollments/${id}/discount-override`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  },

  clearDiscountOverride: (id: number) => {
    return fetchAPI<Enrollment>(`/enrollments/${id}/discount-override`, {
      method: 'DELETE',
    });
  },

  getClassRoster: (tutorId: number | "all", location?: string) => {
    const query = buildLocationQuery({}, location, tutorId === "all" ? undefined : tutorId);
    return fetchAPI<RosterEnrollment[]>(`/enrollments/class-roster${query}`);
  },

  getMyStudents: (tutorId: number, location?: string) => {
    return fetchAPI<Enrollment[]>(`/enrollments/my-students${buildLocationQuery({}, location, tutorId)}`);
  },

  getOverdue: (location?: string, tutorId?: number) => {
    return fetchAPI<OverdueEnrollment[]>(`/enrollments/overdue${buildLocationQuery({}, location, tutorId)}`);
  },

  // Enrollment creation and preview
  preview: (data: EnrollmentCreate) => {
    return fetchAPI<EnrollmentPreviewResponse>('/enrollments/preview', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  create: (data: EnrollmentCreate) => {
    return fetchAPI<Enrollment>('/enrollments', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  // Renewal functions
  getRenewalData: (enrollmentId: number) => {
    return fetchAPI<RenewalDataResponse>(`/enrollments/${enrollmentId}/renewal-data`);
  },

  getRenewals: (params?: { location?: string; tutor_id?: number; include_expired?: boolean }) => {
    return fetchAPI<RenewalListItem[]>(`/enrollments/renewals${buildLocationQuery(
      { include_expired: params?.include_expired },
      params?.location,
      params?.tutor_id
    )}`);
  },

  getRenewalCounts: (location?: string) => {
    return fetchAPI<RenewalCountsResponse>(`/enrollments/renewal-counts${buildLocationQuery({}, location)}`);
  },

  getTrials: (params?: { location?: string; tutor_id?: number; student_id?: number }) => {
    return fetchAPI<TrialListItem[]>(`/enrollments/trials${buildLocationQuery({ student_id: params?.student_id }, params?.location, params?.tutor_id)}`);
  },

  getDetail: (id: number) => {
    return fetchAPI<EnrollmentDetailResponse>(`/enrollments/${id}/detail`);
  },

  // The backend decides the new-student flag from the enrollment itself, which
  // also honours an intake that charges the materials fee to nobody. Its
  // is_new_student override query param exists but no UI passes it.
  getFeeMessage: (id: number, lang: 'zh' | 'en' = 'zh', lessonsPaid: number = 6) => {
    const params = new URLSearchParams({ lang, lessons_paid: lessonsPaid.toString() });
    return fetchAPI<FeeMessageResponse>(`/enrollments/${id}/fee-message?${params}`);
  },

  batchMarkPaid: (enrollmentIds: number[], opts?: { acknowledgeDiscountLoss?: boolean }) => {
    return fetchAPI<BatchUpdateResponse>("/enrollments/batch-mark-paid", {
      method: "POST",
      body: JSON.stringify({
        enrollment_ids: enrollmentIds,
        acknowledge_discount_loss: opts?.acknowledgeDiscountLoss ?? false,
      }),
    });
  },

  batchMarkSent: (enrollmentIds: number[]) => {
    return fetchAPI<BatchUpdateResponse>("/enrollments/batch-mark-sent", {
      method: "POST",
      body: JSON.stringify({ enrollment_ids: enrollmentIds }),
    });
  },

  batchRenewCheck: (enrollmentIds: number[]) => {
    return fetchAPI<BatchRenewCheckResponse>("/enrollments/batch-renew-check", {
      method: "POST",
      body: JSON.stringify({ enrollment_ids: enrollmentIds }),
    });
  },

  batchRenew: (enrollmentIds: number[], lessonsPaid: number = 6) => {
    return fetchAPI<{
      results: Array<{
        original_enrollment_id: number;
        new_enrollment_id: number | null;
        success: boolean;
        error: string | null;
      }>;
      created_count: number;
      failed_count: number;
    }>("/enrollments/batch-renew", {
      method: "POST",
      body: JSON.stringify({ enrollment_ids: enrollmentIds, lessons_paid: lessonsPaid }),
    });
  },

  // Schedule change preview and apply
  previewScheduleChange: (enrollmentId: number, newSchedule: ScheduleChangeRequest) => {
    return fetchAPI<ScheduleChangePreviewResponse>(`/enrollments/${enrollmentId}/schedule-change-preview`, {
      method: "POST",
      body: JSON.stringify(newSchedule),
    });
  },

  applyScheduleChange: (enrollmentId: number, changes: ApplyScheduleChangeRequest) => {
    return fetchAPI<ScheduleChangeResult>(`/enrollments/${enrollmentId}/apply-schedule-change`, {
      method: "PATCH",
      body: JSON.stringify(changes),
    });
  },

  cancel: (id: number) => {
    return fetchAPI<EnrollmentCancelResponse>(`/enrollments/${id}/cancel`, { method: 'PATCH' });
  },
};

// Sessions API
export const sessionsAPI = {
  bulkChangeTutor: (sessionIds: number[], tutorId: number) =>
    fetchAPI<{ changed_session_ids: number[]; unchanged_session_ids: number[] }>("/sessions/bulk-change-tutor", {
      method: "POST",
      body: JSON.stringify({ session_ids: sessionIds, tutor_id: tutorId }),
    }),
  getAll: (filters?: SessionFilters) => {
    const params = new URLSearchParams();
    // Support both single date and date range filters
    if (filters?.date) {
      // Map frontend 'date' filter to backend 'from_date' and 'to_date'
      params.append("from_date", filters.date);
      params.append("to_date", filters.date);
    } else if (filters?.from_date || filters?.to_date) {
      // Support explicit date range for weekly/monthly views
      if (filters.from_date) params.append("from_date", filters.from_date);
      if (filters.to_date) params.append("to_date", filters.to_date);
    }
    if (filters?.student_id) params.append("student_id", filters.student_id.toString());
    if (filters?.tutor_id) params.append("tutor_id", filters.tutor_id.toString());
    if (filters?.enrollment_id) params.append("enrollment_id", filters.enrollment_id.toString());
    if (filters?.location) params.append("location", filters.location);
    // Map frontend 'status' to backend 'session_status'
    if (filters?.status) params.append("session_status", filters.status);
    // Sessions dated past their own tutor's last working day. The cut-off is
    // per tutor, so this cannot be expressed as a date range.
    if (filters?.after_last_day) params.append("after_last_day", "true");
    if (filters?.pending_makeups) params.append("pending_makeups", "true");
    if (filters?.include_history) params.append("include_history", "true");
    if (filters?.limit) params.append("limit", filters.limit.toString());
    if (filters?.offset) params.append("offset", filters.offset.toString());

    const query = params.toString();
    return fetchAPI<Session[]>(`/sessions${query ? `?${query}` : ""}`);
  },

  getById: (id: number) => {
    return fetchAPI<Session>(`/sessions/${id}`);
  },

  getUpcomingTests: (sessionId: number) => {
    return fetchAPI<UpcomingTestAlert[]>(`/sessions/${sessionId}/upcoming-tests`);
  },

  markAttended: (id: number) => {
    return fetchAPI<Session>(`/sessions/${id}/attended`, {
      method: 'PATCH',
    });
  },

  markNoShow: (id: number) => {
    return fetchAPI<Session>(`/sessions/${id}/no-show`, {
      method: 'PATCH',
    });
  },

  markRescheduled: (id: number) => {
    return fetchAPI<Session>(`/sessions/${id}/reschedule`, {
      method: 'PATCH',
    });
  },

  markSickLeave: (id: number) => {
    return fetchAPI<Session>(`/sessions/${id}/sick-leave`, {
      method: 'PATCH',
    });
  },

  markWeatherCancelled: (id: number) => {
    return fetchAPI<Session>(`/sessions/${id}/weather-cancelled`, {
      method: 'PATCH',
    });
  },

  saveExercises: (
    sessionId: number,
    exerciseType: 'CW' | 'HW',
    exercises: Array<{
      id?: number | null;
      exercise_type: string;
      pdf_name: string;
      page_start?: number | null;
      page_end?: number | null;
      remarks?: string | null;
      answer_pdf_name?: string | null;
      answer_page_start?: number | null;
      answer_page_end?: number | null;
      answer_remarks?: string | null;
    }>,
    options?: { append?: boolean }
  ) => {
    return fetchAPI<Session>(`/sessions/${sessionId}/exercises`, {
      method: 'PUT',
      body: JSON.stringify({
        exercise_type: exerciseType,
        exercises,
        ...(options?.append && { append: true }),
      }),
    });
  },

  rateSession: (sessionId: number, performanceRating: string | null, notes: string | null) => {
    return fetchAPI<Session>(`/sessions/${sessionId}/rate`, {
      method: 'PATCH',
      body: JSON.stringify({
        performance_rating: performanceRating,
        notes,
      }),
    });
  },

  updateSession: (
    sessionId: number,
    updates: {
      session_date?: string;
      time_slot?: string;
      location?: string;
      tutor_id?: number;
      session_status?: string;
      performance_rating?: string;
      notes?: string;
      lesson_number?: number;
      force_lesson_duplicate?: boolean;
    }
  ) => {
    return fetchAPI<Session>(`/sessions/${sessionId}`, {
      method: 'PATCH',
      body: JSON.stringify(updates),
    });
  },

  // Make-up scheduling
  getMakeupSuggestions: (
    sessionId: number,
    options?: { daysAhead?: number; limit?: number }
  ) => {
    const params = new URLSearchParams();
    if (options?.daysAhead) params.append('days_ahead', options.daysAhead.toString());
    if (options?.limit) params.append('limit', options.limit.toString());
    const query = params.toString();
    return fetchAPI<MakeupSlotSuggestion[]>(
      `/sessions/${sessionId}/makeup-suggestions${query ? `?${query}` : ''}`
    );
  },

  scheduleMakeup: (sessionId: number, request: ScheduleMakeupRequest) => {
    return fetchAPI<ScheduleMakeupResponse>(`/sessions/${sessionId}/schedule-makeup`, {
      method: 'POST',
      body: JSON.stringify(request),
    });
  },

  cancelMakeup: (makeupSessionId: number) => {
    return fetchAPI<Session>(`/sessions/${makeupSessionId}/cancel-makeup`, {
      method: 'DELETE',
    });
  },

  getExerciseHistory: (studentId: number, options?: { beforeDate?: string; limit?: number; excludeSessionId?: number }) => {
    const params = new URLSearchParams();
    if (options?.beforeDate) params.append("before_date", options.beforeDate);
    if (options?.limit) params.append("limit", options.limit.toString());
    if (options?.excludeSessionId) params.append("exclude_session_id", options.excludeSessionId.toString());
    const query = params.toString();
    return fetchAPI<ExerciseHistoryResponse>(`/sessions/student/${studentId}/exercise-history${query ? `?${query}` : ""}`);
  },

  fetchUrlMetadata: (url: string, sessionId?: number) => {
    const params = `url=${encodeURIComponent(url)}${sessionId ? `&session_id=${sessionId}` : ''}`;
    return fetchAPI<{ title: string }>(`/sessions/url-metadata?${params}`);
  },

  wolframQuery: (query: string) => {
    return fetchAPI<{ image: string | null; error: string | null; cached?: boolean }>(
      `/sessions/wolfram-query?q=${encodeURIComponent(query)}`
    );
  },

  // Undo/Redo
  undoStatus: (id: number) => {
    return fetchAPI<Session>(`/sessions/${id}/undo`, {
      method: 'PATCH',
    });
  },

  redoStatus: (id: number, status: string, redoToken: string) => {
    return fetchAPI<Session>(`/sessions/${id}/redo?status=${encodeURIComponent(status)}`, {
      method: 'PATCH',
      body: JSON.stringify({ redo_token: redoToken }),
    });
  },

  // Unchecked attendance
  getUncheckedAttendance: (location?: string, tutorId?: number, urgency?: string) => {
    return fetchAPI<UncheckedAttendanceReminder[]>(`/sessions/unchecked-attendance${buildLocationQuery({ urgency }, location, tutorId)}`);
  },

  getUncheckedAttendanceCount: (location?: string, tutorId?: number) => {
    return fetchAPI<UncheckedAttendanceCount>(`/sessions/unchecked-attendance/count${buildLocationQuery({}, location, tutorId)}`);
  },

  getAgedPendingMakeupsCount: (tutorId: number) => {
    return fetchAPI<AgedPendingMakeupsCount>(
      `/sessions/aged-pending-makeups/count?tutor_id=${tutorId}`
    );
  },
};

// Calendar API
export const calendarAPI = {
  getEvents: (daysAhead?: number, includePast?: boolean, daysBehind?: number) => {
    const params = new URLSearchParams();
    if (daysAhead) params.append('days_ahead', String(daysAhead));
    if (includePast) params.append('include_past', 'true');
    if (daysBehind) params.append('days_behind', String(daysBehind));
    const queryString = params.toString();
    return fetchAPI<CalendarEvent[]>(`/calendar/events${queryString ? '?' + queryString : ''}`);
  },

  sync: (force?: boolean, daysBehind?: number) => {
    const params = new URLSearchParams();
    if (force) params.append('force', 'true');
    if (daysBehind) params.append('days_behind', String(daysBehind));
    const queryString = params.toString();
    return fetchAPI<CalendarSyncResponse>(`/calendar/sync${queryString ? '?' + queryString : ''}`, { method: 'POST' });
  },

  createEvent: (data: CalendarEventCreate) =>
    fetchAPI<CalendarEvent>('/calendar/events', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  updateEvent: (id: number, data: CalendarEventUpdate) =>
    fetchAPI<CalendarEvent>(`/calendar/events/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  deleteEvent: (id: number) =>
    fetchAPI<MessageResponse>(`/calendar/events/${id}`, { method: 'DELETE' }),
};

// Stats API
export const statsAPI = {
  getDashboard: (location?: string, tutorId?: number) => {
    const params = new URLSearchParams();
    if (location && location !== "All Locations") params.set("location", location);
    if (tutorId) params.set("tutor_id", tutorId.toString());
    const query = params.toString();
    return fetchAPI<DashboardStats>(`/stats${query ? `?${query}` : ""}`);
  },

  getLocations: () => {
    return fetchAPI<string[]>("/locations");
  },

  search: (query: string, location?: string, limit?: number, includeHistory = false, filters?: import("@/components/commandPalette/search-filters").SearchOptions, signal?: AbortSignal) => {
    const params = new URLSearchParams({ q: query });
    if (location && location !== "All Locations") params.append("location", location);
    if (limit) params.append("limit", limit.toString());
    if (includeHistory) params.set("include_history", "true");
    for (const [key, value] of Object.entries(filters ?? {})) {
      if (value !== undefined && value !== '') params.set(key, String(value));
    }
    return fetchAPI<SearchResults>(`/search?${params.toString()}`, { signal });
  },

  getActivityFeed: (location?: string, tutorId?: number, limit?: number, offset?: number) => {
    const params = new URLSearchParams();
    if (location && location !== "All Locations") params.set("location", location);
    if (tutorId) params.set("tutor_id", tutorId.toString());
    if (limit) params.set("limit", limit.toString());
    if (offset) params.set("offset", offset.toString());
    const query = params.toString();
    return fetchAPI<ActivityEvent[]>(`/activity-feed${query ? `?${query}` : ""}`);
  },

  getGreetingLine: (tutorId?: number) => {
    const query = tutorId ? `?tutor_id=${tutorId}` : "";
    return fetchAPI<{ line: string | null }>(`/greeting-line${query}`);
  },

  getActiveStudents: (location?: string, tutorId?: number) => {
    const params = new URLSearchParams();
    if (location && location !== "All Locations") params.set("location", location);
    if (tutorId) params.set("tutor_id", tutorId.toString());
    const query = params.toString();
    return fetchAPI<ActiveStudent[]>(`/active-students${query ? `?${query}` : ""}`);
  },
};

// Revenue API
export const revenueAPI = {
  getMonthlySummary: (tutorId: number, period: string) => {
    const params = new URLSearchParams({
      tutor_id: tutorId.toString(),
      period,
    });
    return fetchAPI<MonthlyRevenueSummary>(`/revenue/monthly-summary?${params}`);
  },

  getSessionDetails: (tutorId: number, period: string) => {
    const params = new URLSearchParams({
      tutor_id: tutorId.toString(),
      period,
    });
    return fetchAPI<SessionRevenueDetail[]>(`/revenue/session-details?${params}`);
  },

  getLocationMonthlySummary: (location: string | null, period: string) => {
    const params = new URLSearchParams({ period });
    if (location) params.set("location", location);
    return fetchAPI<LocationRevenueSummary>(`/revenue/location-monthly-summary?${params.toString()}`);
  },

  getTutorYearMatrix: (year: number, location?: string | null) => {
    const params = new URLSearchParams({ year: year.toString() });
    if (location && location !== "All Locations") params.set("location", location);
    return fetchAPI<TutorYearMatrixResponse>(`/revenue/tutor-year-matrix?${params.toString()}`);
  },
};

// Courseware API
export const coursewareAPI = {
  getPopularity: (
    timeRange: 'recent' | 'all-time',
    exerciseType?: string,
    grade?: string,
    school?: string,
    limit?: number,
    offset?: number
  ) => {
    const params = new URLSearchParams({ time_range: timeRange });
    if (exerciseType) params.append('exercise_type', exerciseType);
    if (grade) params.append('grade', grade);
    if (school) params.append('school', school);
    if (limit) params.append('limit', limit.toString());
    if (offset) params.append('offset', offset.toString());
    return fetchAPI<CoursewarePopularity[]>(`/courseware/popularity?${params}`);
  },

  getUsageDetail: (
    filename: string,
    timeRange: 'recent' | 'all-time',
    limit?: number,
    offset?: number,
    exerciseType?: string,
    grade?: string,
    school?: string,
    excludeSchool?: string
  ) => {
    const params = new URLSearchParams({
      filename,
      time_range: timeRange,
    });
    if (limit) params.append('limit', limit.toString());
    if (offset) params.append('offset', offset.toString());
    if (exerciseType) params.append('exercise_type', exerciseType);
    if (grade) params.append('grade', grade);
    if (school) params.append('school', school);
    if (excludeSchool) params.append('exclude_school', excludeSchool);
    return fetchAPI<CoursewareUsageDetail[]>(`/courseware/usage-detail?${params}`);
  },
};

// School-timeline curriculum API (suggestions, flywheel confirms, explorer)
export const curriculumAPI = {
  getSuggestions: (studentId: number, date?: string) => {
    const params = new URLSearchParams({ student_id: studentId.toString() });
    if (date) params.append('date', date);
    return fetchAPI<CurriculumSuggestionsResponse>(`/curriculum/suggestions?${params}`);
  },

  confirmTopic: (data: {
    student_id: number;
    concept_id: number;
    session_date: string;
    is_revision?: boolean;
    action?: 'confirm' | 'accept_suggestion';
    session_id?: number;
    // Where the tutor answered, so we can tell later which surface earned it.
    origin?: 'strip' | 'suggested' | 'correction' | 'file_add';
  }) =>
    fetchAPI<CurriculumObservationResult>('/curriculum/observations', {
      method: 'POST',
      body: JSON.stringify(data),
    }).then(result => {
      recordFeatureEvents([{ event_key: data.action === "accept_suggestion"
        ? "school_progress.worksheet" : "school_progress.confirmed" }]);
      return result;
    }),

  undoConfirm: (observationId: number) =>
    fetchAPI<{ deleted: boolean }>(`/curriculum/observations/${observationId}`, {
      method: 'DELETE',
    }),

  getTimeline: (
    school: string,
    grade: string,
    langStream?: string | null,
    academicYear?: string | null
  ) => {
    const params = new URLSearchParams({ school, grade });
    if (langStream) params.append('lang_stream', langStream);
    if (academicYear) params.append('academic_year', academicYear);
    return fetchAPI<CurriculumTimelineResponse>(`/curriculum/timeline?${params}`);
  },

  getCoverage: () => fetchAPI<CurriculumCoverageRow[]>('/curriculum/coverage'),

  /** Students the grade check set aside this school year. Admin view only. */
  getGradeCheck: () => fetchAPI<CurriculumGradeCheckResponse>('/curriculum/grade-check'),

  getConcepts: () => fetchAPI<CurriculumConceptVocab[]>('/curriculum/concepts'),

  getExams: (school: string, grade: string) => {
    const params = new URLSearchParams({ school, grade });
    return fetchAPI<CurriculumExamsResponse>(`/curriculum/exams?${params}`);
  },

  getRevisionPack: (eventId: number, limit?: number) => {
    const params = new URLSearchParams();
    if (limit) params.append('limit', String(limit));
    const qs = params.toString();
    return fetchAPI<CurriculumRevisionPackResponse>(
      `/curriculum/revision-pack/${eventId}${qs ? `?${qs}` : ''}`
    );
  },

  search: (query: {
    q?: string;
    concept_id?: number;
    school?: string;
    grade?: string;
    lang_stream?: string;
    academic_year?: string;
    limit?: number;
  }) => {
    const params = new URLSearchParams();
    Object.entries(query).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') {
        params.append(key, String(value));
      }
    });
    return fetchAPI<CurriculumSearchResponse>(`/curriculum/search?${params}`);
  },
};

/** Record what a member of staff actually reached on screen.
 *
 *  A request log can only say that a page fetched something, and the School
 *  Progress panel fetches on hover, so the logs measure guesses rather than
 *  attention. These events fill that gap: a panel that rendered, a question
 *  somebody was shown, a section somebody opened.
 *
 *  Deliberately fire and forget. Nothing on screen waits for it, and a lost
 *  event costs a row in a report and nothing else. Keys are checked against an
 *  allowlist on the server, so a typo here fails loudly in development rather
 *  than quietly producing an empty report weeks later.
 */
export function recordFeatureEvents(events: FeatureEventIn[]): void {
  if (events.length === 0) return;
  // Synthetic demo visits must never count as staff activity.
  if (typeof window !== 'undefined' && '__CSM_READ_ONLY_CHECK__' in window && window.__CSM_READ_ONLY_CHECK__ === true) return;
  fetchAPI<{ recorded: number }>('/events', {
    method: 'POST',
    body: JSON.stringify({ events }),
  }).catch(() => {
    /* telemetry never interrupts a tutor */
  });
}

// Paperless-ngx API
export const paperlessAPI = {
  search: (
    query: string,
    limit: number = 20,
    searchMode: PaperlessSearchMode = "all",
    tagIds?: number[],
    tagMatchMode: PaperlessTagMatchMode = "all",
    offset: number = 0,
    signal?: AbortSignal
  ) => {
    const params = new URLSearchParams({
      query,
      limit: limit.toString(),
      search_mode: searchMode,
      offset: offset.toString(),
    });
    if (tagIds && tagIds.length > 0) {
      params.append("tag_ids", tagIds.join(","));
      params.append("tag_match_mode", tagMatchMode);
    }
    return fetchAPI<PaperlessSearchResponse>(`/paperless/search?${params}`, signal ? { signal } : undefined);
  },

  getTags: () => {
    return fetchAPI<PaperlessTagsResponse>("/paperless/tags");
  },

  getThumbnailUrl: (documentId: number) => {
    // Use direct backend URL for img src (bypasses Next.js proxy)
    return `${BACKEND_DIRECT_URL}/paperless/thumbnail/${documentId}`;
  },

  getPreviewUrl: (documentId: number) => {
    // Use direct backend URL for iframe src (bypasses Next.js proxy)
    return `${BACKEND_DIRECT_URL}/paperless/preview/${documentId}`;
  },

  getStatus: () => {
    return fetchAPI<PaperlessStatus>("/paperless/status");
  },
};

// Path Aliases API
export const pathAliasesAPI = {
  getAll: () => {
    return fetchAPI<PathAliasDefinition[]>("/path-aliases");
  },

  create: (alias: string, description?: string) => {
    return fetchAPI<PathAliasDefinition>("/path-aliases", {
      method: "POST",
      body: JSON.stringify({ alias, description }),
    });
  },

  delete: (id: number) => {
    return fetchAPI<MessageResponse>(`/path-aliases/${id}`, { method: "DELETE" });
  },
};

// Holidays API
export const holidaysAPI = {
  getHolidays: (from_date?: string, to_date?: string) => {
    const params = new URLSearchParams();
    if (from_date) params.append("from_date", from_date);
    if (to_date) params.append("to_date", to_date);
    const queryString = params.toString();
    return fetchAPI<Holiday[]>(`/holidays${queryString ? `?${queryString}` : ''}`);
  },
};

// Document processing API
export const documentProcessingAPI = {
  /**
   * Remove handwriting from a PDF (base64 input/output)
   */
  async removeHandwriting(
    pdfBase64: string,
    options: HandwritingRemovalOptions = {}
  ): Promise<HandwritingRemovalResponse> {
    const response = await fetch(`${API_BASE_URL}/document-processing/remove-handwriting`, {
      method: 'POST',
      credentials: 'include', // Include cookies for authentication
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        pdf_base64: pdfBase64,
        remove_blue: options.removeBlue ?? true,
        remove_red: options.removeRed ?? true,
        remove_green: options.removeGreen ?? true,
        remove_pencil: options.removePencil ?? true,
        pencil_threshold: options.pencilThreshold ?? 200,
        remove_black_ink: options.removeBlackInk ?? false,
        black_ink_mode: options.blackInkMode ?? 'balanced',
        black_ink_stroke_threshold: options.blackInkStrokeThreshold ?? 0,
      }),
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Unknown error' }));
      throw new Error(error.detail || 'Failed to remove handwriting');
    }

    return response.json();
  },

  /**
   * Check if document processing is available
   */
  async getStatus(): Promise<DocumentProcessingStatus> {
    return fetchAPI<DocumentProcessingStatus>('/document-processing/status');
  },
};

// Parent Communications API
export const parentCommunicationsAPI = {
  // Get all communications with filters
  getAll: (params?: {
    tutor_id?: number;
    student_id?: number;
    location?: string;
    from_date?: string;
    to_date?: string;
    limit?: number;
    offset?: number;
  }) => {
    const searchParams = new URLSearchParams();
    if (params?.tutor_id) searchParams.append('tutor_id', params.tutor_id.toString());
    if (params?.student_id) searchParams.append('student_id', params.student_id.toString());
    if (params?.location) searchParams.append('location', params.location);
    if (params?.from_date) searchParams.append('from_date', params.from_date);
    if (params?.to_date) searchParams.append('to_date', params.to_date);
    if (params?.limit) searchParams.append('limit', params.limit.toString());
    if (params?.offset) searchParams.append('offset', params.offset.toString());
    const queryString = searchParams.toString();
    return fetchAPI<ParentCommunication[]>(`/parent-communications${queryString ? `?${queryString}` : ''}`);
  },

  // Get student contact statuses (for the student list with status indicators)
  getStudentStatuses: (tutor_id?: number, location?: string, search?: string) => {
    const params = new URLSearchParams();
    if (tutor_id) params.append('tutor_id', tutor_id.toString());
    if (location) params.append('location', location);
    if (search) params.append('search', search);
    const queryString = params.toString();
    return fetchAPI<StudentContactStatus[]>(`/parent-communications/students${queryString ? `?${queryString}` : ''}`);
  },

  // Get calendar events for date range
  getCalendarEvents: (start_date: string, end_date: string, tutor_id?: number, location?: string) => {
    const params = new URLSearchParams({ start_date, end_date });
    if (tutor_id) params.append('tutor_id', tutor_id.toString());
    if (location) params.append('location', location);
    return fetchAPI<ParentCommunication[]>(`/parent-communications/calendar?${params}`);
  },

  // Get pending follow-ups
  getPendingFollowups: (tutor_id?: number, location?: string) => {
    const params = new URLSearchParams();
    if (tutor_id) params.append('tutor_id', tutor_id.toString());
    if (location) params.append('location', location);
    const queryString = params.toString();
    return fetchAPI<StudentContactStatus[]>(`/parent-communications/pending-followups${queryString ? `?${queryString}` : ''}`);
  },

  // Get contact needed count (for dashboard badge)
  getContactNeededCount: (tutor_id?: number, location?: string) => {
    const params = new URLSearchParams();
    if (tutor_id) params.append('tutor_id', tutor_id.toString());
    if (location) params.append('location', location);
    const queryString = params.toString();
    return fetchAPI<CountResponse>(`/parent-communications/contact-needed-count${queryString ? `?${queryString}` : ''}`);
  },

  // Get communication stats (for stats bar)
  getStats: (tutor_id?: number, location?: string) => {
    const params = new URLSearchParams();
    if (tutor_id) params.append('tutor_id', tutor_id.toString());
    if (location) params.append('location', location);
    const queryString = params.toString();
    return fetchAPI<ParentCommunicationStats>(`/parent-communications/stats${queryString ? `?${queryString}` : ''}`);
  },

  // Get single communication
  get: (id: number) => {
    return fetchAPI<ParentCommunication>(`/parent-communications/${id}`);
  },

  // Create new communication
  create: (data: ParentCommunicationCreate, tutor_id: number, created_by: string) => {
    const params = new URLSearchParams({
      tutor_id: tutor_id.toString(),
      created_by,
    });
    return fetchAPI<ParentCommunication>(`/parent-communications?${params}`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  // One contact against several students, written in a single transaction.
  createBulk: (
    data: Omit<ParentCommunicationCreate, "student_id"> & { student_ids: number[] },
    tutor_id: number,
    created_by: string
  ) => {
    const params = new URLSearchParams({
      tutor_id: tutor_id.toString(),
      created_by,
    });
    return fetchAPI<{ created: number; skipped: number[] }>(
      `/parent-communications/bulk?${params}`,
      { method: 'POST', body: JSON.stringify(data) }
    );
  },

  // Update communication
  update: (id: number, data: Partial<Omit<ParentCommunicationCreate, "student_id" | "brief_notes" | "follow_up_date">> & {
    brief_notes?: string | null;
    follow_up_date?: string | null;
  }) => {
    return fetchAPI<ParentCommunication>(`/parent-communications/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  // Delete communication
  delete: (id: number, deleted_by?: string) => {
    const params = deleted_by ? `?deleted_by=${encodeURIComponent(deleted_by)}` : '';
    return fetchAPI<MessageResponse>(`/parent-communications/${id}${params}`, { method: 'DELETE' });
  },
};

// Location Settings API
export const locationSettingsAPI = {
  get: (location: string) => {
    return fetchAPI<LocationSettings>(`/location-settings/${location}`);
  },

  update: (location: string, data: { contact_recent_days?: number; contact_warning_days?: number }) => {
    return fetchAPI<LocationSettings>(`/location-settings/${location}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },
};

// Terminations API
export const terminationsAPI = {
  // Get available quarters with termination data
  getQuarters: (location?: string) => {
    const params = new URLSearchParams();
    if (location && location !== "All Locations") {
      params.append("location", location);
    }
    const queryString = params.toString();
    return fetchAPI<QuarterOption[]>(`/terminations/quarters${queryString ? `?${queryString}` : ''}`);
  },

  // Get terminated students for a specific quarter
  getTerminatedStudents: (
    quarter: number,
    year: number,
    location?: string,
    tutorId?: number
  ) => {
    const params = new URLSearchParams({
      quarter: quarter.toString(),
      year: year.toString(),
    });
    if (location && location !== "All Locations") {
      params.append("location", location);
    }
    if (tutorId) {
      params.append("tutor_id", tutorId.toString());
    }
    return fetchAPI<TerminatedStudent[]>(`/terminations?${params}`);
  },

  // Update termination record (create or update)
  updateRecord: (
    studentId: number,
    data: TerminationRecordUpdate,
    updatedBy: string
  ) => {
    const params = new URLSearchParams({ updated_by: updatedBy });
    return fetchAPI<TerminationRecordResponse>(`/terminations/${studentId}?${params}`, {
      method: "PUT",
      body: JSON.stringify(data),
    });
  },

  // Remove a quarter's record entirely. Flipping count_as_terminated is not an
  // undo — it says "left, but not churn", which is a different claim.
  deleteRecord: (studentId: number, year: number, quarter: number) => {
    const params = new URLSearchParams({
      year: year.toString(),
      quarter: quarter.toString(),
    });
    return fetchAPI<void>(`/terminations/${studentId}?${params}`, { method: "DELETE" });
  },

  // Get termination stats for a quarter
  getStats: (
    quarter: number,
    year: number,
    location?: string,
    tutorId?: number
  ) => {
    const params = new URLSearchParams({
      quarter: quarter.toString(),
      year: year.toString(),
    });
    if (location && location !== "All Locations") {
      params.append("location", location);
    }
    if (tutorId) {
      params.append("tutor_id", tutorId.toString());
    }
    return fetchAPI<TerminationStatsResponse>(`/terminations/stats?${params}`);
  },

  // Get termination trends across quarters
  getTrends: (location?: string, tutorId?: number) => {
    const params = new URLSearchParams();
    if (location && location !== "All Locations") {
      params.append("location", location);
    }
    if (tutorId) {
      params.append("tutor_id", tutorId.toString());
    }
    const queryString = params.toString();
    return fetchAPI<QuarterTrendPoint[]>(`/terminations/stats/trends${queryString ? `?${queryString}` : ''}`);
  },

  // Get count of terminated students needing reason review (for notification badge)
  getReviewNeededCount: (location?: string, tutorId?: number) => {
    const params = new URLSearchParams();
    if (location && location !== "All Locations") {
      params.append("location", location);
    }
    if (tutorId) {
      params.append("tutor_id", tutorId.toString());
    }
    const queryString = params.toString();
    return fetchAPI<TerminationReviewCount>(`/terminations/review-needed-count${queryString ? `?${queryString}` : ''}`);
  },

  // Get student list for a specific stat type (drill-down)
  getStatDetails: (
    statType: string,
    quarter: number,
    year: number,
    location?: string,
    tutorId?: number
  ) => {
    const params = new URLSearchParams({
      stat_type: statType,
      quarter: quarter.toString(),
      year: year.toString(),
    });
    if (location && location !== "All Locations") {
      params.append("location", location);
    }
    if (tutorId) {
      params.append("tutor_id", tutorId.toString());
    }
    return fetchAPI<StatDetailStudent[]>(`/terminations/stats/details?${params}`);
  },
};

// Messages API
export const messagesAPI = {
  // Get message threads for a tutor (paginated with search)
  getThreads: (
    tutorId: number,
    category?: MessageCategory,
    limit?: number,
    offset?: number,
    search?: string,
    filters?: { from_tutor_id?: number; date_from?: string; date_to?: string; has_attachments?: boolean; priority?: string },
    broadcastOnly?: boolean
  ) => {
    const params = new URLSearchParams({ tutor_id: tutorId.toString() });
    if (category) params.append("category", category);
    if (limit) params.append("limit", limit.toString());
    if (offset) params.append("offset", offset.toString());
    if (search) params.append("search", search);
    if (filters?.from_tutor_id) params.append("from_tutor_id", filters.from_tutor_id.toString());
    if (filters?.date_from) params.append("date_from", filters.date_from);
    if (filters?.date_to) params.append("date_to", filters.date_to);
    if (filters?.has_attachments) params.append("has_attachments", "true");
    if (filters?.priority) params.append("priority", filters.priority);
    if (broadcastOnly) params.append("broadcast_only", "true");
    return fetchAPI<PaginatedThreadsResponse>(`/messages?${params}`);
  },

  // Get sent messages for a tutor
  getSent: (tutorId: number, limit?: number, offset?: number) => {
    const params = new URLSearchParams({ tutor_id: tutorId.toString() });
    if (limit) params.append("limit", limit.toString());
    if (offset) params.append("offset", offset.toString());
    return fetchAPI<Message[]>(`/messages/sent?${params}`);
  },

  // Get unread count for a tutor
  getUnreadCount: (tutorId: number) => {
    return fetchAPI<CountResponse>(`/messages/unread-count?tutor_id=${tutorId}`);
  },

  getUnreadCountsByCategory: (tutorId: number) => {
    return fetchAPI<{ counts: Record<string, number> }>(`/messages/unread-counts-by-category?tutor_id=${tutorId}`);
  },

  // Get a specific thread
  getThread: (messageId: number, tutorId: number) => {
    return fetchAPI<MessageThread>(`/messages/thread/${messageId}?tutor_id=${tutorId}`);
  },

  // Create a new message
  create: (data: MessageCreate, fromTutorId: number) => {
    return fetchAPI<Message>(`/messages?from_tutor_id=${fromTutorId}`, {
      method: "POST",
      body: JSON.stringify(data),
    });
  },

  // Mark all visible messages as read (batch)
  markAllRead: (tutorId: number, category?: string) => {
    return fetchAPI<{ success: boolean; count: number }>(
      `/messages/mark-all-read?tutor_id=${tutorId}`,
      {
        method: "POST",
        body: JSON.stringify({ category: category || null }),
      }
    );
  },

  // Mark message as read
  markRead: (messageId: number, tutorId: number) => {
    return fetchAPI<SuccessResponse>(`/messages/${messageId}/read?tutor_id=${tutorId}`, { method: "POST" });
  },

  // Mark message as unread
  markUnread: (messageId: number, tutorId: number) => {
    return fetchAPI<{ success: boolean; was_read: boolean }>(`/messages/${messageId}/read?tutor_id=${tutorId}`, {
      method: "DELETE",
    });
  },

  // Toggle reaction (emoji) on a message
  toggleLike: (messageId: number, tutorId: number, emoji: string = "❤️") => {
    return fetchAPI<ToggleLikeResponse>(`/messages/${messageId}/like?tutor_id=${tutorId}&emoji=${encodeURIComponent(emoji)}`, { method: "POST" });
  },

  // Update a message (only by sender)
  update: (messageId: number, message: string, tutorId: number, imageAttachments?: string[]) => {
    return fetchAPI<Message>(`/messages/${messageId}?tutor_id=${tutorId}`, {
      method: "PATCH",
      body: JSON.stringify({ message, image_attachments: imageAttachments }),
    });
  },

  // Delete a message (only by sender)
  delete: (messageId: number, tutorId: number) => {
    return fetchAPI<SuccessResponse & MessageResponse>(`/messages/${messageId}?tutor_id=${tutorId}`, { method: "DELETE" });
  },

  // Archive messages (bulk)
  archive: (messageIds: number[], tutorId: number) => {
    return fetchAPI<ArchiveResponse>(`/messages/archive?tutor_id=${tutorId}`, {
      method: "POST",
      body: JSON.stringify({ message_ids: messageIds }),
    });
  },

  // Unarchive messages (bulk)
  unarchive: (messageIds: number[], tutorId: number) => {
    return fetchAPI<ArchiveResponse>(`/messages/archive?tutor_id=${tutorId}`, {
      method: "DELETE",
      body: JSON.stringify({ message_ids: messageIds }),
    });
  },

  // Get archived threads
  getArchived: (tutorId: number, limit?: number, offset?: number) => {
    const params = new URLSearchParams({ tutor_id: tutorId.toString() });
    if (limit) params.append("limit", limit.toString());
    if (offset) params.append("offset", offset.toString());
    return fetchAPI<PaginatedThreadsResponse>(`/messages/archived?${params}`);
  },

  // Pin/star messages (bulk)
  pin: (messageIds: number[], tutorId: number) => {
    return fetchAPI<PinResponse>(`/messages/pin?tutor_id=${tutorId}`, {
      method: "POST",
      body: JSON.stringify({ message_ids: messageIds }),
    });
  },

  // Unpin/unstar messages (bulk)
  unpin: (messageIds: number[], tutorId: number) => {
    return fetchAPI<PinResponse>(`/messages/pin?tutor_id=${tutorId}`, {
      method: "DELETE",
      body: JSON.stringify({ message_ids: messageIds }),
    });
  },

  // Pin thread to top of list (separate from star)
  threadPin: (messageIds: number[], tutorId: number) => {
    return fetchAPI<PinResponse>(`/messages/thread-pin?tutor_id=${tutorId}`, {
      method: "POST",
      body: JSON.stringify({ message_ids: messageIds }),
    });
  },

  // Unpin thread from top of list
  threadUnpin: (messageIds: number[], tutorId: number) => {
    return fetchAPI<PinResponse>(`/messages/thread-pin?tutor_id=${tutorId}`, {
      method: "DELETE",
      body: JSON.stringify({ message_ids: messageIds }),
    });
  },

  // Thread mute/unmute
  threadMute: (messageIds: number[], tutorId: number) => {
    return fetchAPI<{ success: boolean; count: number }>(`/messages/thread-mute?tutor_id=${tutorId}`, {
      method: "POST",
      body: JSON.stringify({ message_ids: messageIds }),
    });
  },

  threadUnmute: (messageIds: number[], tutorId: number) => {
    return fetchAPI<{ success: boolean; count: number }>(`/messages/thread-mute?tutor_id=${tutorId}`, {
      method: "DELETE",
      body: JSON.stringify({ message_ids: messageIds }),
    });
  },

  // Get pinned/starred threads
  getPinned: (tutorId: number, limit?: number, offset?: number) => {
    const params = new URLSearchParams({ tutor_id: tutorId.toString() });
    if (limit) params.append("limit", limit.toString());
    if (offset) params.append("offset", offset.toString());
    return fetchAPI<PaginatedThreadsResponse>(`/messages/pinned?${params}`);
  },

  // Upload an image for message attachment
  uploadImage: async (file: File, tutorId: number): Promise<{ url: string; filename: string }> => {
    const formData = new FormData();
    formData.append("file", file);

    const headers: Record<string, string> = {};
    if (typeof window !== "undefined") {
      const effectiveRole = sessionStorage.getItem("csm_impersonated_role");
      if (effectiveRole) headers["X-Effective-Role"] = effectiveRole;
    }

    const response = await fetch(`${API_BASE_URL}/messages/upload-image?tutor_id=${tutorId}`, {
      method: "POST",
      body: formData,
      credentials: "include",
      headers,
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: "Upload failed" }));
      throw new Error(error.detail || "Upload failed");
    }

    return response.json();
  },

  uploadFile: async (file: File, tutorId: number): Promise<{ url: string; filename: string; content_type: string }> => {
    const formData = new FormData();
    formData.append("file", file);

    const headers: Record<string, string> = {};
    if (typeof window !== "undefined") {
      const effectiveRole = sessionStorage.getItem("csm_impersonated_role");
      if (effectiveRole) headers["X-Effective-Role"] = effectiveRole;
    }

    const response = await fetch(`${API_BASE_URL}/messages/upload-file?tutor_id=${tutorId}`, {
      method: "POST",
      body: formData,
      credentials: "include",
      headers,
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: "Upload failed" }));
      throw new Error(error.detail || "Upload failed");
    }

    return response.json();
  },

  // Send typing indicator for a thread
  sendTyping: (tutorId: number, threadId: number) => {
    return fetchAPI<{ ok: boolean }>(`/messages/typing?tutor_id=${tutorId}&thread_id=${threadId}`, {
      method: "POST",
    });
  },

  // Thread reminders (snooze)
  getSnoozed: (tutorId: number) => {
    return fetchAPI<Message[]>(`/messages/snoozed?tutor_id=${tutorId}`);
  },

  snooze: (messageIds: number[], tutorId: number, snoozeUntil: string) => {
    return fetchAPI<{ success: boolean; count: number }>(`/messages/snooze?tutor_id=${tutorId}`, {
      method: "POST",
      body: JSON.stringify({ message_ids: messageIds, snooze_until: snoozeUntil }),
    });
  },

  unsnooze: (messageIds: number[], tutorId: number) => {
    return fetchAPI<{ success: boolean; count: number }>(`/messages/snooze?tutor_id=${tutorId}`, {
      method: "DELETE",
      body: JSON.stringify({ message_ids: messageIds }),
    });
  },

  // Message templates
  getTemplates: (tutorId: number) => {
    return fetchAPI<import("@/types").MessageTemplate[]>(`/messages/templates?tutor_id=${tutorId}`);
  },

  createTemplate: (tutorId: number, data: { title: string; content: string; category?: string }) => {
    return fetchAPI<import("@/types").MessageTemplate>(`/messages/templates?tutor_id=${tutorId}`, {
      method: "POST",
      body: JSON.stringify(data),
    });
  },

  updateTemplate: (templateId: number, tutorId: number, data: { title?: string; content?: string; category?: string }) => {
    return fetchAPI<import("@/types").MessageTemplate>(`/messages/templates/${templateId}?tutor_id=${tutorId}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    });
  },

  deleteTemplate: (templateId: number, tutorId: number) => {
    return fetchAPI<{ success: boolean }>(`/messages/templates/${templateId}?tutor_id=${tutorId}`, {
      method: "DELETE",
    });
  },

  // Get online presence for tutors
  getPresence: () => {
    return fetchAPI<{ online: number[]; last_seen: Record<string, string> }>(`/messages/presence`);
  },

  // Get threads where current tutor is @mentioned
  getMentions: (tutorId: number, limit = 50, offset = 0) => {
    return fetchAPI<import("@/types").PaginatedThreadsResponse>(
      `/messages/mentions?tutor_id=${tutorId}&limit=${limit}&offset=${offset}`
    );
  },

  // Get scheduled messages for this tutor
  getScheduled: (tutorId: number) => {
    return fetchAPI<import("@/types").Message[]>(`/messages/scheduled?tutor_id=${tutorId}`);
  },

  // Cancel a scheduled message
  cancelScheduled: (messageId: number, tutorId: number) => {
    return fetchAPI<{ success: boolean }>(`/messages/scheduled/${messageId}?tutor_id=${tutorId}`, {
      method: "DELETE",
    });
  },

  // GIF search (GIPHY proxy)
  gifTrending: (limit = 20, offset = 0) => {
    return fetchAPI<{ id: string; url: string; preview_url: string; width: number; height: number; title: string }[]>(
      `/messages/gif/trending?limit=${limit}&offset=${offset}`
    );
  },
  gifSearch: (q: string, limit = 20, offset = 0) => {
    return fetchAPI<{ id: string; url: string; preview_url: string; width: number; height: number; title: string }[]>(
      `/messages/gif/search?q=${encodeURIComponent(q)}&limit=${limit}&offset=${offset}`
    );
  },
};

// Make-up Proposals API
export const proposalsAPI = {
  // Get proposals with optional filters
  getAll: (params: {
    tutor_id?: number;
    proposed_by?: number;
    status?: ProposalStatus;
    include_session?: boolean;
    from_date?: string;
    to_date?: string;
    original_from_date?: string;
    original_to_date?: string;
    limit?: number;
    offset?: number;
  } = {}) => {
    const searchParams = new URLSearchParams();
    if (params.tutor_id) searchParams.append("tutor_id", params.tutor_id.toString());
    if (params.proposed_by) searchParams.append("proposed_by", params.proposed_by.toString());
    if (params.status) searchParams.append("status", params.status);
    if (params.include_session) searchParams.append("include_session", "true");
    if (params.from_date) searchParams.append("from_date", params.from_date);
    if (params.to_date) searchParams.append("to_date", params.to_date);
    if (params.original_from_date) searchParams.append("original_from_date", params.original_from_date);
    if (params.original_to_date) searchParams.append("original_to_date", params.original_to_date);
    if (params.limit) searchParams.append("limit", params.limit.toString());
    if (params.offset) searchParams.append("offset", params.offset.toString());

    const query = searchParams.toString();
    return fetchAPI<MakeupProposal[]>(`/makeup-proposals${query ? `?${query}` : ""}`);
  },

  // Get pending proposal count for notification bell
  getPendingCount: (tutorId: number) => {
    return fetchAPI<PendingProposalCount>(`/makeup-proposals/pending-count?tutor_id=${tutorId}`);
  },

  // Get single proposal
  getById: (proposalId: number, includeSession = true) => {
    return fetchAPI<MakeupProposal>(
      `/makeup-proposals/${proposalId}?include_session=${includeSession}`
    );
  },

  // Get proposal for a specific session
  getForSession: (sessionId: number) => {
    return fetchAPI<MakeupProposal | null>(`/makeup-proposals/for-session/${sessionId}`);
  },

  // Create a new proposal
  create: (data: MakeupProposalCreate, fromTutorId: number) => {
    return fetchAPI<MakeupProposal>(`/makeup-proposals?from_tutor_id=${fromTutorId}`, {
      method: "POST",
      body: JSON.stringify(data),
    });
  },

  // Approve a slot
  approveSlot: (slotId: number, tutorId: number) => {
    return fetchAPI<MakeupProposal>(
      `/makeup-proposals/slots/${slotId}/approve?tutor_id=${tutorId}`,
      { method: "POST" }
    );
  },

  // Reject a slot
  rejectSlot: (slotId: number, tutorId: number, rejectionReason?: string) => {
    return fetchAPI<MakeupProposal>(
      `/makeup-proposals/slots/${slotId}/reject?tutor_id=${tutorId}`,
      {
        method: "POST",
        body: JSON.stringify({ rejection_reason: rejectionReason }),
      }
    );
  },

  // Update a slot (only for pending proposals)
  updateSlot: (
    slotId: number,
    tutorId: number,
    data: {
      proposed_date?: string;
      proposed_time_slot?: string;
      proposed_tutor_id?: number;
      proposed_location?: string;
    }
  ) => {
    return fetchAPI<MakeupProposal>(
      `/makeup-proposals/slots/${slotId}?tutor_id=${tutorId}`,
      {
        method: "PATCH",
        body: JSON.stringify(data),
      }
    );
  },

  // Reject entire proposal (for needs_input type)
  reject: (proposalId: number, tutorId: number, rejectionReason?: string) => {
    return fetchAPI<MakeupProposal>(
      `/makeup-proposals/${proposalId}/reject?tutor_id=${tutorId}`,
      {
        method: "POST",
        body: JSON.stringify({ rejection_reason: rejectionReason }),
      }
    );
  },

  // Cancel proposal (by proposer)
  cancel: (proposalId: number, tutorId: number) => {
    return fetchAPI<SuccessResponse & MessageResponse>(
      `/makeup-proposals/${proposalId}?tutor_id=${tutorId}`,
      { method: "DELETE" }
    );
  },
};

// Extension Requests API
export const extensionRequestsAPI = {
  // Create an extension request
  create: (data: ExtensionRequestCreate, tutorId: number) => {
    return fetchAPI<ExtensionRequest>(`/extension-requests?tutor_id=${tutorId}`, {
      method: "POST",
      body: JSON.stringify(data),
    });
  },

  // Get extension requests with optional filters
  getAll: (params: {
    tutor_id?: number;
    status?: ExtensionRequestStatus;
    enrollment_id?: number;
    location?: string;
    include_resolved?: boolean;
    limit?: number;
    offset?: number;
  } = {}) => {
    const searchParams = new URLSearchParams();
    if (params.tutor_id) searchParams.append("tutor_id", params.tutor_id.toString());
    if (params.status) searchParams.append("status", params.status);
    if (params.enrollment_id) searchParams.append("enrollment_id", params.enrollment_id.toString());
    if (params.location) searchParams.append("location", params.location);
    if (params.include_resolved) searchParams.append("include_resolved", "true");
    if (params.limit) searchParams.append("limit", params.limit.toString());
    if (params.offset) searchParams.append("offset", params.offset.toString());

    const query = searchParams.toString();
    return fetchAPI<ExtensionRequest[]>(`/extension-requests${query ? `?${query}` : ""}`);
  },

  // Get pending extension request count for admin badge
  getPendingCount: (location?: string) => {
    const params = location && location !== "All Locations" ? `?location=${encodeURIComponent(location)}` : "";
    return fetchAPI<PendingExtensionRequestCount>(`/extension-requests/pending-count${params}`);
  },

  // Get single extension request with full context
  getById: (requestId: number) => {
    return fetchAPI<ExtensionRequestDetail>(`/extension-requests/${requestId}`);
  },

  // Approve an extension request (admin only)
  approve: (
    requestId: number,
    adminTutorId: number,
    data: ExtensionRequestApprove
  ) => {
    return fetchAPI<ExtensionRequest>(
      `/extension-requests/${requestId}/approve?admin_tutor_id=${adminTutorId}`,
      {
        method: "PATCH",
        body: JSON.stringify(data),
      }
    );
  },

  // Reject an extension request (admin only)
  reject: (
    requestId: number,
    adminTutorId: number,
    data: ExtensionRequestReject
  ) => {
    return fetchAPI<ExtensionRequest>(
      `/extension-requests/${requestId}/reject?admin_tutor_id=${adminTutorId}`,
      {
        method: "PATCH",
        body: JSON.stringify(data),
      }
    );
  },

  // Mark extension request session as rescheduled (after scheduling makeup)
  markRescheduled: (requestId: number) => {
    return fetchAPI<ExtensionRequest>(
      `/extension-requests/${requestId}/mark-rescheduled`,
      {
        method: "PATCH",
      }
    );
  },
};

// Exam Revision Slots API
export const examRevisionAPI = {
  // Get revision slots with filters
  getSlots: (params?: {
    calendar_event_id?: number;
    tutor_id?: number;
    location?: string;
    from_date?: string;
    to_date?: string;
  }) => {
    const searchParams = new URLSearchParams();
    if (params?.calendar_event_id) searchParams.append("calendar_event_id", params.calendar_event_id.toString());
    if (params?.tutor_id) searchParams.append("tutor_id", params.tutor_id.toString());
    if (params?.location) searchParams.append("location", params.location);
    if (params?.from_date) searchParams.append("from_date", params.from_date);
    if (params?.to_date) searchParams.append("to_date", params.to_date);
    const query = searchParams.toString();
    return fetchAPI<ExamRevisionSlot[]>(`/exam-revision/slots${query ? `?${query}` : ""}`);
  },

  // Create a new revision slot
  createSlot: (data: ExamRevisionSlotCreate) => {
    return fetchAPI<ExamRevisionSlot>("/exam-revision/slots", {
      method: "POST",
      body: JSON.stringify(data),
    });
  },

  // Get slot details with enrolled students
  getSlotDetails: (slotId: number) => {
    return fetchAPI<ExamRevisionSlotDetail>(`/exam-revision/slots/${slotId}`);
  },

  // Update a revision slot
  updateSlot: (slotId: number, data: Partial<ExamRevisionSlotCreate>) => {
    return fetchAPI<ExamRevisionSlot>(`/exam-revision/slots/${slotId}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    });
  },

  // Delete a slot (use force=true to unenroll students and delete)
  deleteSlot: (slotId: number, force: boolean = false) => {
    const params = force ? "?force=true" : "";
    return fetchAPI<MessageResponse>(`/exam-revision/slots/${slotId}${params}`, { method: "DELETE" });
  },

  // Get eligible students for a slot
  getEligibleStudents: (slotId: number) => {
    return fetchAPI<EligibleStudent[]>(`/exam-revision/slots/${slotId}/eligible-students`);
  },

  // Get eligible students by exam (calendar event) - doesn't require a slot to exist
  getEligibleStudentsByExam: (eventId: number, locations?: string[] | null) => {
    const params = locations?.length ? `?locations=${locations.map(encodeURIComponent).join(',')}` : '';
    return fetchAPI<EligibleStudent[]>(`/exam-revision/calendar/${eventId}/eligible-students${params}`);
  },

  // Enroll a student in a slot
  enrollStudent: (slotId: number, data: EnrollStudentRequest) => {
    return fetchAPI<EnrollStudentResponse>(`/exam-revision/slots/${slotId}/enroll`, {
      method: "POST",
      body: JSON.stringify(data),
    });
  },

  // Remove a student's enrollment from a slot
  removeEnrollment: (slotId: number, sessionId: number) => {
    return fetchAPI<MessageResponse>(`/exam-revision/slots/${slotId}/enrollments/${sessionId}`, { method: "DELETE" });
  },

  // Get the start date of an exam by event ID
  getExamDate: (eventId: string) =>
    fetchAPI<{ start_date: string }>(`/exam-revision/calendar/${eventId}/date`),

  // Get exams (calendar events) with their revision slot summaries
  getCalendarWithSlots: (params?: {
    school?: string;
    grade?: string;
    location?: string;
    from_date?: string;
    to_date?: string;
  }) => {
    const searchParams = new URLSearchParams();
    if (params?.school) searchParams.append("school", params.school);
    if (params?.grade) searchParams.append("grade", params.grade);
    if (params?.location) searchParams.append("location", params.location);
    if (params?.from_date) searchParams.append("from_date", params.from_date);
    if (params?.to_date) searchParams.append("to_date", params.to_date);
    const query = searchParams.toString();
    return fetchAPI<ExamWithRevisionSlots[]>(`/exam-revision/calendar${query ? `?${query}` : ""}`);
  },
};

// Debug Admin API - Super Admin only
export const debugAPI = {
  // List available tables
  getTables: (includeCounts: boolean = true) => {
    const params = includeCounts ? "" : "?include_counts=false";
    return fetchAPI<DebugTable[]>(`/debug/tables${params}`);
  },

  // Get table schema
  getTableSchema: (tableName: string) =>
    fetchAPI<DebugTableSchema>(`/debug/tables/${tableName}/schema`),

  // List rows with pagination and filtering
  getRows: (tableName: string, params?: DebugQueryParams & { filter?: string; search_all?: boolean; include_deleted?: boolean }) => {
    const searchParams = new URLSearchParams();
    if (params?.limit) searchParams.append("limit", String(params.limit));
    if (params?.offset) searchParams.append("offset", String(params.offset));
    if (params?.sort_by) searchParams.append("sort_by", params.sort_by);
    if (params?.sort_order) searchParams.append("sort_order", params.sort_order);
    if (params?.search) searchParams.append("search", params.search);
    if (params?.search_all) searchParams.append("search_all", "true");
    if (params?.include_deleted) searchParams.append("include_deleted", "true");
    if (params?.filter) searchParams.append("filter", params.filter);
    const query = searchParams.toString();
    return fetchAPI<PaginatedRows>(`/debug/tables/${tableName}/rows${query ? `?${query}` : ""}`);
  },

  // Get single row
  getRow: (tableName: string, rowId: number) =>
    fetchAPI<DebugRow>(`/debug/tables/${tableName}/rows/${rowId}`),

  // Create row
  createRow: (tableName: string, data: Record<string, unknown>) =>
    fetchAPI<DebugRow>(`/debug/tables/${tableName}/rows`, {
      method: "POST",
      body: JSON.stringify(data),
    }),

  // Update row
  updateRow: (tableName: string, rowId: number, data: Record<string, unknown>) =>
    fetchAPI<DebugRow>(`/debug/tables/${tableName}/rows/${rowId}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),

  // Delete row (requires confirmation)
  deleteRow: (tableName: string, rowId: number) =>
    fetchAPI<MessageResponse>(`/debug/tables/${tableName}/rows/${rowId}?confirm=DELETE`, { method: "DELETE" }),

  // Bulk delete rows
  bulkDeleteRows: (tableName: string, rowIds: number[]) =>
    fetchAPI<BulkDeleteResponse>(`/debug/tables/${tableName}/bulk-delete?confirm=DELETE`, {
      method: "DELETE",
      body: JSON.stringify({ ids: rowIds }),
    }),

  // Bulk update rows
  bulkUpdateRows: (tableName: string, rowIds: number[], column: string, value: unknown) =>
    fetchAPI<DebugBulkUpdateResponse>(`/debug/tables/${tableName}/bulk-update`, {
      method: "PATCH",
      body: JSON.stringify({ ids: rowIds, column, value }),
    }),

  // Export table as CSV or JSON
  exportTable: async (
    tableName: string,
    format: "csv" | "json" = "csv",
    limit: number = 10000,
    options?: {
      filter?: string;
      includeDeleted?: boolean;
    }
  ): Promise<Blob> => {
    const params = new URLSearchParams({
      format,
      limit: String(limit),
    });
    if (options?.filter) {
      params.set("filter", options.filter);
    }
    if (options?.includeDeleted) {
      params.set("include_deleted", "true");
    }
    const response = await fetch(
      `${API_BASE_URL}/debug/tables/${tableName}/export?${params}`,
      {
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
        },
      }
    );
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: "Export failed" }));
      throw new Error(error.detail || "Export failed");
    }
    return response.blob();
  },

  // Get audit logs
  getAuditLogs: (params?: AuditLogQueryParams) => {
    const searchParams = new URLSearchParams();
    if (params?.limit) searchParams.append("limit", String(params.limit));
    if (params?.offset) searchParams.append("offset", String(params.offset));
    if (params?.table_name) searchParams.append("table_name", params.table_name);
    if (params?.operation) searchParams.append("operation", params.operation);
    if (params?.admin_email) searchParams.append("admin_email", params.admin_email);
    const query = searchParams.toString();
    return fetchAPI<PaginatedAuditLogs>(`/debug/audit-logs${query ? `?${query}` : ""}`);
  },

  // Execute SQL query (read-only)
  executeSql: (query: string) =>
    fetchAPI<SqlQueryResponse>("/debug/sql/execute", {
      method: "POST",
      body: JSON.stringify({ query }),
    }),

  // Revert an audit log entry
  revertAuditLog: (logId: number) =>
    fetchAPI<RevertResponse>(`/debug/audit-logs/${logId}/revert`, {
      method: "POST",
    }),
};

// ============================================
// WeCom API
// ============================================
const wecomAPI = {
  // List webhooks (URL masked)
  getWebhooks: () => fetchAPI<WecomWebhook[]>("/wecom/webhooks"),

  // Get webhook details including full URL (admin only)
  getWebhook: (id: number) => fetchAPI<WecomWebhookAdmin>(`/wecom/webhooks/${id}`),

  // Update webhook config
  updateWebhook: (id: number, data: WecomWebhookUpdate) =>
    fetchAPI<WecomWebhookAdmin>(`/wecom/webhooks/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),

  // Send message to WeCom group
  sendMessage: (data: WecomSendRequest) =>
    fetchAPI<WecomSendResponse>("/wecom/send", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  // Send image to WeCom group
  sendImage: async (webhookName: string, file: File): Promise<WecomSendResponse> => {
    const formData = new FormData();
    formData.append("file", file);

    const response = await fetch(
      `${API_BASE_URL}/wecom/send-image?webhook_name=${encodeURIComponent(webhookName)}`,
      {
        method: "POST",
        body: formData,
        credentials: "include",
      }
    );

    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: "Upload failed" }));
      throw new Error(error.detail || "Failed to send image");
    }

    return response.json();
  },

  // Get message log
  getMessageLog: (params?: {
    webhook_name?: string;
    send_status?: string;
    limit?: number;
    offset?: number;
  }) => {
    const searchParams = new URLSearchParams();
    if (params?.webhook_name) searchParams.append("webhook_name", params.webhook_name);
    if (params?.send_status) searchParams.append("send_status", params.send_status);
    if (params?.limit) searchParams.append("limit", String(params.limit));
    if (params?.offset) searchParams.append("offset", String(params.offset));
    const query = searchParams.toString();
    return fetchAPI<WecomMessageLog[]>(`/wecom/message-log${query ? `?${query}` : ""}`);
  },
};

export const authAPI = {
  getHandoffToken: () => fetchAPI<{ token: string }>('/auth/handoff-token'),
};

function arkLeaveQuery(parts: Record<string, string | number | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(parts)) {
    if (v !== undefined && v !== null && v !== "") sp.append(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

export const arkLeaveAPI = {
  getTypes: (asTutorId?: number) =>
    fetchAPI<import("@/types").ArkLeaveType[]>(
      `/ark/leave/types${arkLeaveQuery({ as_tutor_id: asTutorId })}`
    ),
  getBalances: (year?: number, asTutorId?: number) =>
    fetchAPI<import("@/types").ArkLeaveBalance[]>(
      `/ark/leave/balances${arkLeaveQuery({ year, as_tutor_id: asTutorId })}`
    ),
  getMyRequests: (status?: string, asTutorId?: number) =>
    fetchAPI<import("@/types").ArkLeaveRequest[]>(
      `/ark/leave/my-requests${arkLeaveQuery({ status, as_tutor_id: asTutorId })}`
    ),
  createRequest: (data: import("@/types").ArkCreateLeaveRequest) =>
    fetchAPI<import("@/types").ArkLeaveRequest>("/ark/leave/my-requests", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  cancelRequest: (id: number) =>
    fetchAPI<import("@/types").ArkLeaveRequest>(`/ark/leave/my-requests/${id}/cancel`, { method: "PUT" }),
  getCalendar: (year: number, month: number) =>
    fetchAPI<import("@/types").ArkCalendarEntry[]>(`/ark/leave/calendar?year=${year}&month=${month}`),
  getHolidays: (fy?: number) =>
    fetchAPI<import("@/types").ArkHolidayEntry[]>(`/ark/leave/holidays${arkLeaveQuery({ fy })}`),
  getMyRDO: (asTutorId?: number) =>
    fetchAPI<import("@/types").ArkStaffRDO[]>(`/ark/leave/my-rdo${arkLeaveQuery({ as_tutor_id: asTutorId })}`),
  getStaffRDO: (staffId: number) =>
    fetchAPI<import("@/types").ArkStaffRDO[]>(`/ark/leave/staff-rdo?staff_id=${staffId}`),
  getAllBalancesSummary: (year?: number) =>
    fetchAPI<import("@/types").ArkStaffLeaveSummary[]>(
      `/ark/leave/all-balances-summary${arkLeaveQuery({ year })}`
    ),
  getMyOvertime: (year?: number, asTutorId?: number) =>
    fetchAPI<import("@/types").ArkOvertimeRecord[]>(
      `/ark/overtime/my${arkLeaveQuery({ year, as_tutor_id: asTutorId })}`
    ),
  createOvertime: (data: import("@/types").ArkCreateOvertime) =>
    fetchAPI<import("@/types").ArkOvertimeRecord>("/ark/overtime/my", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  getPending: () =>
    fetchAPI<import("@/types").ArkLeaveRequest[]>("/ark/leave/pending"),
  getPendingCount: () =>
    fetchAPI<{ count: number }>("/ark/leave/pending/count"),
  reviewRequest: (id: number, data: { status: string; reviewer_note?: string }) =>
    fetchAPI<import("@/types").ArkLeaveRequest>(`/ark/leave/requests/${id}/review`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
};

export const unlistedLessonsAPI = {
  getAll: (params: {
    status?: UnlistedLesson['status'];
    tutor_id?: number;
    student_id?: number;
    location?: string;
    from_date?: string;
    to_date?: string;
  } = {}) => {
    const searchParams = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== "") searchParams.append(key, String(value));
    }
    const query = searchParams.toString();
    return fetchAPI<UnlistedLesson[]>(`/unlisted-lessons${query ? `?${query}` : ""}`);
  },

  getWaitingCount: (location?: string) =>
    fetchAPI<CountResponse>(`/unlisted-lessons/waiting-count${location && location !== "All Locations" ? `?location=${encodeURIComponent(location)}` : ""}`),

  /** Each student's latest regular enrolment id, keyed by student id. */
  getLatestEnrolments: (studentIds: number[]) =>
    fetchAPI<Record<string, number>>(`/unlisted-lessons/latest-enrolments?${studentIds.map((id) => `student_ids=${id}`).join("&")}`),

  create: (data: UnlistedLessonInput) =>
    fetchAPI<UnlistedLesson>("/unlisted-lessons", { method: "POST", body: JSON.stringify(data) }),

  update: (id: number, data: Partial<UnlistedLessonInput>) =>
    fetchAPI<UnlistedLesson>(`/unlisted-lessons/${id}`, { method: "PATCH", body: JSON.stringify(data) }),

  delete: (id: number) =>
    fetchAPI<MessageResponse>(`/unlisted-lessons/${id}`, { method: "DELETE" }),

  dismiss: (id: number, reason: 'mistake' | 'handled_elsewhere') =>
    fetchAPI<UnlistedLesson>(`/unlisted-lessons/${id}/dismiss`, { method: "POST", body: JSON.stringify({ reason }) }),

  fillInto: (id: number, sessionId: number) =>
    fetchAPI<UnlistedLesson>(`/unlisted-lessons/${id}/fill/${sessionId}`, { method: "POST" }),

  getWaitingForSession: (sessionId: number) =>
    fetchAPI<UnlistedLesson[]>(`/sessions/${sessionId}/unlisted-lessons`),
};

// Summer Course API
export const summerAPI = {
  // Public endpoints (no auth)
  getFormConfig: () =>
    fetchAPI<SummerCourseFormConfig>("/summer/public/config"),

  getPreGradeWindow: () =>
    fetchAPI<{ start: string | null; end: string | null }>("/summer/pre-grade-window"),

  submitApplication: (data: SummerApplicationCreate) =>
    fetchAPI<SummerApplicationSubmitResponse>("/summer/public/apply", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  checkStatus: (referenceCode: string, phone: string) =>
    fetchAPI<SummerApplicationStatusResponse>(
      `/summer/public/status/${encodeURIComponent(referenceCode)}?phone=${encodeURIComponent(phone)}`
    ),

  editApplication: (
    referenceCode: string,
    phone: string,
    data: SummerApplicationEditRequest
  ) =>
    fetchAPI<SummerApplicationStatusResponse>(
      `/summer/public/application/${encodeURIComponent(referenceCode)}?phone=${encodeURIComponent(phone)}`,
      { method: "PATCH", body: JSON.stringify(data) }
    ),

  createBuddyGroup: () =>
    fetchAPI<{ buddy_code: string }>("/summer/public/buddy-group", { method: "POST" }),

  getBuddyGroup: (code: string) =>
    fetchAPI<{
      buddy_code: string;
      member_count: number;
      is_full: boolean;
      max_members: number;
    }>(`/summer/public/buddy-group/${encodeURIComponent(code)}`),

  declareSibling: (
    referenceCode: string,
    phone: string,
    data: { name_en: string; name_zh?: string; source_branch: string }
  ) =>
    fetchAPI<SummerSiblingInfo>(
      `/summer/public/application/${encodeURIComponent(referenceCode)}/sibling?phone=${encodeURIComponent(phone)}`,
      { method: "POST", body: JSON.stringify(data) }
    ),

  removeSibling: (referenceCode: string, phone: string, memberId: number) =>
    fetchAPI<void>(
      `/summer/public/application/${encodeURIComponent(referenceCode)}/sibling/${memberId}?phone=${encodeURIComponent(phone)}`,
      { method: "DELETE" }
    ),

  adminUpdateSibling: (
    memberId: number,
    data: { verification_status: SiblingVerificationStatus; student_id?: string }
  ) =>
    fetchAPI<SummerSiblingInfo>(`/summer/admin/buddy-siblings/${memberId}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  adminDeleteSibling: (memberId: number) =>
    fetchAPI<void>(`/summer/admin/buddy-siblings/${memberId}`, { method: "DELETE" }),

  changeBuddyGroup: (
    referenceCode: string,
    phone: string,
    data: { action: "join" | "leave" | "create"; buddy_code?: string; buddy_referrer_name?: string }
  ) =>
    fetchAPI<{ buddy_code: string | null; member_count: number }>(
      `/summer/public/application/${encodeURIComponent(referenceCode)}/buddy?phone=${encodeURIComponent(phone)}`,
      { method: "PATCH", body: JSON.stringify(data) }
    ),

  // Admin endpoints
  getConfigs: () =>
    fetchAPI<SummerCourseConfig[]>("/summer/configs"),

  createConfig: (data: Partial<SummerCourseConfig>) =>
    fetchAPI<SummerCourseConfig>("/summer/configs", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  getConfig: (id: number) =>
    fetchAPI<SummerCourseConfig>(`/summer/configs/${id}`),

  updateConfig: (id: number, data: Partial<SummerCourseConfig>) =>
    fetchAPI<SummerCourseConfig>(`/summer/configs/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  deleteConfig: (id: number) =>
    fetchAPI<{ success: boolean }>(`/summer/configs/${id}`, { method: "DELETE" }),

  cloneConfig: (id: number, targetYear: number) =>
    fetchAPI<SummerCourseConfig>(`/summer/configs/${id}/clone?target_year=${targetYear}`, {
      method: "POST",
    }),

  getApplications: (params?: {
    config_id?: number;
    application_status?: string;
    grade?: string;
    location?: string;
    search?: string;
    buddy_group_id?: number;
    published?: "published" | "unpublished";
  }) => {
    const searchParams = new URLSearchParams();
    if (params) {
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== "") searchParams.set(k, String(v));
      });
    }
    const qs = searchParams.toString();
    return fetchAPI<SummerApplication[]>(`/summer/applications${qs ? `?${qs}` : ""}`);
  },

  getApplication: (id: number) =>
    fetchAPI<SummerApplication>(`/summer/applications/${id}`),

  updateApplication: (id: number, data: SummerApplicationUpdate) =>
    fetchAPI<SummerApplication>(`/summer/applications/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  // Pin a discount tier on an application before publish. Mirrors
  // enrollmentsAPI.setDiscountOverride but targets the application.
  setApplicationDiscountOverride: (id: number, data: { code: string; reason: string }) =>
    fetchAPI<SummerApplication>(`/summer/applications/${id}/discount-override`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  clearApplicationDiscountOverride: (id: number) =>
    fetchAPI<SummerApplication>(`/summer/applications/${id}/discount-override`, {
      method: "DELETE",
    }),

  getApplicationEdits: (id: number) =>
    fetchAPI<SummerApplicationEditEntry[]>(`/summer/applications/${id}/edits`),

  suggestStudentLinks: (configId: number, options: { dryRun?: boolean } = {}) =>
    fetchAPI<import("@/types").StudentLinkSuggestResult>(
      `/summer/admin/suggest-student-links?config_id=${configId}&dry_run=${options.dryRun ? "true" : "false"}`,
    ),

  pushMarketingSnapshot: () =>
    fetchAPI<import("@/types").SummerMarketingSnapshotResponse>(
      "/summer/marketing/snapshot",
      { method: "POST" },
    ),

  getRevenueReport: () =>
    fetchAPI<import("@/types").BranchRevenueReportResponse>(
      "/summer/revenue/report",
    ),

  refreshRevenueSheet: () =>
    fetchAPI<import("@/types").RevenueSheetRefreshResponse>(
      "/summer/revenue/sheet-refresh",
      { method: "POST" },
    ),

  getApplicationStats: (params?: {
    config_id?: number;
    application_status?: string;
    grade?: string;
    location?: string;
    search?: string;
    buddy_group_id?: number;
    published?: "published" | "unpublished";
  }) => {
    const searchParams = new URLSearchParams();
    if (params) {
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== "") searchParams.set(k, String(v));
      });
    }
    const qs = searchParams.toString();
    return fetchAPI<SummerApplicationStats>(`/summer/applications/stats${qs ? `?${qs}` : ""}`);
  },

  // ---- Arrangement endpoints ----

  getSlots: (configId: number, location?: string) => {
    const params = new URLSearchParams({ config_id: String(configId) });
    if (location) params.set("location", location);
    return fetchAPI<SummerSlot[]>(`/summer/slots?${params}`);
  },

  createSlot: (data: SummerSlotCreate) =>
    fetchAPI<SummerSlot>("/summer/slots", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  updateSlot: (id: number, data: SummerSlotUpdate) =>
    fetchAPI<SummerSlot>(`/summer/slots/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  deleteSlot: (id: number) =>
    fetchAPI<{ success: boolean }>(`/summer/slots/${id}`, { method: "DELETE" }),

  createMakeupSlot: (data: SummerMakeupSlotCreate) =>
    fetchAPI<SummerMakeupSlotCreateResponse>("/summer/makeup-slots", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  createSession: (data: SummerSessionCreate) =>
    fetchAPI<SummerSession>("/summer/sessions", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  updateSessionStatus: (id: number, data: SummerSessionStatusUpdate) =>
    fetchAPI<SummerSession>(`/summer/sessions/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  updateSessionLessonNumber: (
    id: number,
    data: SummerSessionLessonNumberUpdate,
  ) =>
    fetchAPI<SummerSession>(`/summer/sessions/${id}/lesson-number`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  deleteSession: (id: number, cascade = true) =>
    fetchAPI<{ success: boolean }>(`/summer/sessions/${id}?cascade=${cascade}`, { method: "DELETE" }),

  moveSession: (
    id: number,
    payload: {
      target_lesson_id?: number;
      target_date?: string;
      time_slot?: string;
      tutor_id?: number;
      force_create_adhoc?: boolean;
      dry_run?: boolean;
    },
  ) =>
    fetchAPI<{
      session_id: number;
      action: "reused_slot" | "created_adhoc";
      slot_id: number;
      lesson_id: number;
      grade_warning?: string | null;
      tutor_conflict_note?: string | null;
      is_preview?: boolean;
    }>(`/summer/sessions/${id}/move`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  bulkConfirmSessions: ({ configId, location, slotId, applicationId }: {
    configId: number;
    location?: string;
    slotId?: number;
    applicationId?: number;
  }) => {
    const params = new URLSearchParams({ config_id: String(configId) });
    if (location) params.set("location", location);
    if (slotId) params.set("slot_id", String(slotId));
    if (applicationId) params.set("application_id", String(applicationId));
    return fetchAPI<{ confirmed: number; apps_advanced: number }>(`/summer/sessions/bulk-confirm?${params}`, {
      method: "POST",
    });
  },

  bulkCreateSessions: (items: Array<{ application_id: number; slot_id: number; lesson_id: number; session_status?: string }>) =>
    fetchAPI<{ created: number; skipped: number }>("/summer/sessions/bulk-create", {
      method: "POST",
      body: JSON.stringify(items),
    }),

  // ---- Publish bridge ----
  publishApplication: (appId: number) =>
    fetchAPI<SummerPublishResponse>(`/summer/applications/${appId}/publish`, {
      method: "POST",
    }),

  unpublishApplication: (appId: number) =>
    fetchAPI<SummerUnpublishResponse>(`/summer/applications/${appId}/publish`, {
      method: "DELETE",
    }),

  publishApplicationsBatch: (applicationIds: number[]) =>
    fetchAPI<SummerPublishBatchResponse>("/summer/applications/publish-batch", {
      method: "POST",
      body: JSON.stringify({ application_ids: applicationIds } satisfies SummerPublishBatchRequest),
    }),

  getDemand: (configId: number, location: string) =>
    fetchAPI<SummerDemandResponse>(
      `/summer/demand?config_id=${configId}&location=${encodeURIComponent(location)}`
    ),

  getUnassigned: (params: { config_id: number; location?: string; grade?: string }) => {
    const sp = new URLSearchParams({ config_id: String(params.config_id) });
    if (params.location) sp.set("location", params.location);
    if (params.grade) sp.set("grade", params.grade);
    return fetchAPI<SummerApplication[]>(`/summer/unassigned?${sp}`);
  },

  autoSuggest: (data: SummerSuggestRequest) =>
    fetchAPI<SummerSuggestResponse>("/summer/auto-suggest", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  // ---- Tutor Duty endpoints ----

  getActiveTutors: () =>
    fetchAPI<ActiveTutorOption[]>("/summer/tutors/active"),

  getTutorDuties: (configId: number, location: string) =>
    fetchAPI<TutorDuty[]>(
      `/summer/tutor-duties?config_id=${configId}&location=${encodeURIComponent(location)}`
    ),

  bulkSetTutorDuties: (data: {
    config_id: number;
    location: string;
    duties: TutorDutyItem[];
  }) =>
    fetchAPI<{ success: boolean; count: number }>("/summer/tutor-duties/bulk-set", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  // ---- Lessons (materialized class meetings) ----

  generateLessons: (configId: number, location: string, slotId?: number) => {
    const params = new URLSearchParams({ config_id: String(configId), location });
    if (slotId) params.set("slot_id", String(slotId));
    return fetchAPI<{ success: boolean; lessons_created: number; slots_skipped: number }>(
      `/summer/lessons/generate?${params}`,
      { method: "POST" }
    );
  },

  getLessons: (slotId: number) =>
    fetchAPI<SummerLesson[]>(`/summer/lessons?slot_id=${slotId}`),

  updateLesson: (lessonId: number, data: SummerLessonUpdate) =>
    fetchAPI<SummerLesson>(`/summer/lessons/${lessonId}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  getLessonCalendar: (configId: number, location: string, weekStart: string) =>
    fetchAPI<SummerLessonCalendarResponse>(
      `/summer/lessons/calendar?config_id=${configId}&location=${encodeURIComponent(location)}&week_start=${weekStart}`
    ),

  findSlot: (params: {
    config_id: number;
    location: string;
    grade: string;
    lesson_number: number;
    after_date?: string;
    before_date?: string;
  }) => {
    const qs = new URLSearchParams({
      config_id: String(params.config_id),
      location: params.location,
      grade: params.grade,
      lesson_number: String(params.lesson_number),
    });
    if (params.after_date) qs.set("after_date", params.after_date);
    if (params.before_date) qs.set("before_date", params.before_date);
    return fetchAPI<SummerFindSlotResult[]>(`/summer/lessons/find-slot?${qs}`);
  },

  getStudentLessons: (configId: number, location?: string) =>
    fetchAPI<SummerStudentLessonsResponse>(
      `/summer/students/lessons?config_id=${configId}${location ? `&location=${encodeURIComponent(location)}` : ""}`
    ),
};

// ---- Summer Courseware Index API ----

export const summerCoursewareAPI = {
  getIndex: (year: number, grade?: string) =>
    fetchAPI<SummerCoursewareIndexResponse>(
      `/summer/courseware/index?year=${year}${grade ? `&grade=${encodeURIComponent(grade)}` : ""}`
    ),

  // Replaces the year's index with a freshly scanned net-drive listing.
  scan: (data: {
    year: number;
    root_name?: string;
    files: { path: string; mtime_ms?: number }[];
  }) =>
    fetchAPI<SummerCoursewareIndexResponse>("/summer/courseware/scan", {
      method: "POST",
      body: JSON.stringify(data),
    }),
};

// ---- Primary Prospects API ----

export const prospectsAPI = {
  // PIN verification
  verifyPin: (branch: string, pin: string) =>
    fetchAPI<{ valid: boolean }>("/prospects/verify-pin", {
      method: "POST",
      body: JSON.stringify({ branch, pin }),
    }),

  // Public endpoints (PIN-protected)
  bulkCreate: (data: PrimaryProspectBulkCreate) =>
    fetchAPI<{ created: number }>("/prospects/bulk", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  list: (branch: string, year: number) =>
    fetchAPI<PrimaryProspect[]>(`/prospects?branch=${branch}&year=${year}`),

  update: (id: number, branch: string, data: Partial<PrimaryProspect>, year?: number) =>
    fetchAPI<PrimaryProspect>(`/prospects/${id}?branch=${branch}&year=${year ?? new Date().getFullYear()}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  delete: (id: number, branch: string, year?: number) =>
    fetchAPI<{ deleted: boolean }>(`/prospects/${id}?branch=${branch}&year=${year ?? new Date().getFullYear()}`, { method: "DELETE" }),

  // Admin endpoints
  adminList: (params: {
    year: number;
    branch?: string;
    status?: string;
    outreach_status?: string;
    wants_summer?: string;
    wants_regular?: string;
    summer_state?: string;
    regular_state?: string;
    has_wechat?: string;
    search?: string;
  }) => {
    const qs = new URLSearchParams({ year: String(params.year) });
    if (params.branch) qs.set("branch", params.branch);
    if (params.status) qs.set("status", params.status);
    if (params.outreach_status) qs.set("outreach_status", params.outreach_status);
    if (params.wants_summer) qs.set("wants_summer", params.wants_summer);
    if (params.wants_regular) qs.set("wants_regular", params.wants_regular);
    if (params.summer_state) qs.set("summer_state", params.summer_state);
    if (params.regular_state) qs.set("regular_state", params.regular_state);
    if (params.has_wechat) qs.set("has_wechat", params.has_wechat);
    if (params.search) qs.set("search", params.search);
    return fetchAPI<PrimaryProspect[]>(`/prospects/admin?${qs}`);
  },

  adminGet: (id: number) =>
    fetchAPI<PrimaryProspect>(`/prospects/admin/${id}`),

  adminUpdate: (id: number, data: { outreach_status?: string; contact_notes?: string; status?: string; summer_application_id?: number | null; regular_application_id?: number | null }) =>
    fetchAPI<PrimaryProspect>(`/prospects/${id}/admin`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  bulkOutreach: (ids: number[], outreach_status: string) =>
    fetchAPI<{ updated: number }>("/prospects/admin/bulk-outreach", {
      method: "POST",
      body: JSON.stringify({ ids, outreach_status }),
    }),

  stats: (params: {
    year: number;
    status?: string;
    outreach_status?: string;
    wants_summer?: string;
    wants_regular?: string;
    summer_state?: string;
    regular_state?: string;
    has_wechat?: string;
    search?: string;
  }) => {
    const qs = new URLSearchParams({ year: String(params.year) });
    if (params.status) qs.set("status", params.status);
    if (params.outreach_status) qs.set("outreach_status", params.outreach_status);
    if (params.wants_summer) qs.set("wants_summer", params.wants_summer);
    if (params.wants_regular) qs.set("wants_regular", params.wants_regular);
    if (params.summer_state) qs.set("summer_state", params.summer_state);
    if (params.regular_state) qs.set("regular_state", params.regular_state);
    if (params.has_wechat) qs.set("has_wechat", params.has_wechat);
    if (params.search) qs.set("search", params.search);
    return fetchAPI<PrimaryProspectStats[]>(`/prospects/admin/stats?${qs}`);
  },

  findMatches: (id: number) =>
    fetchAPI<PrimaryProspectMatchResult>(`/prospects/admin/match/${id}`),

  autoMatch: (year: number, options: { dryRun?: boolean } = {}) =>
    fetchAPI<import("@/types").AutoMatchResult>(
      `/prospects/admin/auto-match?year=${year}&dry_run=${options.dryRun ? "true" : "false"}`,
      { method: "POST" },
    ),

  findRegularMatches: (id: number) =>
    fetchAPI<PrimaryProspectMatchResult>(`/prospects/admin/regular-match/${id}`),

  regularAutoMatch: (year: number, options: { dryRun?: boolean } = {}) =>
    fetchAPI<import("@/types").AutoMatchResult>(
      `/prospects/admin/regular-auto-match?year=${year}&dry_run=${options.dryRun ? "true" : "false"}`,
      { method: "POST" },
    ),

  // Course-parameterized wrappers so components pass a course through instead
  // of branching on which endpoint or link field belongs to which course.
  findCourseMatches: (id: number, course: ProspectCourse) =>
    course === "summer" ? prospectsAPI.findMatches(id) : prospectsAPI.findRegularMatches(id),

  linkCourseApplication: (id: number, course: ProspectCourse, applicationId: number | null) =>
    prospectsAPI.adminUpdate(
      id,
      course === "summer" ? { summer_application_id: applicationId } : { regular_application_id: applicationId },
    ),
};

// Deep link into an applications page with its search box prefilled. Both
// pages read the ?q= param — this helper owns that contract for every link
// from the prospects surfaces.
export const applicationSearchHref = (course: ProspectCourse, ref: string | null | undefined) =>
  `/admin/${course}/applications?q=${encodeURIComponent(ref || "")}`;

export const buddyTrackerAPI = {
  verifyPin: (branch: string, pin: string) =>
    fetchAPI<{ valid: boolean }>("/buddy-tracker/verify-pin", {
      method: "POST",
      body: JSON.stringify({ branch, pin }),
    }),

  list: (branch: string, year: number) =>
    fetchAPI<BuddyMember[]>(`/buddy-tracker/members?branch=${branch}&year=${year}`),

  create: (data: BuddyMemberCreate) =>
    fetchAPI<BuddyMember>("/buddy-tracker/members", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  update: (id: number, branch: string, data: BuddyMemberUpdate) =>
    fetchAPI<BuddyMember>(`/buddy-tracker/members/${id}?branch=${branch}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  delete: (id: number, branch: string) =>
    fetchAPI<{ deleted: boolean }>(`/buddy-tracker/members/${id}?branch=${branch}`, {
      method: "DELETE",
    }),

  linkMember: (id: number, branch: string, buddyCode: string, isSibling?: boolean) =>
    fetchAPI<BuddyMember>(`/buddy-tracker/members/${id}/link?branch=${branch}`, {
      method: "PATCH",
      body: JSON.stringify({ buddy_code: buddyCode, is_sibling: isSibling ?? false }),
    }),

  unlinkMember: (id: number, branch: string) =>
    fetchAPI<BuddyMember>(`/buddy-tracker/members/${id}/unlink?branch=${branch}`, {
      method: "PATCH",
    }),

  lookupGroup: (code: string, branch: string) =>
    fetchAPI<BuddyGroupLookup>(`/buddy-tracker/groups/${code}?branch=${branch}`),

  adminLookupGroup: (code: string) =>
    fetchAPI<BuddyGroupLookup>(`/buddy-tracker/admin/groups/${code}`),

  verifyCard: (cardNumber: string) =>
    fetchAPI<{ valid: boolean; branch: string }>("/buddy-tracker/verify-card", {
      method: "POST",
      body: JSON.stringify({ card_number: cardNumber }),
    }),
};

export const waitlistAPI = {
  getAll: (params: {
    is_active?: boolean;
    location?: string;
    grade?: string;
    entry_type?: string;
    search?: string;
    sort_by?: string;
    sort_order?: string;
    limit?: number;
    offset?: number;
  } = {}) => {
    const searchParams = new URLSearchParams();
    if (params.is_active !== undefined) searchParams.append("is_active", String(params.is_active));
    if (params.location) searchParams.append("location", params.location);
    if (params.grade) searchParams.append("grade", params.grade);
    if (params.entry_type) searchParams.append("entry_type", params.entry_type);
    if (params.search) searchParams.append("search", params.search);
    if (params.sort_by) searchParams.append("sort_by", params.sort_by);
    if (params.sort_order) searchParams.append("sort_order", params.sort_order);
    if (params.limit) searchParams.append("limit", params.limit.toString());
    if (params.offset) searchParams.append("offset", params.offset.toString());
    const query = searchParams.toString();
    return fetchAPI<WaitlistEntry[]>(`/waitlist${query ? `?${query}` : ""}`);
  },

  getById: (id: number) =>
    fetchAPI<WaitlistEntry>(`/waitlist/${id}`),

  create: (data: WaitlistEntryCreate) =>
    fetchAPI<WaitlistEntry>("/waitlist", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  bulkCreate: (entries: WaitlistEntryBulkItem[]) =>
    fetchAPI<{ created: number }>("/waitlist/bulk", {
      method: "POST",
      body: JSON.stringify({ entries }),
    }),

  update: (id: number, data: WaitlistEntryUpdate) =>
    fetchAPI<WaitlistEntry>(`/waitlist/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  remove: (id: number) =>
    fetchAPI<{ deleted: boolean }>(`/waitlist/${id}`, {
      method: "DELETE",
    }),
};

// Export all APIs as a single object
export const regularAPI = {
  // Public endpoints (no auth)
  getFormConfig: () =>
    fetchAPI<RegularCourseFormConfig>("/regular/public/config"),

  submitApplication: (data: RegularApplicationCreate) =>
    fetchAPI<RegularApplicationSubmitResponse>("/regular/public/apply", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  checkStatus: (referenceCode: string, phone: string) =>
    fetchAPI<RegularApplicationStatusResponse>(
      `/regular/public/status/${encodeURIComponent(referenceCode)}?phone=${encodeURIComponent(phone)}`
    ),

  editApplication: (
    referenceCode: string,
    phone: string,
    data: RegularApplicationEditRequest
  ) =>
    fetchAPI<RegularApplicationStatusResponse>(
      `/regular/public/application/${encodeURIComponent(referenceCode)}?phone=${encodeURIComponent(phone)}`,
      { method: "PATCH", body: JSON.stringify(data) }
    ),

  // Admin endpoints
  getConfigs: () =>
    fetchAPI<RegularCourseConfig[]>("/regular/configs"),

  createConfig: (data: Partial<RegularCourseConfig>) =>
    fetchAPI<RegularCourseConfig>("/regular/configs", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  getConfig: (id: number) =>
    fetchAPI<RegularCourseConfig>(`/regular/configs/${id}`),

  updateConfig: (id: number, data: Partial<RegularCourseConfig>) =>
    fetchAPI<RegularCourseConfig>(`/regular/configs/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  deleteConfig: (id: number) =>
    fetchAPI<{ success: boolean }>(`/regular/configs/${id}`, { method: "DELETE" }),

  cloneConfig: (id: number, targetYear: number) =>
    fetchAPI<RegularCourseConfig>(`/regular/configs/${id}/clone?target_year=${targetYear}`, {
      method: "POST",
    }),

  getApplications: (params?: {
    config_id?: number;
    application_status?: string;
    grade?: string;
    location?: string;
    search?: string;
    published?: "published" | "unpublished";
  }) => {
    const searchParams = new URLSearchParams();
    if (params) {
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== "") searchParams.set(k, String(v));
      });
    }
    const qs = searchParams.toString();
    return fetchAPI<RegularApplication[]>(`/regular/applications${qs ? `?${qs}` : ""}`);
  },

  getApplicationStats: (params?: {
    config_id?: number;
    application_status?: string;
    grade?: string;
    location?: string;
    search?: string;
    published?: "published" | "unpublished";
  }) => {
    const searchParams = new URLSearchParams();
    if (params) {
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== "") searchParams.set(k, String(v));
      });
    }
    const qs = searchParams.toString();
    return fetchAPI<RegularApplicationStats>(`/regular/applications/stats${qs ? `?${qs}` : ""}`);
  },

  getApplication: (id: number) =>
    fetchAPI<RegularApplication>(`/regular/applications/${id}`),

  updateApplication: (id: number, data: RegularApplicationUpdate) =>
    fetchAPI<RegularApplication>(`/regular/applications/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  getApplicationEdits: (id: number) =>
    fetchAPI<RegularApplicationEditEntry[]>(`/regular/applications/${id}/edits`),

  // Super Admin cleanup for test submissions. The backend refuses (409) while
  // a published enrollment still references the application.
  deleteApplication: (id: number) =>
    fetchAPI<{ success: boolean }>(`/regular/applications/${id}`, { method: "DELETE" }),

  // Same response shape as the summer endpoint, so both link-suggestion
  // modals read one set of types.
  suggestStudentLinks: (configId: number, dryRun: boolean) =>
    fetchAPI<import("@/types").StudentLinkSuggestResult>(
      `/regular/admin/suggest-student-links?config_id=${configId}&dry_run=${dryRun}`
    ),

  /** Parent-facing schedule + fee messages, generated from the schedule and
   *  fee inputs the publish flow will use. */
  getApplicationMessages: (
    id: number,
    params: { lessons_paid?: number; discount_id?: number | null; first_lesson_date?: string | null } = {}
  ) => {
    const qs = new URLSearchParams();
    if (params.lessons_paid != null) qs.set("lessons_paid", String(params.lessons_paid));
    if (params.discount_id != null) qs.set("discount_id", String(params.discount_id));
    if (params.first_lesson_date) qs.set("first_lesson_date", params.first_lesson_date);
    const q = qs.toString();
    return fetchAPI<RegularApplicationMessages>(
      `/regular/applications/${id}/messages${q ? `?${q}` : ""}`
    );
  },

  getDemand: (configId: number, location: string) =>
    fetchAPI<RegularDemandResponse>(
      `/regular/demand?config_id=${configId}&location=${encodeURIComponent(location)}`
    ),

  // Arrangement: weekly slots + assignment + suggestions
  getSlots: (configId: number, location?: string) =>
    fetchAPI<RegularSlot[]>(
      `/regular/slots?config_id=${configId}${location ? `&location=${encodeURIComponent(location)}` : ""}`
    ),

  createSlot: (data: RegularSlotCreate) =>
    fetchAPI<RegularSlot>("/regular/slots", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  updateSlot: (id: number, data: RegularSlotUpdate) =>
    fetchAPI<RegularSlot>(`/regular/slots/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  deleteSlot: (id: number) =>
    fetchAPI<{ success: boolean }>(`/regular/slots/${id}`, { method: "DELETE" }),

  assignSlot: (applicationId: number, slotId: number | null) =>
    fetchAPI<RegularApplication>(`/regular/applications/${applicationId}/slot`, {
      method: "PATCH",
      body: JSON.stringify({ slot_id: slotId }),
    }),

  getSuggestions: (configId: number, applicationId: number) =>
    fetchAPI<RegularSuggestResponse>(
      `/regular/suggest?config_id=${configId}&application_id=${applicationId}`
    ),

  // ---- School aliases ----
  /** Assign a canonical school code to one typed spelling. The backend folds
   *  the raw spelling into its stored key; the application itself is never
   *  modified. Re-assigning a spelling overwrites its target. */
  createSchoolAlias: (raw: string, target: string) =>
    fetchAPI<{ alias_key: string; target: string }>(`/regular/school-aliases`, {
      method: "POST",
      body: JSON.stringify({ raw, target }),
    }),

  /** The known school-code vocabulary for assign dropdowns: every alias
   *  target in use plus every distinct code on student records, sorted. */
  getSchoolCodes: () => fetchAPI<string[]>(`/regular/school-codes`),

  // ---- Prospect journey ----
  linkProspect: (applicationId: number, prospectId: number | null) =>
    fetchAPI<RegularApplication>(`/regular/applications/${applicationId}/prospect`, {
      method: "PATCH",
      body: JSON.stringify({ prospect_id: prospectId }),
    }),

  getProspectSuggestions: (applicationId: number) =>
    fetchAPI<import("@/types").RegularProspectSuggestResponse>(
      `/regular/applications/${applicationId}/prospect-suggestions`
    ),

  getConversion: (year: number, branch?: string | null) =>
    fetchAPI<import("@/types").RegularConversionResponse>(
      `/regular/conversion?year=${year}${branch ? `&branch=${encodeURIComponent(branch)}` : ""}`
    ),

  getRetention: (year: number, branch?: string | null) =>
    fetchAPI<import("@/types").RegularRetentionResponse>(
      `/regular/retention?year=${year}${branch ? `&branch=${encodeURIComponent(branch)}` : ""}`
    ),

  /** The caller's own students only. Defaults to the open intake.
   *
   *  `tutorId` asks for somebody else's list, which only an admin may do. It
   *  is what makes impersonation reach the data: the sidebar picks a tutor and
   *  the page has to answer as them rather than as the person logged in. */
  getMyRetention: (year?: number | null, tutorId?: number | null) =>
    fetchAPI<import("@/types").RegularRetentionMineResponse>(
      `/regular/retention/mine${buildLocationQuery({ year }, undefined, tutorId ?? undefined)}`
    ),

  /** The caller's own September classes and who has been placed in them. */
  getMyClass: (year?: number | null, tutorId?: number | null) =>
    fetchAPI<import("@/types").RegularMyClassResponse>(
      `/regular/class/mine${buildLocationQuery({ year }, undefined, tutorId ?? undefined)}`
    ),

  publishApplication: (id: number, data: RegularPublishRequest) =>
    fetchAPI<RegularPublishResponse>(`/regular/applications/${id}/publish`, {
      method: "POST",
      body: JSON.stringify(data),
    }),

  unpublishApplication: (id: number) =>
    fetchAPI<RegularUnpublishResponse>(`/regular/applications/${id}/publish`, {
      method: "DELETE",
    }),

  publishApplicationsBatch: (
    items: Array<{ application_id: number } & RegularPublishRequest>
  ) =>
    fetchAPI<RegularPublishBatchResponse>("/regular/applications/publish-batch", {
      method: "POST",
      body: JSON.stringify({ items }),
    }),

  // ---- Tutor Duty endpoints ----

  // Off the general tutors endpoint rather than an intake-specific one: the
  // roster is the same list of people whichever intake is being staffed.
  getActiveTutors: async (): Promise<ActiveTutorOption[]> =>
    // Regular slots and duties have no end date, so anybody with a leaving
    // date is out, not only those who have already gone.
    pickableForOpenEndedWork(await tutorsAPI.getAll())
      .map((t) => ({
        id: t.id,
        tutor_name: t.tutor_name,
        default_location: t.default_location ?? null,
      })),

  getTutorDuties: (configId: number, location: string) =>
    fetchAPI<TutorDuty[]>(
      `/regular/tutor-duties?config_id=${configId}&location=${encodeURIComponent(location)}`
    ),

  bulkSetTutorDuties: (data: {
    config_id: number;
    location: string;
    duties: TutorDutyItem[];
  }) =>
    fetchAPI<{ success: boolean; count: number }>("/regular/tutor-duties/bulk-set", {
      method: "POST",
      body: JSON.stringify(data),
    }),
};

export const employmentAPI = {
  /** Lessons booked past a leaver's last working day, grouped by tutor. */
  getOverrun: () => fetchAPI<EmploymentOverrun>("/admin/employment/overrun"),

  /** Everything still pointing at one tutor: sessions, slots, duties, the lot. */
  getDepartureLoad: (tutorId: number) =>
    fetchAPI<DepartureLoad>(`/tutors/${tutorId}/departure-load`),

  /** Pull leaving dates from ARK now instead of waiting for tonight's run. */
  sync: () => fetchAPI<EmploymentSyncResult>("/admin/employment/sync", { method: "POST" }),
};

/**
 * A page of lesson ink as the server holds it. The target is `ex:<exercise id>`
 * or `preview:<file id>`, and the page index is the page of the PDF counted
 * from 0, or a Draft sheet's own index, 1000 and up.
 */
export interface LessonInkPage {
  session_id: number;
  target_key: string;
  page_index: number;
  pdf_page: number | null;
  pdf_name: string | null;
  strokes: Stroke[];
  version: number;
  updated_by: string;
  updated_by_name: string | null;
  updated_at: string | null;
}

export type LessonInkPageIn = Pick<
  LessonInkPage, "session_id" | "target_key" | "page_index" | "pdf_page" | "pdf_name" | "strokes"
>;

type LessonInkPageKey = Pick<LessonInkPage, "session_id" | "target_key" | "page_index">;

export interface LessonInkSaveResult {
  saved: (LessonInkPageKey & { version: number })[];
  /** Pages whose exercise has left its lesson. Their ink went with it, so there's nothing to save. */
  dropped: LessonInkPageKey[];
}

export const lessonInkAPI = {
  /** Every page of ink for the given lessons, cleared pages included. */
  read: (sessionIds: number[]) =>
    fetchAPI<{ pages: LessonInkPage[] }>(`/lesson-ink?session_ids=${sessionIds.join(",")}`),

  save: (pages: LessonInkPageIn[]) =>
    fetchAPI<LessonInkSaveResult>("/lesson-ink", { method: "PUT", body: JSON.stringify({ pages }) }),

  /**
   * One last try as the tab closes. A keepalive request can carry at most
   * 64 KB, so a bigger batch isn't sent at all, and the pages stay in the
   * tab's own storage for the next time the lesson opens.
   */
  saveOnExit: (pages: LessonInkPageIn[]) => {
    const body = JSON.stringify({ pages });
    if (pages.length === 0 || body.length > 60_000) return;
    fetchAPI("/lesson-ink", { method: "PUT", keepalive: true, body }).catch(() => {});
  },
};

export const homeworkAPI = {
  /** Homework still open for each of the given sessions, keyed by session id. */
  getToCheck: (sessionIds: number[]) => {
    return fetchAPI<SessionHomework[]>(
      `/homework/to-check?session_ids=${sessionIds.join(",")}`
    );
  },

  /**
   * Every homework assignment a student has been set, with its check state.
   *
   * The whole record rather than the rolling backlog, so the student page can
   * show and mark homework the lesson surfaces have already let go of.
   */
  getForStudent: (studentId: number, limit = 500) => {
    return fetchAPI<HomeworkCompletion[]>(
      `/students/${studentId}/homework?limit=${limit}`
    );
  },

  /** Open homework counts per session, for list badges. */
  getCounts: (sessionIds: number[]) => {
    return fetchAPI<HomeworkCount[]>(
      `/homework/counts?session_ids=${sessionIds.join(",")}`
    );
  },

  /** Attach a photo or PDF of what the student handed in. */
  uploadFile: (sessionId: number, sessionExerciseId: number, file: File) => {
    const formData = new FormData();
    formData.append("file", file);

    return fetchAPI<HomeworkCompletion>(
      `/sessions/${sessionId}/homework/${sessionExerciseId}/files`,
      { method: "POST", body: formData }
    );
  },

  /** Remove one attachment. Returns the homework with its remaining files. */
  deleteFile: (sessionId: number, sessionExerciseId: number, fileId: number) => {
    return fetchAPI<HomeworkCompletion>(
      `/sessions/${sessionId}/homework/${sessionExerciseId}/files/${fileId}`,
      { method: "DELETE" }
    );
  },

  /** Mark one homework assignment as checked in this session. */
  mark: (
    sessionId: number,
    sessionExerciseId: number,
    updates: {
      completion_status?: HomeworkStatus;
      homework_rating?: string | null;
      tutor_comments?: string | null;
    }
  ) => {
    return fetchAPI<HomeworkCompletion>(
      `/sessions/${sessionId}/homework/${sessionExerciseId}`,
      {
        method: "PATCH",
        body: JSON.stringify(updates),
      }
    );
  },
};

export const api = {
  tutors: tutorsAPI,
  students: studentsAPI,
  enrollments: enrollmentsAPI,
  sessions: sessionsAPI,
  calendar: calendarAPI,
  stats: statsAPI,
  revenue: revenueAPI,
  courseware: coursewareAPI,
  curriculum: curriculumAPI,
  paperless: paperlessAPI,
  pathAliases: pathAliasesAPI,
  holidays: holidaysAPI,
  documentProcessing: documentProcessingAPI,
  parentCommunications: parentCommunicationsAPI,
  locationSettings: locationSettingsAPI,
  terminations: terminationsAPI,
  messages: messagesAPI,
  proposals: proposalsAPI,
  extensionRequests: extensionRequestsAPI,
  examRevision: examRevisionAPI,
  debug: debugAPI,
  discounts: discountsAPI,
  wecom: wecomAPI,
  unlistedLessons: unlistedLessonsAPI,
  summer: summerAPI,
  regular: regularAPI,
  prospects: prospectsAPI,
  buddyTracker: buddyTrackerAPI,
  auth: authAPI,
  arkLeave: arkLeaveAPI,
  waitlist: waitlistAPI,
  homework: homeworkAPI,
  employment: employmentAPI,
};
