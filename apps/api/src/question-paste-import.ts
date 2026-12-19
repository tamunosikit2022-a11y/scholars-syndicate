import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { createInterface } from 'node:readline';
import {
  questionBankPackSchema,
  uniportCatalogue,
  type QuestionBankPack,
  type QuestionBankQuestion,
} from '@scholars/shared';

/**
 * Paste-to-folder import for question packs (the `questions:paste` command).
 *
 * Questions pasted as JSON are checked completely first, then saved inside the folder of the
 * course (or exam subject) they belong to. Nothing is written unless every pasted question passes
 * every check; a single problem stops the whole paste so a folder never holds half a paste.
 */

export const MAX_PASTE_BYTES = 5 * 1024 * 1024;
const DEFAULT_SOURCE_TITLE = 'Pasted questions';

const ISSUE_TEXT: Record<string, string> = {
  duplicate_option_label: 'two answer options use the same letter',
  answer_not_in_options: 'the answer letter is not one of the options',
  past_question_year_required: 'a past question needs its exam year',
  course_required: 'a university_course question needs a courseId',
  course_not_allowed: 'only university_course questions may have a courseId',
  verified_question_needs_reviewer_and_time:
    'a verified question needs reviewedBy and reviewedAt (otherwise leave it pending)',
  rights_evidence_required: 'known rights need rightsEvidence (the licence or permission record)',
  duplicate_reference_id: 'the same referenceId appears twice in this paste',
  duplicate_question_stem: 'the same question text appears twice in this paste',
};

// ---------------------------------------------------------------------------------------------
// Reading pasted text
// ---------------------------------------------------------------------------------------------

/**
 * Follows brackets and strings across the pasted lines so the command knows the moment one
 * complete JSON value has arrived, without trying to parse the growing text again and again.
 */
export function createJsonCompletionTracker() {
  let depth = 0;
  let started = false;
  let inString = false;
  let escaped = false;
  let done = false;

  return {
    /** Feed more text; returns true once the first top-level `{...}` or `[...]` is closed. */
    feed(text: string): boolean {
      if (done) return true;
      for (const char of text) {
        if (inString) {
          if (escaped) escaped = false;
          else if (char === '\\') escaped = true;
          else if (char === '"') inString = false;
          continue;
        }
        if (char === '"') {
          if (started) inString = true;
        } else if (char === '{' || char === '[') {
          started = true;
          depth += 1;
        } else if ((char === '}' || char === ']') && started) {
          depth -= 1;
          if (depth <= 0) {
            done = true;
            return true;
          }
        }
      }
      return false;
    },
  };
}

function isFenceLine(line: string): boolean {
  return /^\s*```[a-z]*\s*$/i.test(line);
}

export interface PastedText {
  text: string;
  /** True when more than whitespace or a code fence followed the complete JSON. */
  trailingContent: boolean;
  tooLarge: boolean;
}

/**
 * Collects pasted lines from a stream (the terminal, or a file piped in). It stops by itself when
 * one complete JSON value has arrived, then waits briefly to catch anything pasted after it.
 */
export function readPastedText(
  input: Readable,
  options: { settleMs?: number } = {},
): Promise<PastedText> {
  const settleMs = options.settleMs ?? 300;
  return new Promise((resolve) => {
    const rl = createInterface({ input, terminal: false });
    const tracker = createJsonCompletionTracker();
    let text = '';
    let complete = false;
    let trailingContent = false;
    let tooLarge = false;
    let finished = false;
    let timer: NodeJS.Timeout | undefined;

    const finish = () => {
      if (finished) return;
      finished = true;
      if (timer) clearTimeout(timer);
      rl.close();
      resolve({ text, trailingContent, tooLarge });
    };

    rl.on('line', (line) => {
      if (finished) return;
      if (complete) {
        if (line.trim() !== '' && !isFenceLine(line)) trailingContent = true;
        return;
      }
      if (isFenceLine(line)) return;
      text += `${line}\n`;
      if (Buffer.byteLength(text) > MAX_PASTE_BYTES) {
        tooLarge = true;
        finish();
        return;
      }
      if (tracker.feed(`${line}\n`)) {
        complete = true;
        timer = setTimeout(finish, settleMs);
      }
    });
    rl.on('close', finish);
  });
}

export function parsePastedJson(
  text: string,
): { ok: true; value: unknown } | { ok: false; message: string } {
  const cleaned = text.replace(/^\uFEFF/, '').trim();
  if (cleaned === '') return { ok: false, message: 'Nothing was pasted.' };
  try {
    return { ok: true, value: JSON.parse(cleaned) as unknown };
  } catch {
    return {
      ok: false,
      message:
        'What was pasted is not valid JSON. Paste only the JSON itself (no sentence before or after it) and check its commas, quotes and brackets.',
    };
  }
}

// ---------------------------------------------------------------------------------------------
// Courses and containers
// ---------------------------------------------------------------------------------------------

interface CatalogueCourseInfo {
  code: string;
  title: string;
}

function catalogueCourses(): Map<string, CatalogueCourseInfo> {
  const courses = new Map<string, CatalogueCourseInfo>();
  for (const offering of uniportCatalogue.courseOfferings) {
    for (const course of offering.courses) {
      if (!courses.has(course.id))
        courses.set(course.id, { code: course.code, title: course.title });
    }
  }
  return courses;
}

const compact = (value: string) => value.toLocaleLowerCase().replace(/[^a-z0-9]+/g, '');

function slug(value: string, fallback: string): string {
  const result = value
    .normalize('NFKD')
    .toLocaleLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  return result === '' ? fallback : result;
}

function editDistance(a: string, b: string): number {
  const previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = previous[0] ?? 0;
    previous[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const above = previous[j] ?? 0;
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      previous[j] = Math.min(above + 1, (previous[j - 1] ?? 0) + 1, diagonal + cost);
      diagonal = above;
    }
  }
  return previous[b.length] ?? 0;
}

function suggestions(wanted: string, known: Iterable<string>): string[] {
  const target = wanted.toLocaleLowerCase();
  return [...known]
    .map((id) => ({ id, distance: editDistance(target, id) }))
    .filter(({ distance }) => distance <= 3)
    .sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id))
    .slice(0, 3)
    .map(({ id }) => id);
}

async function listFolders(root: string): Promise<Set<string>> {
  try {
    const entries = await readdir(root, { withFileTypes: true });
    return new Set(entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name));
  } catch {
    return new Set();
  }
}

// ---------------------------------------------------------------------------------------------
// Turning the paste into a candidate pack
// ---------------------------------------------------------------------------------------------

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

interface Candidate {
  value: Record<string, unknown>;
  rawQuestions: unknown[];
}

function buildCandidate(
  input: unknown,
  defaultCourseId: string | undefined,
  problems: string[],
): Candidate | null {
  let value: Record<string, unknown>;
  if (Array.isArray(input)) {
    value = { questions: input };
  } else if (isPlainObject(input) && Array.isArray(input.questions)) {
    value = { ...input };
  } else if (isPlainObject(input) && typeof input.stem === 'string') {
    value = { questions: [input] };
  } else {
    problems.push(
      'I could not recognise what was pasted. Paste a question pack ({"schemaVersion": 1, ... "questions": [...]}), a list of questions ([...]) or one question ({...}).',
    );
    return null;
  }

  value.schemaVersion ??= 1;
  value.sourceDocument ??= { title: DEFAULT_SOURCE_TITLE, rights: 'unknown' };
  if (value.title === undefined) {
    const source = value.sourceDocument;
    value.title =
      isPlainObject(source) && typeof source.title === 'string'
        ? source.title
        : DEFAULT_SOURCE_TITLE;
  }

  const rawQuestions = value.questions as unknown[];
  if (defaultCourseId !== undefined) {
    value.questions = rawQuestions.map((raw, index) => {
      if (!isPlainObject(raw)) return raw;
      const question: Record<string, unknown> = { ...raw };
      const number = index + 1;
      if (question.exam === undefined) question.exam = 'university_course';
      if (question.exam !== 'university_course') {
        problems.push(
          `Question ${number}: --course ${defaultCourseId} was given, but this question is for ${String(question.exam)}.`,
        );
      } else if (question.courseId === undefined || question.courseId === null) {
        question.courseId = defaultCourseId;
      } else if (question.courseId !== defaultCourseId) {
        problems.push(
          `Question ${number}: it says courseId "${String(question.courseId)}" but --course ${defaultCourseId} was given. Remove one of them.`,
        );
      }
      return question;
    });
  }
  return { value, rawQuestions };
}

// ---------------------------------------------------------------------------------------------
// Planning
// ---------------------------------------------------------------------------------------------

export interface PlannedFile {
  /** Folder name, e.g. `eng-201-1` or `jamb/biology`. */
  container: string;
  /** Path of the file, relative to the packs root, with forward slashes. */
  relativePath: string;
  isNewFile: boolean;
  added: QuestionBankQuestion[];
  /** referenceIds that were already saved, identical, and are left untouched. */
  alreadySaved: string[];
  existingCount: number;
  nextPack: QuestionBankPack;
  rights: QuestionBankPack['sourceDocument']['rights'];
  absolutePath: string;
}

export type ImportPlan = { ok: true; files: PlannedFile[] } | { ok: false; problems: string[] };

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (isPlainObject(value)) {
    return `{${Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

const normalisedStem = (stem: string) => stem.toLocaleLowerCase().replace(/\s+/g, ' ');

function describePath(issuePath: PropertyKey[], rawQuestions: unknown[]): string {
  const [first, index, ...rest] = issuePath;
  if (first === 'questions' && typeof index === 'number') {
    const raw = rawQuestions[index];
    const reference =
      isPlainObject(raw) && typeof raw.referenceId === 'string' ? ` (${raw.referenceId})` : '';
    const field = rest.map(String).join('.');
    return `Question ${index + 1}${reference}${field ? `, ${field}` : ''}`;
  }
  return issuePath.length > 0 ? issuePath.map(String).join('.') : 'The paste';
}

export async function planPasteImport(
  input: unknown,
  options: { packsRoot: string; defaultCourseId?: string },
): Promise<ImportPlan> {
  const problems: string[] = [];
  const known = catalogueCourses();
  const folders = await listFolders(options.packsRoot);
  const containerIds = new Set([...known.keys(), ...folders]);

  if (options.defaultCourseId !== undefined && !containerIds.has(options.defaultCourseId)) {
    const hint = suggestions(options.defaultCourseId, containerIds);
    return {
      ok: false,
      problems: [
        `--course ${options.defaultCourseId} is not a known course.${hint.length > 0 ? ` Did you mean ${hint.join(' or ')}?` : ''}`,
      ],
    };
  }

  const candidate = buildCandidate(input, options.defaultCourseId, problems);
  if (!candidate) return { ok: false, problems };
  if (problems.length > 0) return { ok: false, problems };

  const parsed = questionBankPackSchema.safeParse(candidate.value);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const where = describePath(issue.path, candidate.rawQuestions);
      problems.push(`${where}: ${ISSUE_TEXT[issue.message] ?? issue.message}`);
    }
    return { ok: false, problems };
  }
  const pasted = parsed.data;

  // Decide which folder every question belongs in.
  const groups = new Map<string, { container: string; questions: QuestionBankQuestion[] }>();
  pasted.questions.forEach((question, index) => {
    const label = `Question ${index + 1} (${question.referenceId})`;
    let container: string;
    if (question.exam === 'university_course') {
      const courseId = question.courseId ?? '';
      if (!containerIds.has(courseId)) {
        const hint = suggestions(courseId, containerIds);
        problems.push(
          `${label}: there is no course "${courseId}".${hint.length > 0 ? ` Did you mean ${hint.join(' or ')}?` : ''}`,
        );
        return;
      }
      const course = known.get(courseId);
      const acceptable = course
        ? [compact(course.code), compact(course.title)]
        : [compact(courseId)];
      if (!acceptable.includes(compact(question.subject))) {
        const expected = course ? `"${course.code}"` : `the code that matches ${courseId}`;
        problems.push(
          `${label}: courseId is ${courseId}, but its subject says "${question.subject}". The subject should be ${expected}. Check which course this question belongs to.`,
        );
        return;
      }
      container = courseId;
    } else {
      container = `${question.exam}/${slug(question.subject, 'subject')}`;
    }
    const group = groups.get(container) ?? { container, questions: [] };
    group.questions.push(question);
    groups.set(container, group);
  });
  if (problems.length > 0) return { ok: false, problems };

  // Merge each group into its file without touching anything already saved.
  const fileName = `${slug(pasted.sourceDocument.title, 'questions')}.json`;
  const files: PlannedFile[] = [];
  for (const group of groups.values()) {
    const absolutePath = path.join(options.packsRoot, ...group.container.split('/'), fileName);
    const relativePath = `${group.container}/${fileName}`;
    if (path.relative(options.packsRoot, absolutePath).startsWith('..')) {
      problems.push(`${relativePath}: that location is outside the question-bank folder.`);
      continue;
    }

    let existing: QuestionBankPack | null = null;
    let existingText: string | null;
    try {
      existingText = await readFile(absolutePath, 'utf8');
    } catch {
      existingText = null;
    }
    if (existingText !== null) {
      let existingJson: unknown;
      try {
        existingJson = JSON.parse(existingText);
      } catch {
        existingJson = undefined;
      }
      const checked = questionBankPackSchema.safeParse(existingJson);
      if (!checked.success) {
        problems.push(
          `${relativePath}: the saved file is not a valid question pack, so I did not touch it. Fix or restore it first (git can show what changed).`,
        );
        continue;
      }
      existing = checked.data;
      if (canonical(existing.sourceDocument) !== canonical(pasted.sourceDocument)) {
        problems.push(
          `${relativePath}: this file already holds questions from a source with different details (title or rights). Questions from different sources must not be mixed in one file; give the paste its own sourceDocument.title.`,
        );
        continue;
      }
    }

    const savedById = new Map(existing?.questions.map((q) => [q.referenceId, q]) ?? []);
    const savedByStem = new Map(existing?.questions.map((q) => [normalisedStem(q.stem), q]) ?? []);
    const added: QuestionBankQuestion[] = [];
    const alreadySaved: string[] = [];
    let conflict = false;
    for (const question of group.questions) {
      const sameId = savedById.get(question.referenceId);
      const sameStem = savedByStem.get(normalisedStem(question.stem));
      if (sameId && canonical(sameId) === canonical(question)) {
        alreadySaved.push(question.referenceId);
      } else if (sameId) {
        problems.push(
          `${relativePath}: referenceId "${question.referenceId}" is already saved with different details. Use a new referenceId, or edit the saved question on purpose.`,
        );
        conflict = true;
      } else if (sameStem) {
        problems.push(
          `${relativePath}: the question text of "${question.referenceId}" is already saved as "${sameStem.referenceId}" with different details. Nothing was changed.`,
        );
        conflict = true;
      } else {
        added.push(question);
      }
    }
    if (conflict) continue;

    const nextPack: QuestionBankPack = {
      schemaVersion: 1,
      title: existing?.title ?? pasted.title,
      sourceDocument: existing?.sourceDocument ?? pasted.sourceDocument,
      questions: [...(existing?.questions ?? []), ...added],
    };
    const finalCheck = questionBankPackSchema.safeParse(nextPack);
    if (!finalCheck.success) {
      problems.push(
        `${relativePath}: the file would become invalid after adding these questions (a pack holds at most 1000 questions).`,
      );
      continue;
    }

    files.push({
      container: group.container,
      relativePath,
      isNewFile: existing === null,
      added,
      alreadySaved,
      existingCount: existing?.questions.length ?? 0,
      nextPack: finalCheck.data,
      rights: finalCheck.data.sourceDocument.rights,
      absolutePath,
    });
  }

  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, files };
}

// ---------------------------------------------------------------------------------------------
// Saving
// ---------------------------------------------------------------------------------------------

/** Writes every planned file that has something new. Each file is replaced atomically. */
export async function applyImportPlan(files: PlannedFile[]): Promise<string[]> {
  const written: string[] = [];
  for (const file of files) {
    if (file.added.length === 0) continue;
    await mkdir(path.dirname(file.absolutePath), { recursive: true });
    const temporary = `${file.absolutePath}.tmp-${process.pid}`;
    try {
      await writeFile(temporary, `${JSON.stringify(file.nextPack, null, 2)}\n`, 'utf8');
      await rename(temporary, file.absolutePath);
    } catch (error) {
      await rm(temporary, { force: true });
      throw new Error(
        `Could not save ${file.relativePath}. Already saved before this problem: ${written.length > 0 ? written.join(', ') : 'nothing'}.`,
        { cause: error },
      );
    }
    written.push(file.relativePath);
  }
  return written;
}
