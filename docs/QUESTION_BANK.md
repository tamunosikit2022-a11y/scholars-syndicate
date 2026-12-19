# Question bank generation and import

The rebuild has a question database and a server-side import, review and rights workflow (admins import packs; teachers
and admins edit, approve and reject; every action is recorded in the staff-actions log). It does not yet have a PDF-to-question
AI provider or admin import screen. JAMB/WAEC/NECO/Post-UTME question packs use the portable JSON format below. University
course packs can also be imported and, after teacher approval and rights clearance, become available in the student's course CBT.

## Current workflow

1. Prepare a question pack using the version 1 shape below. A later PDF extraction/generation step can produce this
   same format.
2. Run `npm run questions:validate -- path/to/question-pack.json` from the project root.
3. Review every answer, explanation, source page and right to use the source. Keep generated questions in `pending`
   review until a teacher has checked them.
4. An admin imports the pack through `POST /api/admin/question-packs` (there is no import screen yet). Every question
   enters as `pending`, whatever the file says. Only questions that are approved by a teacher **and** have known source
   rights are publishable.

The validator only reads the selected JSON file. It does not send it to a service, write files, call an AI provider or
change the database. It reports structural issues, duplicate references/questions, answer keys that do not match an
option, missing years for past questions, incomplete reviewer details and missing rights evidence. Unknown rights are
allowed for drafts but block readiness for a future import.

## Saving a whole generated pack from the clipboard

`npm run questions:save -- <file-name>` reads your clipboard (a whole question pack as JSON), checks it, and saves it to
`question-bank/packs/<course>/<file-name>.json`. On Windows you can instead copy the JSON and double-click `save-pack.cmd`, which
asks for a file name and runs the same command. Add `--file <path.json>` to read a file instead of the clipboard, or `--force`
to replace a file that already exists. Raw source files and extraction output stay in `question-bank/source` and
`question-bank/staging`; those two folders are ignored by git on purpose (they are often copyrighted and the repository is public).

## Pasting questions straight into the right folder

`npm run questions:paste` saves copied questions into the folder that holds their subject, so you do not move files by hand.

1. Copy the questions as JSON (a whole pack, a list `[...]`, or one question `{...}`).
2. Run `npm run questions:paste` from the project root, then paste. It saves by itself the moment the JSON is complete.
   Large packs: `npm run questions:paste < my-questions.json` (PowerShell: `Get-Content my-questions.json | npm run questions:paste`).
3. Add `-- --dry-run` to check and see where everything would go without saving. Add `-- --course eng-201-1` when your
   questions do not say which course they belong to.

Where things are saved, inside `question-bank/packs`:

- Course questions go to `<courseId>/<source-title>.json`, for example `eng-201-1/lecture-handout.json`. The folder must already
  exist or be a catalogue course; a typo is refused with a "did you mean" hint, never turned into a new folder.
- JAMB/WAEC/NECO/Post-UTME questions go to `<exam>/<subject>/<source-title>.json`, for example `jamb/biology/...`.
- One file per source. A new paste from the same source is added to the end of its file, in the order pasted. A different
  source (different `sourceDocument.title`) gets its own file, so rights are never mixed.

What it refuses (nothing at all is saved when any one question fails): anything the question-pack format rejects; a
question whose `subject` does not match its course code (a question for ENG 202.1 filed under ENG 201.1); an unknown course;
a `referenceId` or question text already saved with different details; a source whose rights differ from the file it would join;
a saved file that is no longer a valid pack; extra text pasted after the JSON. Pasting the same questions twice is harmless:
identical questions are recognised as already saved. Files are replaced atomically (no half-written files). Review with
`git diff` and commit; the command never touches the database or the server import.

## University course practice

For a UniPort course question, set `exam` to `university_course` and set `courseId` to an ID in
`packages/shared/src/university-catalogue.ts` (for example, `eng-201-1`). Keep `subject` as the course code shown to
reviewers. The course must exist in the catalogue. Student practice only returns questions when the student selected
that course, a teacher approved the question, and its pack has recorded rights other than `unknown`. The practice API
withholds answers until the student submits; it then returns the score, answer key, and explanation. Submissions are
currently scored at submission time and are not retained as attempt history.

## Version 1 example

```json
{
  "schemaVersion": 1,
  "title": "Biology practice draft",
  "sourceDocument": {
    "title": "Biology class notes",
    "rights": "unknown"
  },
  "questions": [
    {
      "referenceId": "page-2-question-1",
      "exam": "jamb",
      "origin": "generated_from_pdf",
      "year": null,
      "subject": "Biology",
      "topic": "Cells",
      "stem": "Which structure controls the activities of a cell?",
      "options": [
        { "label": "A", "text": "Cell wall" },
        { "label": "B", "text": "Nucleus" },
        { "label": "C", "text": "Cytoplasm" },
        { "label": "D", "text": "Vacuole" }
      ],
      "answer": "B",
      "explanation": "The nucleus contains genetic material and controls cell activities.",
      "difficulty": 3,
      "sourcePage": 2,
      "reviewStatus": "pending"
    }
  ]
}
```

For `sourceDocument.rights`, choose `owned`, `permission_granted`, `licensed`, `public_domain`, or `unknown`. When rights
are known, include `rightsEvidence` with the license, permission record or other basis. Each question records its source
page. `origin` is `past_question`, `teacher_authored`, or `generated_from_pdf`; a past question needs its exam year.

The next part of the tool should extract text page by page from selectable-text PDFs. Scanned PDFs need OCR, and question
generation needs an AI provider; those choices remain separate until we can evaluate cost, Nigerian curriculum quality,
privacy and review needs. No generated question should be published without human answer checking.
