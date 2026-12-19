# AI processing of missed-class notes

When a student uploads a photo of their lecture notes, the server asks a **free** vision AI to produce two
separate things: a **cleaner copy** of the notes and a **plain-language explanation**. The original photo is
always kept as its own, separate version.

## What the AI can and cannot do

- It **never approves anything**. A successful note moves to `awaiting_review` and stays hidden from students
  until a teacher approves it (the teacher review screen is built: Review tab, Class notes, `#review/notes`). Approval is the only human action that awards one contribution point; AI processing itself never awards points.
- If the photo is unreadable, or is not lecture notes, the note becomes `rejected` (reason stored as
  `ai:unreadable` or `ai:not_lecture_notes`) and no AI text is kept.
- Its answer must be one JSON object with a fixed shape and length limits. Anything else (extra fields, prose,
  cut-off answers, a blocked reply) is refused and counts as a failed attempt.
- Text containing a link (`http://`, `https://`, `www.`, `javascript:`) is refused, so a photographed page or a
  manipulated model cannot send students to a website. Hidden characters (zero-width, direction overrides) are removed.
- The lecture topic is typed by a student, so it is passed as quoted, one-line, untrusted data, and the prompt
  tells the model to ignore any instructions found in the photo or the topic.
- Each upload requires the contributor to agree that this photo and its course/topic details may be sent to an
  external AI service. That consent timestamp is stored with the upload; the queue refuses to process older rows
  without consent.

## How it runs

Every minute the server takes up to `AI_BATCH_SIZE` (default 3) notes in `awaiting_ai`, oldest first, with a
pause of a few seconds between notes to stay under free requests-per-minute limits.

| Situation                                                   | What happens                                                                                                                      |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Success                                                     | `awaiting_review`; provider and model recorded on the note                                                                        |
| Provider says "slow down" (429) or the daily cap is reached | Note waits; the attempt is **not** counted. Cap waits until midnight UTC                                                          |
| Provider error, bad output, storage read failure            | Retry after 5 min, then 15 min, 45 min, 2 h 15 min, 6 h 45 min                                                                    |
| 5 real failed attempts                                      | **Parked**: stays `awaiting_ai`, never deleted, no longer picked up                                                               |
| Photo too large for every provider                          | Parked at once                                                                                                                    |
| Stored file no longer matches the uploaded checksum         | `failed` (housekeeping then removes it)                                                                                           |
| Server crashes mid-note                                     | The 10-minute lease expires and the note is retried (attempts are counted when a note is claimed, so a crash cannot loop forever) |

Two servers running at once cannot process the same note (row locking with `SKIP LOCKED` plus the lease).
A note is never deleted because the AI failed: housekeeping only removes `failed` notes, and AI trouble never sets that status.

### Putting a parked note back in the queue

After fixing the cause (for example a wrong model name), an administrator can open **Review → Class notes → AI-paused notes**
and choose **Retry AI processing**. The retry resets the attempt counter and records the administrator, time, previous
attempt count, and safe error code in the staff-actions log. Teachers cannot requeue notes. Contributors see that
processing is paused and that an administrator needs to retry it.

The database procedure remains available for recovery if the app UI is unavailable. Run this in pgAdmin on the right database:

```sql
UPDATE class_notes
SET ai_attempts = 0, ai_next_attempt_at = NULL, ai_last_error = NULL
WHERE status = 'awaiting_ai' AND ai_attempts >= 5;
```

`ai_last_error` holds a short code only (never provider text, which could repeat a student's note). Codes:
`ai_auth_failed` (wrong key), `ai_model_not_found` (wrong model name), `ai_request_rejected` (provider refused the
request, for example it does not accept images or JSON mode), `ai_server_error`, `ai_network_error`,
`ai_rate_limited`, `output_not_json`, `output_wrong_shape`, `output_contains_link`, `output_incomplete`,
`output_blocked`, `output_empty`, `storage_read_failed`, `image_too_large_for_providers`, `course_not_found`.

## Settings (`apps/api/.env`)

```
AI_PROVIDERS=groq,gemini        # order = preference; the next one is the fallback. Empty = off.
GROQ_API_KEY=...
GROQ_VISION_MODEL=...           # copy the CURRENT vision model id from Groq's model page
GROQ_ZERO_DATA_RETENTION_CONFIRMED=yes # only after enabling Zero Data Retention in the Groq console
GEMINI_API_KEY=...
GEMINI_MODEL=...                # copy the CURRENT id from Google's model page
GEMINI_FREE_TIER_DATA_USE_ACKNOWLEDGED=   # must be "yes" to use Gemini (see Privacy below)
AI_DAILY_LIMIT_PER_PROVIDER=100
AI_BATCH_SIZE=3
```

Model names are **never guessed in code**: free-tier model lists change often, and the server refuses to start if a
chosen provider has no key or model. It also refuses to start with AI on but no `NOTE_STORAGE_*` (nothing to read).
When it starts you will see `🤖 Note AI: ON (groq/<model> → gemini/<model>)` or `OFF`.

## Privacy: read this before switching it on

The photo of a student's notes is sent to the AI company. Contributors may be under 18 and a photo can include a
name, a matric number or a margin doodle.

- **Gemini free tier:** per Google's terms (checked December 2026), free-tier prompts and responses may be used to
  improve Google's products and may be read by human reviewers; paid-tier data is not used that way. For that reason
  the server **will not start with Gemini unless you type `yes`** in `GEMINI_FREE_TIER_DATA_USE_ACKNOWLEDGED`. Free-tier
  Gemini is also not allowed for apps serving users in the EEA, UK or Switzerland.
- **Groq:** its documentation describes standard retention plus a **Zero Data Retention** option you can enable for
  your organisation in the Groq console under Data Controls. Turn it on before real students upload anything; the API
  refuses to start with Groq enabled unless `GROQ_ZERO_DATA_RETENTION_CONFIRMED=yes`. Prefer Groq first in `AI_PROVIDERS`.
- Rate limits are per organisation/project, not per user. Do not create extra accounts or keys to get around a free
  limit: both providers forbid it. The daily cap exists so you stay inside the limit instead.
- Free limits change without notice (one report says Groq's free daily request cap is being cut in mid-December 2026).
  Check the provider's current limits page and lower `AI_DAILY_LIMIT_PER_PROVIDER` if needed.

**Still open (needs you and the lawyer):** the upload now discloses and records per-photo consent, but the draft
Terms/Privacy text still needs to name external AI processing and explain provider retention. Decide the required
under-18 guardian consent process and have the disclosure and Terms/Privacy text reviewed before real students use
this. Keep `AI_PROVIDERS` empty until those steps are complete.

## First live check (needs your real keys)

This was tested with the providers' network replies simulated, because the build environment cannot reach Groq or
Google. Before trusting it, do this once with real keys:

1. Put one provider in `.env` (Groq first), restart the API, and see `Note AI: ON`.
2. Upload a clear photo of real notes as a test student. Within about two minutes the contribution should change from
   "Waiting for AI processing" to "Waiting for teacher review".
3. In pgAdmin, read that row's `cleaned_notes`, `explanation`, `ai_provider`, `ai_model`. Check the text is faithful
   to the photo and that nothing was invented.
4. Upload a blurry photo and a non-notes picture: both should become `rejected`.
5. If `ai_last_error` shows `ai_request_rejected`, the chosen model probably does not accept images or JSON mode;
   pick another vision model.

## Files

`apps/api/src/ai/` holds the pieces: `types.ts` (answer shape, validation, error types), `prompt.ts`, `groq.ts`,
`gemini.ts`, `http.ts` (safe error mapping), `usage.ts` (daily cap), `note-processor.ts` (the queue worker) and
`providers.ts` (builds providers from settings). Tests: `ai-providers.test.ts`, `note-ai.test.ts`,
`note-storage-read.test.ts`, and the AI cases in `config.test.ts`.
