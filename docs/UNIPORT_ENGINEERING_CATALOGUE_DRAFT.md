# UniPort Engineering Catalogue Draft

Working transcription from the handbook photos in `C:\Users\tamun\OneDrive\Desktop\my student hand book`.

- The handbook was received by the student in 2025.
- The supplied photos do not show a clear cover/edition page. The General Studies section says its structure is effective from 2023/2024.
- Treat these entries as a handbook-based draft; the student can correct them against current course delivery.
- Keep course offerings separate by programme, level and semester. Similar course names are not merged unless the code and offering context match.

## Faculty of Engineering — Mechatronics option

### Year Two — First Semester

| Course code | Course title in handbook                |  Units |
| ----------- | --------------------------------------- | -----: |
| ENG 213.1   | Computer Programming for Engineers      |      2 |
| PHY 216.1   | Vibration, Waves and Optics             |      3 |
| ENG 201.1   | Engineering Mathematics I               |      3 |
| ENG 202.1   | Engineering Mathematics II              |      2 |
| ENG 203.1   | Engineering Mechanics                   |      3 |
| ENG 204.1   | Basic Engineering Materials             |      2 |
| ENG 210.1   | Basic Electrical Engineering            |      3 |
| MTE 202.1   | Introduction to Mechatronic Engineering |      3 |
| **Total**   |                                         | **21** |

### General Studies — Year Two course listing

This appears in the handbook's separate GES course structure, not in the Mechatronics programme table above.

| Course code | Course title in handbook                              | Units |
| ----------- | ----------------------------------------------------- | ----: |
| GES 211.1   | Entrepreneurship and Innovation (Business Innovation) |     2 |

## Student-provided current course list

The student reports currently studying these 200-level first-semester courses. Preserve this list separately until the academic session/course allocation is reconciled with the handbook:

| Course code | Course title as provided                 |
| ----------- | ---------------------------------------- |
| GET 211     | Engineering and Computer Programming     |
| ENG 210     | Basic Electrical Engineering             |
| ENG 201     | Engineering Mathematics 1                |
| ENG 203     | Engineering Mechanics                    |
| ENG 204     | Engineering Materials                    |
| GES 211     | Entrepreneurship and Business Innovation |
| PHY 204     | Waves and Vibrations                     |

These are now represented in the app as a separate `student_reported` course offering. Their unit values are intentionally unknown, and the offering is not labelled department-verified. The handbook transcription remains separately selectable so the student can choose the list that matches the current allocation.

## Reconciliation notes

- The handbook's Mechatronics programme table lists `ENG 213.1` and `PHY 216.1`; the current student list gives `GET 211` and `PHY 204` with different titles.
- Both sources include Engineering Mathematics I, Engineering Mechanics and Basic Electrical Engineering, but course codes include handbook suffixes such as `.1` and titles may vary.
- The handbook lists `ENG 202.1 Engineering Mathematics II` and `MTE 202.1 Introduction to Mechatronic Engineering`, which do not appear in the student-provided list.
- Do not silently replace either list. Confirm the applicable session and any current department/course-allocation changes during catalogue review.

## Catalogue structure for the product

The current database has no verified academic catalogue. `student_journey` stores university interests as free-text values, so it should not be treated as the university profile or course record. Keep this as a design decision until the source data is reviewed; do not migrate existing student preferences into catalogue IDs automatically.

Represent the academic path as separate linked records:

1. Institution (University of Port Harcourt).
2. Faculty (Engineering).
3. Department (for example, Mechatronics Engineering).
4. Programme/option, where the handbook distinguishes one from the department.
5. Level/year and semester.
6. Course identity (code and title) and a separate course offering that links the course to a programme, level, semester, session/source and unit value.

The offering is the important distinction: the same course can be shared by multiple programmes, and its title, code or units may change between handbook versions. Never identify a course by title alone. A student's current course selection should link to the applicable offering, while retaining the student's ability to correct or add a course if the official catalogue is incomplete.

### Source and review status

Every imported record should retain where it came from (handbook page/photo or department confirmation), the academic session if known, and a review state. Suggested states are `transcribed`, `student-confirmed`, and `department-verified`. The handbook entries in this draft are only transcribed; the student's current list is student-reported. Neither is labelled department-verified.

During setup, a student may choose the institution, faculty, department/programme, level, semester and courses. They may also defer those choices and complete or edit them later. If a catalogue branch has not been reviewed, show its draft status and allow correction rather than implying it is official.

## Remaining transcription scope

The supplied handbook photos cover Engineering programmes beyond Mechatronics, but their tables are not yet transcribed here. Track each department/programme and each year/semester independently; do not mark the catalogue complete until the available tables, page references and unit totals have been checked.

## Remaining handbook transcription

Engineering programme tables for the other departments and remaining levels/semesters still need to be transcribed from the supplied photos into this draft. The photo set does not establish that every current department offering or academic session is covered.
