import {
  authConfigResponseSchema,
  accountExportSchema,
  classNoteAiRequeueResponseSchema,
  deleteAccountResponseSchema,
  healthResponseSchema,
  journeyResponseSchema,
  meResponseSchema,
  noteReviewListResponseSchema,
  noteReviewResponseSchema,
  similarNotesResponseSchema,
  parkedClassNotesResponseSchema,
  reviewListResponseSchema,
  reviewQuestionDetailSchema,
  reviewQuestionResponseSchema,
  signInResponseSchema,
  type AuthConfigResponse,
  type AccountExport,
  type DeleteAccountResponse,
  type EssentialsRequest,
  type HealthResponse,
  type JourneyRequest,
  type JourneyResponse,
  type MeResponse,
  type EditQuestionRequest,
  type QuestionStatus,
  type NoteReviewDetail,
  type SimilarNote,
  type NoteReviewListResponse,
  type NoteReviewStatus,
  type ReviewListResponse,
  type ReviewQuestion,
  type ReviewQuestionDetail,
  type SignInResponse,
  type UniversityAcademicProfile,
  type UniversityCbtSubmission,
  type ClassNoteUploadRequest,
  classNoteContributionsResponseSchema,
  classNoteListResponseSchema,
  classNoteUploadCompleteSchema,
  classNoteUploadGrantSchema,
  adminLibraryResponseSchema,
  libraryLinkResponseSchema,
  libraryRemoveResponseSchema,
  libraryUploadCompleteSchema,
  libraryUploadGrantSchema,
  studentLibraryResponseSchema,
  type LibraryUploadRequest,
  universityCbtQuestionsResponseSchema,
  universityCbtHistoryResponseSchema,
  universityCbtResultSchema,
  universityProfileResponseSchema,
} from '@scholars/shared';

const API_URL = import.meta.env.VITE_API_URL ?? '';

/** The server answered with an error code, e.g. { "error": "account_suspended" }. */
export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  /** For "validation_failed": which form field broke which rule, e.g. { displayName: "too_short" }. */
  readonly fields: Record<string, string> | undefined;
  constructor(code: string, status: number, fields?: Record<string, string>) {
    super(code);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.fields = fields;
  }
}

/** The server could not be reached at all (no internet, server down). */
export class NetworkError extends Error {
  constructor() {
    super('network');
    this.name = 'NetworkError';
  }
}

interface CallOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
}

async function call(path: string, options: CallOptions = {}): Promise<Response> {
  const hasBody = options.body !== undefined;
  try {
    return await fetch(`${API_URL}${path}`, {
      method: options.method ?? 'GET',
      // Send the sign-in cookie. "include" is only needed when the API lives on another address.
      credentials: API_URL ? 'include' : 'same-origin',
      headers: hasBody ? { 'Content-Type': 'application/json' } : undefined,
      body: hasBody ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new NetworkError();
  }
}

async function errorFrom(res: Response): Promise<ApiError> {
  let code = 'unknown_error';
  let fields: Record<string, string> | undefined;
  try {
    const body: unknown = await res.json();
    if (typeof body === 'object' && body !== null && 'error' in body) {
      const value = (body as { error: unknown }).error;
      if (typeof value === 'string') code = value;
      const f = (body as { fields?: unknown }).fields;
      if (typeof f === 'object' && f !== null) {
        fields = Object.fromEntries(
          Object.entries(f).filter(
            (entry): entry is [string, string] => typeof entry[1] === 'string',
          ),
        );
      }
    }
  } catch {
    /* the body was not JSON; keep the generic code */
  }
  return new ApiError(code, res.status, fields);
}

/**
 * Asks the API how it is doing. A 503 ("degraded") still carries a valid body,
 * so we validate the body instead of trusting the status code alone.
 */
export async function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const res = await call('/api/health', { signal });
  const data: unknown = await res.json();
  return healthResponseSchema.parse(data);
}

export async function getAuthConfig(signal?: AbortSignal): Promise<AuthConfigResponse> {
  const res = await call('/api/auth/config', { signal });
  if (!res.ok) throw await errorFrom(res);
  return authConfigResponseSchema.parse(await res.json());
}

/** Who is signed in on this device. Returns null when nobody is (that is normal, not an error). */
export async function getMe(signal?: AbortSignal): Promise<MeResponse | null> {
  const res = await call('/api/auth/me', { signal });
  if (res.status === 401) return null;
  if (!res.ok) throw await errorFrom(res);
  return meResponseSchema.parse(await res.json());
}

export async function signInWithGoogle(idToken: string): Promise<SignInResponse> {
  const res = await call('/api/auth/google', { method: 'POST', body: { idToken } });
  if (!res.ok) throw await errorFrom(res);
  return signInResponseSchema.parse(await res.json());
}

export async function signOutOnServer(): Promise<void> {
  const res = await call('/api/auth/logout', { method: 'POST' });
  if (!res.ok) throw await errorFrom(res);
}

/** Signs out every active device for this account. */
export async function signOutEverywhere(): Promise<void> {
  const res = await call('/api/auth/logout-all', { method: 'POST' });
  if (!res.ok) throw await errorFrom(res);
}

/** Requests a validated copy of the signed-in person's account data. */
export async function exportMyData(): Promise<AccountExport> {
  const res = await call('/api/me/export');
  if (!res.ok) throw await errorFrom(res);
  return accountExportSchema.parse(await res.json());
}

/**
 * Asks for the account to be deleted. The server locks it and signs out every device; it is erased
 * for good after the grace period unless the person signs in again. Failures come back as ApiError:
 * "confirmation_incorrect", "recent_sign_in_required" or "last_admin".
 */
export async function requestAccountDeletion(confirmation: string): Promise<DeleteAccountResponse> {
  const res = await call('/api/me/delete', { method: 'POST', body: { confirmation } });
  if (!res.ok) throw await errorFrom(res);
  return deleteAccountResponseSchema.parse(await res.json());
}

/** Saves onboarding Stage 1. A rule failure comes back as ApiError("validation_failed") with `fields`. */
export async function saveEssentials(input: EssentialsRequest): Promise<MeResponse> {
  const res = await call('/api/me/essentials', { method: 'PUT', body: input });
  if (!res.ok) throw await errorFrom(res);
  return meResponseSchema.parse(await res.json());
}

/** Reads the signed-in student's private Stage 2 preferences. */
export async function getJourney(signal?: AbortSignal): Promise<JourneyResponse> {
  const res = await call('/api/me/journey', { signal });
  if (!res.ok) throw await errorFrom(res);
  return journeyResponseSchema.parse(await res.json());
}

/** Partially saves Stage 2 so each screen can persist without overwriting other answers. */
export async function saveJourney(input: JourneyRequest): Promise<JourneyResponse> {
  const res = await call('/api/me/journey', { method: 'PUT', body: input });
  if (!res.ok) throw await errorFrom(res);
  return journeyResponseSchema.parse(await res.json());
}

/** Finishes or skips Stage 2. Refresh /api/auth/me afterwards to update onboarding routing. */
export async function completeJourney(): Promise<JourneyResponse> {
  const res = await call('/api/me/journey/complete', { method: 'POST' });
  if (!res.ok) throw await errorFrom(res);
  return journeyResponseSchema.parse(await res.json());
}

export async function getUniversityProfile(signal?: AbortSignal) {
  const res = await call('/api/me/university-profile', { signal });
  if (!res.ok) throw await errorFrom(res);
  return universityProfileResponseSchema.parse(await res.json());
}

export async function saveUniversityProfile(profile: UniversityAcademicProfile) {
  const res = await call('/api/me/university-profile', { method: 'PUT', body: profile });
  if (!res.ok) throw await errorFrom(res);
  return universityProfileResponseSchema.parse(await res.json());
}

export async function completeUniversitySetup(): Promise<void> {
  const res = await call('/api/me/university-profile/complete', { method: 'POST' });
  if (!res.ok) throw await errorFrom(res);
}

export async function getUniversityCbtQuestions(courseId: string, signal?: AbortSignal) {
  const res = await call(`/api/student/cbt/${encodeURIComponent(courseId)}`, { signal });
  if (!res.ok) throw await errorFrom(res);
  return universityCbtQuestionsResponseSchema.parse(await res.json());
}

export async function submitUniversityCbt(courseId: string, submission: UniversityCbtSubmission) {
  const res = await call(`/api/student/cbt/${encodeURIComponent(courseId)}/submit`, {
    method: 'POST',
    body: submission,
  });
  if (!res.ok) throw await errorFrom(res);
  return universityCbtResultSchema.parse(await res.json());
}

export async function getUniversityCbtHistory(courseId: string, signal?: AbortSignal) {
  const res = await call(`/api/student/cbt/${encodeURIComponent(courseId)}/history`, { signal });
  if (!res.ok) throw await errorFrom(res);
  return universityCbtHistoryResponseSchema.parse(await res.json());
}

export async function getClassNotes(courseId: string, signal?: AbortSignal) {
  const res = await call(
    `/api/student/missed-class-notes?courseId=${encodeURIComponent(courseId)}`,
    { signal },
  );
  if (!res.ok) throw await errorFrom(res);
  return classNoteListResponseSchema.parse(await res.json());
}

export async function listMyClassNoteContributions(signal?: AbortSignal) {
  const res = await call('/api/student/missed-class-notes/contributions', { signal });
  if (!res.ok) throw await errorFrom(res);
  return classNoteContributionsResponseSchema.parse(await res.json());
}

export async function listParkedClassNotes(signal?: AbortSignal) {
  const res = await call('/api/admin/class-notes/ai-paused', { signal });
  if (!res.ok) throw await errorFrom(res);
  return parkedClassNotesResponseSchema.parse(await res.json());
}

export async function requeueParkedClassNote(noteId: string) {
  const res = await call(`/api/admin/class-notes/${encodeURIComponent(noteId)}/requeue-ai`, {
    method: 'POST',
    body: {},
  });
  if (!res.ok) throw await errorFrom(res);
  return classNoteAiRequeueResponseSchema.parse(await res.json());
}

export async function requestClassNoteUpload(input: ClassNoteUploadRequest) {
  const res = await call('/api/student/missed-class-notes/uploads', {
    method: 'POST',
    body: input,
  });
  if (!res.ok) throw await errorFrom(res);
  return classNoteUploadGrantSchema.parse(await res.json());
}

export async function completeClassNoteUpload(noteId: string) {
  const res = await call(`/api/student/missed-class-notes/${encodeURIComponent(noteId)}/complete`, {
    method: 'POST',
    body: {},
  });
  if (!res.ok) throw await errorFrom(res);
  return classNoteUploadCompleteSchema.parse(await res.json());
}

// ───────── Teacher review (teachers and admins only; the server checks the role every time) ─────────

/** How many questions the review queue loads at a time (small, to save data). */
export const REVIEW_PAGE_SIZE = 20;

export async function listReviewQuestions(
  status: QuestionStatus,
  offset: number,
  signal?: AbortSignal,
): Promise<ReviewListResponse> {
  const res = await call(
    `/api/teacher/questions?status=${status}&limit=${REVIEW_PAGE_SIZE}&offset=${offset}`,
    { signal },
  );
  if (!res.ok) throw await errorFrom(res);
  return reviewListResponseSchema.parse(await res.json());
}

export async function getReviewQuestion(
  id: string,
  signal?: AbortSignal,
): Promise<ReviewQuestionDetail> {
  const res = await call(`/api/teacher/questions/${encodeURIComponent(id)}`, { signal });
  if (!res.ok) throw await errorFrom(res);
  return reviewQuestionDetailSchema.parse(await res.json());
}

/** Edits the wording. The question goes back to "pending" and its version goes up by one. */
export async function editReviewQuestion(
  id: string,
  input: EditQuestionRequest,
): Promise<ReviewQuestion> {
  const res = await call(`/api/teacher/questions/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: input,
  });
  if (!res.ok) throw await errorFrom(res);
  return reviewQuestionResponseSchema.parse(await res.json()).question;
}

/** Approves the version the reviewer was looking at. Failures: "version_conflict", "invalid_state". */
export async function approveReviewQuestion(
  id: string,
  expectedVersion: number,
): Promise<ReviewQuestion> {
  const res = await call(`/api/teacher/questions/${encodeURIComponent(id)}/approve`, {
    method: 'POST',
    body: { expectedVersion },
  });
  if (!res.ok) throw await errorFrom(res);
  return reviewQuestionResponseSchema.parse(await res.json()).question;
}

export async function rejectReviewQuestion(
  id: string,
  expectedVersion: number,
  reason: string,
): Promise<ReviewQuestion> {
  const res = await call(`/api/teacher/questions/${encodeURIComponent(id)}/reject`, {
    method: 'POST',
    body: { expectedVersion, reason },
  });
  if (!res.ok) throw await errorFrom(res);
  return reviewQuestionResponseSchema.parse(await res.json()).question;
}

// ───────── Reviewing missed-class notes (teachers and administrators) ─────────

export async function listReviewNotes(
  status: NoteReviewStatus,
  offset: number,
  signal?: AbortSignal,
): Promise<NoteReviewListResponse> {
  const res = await call(
    `/api/teacher/notes?status=${status}&limit=${REVIEW_PAGE_SIZE}&offset=${offset}`,
    { signal },
  );
  if (!res.ok) throw await errorFrom(res);
  return noteReviewListResponseSchema.parse(await res.json());
}

export async function getReviewNote(id: string, signal?: AbortSignal): Promise<NoteReviewDetail> {
  const res = await call(`/api/teacher/notes/${encodeURIComponent(id)}`, { signal });
  if (!res.ok) throw await errorFrom(res);
  return noteReviewResponseSchema.parse(await res.json()).note;
}

export async function approveReviewNote(id: string): Promise<NoteReviewDetail> {
  const res = await call(`/api/teacher/notes/${encodeURIComponent(id)}/approve`, {
    method: 'POST',
    body: {},
  });
  if (!res.ok) throw await errorFrom(res);
  return noteReviewResponseSchema.parse(await res.json()).note;
}

export async function rejectReviewNote(id: string, reason: string): Promise<NoteReviewDetail> {
  const res = await call(`/api/teacher/notes/${encodeURIComponent(id)}/reject`, {
    method: 'POST',
    body: { reason },
  });
  if (!res.ok) throw await errorFrom(res);
  return noteReviewResponseSchema.parse(await res.json()).note;
}

/** Other notes for the same course and lecture date, so a reviewer can spot copies. */
export async function getSimilarReviewNotes(
  id: string,
  signal?: AbortSignal,
): Promise<SimilarNote[]> {
  const res = await call(`/api/teacher/notes/${encodeURIComponent(id)}/similar`, { signal });
  if (!res.ok) throw await errorFrom(res);
  return similarNotesResponseSchema.parse(await res.json()).notes;
}

/** Marks a waiting note as a copy of one that is already approved. */
export async function markReviewNoteDuplicate(id: string, originalId: string): Promise<void> {
  const res = await call(`/api/teacher/notes/${encodeURIComponent(id)}/duplicate`, {
    method: 'POST',
    body: { originalId },
  });
  if (!res.ok) throw await errorFrom(res);
}

// ───────── Course library (PDFs). Students read; administrators add and remove. ─────────

export async function getCourseLibrary(courseId: string, signal?: AbortSignal) {
  const res = await call(`/api/student/library?courseId=${encodeURIComponent(courseId)}`, {
    signal,
  });
  if (!res.ok) throw await errorFrom(res);
  return studentLibraryResponseSchema.parse(await res.json());
}

/** A short-lived link to one PDF. The server checks that the student selected the course. */
export async function getCourseMaterialLink(materialId: string) {
  const res = await call(`/api/student/library/${encodeURIComponent(materialId)}/link`);
  if (!res.ok) throw await errorFrom(res);
  return libraryLinkResponseSchema.parse(await res.json());
}

export async function listLibraryForAdmin(courseId: string, signal?: AbortSignal) {
  const res = await call(`/api/admin/library?courseId=${encodeURIComponent(courseId)}`, {
    signal,
  });
  if (!res.ok) throw await errorFrom(res);
  return adminLibraryResponseSchema.parse(await res.json());
}

export async function requestLibraryUpload(input: LibraryUploadRequest) {
  const res = await call('/api/admin/library/uploads', { method: 'POST', body: input });
  if (!res.ok) throw await errorFrom(res);
  return libraryUploadGrantSchema.parse(await res.json());
}

export async function completeLibraryUpload(materialId: string) {
  const res = await call(`/api/admin/library/${encodeURIComponent(materialId)}/complete`, {
    method: 'POST',
    body: {},
  });
  if (!res.ok) throw await errorFrom(res);
  return libraryUploadCompleteSchema.parse(await res.json());
}

export async function removeLibraryMaterial(materialId: string) {
  const res = await call(`/api/admin/library/${encodeURIComponent(materialId)}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw await errorFrom(res);
  return libraryRemoveResponseSchema.parse(await res.json());
}

/** Sends the PDF straight to private storage with the signed link the server gave us. */
export async function putToLibraryStorage(
  url: string,
  headers: Record<string, string>,
  file: File,
): Promise<void> {
  let response: Response;
  try {
    response = await fetch(url, { method: 'PUT', headers, body: file });
  } catch {
    throw new NetworkError();
  }
  if (!response.ok) throw new ApiError('storage_upload_failed', response.status);
}
