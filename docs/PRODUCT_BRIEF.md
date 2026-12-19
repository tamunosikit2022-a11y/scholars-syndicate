# Scholars Syndicate — Product Brief

This brief captures the decisions and evidence gathered so far. It separates official catalogue facts, student-provided information, product decisions, and ideas that still need validation.

## Product purpose

**Application name:** Scholars Syndicate. Keep this name unchanged in the product and UI.

Scholars Syndicate is intended to guide a learner through their education journey: secondary school, exam preparation, admission, and university study. It should solve concrete study and progression problems, earn user trust, and become sustainable through paid value. It should not become a bundle of unrelated features just because they are technically possible.

The emerging first wedge is a locally relevant, course-aware learning experience for UniPort students. The founder is a 200-level Mechatronics Engineering student with access to UniPort textbooks/handbooks and an existing academic community. This is a promising starting point, but demand and willingness to pay still need to be validated with students and other potential buyers.

## Initial audience and market

- Initial geography: Nigeria.
- Initial institutional focus: University of Port Harcourt (UniPort), beginning with the Faculty of Engineering.
- Initial learner groups: junior and senior secondary students, JAMB/UTME candidates, and university students.
- Other users and potential buyers: parents, teachers and schools. These roles may need different experiences and permissions.
- Longer-term possibility: expand to other Nigerian universities and later to other countries, after the first catalogue and learning journey work well.

The user expects user-facing learning features to be paid where they deliver enough value. Using free or open developer tools does not mean the learning product must be free. Pricing, subscription tiers, payment provider, and which features are paid remain undecided.

## Learner journey

Registration should identify a learner's **current education stage**. Current stage is separate from exam goals: a student can be enrolled at one level while preparing for more than one exam. The student should be able to update their choices later.

### Secondary school and JAMB/UTME

- Junior secondary students should be routed toward relevant goals such as Junior WAEC and school mock examinations.
- Senior secondary students should be able to prepare for WAEC, NECO, school mocks, JAMB/UTME, Post-UTME, or a combination.
- Senior secondary subject guidance should reflect the student's chosen area (science, arts, or commercial), with a way to correct the choice.
- Exact mappings to current Nigerian curricula and examination requirements still need reliable sources and review.

### University

University students should be able to select these from a catalogue during setup or add/edit them later:

1. University
2. Faculty
3. Department
4. Programme/option where applicable
5. Level/year
6. Academic session and semester
7. Courses for that offering

Study content should follow the student's selected programme and course offerings. Students must be able to correct their profile if their department's official data is incomplete or their current course allocation differs.

## UniPort Engineering starting catalogue

UniPort's official [Faculty of Engineering directory](https://www.uniport.edu.ng/faculty/faculty-of-engineering/) lists these six departments and labels each as a four-year programme:

- Chemical Engineering
- Civil and Environmental Engineering
- Electrical/Electronics Engineering
- Mechanical Engineering
- Mechatronics Engineering
- Petroleum and Gas Engineering

This page verifies the faculty/department names. It does **not** provide course tables by department, level, semester, session, prerequisites, or units. The Engineering site linked by UniPort and official handbooks/department materials should be examined for those details before calling course offerings verified.

### Course data currently available

The student reports currently taking these 200-level first-semester courses:

| Code    | Title as supplied by student             |
| ------- | ---------------------------------------- |
| GET 211 | Engineering and Computer Programming     |
| ENG 210 | Basic Electrical Engineering             |
| ENG 201 | Engineering Mathematics 1                |
| ENG 203 | Engineering Mechanics                    |
| ENG 204 | Engineering Materials                    |
| GES 211 | Entrepreneurship and Business Innovation |
| PHY 204 | Waves and Vibrations                     |

The 2025-received handbook photos contain a different Mechatronics Year Two First Semester table:

| Code      | Title in handbook                       | Units |
| --------- | --------------------------------------- | ----: |
| ENG 213.1 | Computer Programming for Engineers      |     2 |
| PHY 216.1 | Vibration, Waves and Optics             |     3 |
| ENG 201.1 | Engineering Mathematics I               |     3 |
| ENG 202.1 | Engineering Mathematics II              |     2 |
| ENG 203.1 | Engineering Mechanics                   |     3 |
| ENG 204.1 | Basic Engineering Materials             |     2 |
| ENG 210.1 | Basic Electrical Engineering            |     3 |
| MTE 202.1 | Introduction to Mechatronic Engineering |     3 |

The handbook's separate General Studies table also lists GES 211.1, Entrepreneurship and Innovation (Business Innovation), 2 units. The handbook does not show a clear cover/edition page in the supplied photos; its General Studies section says that structure is effective from 2023/2024. Keep the student's current list and the handbook transcription as separate source records. Do not silently replace one with the other.

### Catalogue data rules

- Keep institution, faculty, department, programme, course identity, and course offering as distinct concepts.
- A course offering links a course to a programme, level, semester, academic session/source, and units.
- Do not merge course records by title alone; codes, titles, or units can vary between documents and sessions.
- Store provenance and a review state for each record, such as institution-published, handbook-transcribed, student-reported, or department-confirmed.
- The supplied handbook photos cover more Engineering tables, but those tables have not yet been transcribed into the catalogue draft.

## Separate feature: notes for students who missed class

This is its own dashboard/feature, not the general course dashboard. It helps a student who missed a particular class get notes from a student who attended and wrote them.

1. The attending student (Student B) takes a photo/scan of their lecture notes and uploads it.
2. AI processes the uploaded notes and creates a cleaner, refurbished version.
3. The student who missed the class (Student A) can choose whether to copy from the attending student's original/direct notes or from the AI-refurbished notes.

The two choices must remain clearly distinguishable: the peer's original submission and the AI-refurbished version. Earlier, the user also asked for the AI to generate separate, clear explanations; where that explanation belongs in this missed-class flow still needs to be specified. Earlier product decisions also include avoiding repeated word-for-word uploads and awarding points to students who contribute useful notes; the exact duplicate review and reward rules remain open.

This feature is separate from the planned UniPort Engineering dashboard that organizes a student's own course materials by course, class date, and lecture topic. Content rights, uploader consent, moderation, privacy, and the cost/limits of AI processing need decisions before public launch.

## University feature: course-based CBT examinations

Students should also be able to take CBT examinations for their courses using relevant past questions. After an attempt, the student receives a score and the correct solutions. Questions need reliable course attribution, checked answers/solutions, and a traceable source; question licensing and permissions must be reviewed before past questions are published.

## Earlier app capabilities to consider later

The previous Scholars Syndicate application included exam practice (JAMB/WAEC/NECO/Post-UTME), question review, results and analytics, AI tutoring and quiz generation, study notes/planning, admissions guidance, a PDF knowledge vault, classroom features, community/challenges, rewards, parent tools, premium subscriptions, and admin tools. The current rebuild has an inventory in `docs/FEATURES.md`.

These are candidates to reintroduce in a deliberate order, not a commitment to rebuild every old feature. The user has said that useful first-app features can come in later while the university journey is built first.

## Design direction

The user has shared a [Figma Community 20-screen login/register mobile app reference](https://www.figma.com/community/file/1370757927948360864/20-screen-login-register-mobile-app?after-auth-duplicate-file-id=1370757927948360864) and 18 PNG screen references in `C:\Users\tamun\OneDrive\Pictures\screem`. The Figma login/register frames themselves remain inaccessible to the page reader. The PNGs have been visually inspected: portrait mobile screens with a white background, blue accent color, rounded selectable cards, clear step progress, and prominent bottom actions. They cover education setup, university dashboard, course notes, CBT, missed-class notes, and contributing notes. **Use this neat user-provided layout as the visual reference while building the app. Keep the product name Scholars Syndicate unchanged.** The screenshots do not visibly establish the floating-object/digital-model animation reference mentioned earlier; if that is a separate reference, it can be provided for those parts of the experience. Keep screens accessible and usable on budget Android phones, iPhone, iPad, and laptops. The product direction includes High, Standard, and Data Saver quality choices.

### Screen-content reference supplied by the user

The user supplied a text extraction from a screen reference. It contains proposed copy and flow for:

- Login and registration screens.
- Six-step setup: current education stage, university, faculty, department/programme, level/session/semester, and courses, with a skip/later option.
- University dashboard with academic profile, courses, CBT practice, missed-class notes, and note contribution.
- Course notes by lecture date/topic; CBT past-question set, question screen, score, and correct-solution review.
- A separate missed-class notes dashboard, with original student notes versus AI-refurbished notes.
- A four-step contribution flow: class details, image/scan upload, AI-refurbished preview, and contribution status/reward.

Treat course and university examples in the extraction and PNGs (for example Computer Science courses, Faculty of Science, other universities, and the 2025/26 session) as layout/content placeholders. Replace them with the UniPort Engineering catalogue only after the relevant course offerings are sourced and reviewed. The screenshots show broad stage choices (Secondary school, Pre-university, University); secondary-school stage still needs the more precise JSS/SS levels already discussed. The text extraction includes email/password, Facebook, Apple, and phone sign-in choices; these conflict with the current Google-only authentication decision and must not be implemented unless the user changes that decision. The text extraction is the content reference and the PNGs are the visual reference; no UI has been designed from them.

## Business and product questions still open

- Which specific student problem is painful enough that UniPort students will choose this over existing options?
- Which first feature will deliver repeat weekly value and justify payment?
- What is free, paid, subscription-based, institution-funded, or offered as a limited trial?
- How will parents, teachers, and schools participate and pay, and what data can each role see?
- Which authoritative course source and academic session govern the first complete catalogue?
- What are the AI provider, per-user limits, unit economics, and affordable pricing?
- What are the content rights, moderation, duplicate-review, and contributor-reward rules?
- Which hosting and payment services are commercially suitable and affordable in Nigeria?

These questions should be answered through user evidence and cost estimates before committing to a broad paid feature set.

## Current codebase status

The rebuilt repository is a TypeScript monorepo: React/Vite website (`apps/web`), Express/PostgreSQL/Drizzle API (`apps/api`), and shared contracts (`packages/shared`). It already has account/onboarding foundations, student journey preferences, question-bank/review capabilities, and security work; see `PROGRESS.md` for the detailed build history.

A read-only UniPort catalogue is available at `GET /api/catalogue/universities/uniport`. It returns the official Engineering faculty and six departments with source URLs and review status, plus separate Mechatronics Year Two First Semester handbook and student-reported course lists. They are not department-confirmed; the setup UI labels their provenance, keeps unknown credit units unknown, and lets the student choose the applicable list. A persistent private academic profile and UniPort Engineering setup flow let students set university, faculty, department, programme option, level, session, semester, and selected courses. The university dashboard opens per-course CBT and a separate missed-class notes space. Course CBT serves only teacher-approved questions with recorded source rights, scores submissions server-side, returns correct answers and explanations, and saves a compact private history of the student's last 20 attempts per course; no UniPort question packs have been imported. Missed-class uploads can be staged privately in an optional S3-compatible bucket, verified by checksum and exact duplicate detection. With free AI providers configured, uploads are processed into cleaner notes and a separate explanation and wait for teacher review (`docs/AI_NOTES.md`); teacher moderation and points are not yet implemented, so nothing reaches students and no points are earned.

## Immediate build sequence

1. Finish transcribing the remaining Engineering handbook tables, keeping their source and review state visible.
2. Finish the rest of the UniPort Engineering course catalogue with source review.
3. Add CBT attempt history and reporting, and import course question packs only after checking their source and rights.
4. Build the separate missed-class notes workflow with configured file storage and AI processing, original and refurbished notes, moderation, duplicate review, and contributor points.
5. Build the course materials dashboard, then expand the secondary/JAMB journeys and parent, teacher, and school experiences.
6. Validate pricing, payment provider, operating costs, and the paid/free boundary before charging for features or AI work.
