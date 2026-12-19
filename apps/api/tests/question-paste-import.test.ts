import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { questionBankPackSchema, uniportCatalogue } from '@scholars/shared';
import {
  applyImportPlan,
  createJsonCompletionTracker,
  parsePastedJson,
  planPasteImport,
  readPastedText,
} from '../src/question-paste-import';

let packsRoot: string;

beforeEach(async () => {
  packsRoot = await mkdtemp(path.join(tmpdir(), 'ss-packs-'));
  for (const folder of ['eng-201-1', 'eng-202-1', 'mte-304-2']) {
    await mkdir(path.join(packsRoot, folder));
    await writeFile(path.join(packsRoot, folder, '.gitkeep'), '');
  }
});

afterEach(async () => {
  await rm(packsRoot, { recursive: true, force: true });
});

function courseQuestion(overrides: Record<string, unknown> = {}) {
  return {
    referenceId: 'q1',
    exam: 'university_course',
    courseId: 'eng-201-1',
    origin: 'teacher_authored',
    year: null,
    subject: 'ENG 201.1',
    topic: 'Limits',
    stem: 'What is the limit of 1/x as x tends to infinity?',
    options: [
      { label: 'A', text: '0' },
      { label: 'B', text: '1' },
      { label: 'C', text: 'Infinity' },
    ],
    answer: 'A',
    explanation: 'As x grows without bound, 1/x shrinks towards zero.',
    difficulty: 2,
    sourcePage: 4,
    ...overrides,
  };
}

const pack = (questions: unknown[], sourceDocument: unknown = undefined) => ({
  schemaVersion: 1,
  title: 'Maths bank',
  sourceDocument: sourceDocument ?? { title: 'Lecture handout', rights: 'unknown' },
  questions,
});

async function readSaved(relativePath: string) {
  const text = await readFile(path.join(packsRoot, ...relativePath.split('/')), 'utf8');
  return questionBankPackSchema.parse(JSON.parse(text));
}

async function saveInput(input: unknown, defaultCourseId?: string) {
  const plan = await planPasteImport(input, {
    packsRoot,
    ...(defaultCourseId !== undefined ? { defaultCourseId } : {}),
  });
  if (!plan.ok) return plan;
  await applyImportPlan(plan.files);
  return plan;
}

describe('routing a paste into the right folder', () => {
  it('saves each question in the folder of its own course, in a valid pack', async () => {
    const plan = await saveInput(
      pack([
        courseQuestion({ referenceId: 'a1' }),
        courseQuestion({
          referenceId: 'b1',
          courseId: 'eng-202-1',
          subject: 'ENG 202.1',
          stem: 'Differentiate x squared with respect to x.',
          answer: 'B',
        }),
        courseQuestion({
          referenceId: 'a2',
          stem: 'What is the derivative of a constant?',
        }),
      ]),
    );
    expect(plan.ok).toBe(true);

    const first = await readSaved('eng-201-1/lecture-handout.json');
    expect(first.questions.map((q) => q.referenceId)).toEqual(['a1', 'a2']);
    const second = await readSaved('eng-202-1/lecture-handout.json');
    expect(second.questions.map((q) => q.referenceId)).toEqual(['b1']);
    expect(await readdir(path.join(packsRoot, 'mte-304-2'))).toEqual(['.gitkeep']);
  });

  it('accepts a bare list and a single question', async () => {
    expect((await saveInput([courseQuestion({ referenceId: 'l1' })])).ok).toBe(true);
    expect(
      (await saveInput(courseQuestion({ referenceId: 'l2', stem: 'A second, different stem?' })))
        .ok,
    ).toBe(true);
    const saved = await readSaved('eng-201-1/pasted-questions.json');
    expect(saved.sourceDocument).toEqual({ title: 'Pasted questions', rights: 'unknown' });
    expect(saved.questions).toHaveLength(2);
  });

  it('fills in the course from --course for questions that do not name one', async () => {
    const bare = courseQuestion({ subject: 'ENG 202.1', exam: undefined, courseId: undefined });
    expect((await saveInput([bare], 'eng-202-1')).ok).toBe(true);
    const saved = await readSaved('eng-202-1/pasted-questions.json');
    expect(saved.questions[0]).toMatchObject({ exam: 'university_course', courseId: 'eng-202-1' });
  });

  it('refuses --course when a question names a different course', async () => {
    const plan = await saveInput([courseQuestion()], 'eng-202-1');
    expect(plan.ok).toBe(false);
    expect(await readdir(path.join(packsRoot, 'eng-202-1'))).toEqual(['.gitkeep']);
  });

  it('files exam questions under the exam and subject', async () => {
    const jamb = courseQuestion({
      exam: 'jamb',
      courseId: undefined,
      year: 2019,
      origin: 'past_question',
      subject: 'Biology',
    });
    expect((await saveInput(pack([jamb]))).ok).toBe(true);
    const saved = await readSaved('jamb/biology/lecture-handout.json');
    expect(saved.questions[0]?.exam).toBe('jamb');
  });

  it('creates the folder for a catalogue course that has none yet', async () => {
    const plan = await saveInput(
      pack([
        courseQuestion({
          courseId: 'ges-211-1',
          subject: 'GES 211.1',
        }),
      ]),
    );
    expect(plan.ok).toBe(true);
    expect((await readSaved('ges-211-1/lecture-handout.json')).questions).toHaveLength(1);
  });
});

describe('refusing mistakes (nothing is written)', () => {
  async function everythingUntouched() {
    for (const folder of ['eng-201-1', 'eng-202-1', 'mte-304-2']) {
      expect(await readdir(path.join(packsRoot, folder))).toEqual(['.gitkeep']);
    }
  }

  it('rejects a question whose subject belongs to another course', async () => {
    const plan = await saveInput(pack([courseQuestion({ subject: 'ENG 202.1' })]));
    expect(plan).toMatchObject({ ok: false });
    if (!plan.ok) expect(plan.problems.join(' ')).toMatch(/subject/);
    await everythingUntouched();
  });

  it('rejects an unknown course and suggests the closest one', async () => {
    const plan = await saveInput(pack([courseQuestion({ courseId: 'eng-2011' })]));
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.problems.join(' ')).toMatch(/Did you mean eng-201-1/);
    await everythingUntouched();
  });

  it('saves nothing at all when one question among many is wrong', async () => {
    const plan = await saveInput(
      pack([
        courseQuestion({ referenceId: 'good-1' }),
        courseQuestion({
          referenceId: 'good-2',
          courseId: 'eng-202-1',
          subject: 'ENG 202.1',
          stem: 'Another valid question stem?',
        }),
        courseQuestion({ referenceId: 'bad', stem: 'A broken question?', answer: 'D' }),
      ]),
    );
    expect(plan.ok).toBe(false);
    if (!plan.ok) {
      expect(plan.problems.join(' ')).toMatch(/Question 3 \(bad\), answer: the answer letter/);
    }
    await everythingUntouched();
  });

  it('rejects unknown fields instead of dropping them', async () => {
    const plan = await saveInput(pack([courseQuestion({ difficultyy: 3 })]));
    expect(plan.ok).toBe(false);
    await everythingUntouched();
  });

  it('rejects text that is not a question pack', async () => {
    expect((await saveInput({ hello: 'world' })).ok).toBe(false);
    expect((await saveInput('just text')).ok).toBe(false);
    await everythingUntouched();
  });

  it('rejects an unknown --course', async () => {
    const plan = await saveInput([courseQuestion()], 'eng-9999');
    expect(plan.ok).toBe(false);
  });
});

describe('adding to a file that already exists', () => {
  it('appends in order and leaves earlier questions exactly as they were', async () => {
    await saveInput(pack([courseQuestion({ referenceId: 'q1' })]));
    const before = await readFile(
      path.join(packsRoot, 'eng-201-1', 'lecture-handout.json'),
      'utf8',
    );
    await saveInput(pack([courseQuestion({ referenceId: 'q2', stem: 'A different stem here?' })]));
    const saved = await readSaved('eng-201-1/lecture-handout.json');
    expect(saved.questions.map((q) => q.referenceId)).toEqual(['q1', 'q2']);
    const after = JSON.parse(
      await readFile(path.join(packsRoot, 'eng-201-1', 'lecture-handout.json'), 'utf8'),
    ) as { questions: unknown[] };
    expect(after.questions[0]).toEqual(
      (JSON.parse(before) as { questions: unknown[] }).questions[0],
    );
  });

  it('pasting the same questions again changes nothing', async () => {
    await saveInput(pack([courseQuestion()]));
    const file = path.join(packsRoot, 'eng-201-1', 'lecture-handout.json');
    const before = await readFile(file, 'utf8');
    const plan = await saveInput(pack([courseQuestion()]));
    expect(plan.ok).toBe(true);
    if (plan.ok) {
      expect(plan.files[0]?.added).toHaveLength(0);
      expect(plan.files[0]?.alreadySaved).toEqual(['q1']);
    }
    expect(await readFile(file, 'utf8')).toBe(before);
  });

  it('refuses a reused referenceId with different content', async () => {
    await saveInput(pack([courseQuestion()]));
    const file = path.join(packsRoot, 'eng-201-1', 'lecture-handout.json');
    const before = await readFile(file, 'utf8');
    const plan = await saveInput(pack([courseQuestion({ answer: 'B' })]));
    expect(plan.ok).toBe(false);
    expect(await readFile(file, 'utf8')).toBe(before);
  });

  it('refuses the same question text under a new referenceId', async () => {
    await saveInput(pack([courseQuestion()]));
    const plan = await saveInput(pack([courseQuestion({ referenceId: 'other' })]));
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.problems.join(' ')).toMatch(/already saved as "q1"/);
  });

  it('refuses to mix a source with different rights into the same file', async () => {
    await saveInput(pack([courseQuestion()]));
    const plan = await saveInput(
      pack([courseQuestion({ referenceId: 'q9', stem: 'Brand new question stem?' })], {
        title: 'Lecture handout',
        rights: 'owned',
        rightsEvidence: 'Written by me',
      }),
    );
    expect(plan.ok).toBe(false);
    expect((await readSaved('eng-201-1/lecture-handout.json')).questions).toHaveLength(1);
  });

  it('keeps a different source in its own file in the same folder', async () => {
    await saveInput(pack([courseQuestion()]));
    await saveInput(
      pack([courseQuestion({ referenceId: 'q9', stem: 'Brand new question stem?' })], {
        title: 'Past paper 2023',
        rights: 'unknown',
      }),
    );
    expect(await readdir(path.join(packsRoot, 'eng-201-1'))).toEqual([
      '.gitkeep',
      'lecture-handout.json',
      'past-paper-2023.json',
    ]);
  });

  it('does not touch a saved file that has become invalid', async () => {
    const file = path.join(packsRoot, 'eng-201-1', 'lecture-handout.json');
    await writeFile(file, '{ "broken": ');
    const plan = await saveInput(pack([courseQuestion()]));
    expect(plan.ok).toBe(false);
    expect(await readFile(file, 'utf8')).toBe('{ "broken": ');
  });

  it('leaves no temporary files behind', async () => {
    await saveInput(pack([courseQuestion()]));
    const names = await readdir(path.join(packsRoot, 'eng-201-1'));
    expect(names.filter((name) => name.includes('.tmp'))).toEqual([]);
  });
});

describe('reading pasted text', () => {
  it('tracker completes on the matching bracket and ignores brackets inside strings', () => {
    const tracker = createJsonCompletionTracker();
    expect(tracker.feed('[{"stem": "what is } and ] \\" here?",')).toBe(false);
    expect(tracker.feed('"n": 1}')).toBe(false);
    expect(tracker.feed(']')).toBe(true);
  });

  it('stops by itself when the JSON is complete and strips code fences', async () => {
    const input = new PassThrough();
    const reading = readPastedText(input, { settleMs: 20 });
    input.write('```json\n{"a": 1,\n"b": [1, 2]}\n```\n');
    const pasted = await reading;
    expect(pasted.trailingContent).toBe(false);
    expect(parsePastedJson(pasted.text)).toEqual({ ok: true, value: { a: 1, b: [1, 2] } });
  });

  it('reports extra text pasted after the JSON', async () => {
    const input = new PassThrough();
    const reading = readPastedText(input, { settleMs: 50 });
    input.write('{"a": 1}\n[{"b": 2}]\n');
    expect((await reading).trailingContent).toBe(true);
  });

  it('works when input simply ends (a file piped in)', async () => {
    const input = new PassThrough();
    const reading = readPastedText(input, { settleMs: 20 });
    input.end('{"a": 1}');
    expect(parsePastedJson((await reading).text)).toMatchObject({ ok: true });
  });

  it('explains invalid JSON in plain words', () => {
    const result = parsePastedJson('Here you go: {"a": 1}');
    expect(result.ok).toBe(false);
    expect(parsePastedJson('   ').ok).toBe(false);
  });
});

describe('the real question-bank folder', () => {
  it('has a folder for every handbook-transcribed course in the catalogue', async () => {
    const root = fileURLToPath(new URL('../../../question-bank/packs', import.meta.url));
    const folders = new Set(await readdir(root));
    const missing = uniportCatalogue.courseOfferings
      .filter((offering) => offering.reviewState === 'handbook_transcribed')
      .flatMap((offering) => offering.courses.map((course) => course.id))
      .filter((id) => !folders.has(id));
    expect(missing).toEqual([]);
  });
});
