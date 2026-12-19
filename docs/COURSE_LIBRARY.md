# Course library (PDFs)

Administrators add PDFs (textbooks, handouts, past questions) to a course. Students see the PDFs of the courses they
selected in their university profile and open them through a private link that stops working after 5 minutes.

The files live in a **private** Backblaze B2 bucket. The app database only stores the title, course, size and a
fingerprint (SHA-256) of each file. A public link to a file never exists.

## How it works

1. **Admin picks PDFs.** The browser works out each file's SHA-256 and asks the API for an upload link
   (`POST /api/admin/library/uploads`).
2. **The browser sends the file straight to B2** with that signed link (an HTTP PUT). The PDF never passes through
   Render, so Render's small free memory is never a limit.
3. **The API checks the stored file** (`POST /api/admin/library/:id/complete`): size, type, the `%PDF-` signature and
   the SHA-256 must all match what was announced. A file that does not match is deleted. Only then is it visible.
4. **A student taps Open.** The API confirms the student selected the course, then hands back a link valid for 5
   minutes (`GET /api/student/library/:id/link`). A PDF of a course the student did not select looks exactly like one
   that does not exist.

Limits: 50 MB per PDF (`MAX_LIBRARY_PDF_BYTES`), three uploads at the same time, ten unfinished uploads per admin.
The same PDF cannot be added twice to the same course. Courses that are the same subject in two departments
(for example ENG 210 and ENG 210.1) share one library.

Adding and removing a PDF is written to the staff-actions log (`material.add`, `material.remove`).

## One-time setup (Backblaze)

Backblaze changes its screens now and then; if a name below differs a little, follow what you see.

1. In **B2 Cloud Storage**, create a bucket. Files in the bucket: **Private**. Object Lock: **Disable**.
2. **Application Keys**, add a new key: allow access to **that one bucket only**, **Read and Write**. Copy the
   keyID and the applicationKey **at once** (the key is shown only one time). Never paste the applicationKey into a
   chat, a file in the repository or an email.
3. On the **Buckets** page, note the bucket's **Endpoint** (like `s3.us-west-004.backblazeb2.com`). The region is the
   middle part (`us-west-004`).
4. **CORS rule** (needed because the browser sends the PDF directly): open the bucket's settings, CORS Rules, and add
   a custom rule like this, with your own website address (no trailing slash):

   ```json
   [
     {
       "corsRuleName": "library-upload",
       "allowedOrigins": ["https://YOUR-SITE.vercel.app"],
       "allowedOperations": ["s3_put", "s3_get", "s3_head"],
       "allowedHeaders": ["content-type"],
       "exposeHeaders": ["etag"],
       "maxAgeSeconds": 3600
     }
   ]
   ```

   For testing on your own PC also allow `http://localhost:5173`. If Backblaze's current CORS page asks for different
   field names, use its own documentation for the same four things: your website as the allowed origin, the PUT
   operation, the `content-type` header, and a max age.

## Switch it on

Put the five values in `apps/api/.env` on your PC, or in the Render service's Environment settings:

| Name                                | Value                                            |
| ----------------------------------- | ------------------------------------------------ |
| `LIBRARY_STORAGE_ENDPOINT`          | `https://s3.us-west-004.backblazeb2.com` (yours) |
| `LIBRARY_STORAGE_BUCKET`            | the bucket name                                  |
| `LIBRARY_STORAGE_REGION`            | `us-west-004` (yours)                            |
| `LIBRARY_STORAGE_ACCESS_KEY_ID`     | the keyID                                        |
| `LIBRARY_STORAGE_SECRET_ACCESS_KEY` | the applicationKey                               |

Set all five or none; the server refuses to start with only some of them. These are separate from `NOTE_STORAGE_*`,
so switching the library on does not switch on student note photo uploads.

Then run `npm run db:migrate` (migration `0017_course_materials`).

## Check it against the real bucket

```
npm run library:check
```

It uploads a tiny test PDF with a signed link, checks that a changed content type and a broken signature are refused,
reads the file back, opens a student link, confirms the file is not public, and deletes the test file. Each line
starts with ✅ or ❌. The ❌ lines contain no secrets and are safe to copy to whoever is helping you.

This check cannot test the browser upload, which also needs the CORS rule above. After it passes, add one PDF
from the website (`#review/library`, administrators only) and open it as a student.

## Website security header

`apps/web/vercel.json` now lets the page talk to `https://*.backblazeb2.com` (it is how the browser sends the PDF).
If you want it tighter, replace the wildcard with your exact endpoint host, for example `https://s3.us-west-004.backblazeb2.com`.

## Not built yet

- Counting or listing downloads. (Opening a PDF is not logged.)
- Locked materials. Every student who selected the course can open every PDF of it.
- Editing a title or category after upload: remove the PDF and add it again.
- Teachers adding PDFs: only administrators can for now.
- Checking for a broken link when a file is changed directly in Backblaze.
