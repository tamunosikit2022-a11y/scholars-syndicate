import { z } from 'zod';

export const NOTE_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type NoteImageType = (typeof NOTE_IMAGE_TYPES)[number];

export const MAX_CLEANED_NOTES_CHARS = 12_000;
export const MAX_EXPLANATION_CHARS = 8_000;
const MIN_USEFUL_CHARS = 20;

export interface NoteImage {
  bytes: Buffer;
  contentType: NoteImageType;
}

/** Facts about the lecture. The topic is typed by a student, so providers must treat it as untrusted text. */
export interface NoteContext {
  courseCode: string;
  courseTitle: string;
  topic: string;
}

/** What the model must return. Anything else is rejected before it can reach a student. */
export const noteAiResultSchema = z
  .object({
    verdict: z.enum(['notes', 'unreadable', 'not_lecture_notes']),
    cleanedNotes: z.string().max(MAX_CLEANED_NOTES_CHARS),
    explanation: z.string().max(MAX_EXPLANATION_CHARS),
  })
  .strict()
  .refine(
    (value) =>
      value.verdict !== 'notes' ||
      (value.cleanedNotes.trim().length >= MIN_USEFUL_CHARS &&
        value.explanation.trim().length >= MIN_USEFUL_CHARS),
    { message: 'notes verdict needs real cleaned notes and an explanation' },
  );
export type NoteAiResult = z.infer<typeof noteAiResultSchema>;

export interface NoteAiProvider {
  /** Stable id used for usage counting: "groq" or "gemini". */
  readonly name: string;
  readonly model: string;
  /** Largest original photo this provider accepts (Groq's inline-image limit is much lower than ours). */
  readonly maxImageBytes: number;
  analyse(image: NoteImage, context: NoteContext, signal?: AbortSignal): Promise<NoteAiResult>;
}

/** The provider said "slow down" (HTTP 429). Not the note's fault, so the attempt is not counted. */
export class AiRateLimitedError extends Error {
  constructor(
    readonly retryAfterMs: number,
    message = 'ai_rate_limited',
  ) {
    super(message);
    this.name = 'AiRateLimitedError';
  }
}

/** The provider failed (network, 5xx, bad key). `code` is short and safe to store. */
export class AiProviderError extends Error {
  constructor(
    readonly code: string,
    readonly retryable: boolean,
  ) {
    super(code);
    this.name = 'AiProviderError';
  }
}

/** The provider answered, but not in the shape we require (or with content we refuse to show). */
export class AiBadOutputError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'AiBadOutputError';
  }
}

// Control characters, zero-width characters and bidirectional overrides can hide text from a reader.
const HIDDEN_CHARACTERS =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;
const LINK = /(?:https?:\/\/|www\.|\bftp:\/\/|javascript:|data:text)/i;

export function sanitiseModelText(value: string): string {
  return value
    .replace(/\r\n?/g, '\n')
    .replace(HIDDEN_CHARACTERS, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Parses and validates raw model output. Throws AiBadOutputError with a short code on any problem. */
export function parseModelOutput(raw: string): NoteAiResult {
  let text = raw.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text);
  if (fenced?.[1] !== undefined) text = fenced[1];
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new AiBadOutputError('output_not_json');
  }
  const candidate = json as { cleanedNotes?: unknown; explanation?: unknown };
  if (typeof candidate === 'object' && candidate !== null) {
    if (typeof candidate.cleanedNotes === 'string') {
      candidate.cleanedNotes = sanitiseModelText(candidate.cleanedNotes);
    }
    if (typeof candidate.explanation === 'string') {
      candidate.explanation = sanitiseModelText(candidate.explanation);
    }
  }
  const parsed = noteAiResultSchema.safeParse(json);
  if (!parsed.success) throw new AiBadOutputError('output_wrong_shape');
  // Students must never be sent to a link that a photographed page (or a model) slipped in.
  if (LINK.test(parsed.data.cleanedNotes) || LINK.test(parsed.data.explanation)) {
    throw new AiBadOutputError('output_contains_link');
  }
  return parsed.data;
}
