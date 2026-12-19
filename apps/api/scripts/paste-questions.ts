import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applyImportPlan,
  parsePastedJson,
  planPasteImport,
  readPastedText,
} from '../src/question-paste-import';

const projectRoot = fileURLToPath(new URL('../../..', import.meta.url));
const packsRoot = path.join(projectRoot, 'question-bank', 'packs');

const USAGE = `Usage: npm run questions:paste [-- --course <course-id>] [-- --dry-run]

Paste your questions (JSON) when asked. They are saved in the folder of the course they belong to,
inside question-bank/packs. Nothing is saved unless every pasted question passes every check.

  --course <id>   course for questions that do not say which course they belong to (e.g. eng-201-1)
  --dry-run       check the paste and show where it would be saved, without saving anything`;

function parseArguments(argv: string[]): { course?: string; dryRun: boolean } | null {
  let course: string | undefined;
  let dryRun = false;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--dry-run') dryRun = true;
    else if (argument === '--course') {
      course = argv[(index += 1)];
      if (!course || course.startsWith('--')) return null;
    } else return null;
  }
  return { ...(course !== undefined ? { course } : {}), dryRun };
}

async function main() {
  const args = parseArguments(process.argv.slice(2));
  if (!args) {
    console.error(USAGE);
    process.exitCode = 2;
    return;
  }

  if (process.stdin.isTTY) {
    console.log('Paste your questions (JSON) now.');
    console.log('It saves by itself as soon as the JSON is complete. Press Ctrl+C to cancel.');
  }
  const pasted = await readPastedText(process.stdin);

  if (pasted.tooLarge) {
    console.error(
      'That paste is larger than 5 MB. Split it into smaller packs. Nothing was saved.',
    );
    process.exitCode = 1;
    return;
  }
  if (pasted.trailingContent) {
    console.error(
      'More text came after the JSON. Paste one block at a time so nothing is lost. Nothing was saved.',
    );
    process.exitCode = 1;
    return;
  }
  const parsed = parsePastedJson(pasted.text);
  if (!parsed.ok) {
    console.error(`${parsed.message} Nothing was saved.`);
    process.exitCode = 1;
    return;
  }

  const plan = await planPasteImport(parsed.value, {
    packsRoot,
    ...(args.course !== undefined ? { defaultCourseId: args.course } : {}),
  });
  if (!plan.ok) {
    console.error('Not saved. Fix these and paste again:');
    for (const problem of plan.problems) console.error(`- ${problem}`);
    process.exitCode = 1;
    return;
  }

  const total = plan.files.reduce((sum, file) => sum + file.added.length, 0);
  const skipped = plan.files.reduce((sum, file) => sum + file.alreadySaved.length, 0);
  console.log(args.dryRun ? 'Check passed (dry run, nothing saved):' : 'Check passed:');
  for (const file of plan.files) {
    const parts = [`${file.added.length} new`];
    if (file.alreadySaved.length > 0) parts.push(`${file.alreadySaved.length} already saved`);
    console.log(
      `  question-bank/packs/${file.relativePath}  (${parts.join(', ')}; ${file.nextPack.questions.length} in the file)`,
    );
    if (file.rights === 'unknown') {
      console.log(
        '    Rights to publish these questions are unknown; resolve that before publishing.',
      );
    }
  }

  if (total === 0) {
    console.log(
      skipped > 0 ? 'Everything pasted was already saved. No change.' : 'Nothing to save.',
    );
    return;
  }
  if (args.dryRun) return;

  await applyImportPlan(plan.files);
  console.log(`Saved ${total} question${total === 1 ? '' : 's'}.`);
  console.log('Next: review the change with `git diff`, then commit it.');
}

main().catch((error: unknown) => {
  console.error('Could not save the questions.', error);
  process.exitCode = 1;
});
