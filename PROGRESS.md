# Scholars Syndicate — Build Progress

Keep this file in the project root and commit it. In a new chat: upload the latest project (zip, without
`node_modules`) and say "continue from PROGRESS.md".

- Repository: private GitHub repo `tamunosikit2022-a11y/scholars-syndicate` (branch `main`).
- Your setup: Windows laptop, Node 24, PostgreSQL 18 (pgAdmin), project in `C:\Projects\scholars-syndicate`.

## Working agreement

- Build little by little. Test each step before starting the next.
- Only do what has been asked. Brainstorm and plan first, no rushing.
- After every step: changed files delivered for download, this file updated, you commit and push to GitHub.
- A feature is "perfect" only when: it works on a budget Android phone, an iPhone and a laptop; it respects the
  quality levels; every error case has a clear message; it is tested (automatically and on real devices); it is
  secure and ergonomic; it is logged here and you have confirmed it.
- Security: check `npm audit` at the start of every feature. Fix what is necessary. Nothing that touches the live
  site may have a critical or high vulnerability before launch (CI already fails on any new high/critical).

## Decisions made

- **Vision:** a journey guide — secondary school → exams (JAMB/WAEC/NECO/Post-UTME) → admission → university.
  Connects students, teachers, parents and universities. The practice engine is the daily-use core.
  Teacher and university accounts are new (the old app had student, parent, admin).
- **Journey structure:** registration identifies the student's current education stage, then asks about relevant exam
  goals and learning focus. Junior and senior secondary are distinct journeys; choices can be changed and content should
  follow the applicable curriculum/exam standard. Keep current stage separate from exam goals because a student can
  prepare for multiple exams while enrolled at a given level. Build the shared foundation first, then prioritize the
  university student journey before the JAMB/UTME journey. Exact option lists and curriculum mappings remain to be
  verified before implementation.
- **University launch scope:** build the first university journey and verified academic catalogue around the University
  of Port Harcourt (UniPort). Keep the catalogue structure extensible so other universities can be added later.
- **Goals:** better, more secure, more solid, very ergonomic.
- **Sign-in:** Google (Gmail) only for now — free and password-free. SMS login rejected for cost (see `docs/ACCOUNTS.md`).
- **Accounts:** student, parent, teacher, school, university, mentor, staff, admin (one login can hold several roles).
  Launch with student + admin; the rest are added one feature at a time. Full design: `docs/ACCOUNTS.md`.
- **Rebuild from scratch** on a newer structure, then bring existing features back one by one, each made
  perfect before the next (full list of old features: `docs/FEATURES.md`).
- **Development tools:** use free, safe and secure developer tools where practical. This does not mean user-facing
  product features must be free; paid features and services may support the business. Hosting cost and commercial terms
  still need to be evaluated before launch.
- **Devices:** most students use budget Android phones (Redmi, Tecno, Infinix); some iPhone, iPad, laptop.
  The site should be very high quality; **users choose their quality level** (High / Standard / Data saver) with
  a note that quality depends on their data. **New students see high-quality images by default.**
  Heavy assets load only when chosen.
- **Stack:** TypeScript · React + Vite · Node + Express 5 · PostgreSQL + Drizzle (database structure lives in
  code) · one project holding web/api/shared · Vitest. **Node 24 or higher is required** (enforced).
- **Hosting:** not decided yet (nothing so far needs it). Free tiers exist but have limits and rules (some forbid
  commercial use) — decide before launch.
- **Old database:** its core tables (`students`, `questions`, `exam_sessions` and 11 others) were never defined in
  the old code, so it cannot be rebuilt from the old repo. Export its data first if anything must be kept.

## Step 0 — Look at the old app ✅

Old code reviewed (read-only). It stays as a reference only. Everything it did is listed in `docs/FEATURES.md`.

## Step 1 — Foundation ✅ verified in three places

- `apps/api` Express 5 server (validated settings, `/api/health`, security headers, CORS limited to the website,
  JSON errors that never leak internals, graceful shutdown). `apps/web` mobile-first React page. `packages/shared`
  holds the health contract. Database structure in code with migrations; `db:reset -- --yes` is dev-only and
  every test wipe refuses any database not named `*_test`.

| Check                                                     | My environment                    | Your Windows laptop | GitHub (CI) |
| --------------------------------------------------------- | --------------------------------- | ------------------- | ----------- |
| Install from lockfile                                     | ✅                                | ✅                  | ✅          |
| Format / lint / type check                                | ✅                                | –                   | ✅          |
| Server tests (real PostgreSQL)                            | 16/16 ✅                          | 16/16 ✅            | ✅          |
| Website tests                                             | 5/5 ✅                            | 5/5 ✅              | ✅          |
| Production build                                          | ✅ (first screen ≈ 93 KB gzipped) | –                   | ✅          |
| Database rebuilt from empty using only migrations         | ✅                                | ✅ (`db:migrate`)   | ✅          |
| Page shows "Connected — everything is working."           | ✅                                | ✅                  | –           |
| Database outage → 503 "degraded", then recovers by itself | ✅                                | –                   | –           |

## Step 1.1 — Security update ✅ (22 Oct 2026)

Vulnerabilities reported by `npm audit`: **8 (2 critical, 1 high, 5 moderate) → 6 (0 critical, 0 high, 6 moderate/low)**.

What changed: `vite` 7.3.6 → **7.3.7** (high-severity fix; 16 days old at the time but the maintainers' own patch,
published through GitHub's automated build with verified provenance); `vitest` 3.2.7 → **4.1.11** (clears the two
critical findings). Node 24 now required (`engines`, `.nvmrc`, `.npmrc` `engine-strict`, CI). CI now also runs
`npm audit --audit-level=high` and fails on any new high/critical finding.

Accepted for now (all development tools only — none ships in code that runs on a live site):

| Finding                                                                                                 | Why it does not matter yet                                                                                       | Revisit                                                                           |
| ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `vitest` / `@vitest/mocker` (moderate): code injection / path bypass in Vitest's browser/UI mock server | We run `vitest run` in node/jsdom only and never start Vitest's browser or UI server. Fix is `vitest` 4.1.12     | on/after **6 Nov 2026** (when the release is 3 weeks old), or earlier if you want |
| `esbuild` ≤ 0.24.2 (moderate): any website can query esbuild's own dev server                           | Old copy lives inside drizzle-kit's loader; esbuild's dev server is never started. Fixed by a future drizzle-kit | when drizzle-kit drops `@esbuild-kit/*`                                           |
| `esbuild` 0.27.x (low): file read via esbuild's dev server on Windows                                   | esbuild's dev server is never started                                                                            | with the next `tsx`/`tsup` update                                                 |
| `drizzle-kit`, `@esbuild-kit/*` (moderate): inherit the esbuild finding above                           | same                                                                                                             | same                                                                              |

## Step 1.2 — Security update 2 ✅ (24 Oct 2026)

The start-of-feature `npm audit` found **2 new high-severity findings** (published after update 1), both in code that
runs on a live server: `body-parser` (denial of service via a crafted compressed request, used by Express) and `zod`
(memory exhaustion when validating oversized collections). Fixed: `zod` 4.6.5 → **4.6.7** and `body-parser` 2.3.0 →
**2.4.0** (indirect, inside Express's allowed range). Both releases were published through GitHub's automated build with
verified provenance; `body-parser` 2.4.0 was only 2 days old, accepted because it is the maintainers' own fix for a
runtime flaw. Result: **0 critical, 0 high, 6 moderate** (unchanged dev-tool findings above).

## Step 1.3 — Development-tool security refresh ✅ (16 Nov 2026)

The current full audit initially reported 13 moderate findings and no high or critical findings; the production-only audit reported **0 vulnerabilities**. Updated Vitest to **4.1.12** in the API and web workspaces and `typescript-eslint` to **8.73.0**, then pinned all esbuild copies to **0.28.2** (a version already used by Vite and tsx). Both full and production-only audits now report **0 vulnerabilities**. `npm run db:generate` still succeeds with no schema changes. Tests, typecheck, lint, formatting and production build pass after the updates. The suggested force-fix was not used.

## Open items

- ✅ Real Google sign-in tested on your laptop (Oct 2026).
- ✅ Dependency audit (16 Nov 2026): 0 vulnerabilities in either the full or production dependency tree.
- ☐ PDF text extraction and AI question generation: versioned JSON pack contract and validator are ready; PDF parsing, OCR and a generation provider remain to be chosen/built (`docs/QUESTION_BANK.md`).
- ☐ Retire the first Google client secret: it appeared in a screenshot shared in chat. The app never uses it, so nothing breaks (`docs/GOOGLE_SETUP.md`).
- **Legal review before launch:** the Terms/Privacy text is a marked draft; a lawyer must review it; publish on public pages.
- Confirm the minimum age (10) and the under-18 consent method with the legal review.
- Add display-name moderation (currently only bad characters and team look-alikes are blocked).
- **Check on real phones** (Redmi/Tecno/Infinix + iPhone) — needs the app online first.
- ✅ Hosted **test** deployment prepared (`docs/DEPLOY.md`: Vercel + Render + Neon, all free; `apps/web/vercel.json` forwards `/api`). Real hosting for students is still to be chosen before launch.
- ✅ ESLint upgraded to 10 with react-hooks 7 (PR #22, 21 Nov 2026).

## Feature 1 — Accounts & access (in progress)

Design and decisions: `docs/ACCOUNTS.md`.

| Step | What                                                                                                                              | Status                                                                                     |
| ---- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| 1    | Database: `users`, `user_roles` (+ shared role/level vocabulary, 16 new tests)                                                    | ✅ built, tested, pushed                                                                   |
| 2    | Google sign-in on the server (`sessions` table, 3 endpoints, 30/90-day sessions, 48 new tests)                                    | ✅ built and tested with a stand-in for Google                                             |
| 3    | Sign-in on the website (Google button, session handling, sign out, 36 website tests)                                              | ✅ built and tested with real Google on your laptop                                        |
| 4a   | Student onboarding, Stage 1 essentials (name, date of birth, level, Terms, guardian permission; 23 server + 18 website new tests) | ✅ built and tested; waiting for you to try it                                             |
| 4b   | Onboarding Stage 2: private journey data/API and five-step student wizard                                                         | API/client/screens ✅; visual restyle and dev migration pending                            |
| 5    | Roles and route protection                                                                                                        | student onboarding guard ✅ tested; teacher/admin guards built and tested; screens pending |
| 6    | Account controls (sign out everywhere, export, delete)                                                                            | all three ✅ tested, server and website (Account tab)                                      |

Open questions for later: how teachers are verified; the under-18 consent / parent flow (check NDPA); free email sending
for notifications.

## Done log

| Step   | What                                                          | Tested                                                                                                        | Committed                               |
| ------ | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| 0      | Old app review                                                | ✅                                                                                                            | n/a                                     |
| 1      | Foundation (api + web + shared + database in code)            | ✅ mine, your laptop, CI                                                                                      | ✅ pushed                               |
| 1.1    | Security update 1 + Node 24 + audit gate in CI                | ✅ mine, your laptop, CI                                                                                      | ✅ pushed                               |
| 1.2    | Security update 2 (zod, body-parser)                          | ✅ mine, your laptop                                                                                          | ✅ pushed                               |
| 1.3*   | Security refresh: Vitest, TS ESLint, esbuild override         | ✅ 120 server + 59 website tests, audit                                                                       | ☐ you                                   |
| F1.1   | Users and roles tables                                        | ✅ mine, your laptop                                                                                          | ✅ pushed                               |
| F1.2   | Google sign-in on the server                                  | ✅ mine, your laptop                                                                                          | ✅ pushed                               |
| F1.3   | Sign-in on the website                                        | ✅ mine + your laptop with real Google                                                                        | ☐ you (confirm pushed)                  |
| F1.4a  | Onboarding Stage 1 (essentials)                               | ✅ 105 server + 54 website tests (mine)                                                                       | ☐ you                                   |
| F1.4b* | Stage 2 private journey API/client + five-step wizard         | ✅ full suite: 120 API + 59 website tests; typecheck/lint/build ✅                                            | ☐ dev migration, visual references, you |
| F1.5*  | Reusable role guard for student onboarding APIs               | ✅ 113 server + 57 website tests (mine)                                                                       | ☐ you                                   |
| F1.6a* | Account export + sign out everywhere                          | ✅ 118 server + 59 website tests (mine)                                                                       | ☐ you                                   |
| F2.1*  | Question bank JSON contract + read-only validator             | schema tests and sample pack added; full checks pending                                                       | ☐ you                                   |
| F1.6b* | Account deletion — server side only (no website)              | ✅ tests + checks (see notes below)                                                                           | ☐ you (run `npm run db:migrate` first)  |
| F1.8*  | Design foundation + new home/profile screen                   | ✅ checked by eye (phone, dark, laptop); 78 website tests                                                     | ✅ merged (PR #7)                       |
| F1.9*  | Account tab: bottom tab bar, export, sign out all, delete     | ✅ 104 website + 177 server tests; checked by eye                                                             | ✅ merged (PR #8)                       |
| F1.10* | Real-browser end-to-end test; 3 real bugs found and fixed     | ✅ 19/19 real-browser checks, 0 accessibility findings; 177 server + 108 website tests                        | ✅ merged (PR #9)                       |
| F1.11* | Security audit and hardening (attack-tested)                  | ✅ 193 server + 110 website tests; 50 live attack checks, 0 failures; strict CSP, 0 violations                | ✅ merged (PR #10); checklist is yours  |
| F1.12  | Editable home cards (Step A)                                  | ✅ 114 website tests (4 new); server untouched; real-phone/Chrome check still yours                           | ✅ merged (PR #18)                      |
| F2.2*  | Staff-actions log (Step B1, server only)                      | ✅ 202 server tests; log written in the same transaction                                                      | ✅ merged (PR #21)                      |
| T1     | ESLint 10 with react-hooks 7                                  | ✅ 115 website tests; 0 vulnerabilities                                                                       | ✅ merged (PR #22)                      |
| F1.U8* | Teacher/admin review of missed-class notes (server + website) | ✅ 276 server + 170 website tests (16 + 22 new); lint, typecheck, build ✅; checked by eye (phone and laptop) | ☐ you (run `npm run db:migrate` first)  |
| T2*    | Security audit refresh: lockfile-only patch bumps             | ✅ audit 0 vulnerabilities after `npm audit fix` (cross-spawn, minimatch, semver); all tests pass             | ☐ you                                   |

`F1.4b*` includes the five-screen onboarding wizard (location/school, exams, subjects, course/university interests, and study routine), partial saves, skip controls, and progress indication. The wizard is routed only to student accounts after Stage 1. The migration was applied by the isolated test suite to `scholars_test`; it has **not** been applied to the development or production database. The user's animation references are still pending, so the current presentation follows the existing simple mobile-first styles and can be restyled when they arrive.

`F1.5*` adds the reusable `requireRole` guard and restricts Stage 1 and Stage 2 onboarding endpoints to accounts with the student role. Teacher and admin route guards were added afterwards (F1.7*).

`F1.7*` adds `GET /api/teacher/ping` (teachers and admins) and `GET /api/admin/ping` (admins only), returning 401 when signed out and 403 for the wrong role. Roles can only be granted from the command line (`npm run roles:grant -- <email> <role> --yes`); no web endpoint can grant or change roles, and a test confirms a student cannot promote themselves. Tested: 137 server + 59 website tests. The website has no teacher or admin screens yet, so there is no website guard yet.

`F1.6a*` adds a self-service JSON export and sign-out-everywhere endpoint. Account deletion is intentionally still pending because it is destructive and needs the retention and confirmation rules settled first.

Post-implementation review found and fixed a stale-session race that could roll onboarding progress backward. Stage updates now use the database's current value; regression coverage passes.

`F2.1*` prepares a versioned MCQ JSON shape with exam/year, subject/topic, choices, answer/explanation, PDF page source,
rights evidence and teacher review state. `npm run questions:validate -- <file.json>` validates a local pack only; it
does not upload content or write to a database. The bundled sample has unknown rights and remains pending review.
PDF text extraction, OCR, AI-provider choice and database import are still future work.

`F1.8*` added the **design foundation and the new home screen**, following the owner's Dribbble reference (royal blue, purple
honeycomb banner, lavender page). Tokens, building blocks and rules are in `docs/DESIGN.md`. The home screen
(`apps/web/src/HomeScreen.tsx`) shows a **real** "journey X% set up" bar (8 saved answers) and five journey cards; empty items say
"Not added yet"; if the journey cannot load nothing breaks. Logic is in `journeySummary.ts`; icons are inline SVG (`icons.tsx`).
Checked by eye at phone width (light and dark) and laptop width, which found and fixed a bug the tests could not see (the banner
painted over the avatar). Size: about +3 KB gzipped (JS 106.7 → 108.4 KB, CSS 1.7 → 3.1 KB). The sign-in, onboarding and wizard
screens inherit the new colours, cards and buttons; their layouts are unchanged (a later restyle step).

`F1.9*` added the **Account tab and the bottom tab bar** (website only; the server side was `F1.6b*`):

- **Tab bar** (`TabBar.tsx`, `nav.ts`): Home and Account, kept in the address bar (`#home`, `#account`) so Back, refresh and links
  work; focus moves to the new screen's heading; hidden while signed out or still onboarding; the system status panel stays on Home.
- **Account screen** (`AccountScreen.tsx`): download my data (a file saved on the device; nothing is uploaded), sign out of all
  devices, and delete my account (deliberate first click, then type `DELETE` or the email; the red button is disabled until
  something is typed and cannot be pressed twice).
- **Every error has a plain message** (`messageForDeletionError`): wrong confirmation, sign-in too old (with a "Sign out and sign in
  again" button), the only administrator, no connection. A test checks every server error code has a message.
- **After deleting:** the sign-in card says the date the account will be erased. **Signing in again** cancels it and the home screen
  says "Welcome back! Your account deletion has been cancelled." (dismissible).
- **Tests:** 25 new website tests (104 in total) plus 2 message tests; six protections were verified by deliberately breaking the
  code (final button always enabled, no double-submit guard, not signed out after delete, cancel notice dropped, no focus move,
  missing "sign in again" button): each break made a test fail.
- **Not done / next:** editable home cards (open the wizard step), teacher review screen, student practice. The earlier plan to
  show an email before erasure still needs free email sending.

`F1.10*` ran the whole product through a **real browser against the real server and database** (not mocks): real Chrome, the real
built website, the real API and PostgreSQL, with a stand-in for Google's sign-in button and a clock that can be fast-forwarded
(11 minutes for the "recent sign-in" rule, 15 days for the erase). **19 of 19 checks pass and the accessibility scan (axe: roles,
labels, colour contrast) found nothing in 7 states, light and dark.** It covered: a visitor, real onboarding (both stages), the home
screen, tab bar and Back/Forward, a real file download (name and contents, no secrets), two devices with "sign out everywhere",
every delete outcome (wrong text, success, cancel by signing in, sign-in too old, erase after 14 days), a suspended person not
escaping by deleting, the role guards, the whole question-review flow with the rights gate, no sideways scrolling at 320px, and
keyboard focus. It found **three real bugs that the unit tests could not see**, all fixed here:

1. **Focus and buttons hidden behind the tab bar.** Pressing Tab could scroll a button to the bottom edge, underneath the fixed
   bar. Fixed with `scroll-padding-bottom` on the page.
2. **The delete form opened out of sight.** After tapping "Delete my account" the confirmation form opened below the visible
   area, partly under the tab bar, so it looked as if nothing had happened; an error message made it worse. Now the cursor moves
   into the box, the form is scrolled clear of the bar (again when an error appears), and focus returns to the opening button on Cancel.
3. **No confirmation that a deletion was cancelled.** Someone who deletes and signs straight back in lands on the screen the address
   still points to (`#account`), where the "Welcome back, deletion cancelled" message did not exist, so they could think the deletion
   was still going ahead. It is now one shared component shown on every signed-in screen (`WelcomeBackNotice`).

Also tidied: spacing under an error message that has a button. Four new website tests (108 in total), each checked by deliberately
removing its fix. The test rig itself is not part of the repository (it needs a downloaded browser); keeping it as an official
end-to-end suite is a possible later step. **Still only checkable by a person:** the real Google sign-in screen, a real phone, and
the real download in your own Chrome on Windows.

`F1.11*` is a **security audit**: a full read of the sign-in, session, request-guard and configuration code, a scan of every Git
commit for secrets (none), and a **live attack** on a running server and database (forged requests, tampered and replayed cookies,
privilege escalation, hostile input, flooding), plus the whole website under a strict Content-Security-Policy. The foundations were
already strong (hashed 256-bit sessions, strict cookies, origin guard, role guards, validated input, no `eval`/`innerHTML`), and the
audit **found no way in**. It found four gaps and one browser warning, all fixed here, each with tests that were checked by
deliberately switching the fix off:

1. **No general rate limit.** Added layered limits: per address (10,000 / 10 min, generous because a school can share one address),
   per signed-in person (1,000 / 10 min, so one account cannot hammer the server and one student cannot lock out a classroom), and
   strict limits for export, delete and sign-out-everywhere (30 / 10 min), which also stops anyone guessing the delete confirmation.
2. **The data export was unprotected** (the most expensive call a signed-in person can make): now limited per person.
3. **A cross-site request with no Origin was accepted:** now refused when the browser itself labels it cross-site (second lock behind
   `SameSite` cookies).
4. **A production launch could start unsafe:** the server now refuses to start in production unless `CORS_ORIGIN` is a real `https://`
   address and `TRUST_PROXY` is set on purpose.
5. **Strict-CSP warning:** zod's harmless `eval` probe was reported as a violation on every page; switched off in browsers only
   (the server keeps the speed-up), so the site runs under a policy with no `unsafe-eval` and no `unsafe-inline`.

Also added: a public `SECURITY.md` (how to report a problem), `docs/SECURITY.md` (protections, proof, **known gaps**, launch checklist,
incident steps), CI with read-only permissions and **pinned** third-party actions, and Dependabot. **Open for you:** the launch
checklist in `docs/SECURITY.md` (HTTPS hosting, production settings, database isolation and backups, Google origin and client secret,
GitHub two-factor and security features, the lawyer). The live-attack and browser test rigs are not committed (they need a downloaded
browser); making them an official end-to-end suite is a good later step.

`F1.12` (**Step A**) makes the five home cards **editable**. Each card now has an **Add** button (nothing saved yet) or an **Edit**
button (something saved), named for screen readers, for example "Add exams". It opens just that one step of the journey wizard,
titled "Update: Exams". There is no step counter, no Skip and no Back, and saving never touches onboarding. **Save** stores the
step, returns to Home and the progress bar and card update at once; **Cancel** leaves everything as it was. Focus moves to the
heading when the step opens and goes back to the card's button afterwards. The wizard is the same component as onboarding
(`JourneyWizard`, new optional `onlyStep`), so the fields and server checks are identical. No server change and no new route.
Tests: 4 new website tests (114 in total); two protections were verified by deliberately removing them (the return-to-home after
save, and the focus move): each made a test fail. Size unchanged (about 111 KB script, 3.6 KB styles, compressed).
**Open for you:** try it on your own Chrome and, when possible, a phone. **Next:** Step B, the teacher review screen with the
staff-actions log.

`F2.2*` (**Step B, step 1**) adds the **staff-actions log** (server only, no screen yet). A new table `staff_actions`
(migration `0007`) records who did what, to which pack or question, and when, for five actions: `pack.import`,
`pack.rights`, `question.edit`, `question.approve`, `question.reject`. Each line is written **in the same database
transaction as the action itself** (`apps/api/src/staff-actions.ts`), so an action can never happen without its record
and a record can never exist for something that did not happen. Refused actions (wrong version, bad input, wrong role,
unknown question) write nothing. Lines hold small facts only (versions, counts, rights status, the rejection reason),
never question wording or rights evidence. There is no foreign key on the target, so the record survives if a pack or
question is erased; if a staff account is erased, only the link to the person is cleared. Approve, reject and rights
changes now run inside a transaction (they were single statements before); behaviour and responses are unchanged.
Tests: 9 new server tests (202 in total) in `tests/staff-actions.test.ts`; two protections were verified by deliberately
breaking the code (approve not logging; log written outside the transaction): each made a test fail. The second break
was first NOT caught, so a stricter test was added. **Open for you:** run `npm run db:migrate` on `scholars_dev`.
**Next:** Step B step 2, the teacher review screens (website). Note: `docs/SECURITY.md` still lists "no central log of
staff actions" as a gap; update it when the log has a viewer.

`F1.U1` (**UniPort catalogue, first server slice**) adds a public, read-only `GET /api/catalogue/universities/uniport`
endpoint. The shared catalogue contains UniPort's Engineering faculty and six department names from the official
faculty directory, with source URLs and `institution_published` review status. It explicitly reports that course
offerings have not yet been transcribed, so the 2025 handbook draft and the student's reported current courses are
not exposed as an approved curriculum. No database migration or UI was added; the setup screens will wait for the
user's promised UI/UX reference. Typecheck/format checks could not run because workspace dependencies (`tsc`,
Prettier) are not installed in this worktree. No tests were added or run. **Next:** finish transcribing and reconciling
the Engineering handbook offerings, then add persistent catalogue storage and student course selection.

`docs/PRODUCT_BRIEF.md` now consolidates the product vision, audiences, learner journeys, UniPort Engineering scope,
note-scanning concept, earlier-app feature inventory, business questions, current implementation state, and proposed
build sequence. The official UniPort Engineering page confirms the faculty's six departments (each shown as four
years) but does not publish their course-by-course semester tables on that page; the handbook and department sources
must supply those before offerings are treated as verified.

The missed-class notes feature is a separate dashboard: an attending student uploads their lecture-note photo/scan;
AI creates a cleaner refurbished version; the student who missed class chooses to copy from the original/direct notes
or the AI-refurbished notes. This replaces the earlier inaccurate summary that blended it into the general course
dashboard. The placement of the separately requested AI explanation remains to be clarified.

The university journey also includes course-based CBT examinations using past questions. Students receive a score and
correct solutions after the attempt. Questions need course/source attribution and checked solutions; rights to publish
past questions remain to be reviewed.

The user shared a Figma Community 20-screen login/register mobile app reference for UI/UX. The web page reader could
not access its frames, so the link is recorded in `docs/PRODUCT_BRIEF.md`; inspect the actual screens before applying
its style and request viewable screenshots/file access if they remain unavailable at design time.

The user supplied a text extraction of proposed screen copy/flows: education stage and six-step university setup, university dashboard,
course notes and CBT/results, the separate missed-class notes flow with original/refurbished versions, and a four-step note-contribution
flow. Its Computer Science/other-university/session examples are placeholders, not UniPort catalogue facts. Its email/password, Facebook,
Apple, and phone login options conflict with the current Google-only decision. The text is recorded in `docs/PRODUCT_BRIEF.md` as a
content reference only; no UI screens were designed or implemented.

The user then provided 18 screen PNGs in `C:\Users\tamun\OneDrive\Pictures\screem`; all 18 were inspected. They establish a white,
blue-accented mobile visual reference with rounded choice cards, progress bars, and bottom actions, covering setup, university dashboard,
course notes, CBT, missed-class notes, and note contribution. Computer Science/Science, other universities, and session dates are examples
to replace with reviewed UniPort Engineering data. The broad Secondary school choice needs the previously discussed JSS/SS-level detail.
The Figma login/register file was not visually accessible, and the PNG set does not show the separate floating-object animation reference.
No UI screens have been designed or implemented.
The user has explicitly confirmed the product name remains **Scholars Syndicate** and wants the neat screenshot layout used as the UI reference during app development.

`F1.U3` begins the persistent UniPort Engineering learner setup in the active worktree. A student who chose University student at onboarding is routed into the supplied setup layout: UniPort, Engineering, one of six Engineering departments, programme/option, level, academic session, semester, and available courses. The signed-in student's profile is stored privately in `student_university_profiles`; the API validates its shape and checks selected course IDs against matching catalogue offerings. A skip choice remains available. The university dashboard shows the stored academic placement and selected courses, while CBT and missed-class note cards remain clearly unavailable until their full flows exist. The catalogue still labels the course list as handbook-transcribed rather than department-confirmed. Academic sessions accept `YYYY/YY` and `YYYY/YYYY` without hard-coding a current session.

Migration `0008_student_academic_profile.sql` and its Drizzle journal/snapshot add profile storage; account data export includes the profile. Existing free-text journey preferences are unchanged. The next build slices are the student CBT attempt/results workflow and the separate missed-class notes flow. The latter needs real storage and AI provider configuration; the interface will not claim that scans were processed without those services. No tests or build checks were run in this turn. The user plans to push the ZIP and test the codebase with us; workspace dependencies are not installed.

`F1.U4` adds the first working UniPort course CBT path on top of the reviewed question bank. A question can now target a catalogue course (`exam: university_course`, with its `courseId`) in the same rights-tracked pack. Migration `0009_university_course_cbt.sql` adds that target and indexes published course questions. Admin import rejects course IDs absent from the current catalogue. Student APIs require the learner to have selected the course, return only approved questions from packs whose rights are known, withhold answers during the attempt, and calculate the score on submission before returning explanations. The course dashboard opens the quiz from each selected course. No course question packs are present yet, attempts are not kept as history, and the separate missed-class notes feature is still outstanding. No tests or build checks have been run; workspace dependencies remain unavailable.

`F1.U2` starts the UniPort Engineering catalogue build. `packages/shared/src/university-catalogue.ts` and the existing public catalogue API now include the Mechatronics Year Two First Semester courses transcribed from the 2025-received handbook photos, plus GES 211.1 as a separate General Studies offering. Both offerings carry `handbook_transcribed` status and no academic-session claim; they are not marked department-confirmed. The student's separately reported current list is unchanged. The attached `step-B2a-review-list.zip` is an earlier review-list snapshot; it would remove later review-screen functionality if copied over, so the active worktree is retained.
`git diff --check` passed. Typecheck could not run because `node_modules/.bin/tsc` is absent; the Prettier command did not return and was stopped. No tests were run.

`F1.U5` keeps the student's reported 200-level first-semester courses as a separate `student_reported` offering beside the 2025 handbook transcription. The University setup picker labels both provenance states and does not invent credit units for the student-reported list. This preserves the mismatch for student correction instead of treating either source as the official current allocation.

`F1.U6` adds a separate Missed-class notes screen reachable from the UniPort dashboard. Students can browse approved notes by selected course, choose the original image, clearer notes, or separate explanation, or contribute a dated/topic-labelled JPEG, PNG, or WebP photo up to 8 MiB. The API records private note metadata, issues short-lived signed S3-compatible POST policies, verifies the uploaded object's size/type/SHA-256 and owner metadata, blocks exact same-course image duplicates, rate-limits grant creation, cleans up expired/failed uploads, and includes private images in account-deletion cleanup. Database migration `0010_missed_class_notes.sql` records the workflow states. AI provider processing, teacher moderation, points, retries for failed storage, and application storage setup are not done; uploads remain `awaiting_ai` and hidden from students. `docs/NOTES_STORAGE.md` documents required bucket capabilities and privacy boundary. No tests/build were run; the user plans to push the source and test with us afterwards.

`F1.U7` persists course CBT score history (most recent 20 shown per course) with a new `student_cbt_attempts` table and migration `0011_student_cbt_history.sql`. Only the student's course, score, percentage, and time are stored; question wording is not duplicated. The API limits history to the signed-in student's selected course, account deletion removes history through the user foreign key, and account export now includes the student's attempt records. No tests/build were run.

`F1.U8*` adds the **notes review step** that was blocking the missed-class notes feature. **Server:** `GET /api/teacher/notes?status=awaiting_review|approved|rejected` (paged),
`GET /api/teacher/notes/:id` (photo link + AI text), `POST /api/teacher/notes/:id/approve` and `/reject` (reason, 3-300 characters). Teachers and admins only; students get 403, signed-out 401.
Notes still with the AI (`awaiting_ai`) are invisible to reviewers. Approve works only from `awaiting_review` and only if both AI texts exist; reject also works on an approved note (take-down).
A second decision gets 409 `invalid_state`. **Nobody can review their own note** (403 `own_note`). Every decision is written to the staff-actions log in the same transaction
(`note.approve`, `note.reject`, target type `note`); migration `0014_nosy_metal_master.sql` widens that log's two allowed-value checks (**run `npm run db:migrate`**). No change to `class_notes`.
**Website:** the Review tab now has a _Questions | Class notes_ switch. `#review/notes` is the queue (Waiting / Approved / Rejected, load more); `#review/notes/<id>` shows the student's photo above the
AI's clearer version and explanation with _Approve note_ and _Reject note_ (reason required; focus is managed; double-clicks cannot double-submit; if someone else decides first the latest state is
reloaded and explained). A real focus bug (cancel did not return focus) was found by a test and fixed. Rejected notes made by the AI itself show their reason in plain words.
**Not done / decisions for you:** (1) _Points_: approving does not award the contributor point yet (`points_awarded` stays 0); decide the rule first. (2) Teachers cannot edit the AI text before approving; they can only approve or reject.
(3) Duplicate review is still not built. (4) Any teacher can review any course's notes (same as questions); per-course teacher assignment comes with the teacher/class features.
(5) **CSP:** the photo comes from your private storage host, so the website's `img-src` must include that host (e.g. `https://<your-bucket-host>`), or both this screen and the student notes screen
will show no photo in production. It works in local development. Add it to the header in `docs/SECURITY.md` step 5 when you choose storage.
(6) Tested here on Node 22 (the sandbox had no Node 24); please run the full suite on your Node 24 laptop.

`T2*` : on 16 Dec 2026 a fresh `npm audit` reported 3 dev-tool findings (cross-spawn critical on Windows, minimatch, semver) that were not there on 16 Nov. `npm audit fix` bumped only the lockfile
(cross-spawn 7.1.2, minimatch 11.0.13, semver 6.3.2); no `package.json` changed. Audit is back to 0 vulnerabilities (full and production-only).

`F1.U9` completes parked-note recovery for the existing AI processing and teacher moderation flow. Student contribution status now distinguishes queued work from notes parked after five failed attempts. Admins have a separate **AI-paused notes** queue and can retry a parked note after correcting its configuration; teachers cannot. Requeueing resets the attempts and records the admin, time, previous attempt count, and safe error code in the staff-actions log, in the same transaction. Migration `0015_greedy_ser_duncan.sql` permits the new `note.ai_requeue` audit action. AI remains off until private storage and a provider are configured; real provider accuracy and privacy disclosures still need the checks listed in `docs/AI_NOTES.md`.

The missed-class notes approval flow now also awards exactly one contribution point to the contributor when a note is first approved. Taking down an approved note does not erase a point already earned. Retrying an exact file with an active upload grant receives a fresh signed policy; expired or failed uploads are deleted with their private object before a replacement row is created.

`F2.3*` adds the **paste-to-folder question import**: `npm run questions:paste` (see `docs/QUESTION_BANK.md`). Paste question JSON into
the terminal (or pipe a file in); it checks everything with the existing question-pack format, then saves each question in its own
folder under `question-bank/packs` (`<courseId>/<source-title>.json`, or `<exam>/<subject>/...` for JAMB/WAEC/NECO/Post-UTME), adding to
the end of the file if it exists. Guards: all-or-nothing (one bad question saves nothing); the subject must match the course code;
unknown courses are refused with a suggestion; reused referenceIds or question text with different details, mixed rights and damaged
files are refused; re-pasting identical questions changes nothing; writes are atomic. Files only: it does not touch the database or the
server import. Code: `apps/api/src/question-paste-import.ts`, `apps/api/scripts/paste-questions.ts`. Tests: 26 new in
`apps/api/tests/question-paste-import.test.ts`; six protections were verified by deliberately breaking each (subject check, id
conflict, rights mix, unknown course, all-or-nothing, temp files): each made a test fail. Real command checked on a pasted sample
(dry run, save, repeat, wrong course, terminal paste); the saved file passes `questions:validate` and Prettier. Tested here on Node 22
without the database; **please run the full suite on your Node 24 laptop.** Note: the 98 folders in `question-bank/packs` are more than
the 16 course IDs in the catalogue; files can be staged in any existing folder, but the server import still only accepts catalogue
courses. **Not yet checked:** a very large paste in the Windows terminal (use the `< file.json` form if it misbehaves).

`F1.U10*` adds **duplicate review** for missed-class notes (the last item of that workflow). **Server:** `GET /api/teacher/notes/:id/similar` lists the other notes of the same course and lecture date that are waiting or approved (with the first 400 characters of the AI's clearer version); `POST /api/teacher/notes/:id/duplicate` with `{ originalId }` marks a **waiting** note as a copy of an **approved** note of the **same course**. The copy gets status `duplicate`, remembers `duplicateOf`, earns no point, never reaches students, and the decision is written to the staff-actions log in the same transaction (`note.duplicate`; migration `0016_note_duplicate_action.sql` widens the log's allowed-actions check: **run `npm run db:migrate`**). Refused: an original that is missing, itself, waiting, rejected, already a copy or in another course (422 `invalid_original`); an already-decided note (409 `invalid_state`; approve and reject on a copy now also say 409 instead of 404); a student or signed-out visitor; and **a teacher whose own note is either the copy or the original** (403 `own_note`). **Website:** a waiting note's page now has an "Other notes for this lecture" panel with links, excerpts and, for approved ones, "This note is a copy of ...", which asks for confirmation first (focus managed, double-tap safe), then shows "Marked as a copy". If the check itself fails the page still works and offers "Try again". Tests: 9 new server tests, 8 new website tests; every protection was verified by deliberately breaking it (two website protections were first NOT caught, so their tests were tightened). Checked by eye at phone (light and dark) and laptop width. **Not done / decisions for you:** (1) no undo: a note marked as a copy by mistake can only be restored by hand in the database (the row is kept, with `duplicate_of`); say if you want a "Not a copy" action and a Copies tab; (2) copies are found by same course + same lecture date only (not by comparing the images or text); (3) if the original is later taken down, its copies stay hidden too.

`F1.U11*` adds the **course library**: administrators add PDFs (textbooks, handouts, past questions) to a course and students open the PDFs of the courses they selected. **Storage:** private Backblaze B2 bucket (any S3-style store that supports presigned PUT/GET works), switched on by five new `LIBRARY_STORAGE_*` settings that are separate from `NOTE_STORAGE_*` (so it does not switch on note photo uploads); all five or none, https in production. **Server:** migration `0017_course_materials.sql` (new `course_materials` table; the staff log now also allows `material.add` / `material.remove` on target type `material`: **run `npm run db:migrate`**). `POST /api/admin/library/uploads` (size up to 50 MB, PDF only, SHA-256 announced; the same file twice in a course answers `duplicate: true`; at most 10 unfinished uploads per admin; rate limited) returns a signed PUT link whose content type is part of the signature; the browser uploads straight to storage; `POST /api/admin/library/:id/complete` reads the stored file back (size, type, `%PDF-` signature, SHA-256 must all match) and deletes it if not (422 `upload_mismatch`); `DELETE /api/admin/library/:id` deletes the file first, then the record, and logs it; `GET /api/admin/library?courseId=`. Students: `GET /api/student/library?courseId=` (403 `course_not_selected`) and `GET /api/student/library/:id/link` (a 5-minute private link; a PDF of an unselected course is a plain 404, same as one that does not exist). Admin only (teachers get 403). Unfinished uploads older than an hour are cleaned up every 6 hours. The course-selection rules moved from `class-notes.ts` into `src/course-access.ts` (no behaviour change). The signing code was checked against Amazon's reference library (botocore) for identical inputs and a fixed clock; doing so exposed that the older query sorting was alphabetical instead of byte order (harmless before, because every key started with `X-Amz`; now fixed). **Website:** a **Library** button beside Practice on each course of the university dashboard opens the PDFs (opening uses a tab opened during the tap, with a tap-to-open link as a fallback); administrators get a **Library** tab at `#review/library` to add several PDFs at a time (three at once, one automatic retry if the connection drops, per-file status, editable titles, duplicate notice) and to remove PDFs (asks first). `vercel.json` now allows `connect-src https://*.backblazeb2.com`. **Check on your side:** `npm run library:check` tries every storage step against your real bucket. Tests: 45 + 19 + 5 + 5 new server tests, 11 + 22 new website tests; every protection was verified by deliberately breaking it (one website guard is a deliberate second lock behind a disabled button). **Not tested by me:** anything against a real Backblaze bucket (the sandbox cannot reach it), so the CORS rule in `docs/COURSE_LIBRARY.md` and the real browser upload are yours to confirm. **Not done / decisions for you:** (1) downloads are not counted; (2) no locked materials; (3) titles cannot be edited after upload; (4) only administrators can add PDFs; (5) a PDF changed directly inside Backblaze is not noticed.

`MERGE` brought the GitHub version and the PC version together. The PC copy was older than GitHub: it lacked migration `0015_greedy_ser_duncan.sql` and the consent-gated AI note code, while a migration list I had sent still named `0015`, so migrations and tests failed. The merged tree is the GitHub code (newest dependency versions and lockfile) plus everything from `F1.U10*` and `F1.U11*`, plus the PC's own question-saving tool: the `questions:save` command is now permanent in both `package.json` files (it had been lost when an earlier zip replaced them), `save-pack.cmd` is kept and kept with Windows line endings (`.gitattributes`), and the one-time installer files and the duplicate copy of the script were removed because they are no longer needed. `apps/api/.env` is never part of the project files.
