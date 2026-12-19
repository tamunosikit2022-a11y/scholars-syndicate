import 'dotenv/config';
import { loadConfig } from '../src/config';
import { S3CompatibleLibraryStorage } from '../src/storage/library-objects';

/**
 * Tries every storage step the course library uses, against YOUR real bucket, and says what worked.
 * It uploads a tiny test PDF, reads it back, opens a student link, and deletes it again.
 * Run it with: npm run library:check
 */
const config = loadConfig();
if (
  !config.LIBRARY_STORAGE_ENDPOINT ||
  !config.LIBRARY_STORAGE_BUCKET ||
  !config.LIBRARY_STORAGE_REGION ||
  !config.LIBRARY_STORAGE_ACCESS_KEY_ID ||
  !config.LIBRARY_STORAGE_SECRET_ACCESS_KEY
) {
  console.error(
    '❌ The LIBRARY_STORAGE_* values are not all set in apps/api/.env (see docs/COURSE_LIBRARY.md).',
  );
  process.exit(1);
}

const storage = new S3CompatibleLibraryStorage({
  endpoint: config.LIBRARY_STORAGE_ENDPOINT,
  bucket: config.LIBRARY_STORAGE_BUCKET,
  region: config.LIBRARY_STORAGE_REGION,
  accessKeyId: config.LIBRARY_STORAGE_ACCESS_KEY_ID,
  secretAccessKey: config.LIBRARY_STORAGE_SECRET_ACCESS_KEY,
});

const key = `course-library/connection-check-${Date.now()}.pdf`;
const bytes = Buffer.from('%PDF-1.4\n% Scholars Syndicate storage check\n%%EOF\n');
let failed = false;

async function step(name: string, run: () => Promise<string | void>) {
  try {
    const detail = await run();
    console.log(`✅ ${name}${detail ? ` — ${detail}` : ''}`);
    return true;
  } catch (error) {
    failed = true;
    console.log(`❌ ${name} — ${error instanceof Error ? error.message : String(error)}`);
    return false;
  }
}

async function explain(response: Response): Promise<string> {
  const text = (await response.text()).replace(/\s+/g, ' ').slice(0, 300);
  return `HTTP ${response.status}${text ? ` ${text}` : ''}`;
}

console.log(
  `Checking bucket "${config.LIBRARY_STORAGE_BUCKET}" at ${config.LIBRARY_STORAGE_ENDPOINT}\n`,
);

const uploaded = await step('Upload a test PDF with a signed link', async () => {
  const link = storage.createUploadUrl(
    { objectKey: key, contentType: 'application/pdf' },
    new Date(),
  );
  const response = await fetch(link.uploadUrl, {
    method: 'PUT',
    headers: link.headers,
    body: bytes,
  });
  if (!response.ok) throw new Error(await explain(response));
});

if (uploaded) {
  await step('Refuse an upload that changes the signed content type', async () => {
    const link = storage.createUploadUrl(
      { objectKey: `${key}.tampered`, contentType: 'application/pdf' },
      new Date(),
    );
    const response = await fetch(link.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'text/html' },
      body: bytes,
    });
    if (response.ok) {
      await storage.deleteObject(`${key}.tampered`).catch(() => undefined);
      throw new Error('storage accepted a different content type than the one that was signed');
    }
    return `refused with HTTP ${response.status}`;
  });
  await step('Read the size and type back', async () => {
    const facts = await storage.headObject(key);
    if (!facts) throw new Error('the file is not there');
    if (facts.byteSize !== bytes.length)
      throw new Error(`size is ${facts.byteSize}, expected ${bytes.length}`);
    if (facts.contentType !== 'application/pdf') throw new Error(`type is ${facts.contentType}`);
    return `${facts.byteSize} bytes, ${facts.contentType}`;
  });
  await step('Read the file back and check its fingerprint', async () => {
    const digest = await storage.digestObject(key, 1_000_000);
    if (!digest.looksLikePdf) throw new Error('the stored bytes do not start with %PDF-');
    if (digest.byteSize !== bytes.length) throw new Error('size differs');
  });
  await step('Open a student download link', async () => {
    const link = storage.createReadUrl(key, 'Storage check', new Date());
    const response = await fetch(link.url, { redirect: 'manual' });
    if (!response.ok) throw new Error(await explain(response));
    const type = response.headers.get('content-type') ?? '';
    const disposition = response.headers.get('content-disposition') ?? '(none)';
    const body = Buffer.from(await response.arrayBuffer());
    if (!body.equals(bytes)) throw new Error('the downloaded bytes are different');
    return `type ${type}, disposition ${disposition}`;
  });
  await step('Refuse a link with a changed signature', async () => {
    const link = storage.createReadUrl(key, 'Storage check', new Date());
    const response = await fetch(
      link.url.replace(/X-Amz-Signature=[0-9a-f]+/, `X-Amz-Signature=${'0'.repeat(64)}`),
      {
        redirect: 'manual',
      },
    );
    if (response.ok) throw new Error('storage served the file with a broken signature');
    return `refused with HTTP ${response.status}`;
  });
  await step('Check that the file is private (no signature, no access)', async () => {
    const link = storage.createReadUrl(key, 'Storage check', new Date());
    const response = await fetch(link.url.split('?')[0]!, { redirect: 'manual' });
    if (response.ok)
      throw new Error('the file can be opened without a signed link: make the bucket Private');
    return `refused with HTTP ${response.status}`;
  });
  await step('Delete the test file', async () => {
    await storage.deleteObject(key);
    if (await storage.headObject(key)) throw new Error('the file is still there after deleting');
  });
}

console.log(
  failed
    ? '\nSomething above failed. Copy the ❌ lines (they contain no secrets) and send them to me.'
    : '\nEverything worked. One thing this check cannot test: the browser upload needs the CORS rule from docs/COURSE_LIBRARY.md.',
);
process.exit(failed ? 1 : 0);
