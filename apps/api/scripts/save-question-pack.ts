import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { questionBankPackSchema, uniportCatalogue } from '@scholars/shared';

const projectRoot = fileURLToPath(new URL('../../..', import.meta.url));
const packsRoot = path.join(projectRoot, 'question-bank', 'packs');

const USAGE = [
  'Usage: npm run questions:save -- [file-name] [--file <path.json>] [--force]',
  '',
  '  Copy the generated JSON, then run this command. It reads your clipboard,',
  '  checks the JSON, and saves it to question-bank/packs/<course>/<file-name>.json.',
  '',
  '  file-name   optional, e.g. eng201-2021 (default: made from the pack title)',
  '  --file      read from a file instead of the clipboard',
  '  --force     replace a file that already exists',
].join('\n');

function readClipboard(): string {
  const options = { encoding: 'utf8' as const, maxBuffer: 64 * 1024 * 1024 };
  if (process.platform === 'win32') {
    // Force UTF-8 so symbols such as ², ≥, Ω, π survive the trip.
    return execFileSync(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; Get-Clipboard -Raw',
      ],
      options,
    );
  }
  if (process.platform === 'darwin') return execFileSync('pbpaste', options);
  return execFileSync('xclip', ['-selection', 'clipboard', '-o'], options);
}

function cleanJsonText(raw: string): string {
  let text = raw.replace(/^\uFEFF/, '').trim();
  // AI tools often wrap JSON in a ```json ... ``` block.
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  if (fenced?.[1]) text = fenced[1].trim();
  // Drop any chatter before the first { or after the last }.
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start > 0 || (end !== -1 && end < text.length - 1)) {
    if (start !== -1 && end > start) text = text.slice(start, end + 1);
  }
  return text;
}

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

function knownCourseIds(): Set<string> {
  const ids = new Set<string>();
  for (const offering of uniportCatalogue.courseOfferings) {
    for (const course of offering.courses) ids.add(course.id);
  }
  return ids;
}

async function main() {
  const args = process.argv.slice(2);
  const force = args.includes('--force');
  const fileIndex = args.indexOf('--file');
  const filePath = fileIndex !== -1 ? args[fileIndex + 1] : undefined;
  const positional = args.filter(
    (arg, index) =>
      arg !== '--force' && arg !== '--file' && !(fileIndex !== -1 && index === fileIndex + 1),
  );
  if (args.includes('--help') || positional.length > 1 || (fileIndex !== -1 && !filePath)) {
    console.error(USAGE);
    process.exitCode = 2;
    return;
  }

  let raw: string;
  try {
    raw = filePath ? await readFile(path.resolve(projectRoot, filePath), 'utf8') : readClipboard();
  } catch {
    console.error(
      filePath
        ? `Could not read ${filePath}.`
        : 'Could not read the clipboard. Copy the JSON first, or use --file <path.json>.',
    );
    process.exitCode = 1;
    return;
  }
  if (!raw.trim()) {
    console.error('Nothing to save: the clipboard is empty. Copy the generated JSON first.');
    process.exitCode = 1;
    return;
  }

  let input: unknown;
  try {
    input = JSON.parse(cleanJsonText(raw));
  } catch {
    console.error(
      'That is not valid JSON. The copy may have been cut off. Check the end of the text and the commas, quotes and brackets.',
    );
    process.exitCode = 1;
    return;
  }

  const result = questionBankPackSchema.safeParse(input);
  if (!result.success) {
    console.error('Not saved. The pack has validation errors:');
    for (const issue of result.error.issues) {
      const location = issue.path.length > 0 ? issue.path.join('.') : 'root';
      console.error(`- ${location}: ${issue.message}`);
    }
    process.exitCode = 1;
    return;
  }
  const pack = result.data;

  // Decide the folder from the courseId inside the questions.
  const courseIds = new Set(pack.questions.map((question) => question.courseId ?? null));
  let folder: string;
  if (courseIds.size > 1) {
    console.error(
      `Not saved. This pack mixes several courses (${[...courseIds].join(', ')}). Make one pack per course.`,
    );
    process.exitCode = 1;
    return;
  }
  const [courseId] = [...courseIds];
  if (courseId) {
    if (!knownCourseIds().has(courseId)) {
      console.error(
        `Not saved. courseId "${courseId}" is not in the university catalogue. Check the spelling, or add the course first.`,
      );
      process.exitCode = 1;
      return;
    }
    folder = path.join(packsRoot, courseId);
  } else {
    folder = path.join(packsRoot, 'exams');
  }

  const fileName = `${slug(positional[0] ?? pack.title) || 'question-pack'}.json`.replace(
    /\.json\.json$/,
    '.json',
  );
  const target = path.join(folder, fileName);
  if (existsSync(target) && !force) {
    console.error(
      `Not saved. ${path.relative(projectRoot, target)} already exists. Pick another name, or add --force to replace it.`,
    );
    process.exitCode = 1;
    return;
  }

  await mkdir(folder, { recursive: true });
  await writeFile(target, `${JSON.stringify(pack, null, 2)}\n`, 'utf8');

  const verified = pack.questions.filter((question) => question.reviewStatus === 'verified').length;
  console.log(`Saved ${pack.questions.length} questions to ${path.relative(projectRoot, target)}`);
  console.log(`Pending review: ${pack.questions.length - verified}; marked verified: ${verified}`);
  if (verified > 0) {
    console.log('Note: only a teacher should mark questions verified. Check these before import.');
  }
  if (pack.sourceDocument.rights === 'unknown') {
    console.log('Rights status: unknown. Students will not see these until rights are recorded.');
  }
}

main().catch((error: unknown) => {
  console.error('Could not save the question pack.', error);
  process.exitCode = 1;
});
