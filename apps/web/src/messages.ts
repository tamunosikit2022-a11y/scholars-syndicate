import { MIN_AGE, type AccountDeletionErrorCode } from '@scholars/shared';

/** Plain-language messages for everything that can go wrong while signing in. */
const MESSAGES: Record<string, string> = {
  invalid_google_token: 'Google could not confirm your sign-in. Please try again.',
  email_not_verified:
    'Your Google email address is not verified yet. Verify it with Google, then try again.',
  account_suspended: 'This account has been suspended. Please contact support.',
  email_already_registered:
    'This email address is already linked to a different account. Please contact support.',
  google_sign_in_not_configured: 'Sign-in is not switched on yet. Please check back soon.',
  google_unreachable: 'We could not reach Google. Check your internet connection and try again.',
  too_many_requests: 'Too many attempts. Please wait a few minutes and try again.',
  forbidden_origin:
    'This website address is not allowed to sign in. Please open the site from its official address.',
  invalid_request: 'Something went wrong with the sign-in. Please try again.',
  network: 'We could not reach the server. Check your internet connection and try again.',
  validation_failed: 'Some answers need another look. Check the highlighted fields.',
  date_of_birth_locked:
    'Your date of birth is already saved and cannot be changed here. Please contact support if it is wrong.',
  onboarding_not_ready:
    'Please complete your account details before saving your learning preferences.',
  role_required: 'This part of your account is not available for your current role.',
  not_signed_in: 'Your sign-in has expired. Please sign in again.',
  course_not_found: 'We could not find this course in the current catalogue.',
  course_not_selected: 'Add this course to your academic profile before starting its practice.',
  unknown_course: 'This question pack refers to a course that is not in the current catalogue.',
  course_code_mismatch:
    'The course code on these questions does not match the selected course in the catalogue.',
  invalid_course_selection:
    'One of these courses is no longer available for the selected programme, level and semester. Review your course choices.',
  invalid_submission: 'We could not read those answers. Reload the practice and try again.',
  questions_unavailable:
    'Some questions are no longer available. Reload this practice before submitting.',
  questions_changed:
    'A teacher updated these questions. Reload the practice to see the current version.',
  note_storage_unavailable: 'Note uploads are not enabled on this service yet.',
  invalid_upload_request:
    'Choose a JPEG, PNG or WebP image under 8 MB and check the class details.',
  too_many_pending_note_uploads:
    'Finish or cancel one of your pending uploads before starting another.',
  upload_expired: 'This upload link expired. Start the upload again.',
  invalid_uploaded_object:
    'The uploaded file did not pass the file integrity checks. Start again with the original image.',
  library_storage_unavailable: 'The course library is not switched on yet. Please check back soon.',
  storage_upload_failed:
    'The file could not be sent to storage. Check your connection and try again. If it keeps failing, the storage settings need a look.',
  upload_not_found: 'The file did not arrive in storage. Try this file again.',
  upload_mismatch:
    'The stored file did not match the PDF you chose, so it was discarded. Try this file again.',
  too_many_pending_uploads: 'Too many uploads are still unfinished. Wait a minute and try again.',
  upload_conflict: 'This file is already being added. Try again in a moment.',
  upload_state_changed:
    'This upload changed while it was being checked. Refresh your contributions and try again if it is still pending.',
};

export function messageForError(code: string): string {
  return MESSAGES[code] ?? 'Something went wrong. Please try again.';
}

/** Plain-language messages for everything that can go wrong while deleting an account. */
const DELETION_MESSAGES: Record<AccountDeletionErrorCode, string> = {
  confirmation_incorrect:
    'That does not match. Type the word DELETE (in capital letters) or your own email address.',
  recent_sign_in_required:
    'For your safety, deleting an account needs a recent sign-in. Please sign in again, then try once more.',
  last_admin:
    'You are the only administrator, so this account cannot be deleted yet. Make another person an administrator first.',
};

export function messageForDeletionError(code: string): string {
  return code in DELETION_MESSAGES
    ? DELETION_MESSAGES[code as AccountDeletionErrorCode]
    : messageForError(code);
}

const FIELD_MESSAGES: Record<string, Record<string, string>> = {
  displayName: {
    required: 'Enter a display name.',
    too_short: 'Use at least 2 characters.',
    too_long: 'Use 30 characters or fewer.',
    invalid_characters: "Use only letters, numbers, spaces and . _ ' -",
    reserved: 'Please choose a different name. This one is reserved.',
  },
  dateOfBirth: {
    required: 'Choose your day, month and year of birth.',
    invalid: 'That date does not exist. Check the day and month.',
    future: 'Your date of birth cannot be in the future.',
    too_young: `Scholars Syndicate is for students aged ${MIN_AGE} and over.`,
    too_old: 'Please check your year of birth.',
  },
  level: { required: 'Choose where you are on your journey.' },
  terms: {
    required: 'Please agree to the Terms and Privacy Policy to continue.',
    outdated: 'The Terms have changed. Please reload the page and read them again.',
  },
  guardianConsent: {
    required: 'Please confirm that a parent or guardian knows and allows it.',
  },
};

/** Plain-language text for one rule failing on one form field. */
export function fieldMessage(field: string, code: string): string {
  return FIELD_MESSAGES[field]?.[code] ?? 'Please check this answer.';
}

/** Plain-language messages for everything that can go wrong while reviewing a question. */
const REVIEW_MESSAGES: Record<string, string> = {
  version_conflict:
    'Someone changed this question while you were looking at it. We have loaded the latest version. Please look it over again.',
  invalid_state:
    'This question was already reviewed by someone else. We have loaded its latest state.',
  not_found: 'This question could not be found. It may have been removed.',
  validation_failed: 'The server did not accept those changes. Check every field and try again.',
  role_required: 'Only teachers and administrators can review questions.',
};

/** Plain-language messages for everything that can go wrong while reviewing a missed-class note. */
const NOTE_REVIEW_MESSAGES: Record<string, string> = {
  invalid_state:
    'Someone else already decided on this note. We have loaded its latest state. Please look it over again.',
  not_found: 'This note could not be found. It may have been removed.',
  own_note: 'You cannot review a note you contributed yourself. Another teacher needs to do it.',
  invalid_original:
    'That note can no longer be used as the original. It may have been taken down. The list has been refreshed.',
  validation_failed: 'The server did not accept that. Check the reason and try again.',
  role_required: 'Only teachers and administrators can review notes.',
};

export function messageForNoteReviewError(code: string): string {
  return NOTE_REVIEW_MESSAGES[code] ?? messageForError(code);
}

/** How a stored review note reads to a person. The AI leaves short codes behind when it rejects a photo. */
export function describeReviewNote(note: string): string {
  if (note === 'ai:unreadable') return 'The AI could not read this photo.';
  if (note === 'ai:not_lecture_notes') return 'The AI decided this photo is not lecture notes.';
  return note;
}

export function messageForReviewError(code: string): string {
  return REVIEW_MESSAGES[code] ?? messageForError(code);
}
