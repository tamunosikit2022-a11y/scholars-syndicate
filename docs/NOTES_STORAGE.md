# Private note-photo storage

Missed-class note photos use an S3-compatible object store. The original is uploaded directly from the browser to a private bucket; the API keeps the object key and metadata in PostgreSQL. It never makes a bucket public or stores an upload URL in the database.

## Configuration

Set all five `NOTE_STORAGE_*` values in `apps/api/.env` or the production secret manager. Leave them all blank to keep uploads disabled. `NOTE_STORAGE_ENDPOINT` is the provider's S3 API base address without the bucket name, path query, or credentials. The account must use an access key limited to this bucket. Use HTTPS in production and keep the secret out of Git.

The bucket must remain private and have browser CORS configured for the Scholars Syndicate website origin with the `POST` method. The bucket provider must support S3 Signature V4 POST policies, exact `content-length-range`, and server-verified SHA-256 POST checksums; the app binds the upload to the expected note, user, content type, size, and checksum. A grant expires after three minutes. Supported inputs are JPEG, PNG and WebP images up to 8 MiB.

The browser-based POST policy restricts each upload to one exact key and a fixed byte range; the checksum is checked by the object store before it accepts the object. See the [AWS S3 POST policy reference](https://docs.aws.amazon.com/AmazonS3/latest/developerguide/sigv4-HTTPPOSTConstructPolicy.html), [POST upload form fields](https://docs.aws.amazon.com/AmazonS3/latest/developerguide/sigv4-HTTPPOSTForms.html), and [POST object checksums](https://docs.aws.amazon.com/AmazonS3/latest/developerguide/RESTObjectPOST.html). S3-compatible providers vary, so verify these capabilities and bucket CORS before enabling the feature.

## Current feature boundary

The student UI has separate missed-class library and contribute modes. A student can pick a selected course, set the class date and topic, and upload a photo; duplicate uploads are identified by exact file checksum within a course. The library only returns notes after they have been processed and approved. Expired or failed upload objects are removed by housekeeping. Account deletion removes stored note photos before deleting the associated database rows; if storage is unavailable, account erasure is deferred until cleanup can succeed.

Accepted uploads are marked `awaiting_ai`. When AI providers are configured (see [AI_NOTES.md](AI_NOTES.md)), the server reads the original photo back from the private bucket, checks it still matches the uploaded checksum, and asks a free vision AI for a cleaner copy and a separate explanation. Successful notes become `awaiting_review`; they stay hidden from students and earn no point until a teacher approves them. The teacher review screen is built and approvals award exactly one contribution point; AI processing itself never awards points. With no AI configured, uploads simply stay `awaiting_ai`.

Retrying an exact file while it is still `upload_pending` creates a fresh signed policy for the same private object. Failed or expired rows are removed together with their object before a new upload row is created, so duplicate detection never prevents a legitimate replacement upload.
