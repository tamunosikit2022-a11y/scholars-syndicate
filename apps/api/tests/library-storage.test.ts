import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { S3CompatibleLibraryStorage, safeDownloadName } from '../src/storage/library-objects';

/**
 * These two URLs were produced by Amazon's own reference library (botocore, SigV4) for exactly the same
 * inputs and the same frozen clock. If our hand-written signing ever drifts from the standard, storage
 * would refuse every upload and download, so this test compares them parameter by parameter.
 */
const REFERENCE = {
  put: 'https://s3.us-west-004.backblazeb2.com/scholars-syndicate-materials/course-library/abc%20def/file.pdf?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIDEXAMPLE%2F20261219%2Fus-west-004%2Fs3%2Faws4_request&X-Amz-Date=20261219T100000Z&X-Amz-Expires=600&X-Amz-SignedHeaders=content-type%3Bhost&X-Amz-Signature=0637a54f184401874d1dc188966c5757c689c91672620f614f4c00154459741b',
  get: 'https://s3.us-west-004.backblazeb2.com/scholars-syndicate-materials/course-library/abc%20def/file.pdf?response-content-type=application%2Fpdf&response-content-disposition=inline%3B%20filename%3D%22My%20Book.pdf%22&X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIDEXAMPLE%2F20261219%2Fus-west-004%2Fs3%2Faws4_request&X-Amz-Date=20261219T100000Z&X-Amz-Expires=300&X-Amz-SignedHeaders=host&X-Amz-Signature=f0f1260a20f05a60c32bd01062b20cece9f1cced3059cb18b54ec9412af541f7',
};

function parts(url: string) {
  const parsed = new URL(url);
  return {
    origin: parsed.origin,
    path: parsed.pathname,
    query: Object.fromEntries(parsed.searchParams),
  };
}

describe('signed links match the standard', () => {
  const storage = new S3CompatibleLibraryStorage({
    endpoint: 'https://s3.us-west-004.backblazeb2.com',
    bucket: 'scholars-syndicate-materials',
    region: 'us-west-004',
    accessKeyId: 'AKIDEXAMPLE',
    secretAccessKey: 'secretexample',
  });
  const now = new Date('2026-12-19T10:00:00Z');

  it('builds an upload link identical to the reference one, and tells the browser which header to send', () => {
    const link = storage.createUploadUrl(
      { objectKey: 'course-library/abc def/file.pdf', contentType: 'application/pdf' },
      now,
    );
    expect(parts(link.uploadUrl)).toEqual(parts(REFERENCE.put));
    expect(link.headers).toEqual({ 'Content-Type': 'application/pdf' });
    expect(link.expiresAt.toISOString()).toBe('2026-12-19T10:10:00.000Z');
  });

  it('builds a read link identical to the reference one, asking for the PDF to open in the browser', () => {
    const link = storage.createReadUrl('course-library/abc def/file.pdf', 'My Book', now);
    expect(parts(link.url)).toEqual(parts(REFERENCE.get));
    expect(link.expiresAt.toISOString()).toBe('2026-12-19T10:05:00.000Z');
  });

  it('signs the content type, so a link for a PDF cannot be used to upload anything else', () => {
    const pdf = storage.createUploadUrl({ objectKey: 'k', contentType: 'application/pdf' }, now);
    const html = storage.createUploadUrl({ objectKey: 'k', contentType: 'text/html' }, now);
    expect(parts(pdf.uploadUrl).query['X-Amz-Signature']).not.toBe(
      parts(html.uploadUrl).query['X-Amz-Signature'],
    );
    expect(parts(pdf.uploadUrl).query['X-Amz-SignedHeaders']).toBe('content-type;host');
  });
});

describe('download names', () => {
  it.each([
    ['Engineering Mathematics', 'Engineering Mathematics.pdf'],
    ['Thermo: "Notes"/2026', 'Thermo Notes2026.pdf'],
    ['résumé;évaluation', 'resumeevaluation.pdf'],
    ['   ', 'document.pdf'],
    ['日本語', 'document.pdf'],
    ['line one\r\nSet-Cookie: x=1', 'line oneSet-Cookie x=1.pdf'],
    ['a'.repeat(300), `${'a'.repeat(100)}.pdf`],
    ["evil\"; filename*=UTF-8''x", `evil filename=UTF-8''x.pdf`],
  ])('turns %j into %j', (title, expected) => {
    expect(safeDownloadName(title)).toBe(expected);
  });
});

describe('talking to the storage server', () => {
  let server: Server;
  let storage: S3CompatibleLibraryStorage;
  const requests: { method?: string; url?: string }[] = [];
  const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(5000, 7)]);

  beforeAll(async () => {
    server = createServer((req, res) => {
      requests.push({ method: req.method, url: req.url });
      const url = req.url ?? '';
      if (req.method === 'DELETE') {
        if (url.includes('/gone')) res.writeHead(404).end();
        else if (url.includes('/broken')) res.writeHead(500).end();
        else res.writeHead(204).end();
      } else if (url.includes('/missing')) {
        res.writeHead(404).end();
      } else if (url.includes('/error')) {
        res.writeHead(500).end();
      } else if (url.includes('/redirect')) {
        res.writeHead(302, { location: 'http://127.0.0.1:1/elsewhere' }).end();
      } else if (url.includes('/lying')) {
        res.writeHead(200, { 'content-length': '999999999' });
        res.destroy();
      } else if (url.includes('/html')) {
        res
          .writeHead(200, { 'content-type': 'text/html' })
          .end(Buffer.from('<html>hello world</html>'));
      } else {
        res.writeHead(200, {
          'content-type': 'application/pdf; charset=binary',
          'content-length': String(pdf.length),
        });
        res.end(req.method === 'HEAD' ? undefined : pdf);
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    storage = new S3CompatibleLibraryStorage({
      endpoint: `http://127.0.0.1:${port}`,
      bucket: 'lib-bucket',
      region: 'auto',
      accessKeyId: 'AKIDEXAMPLE',
      secretAccessKey: 'secret',
    });
  });
  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('reads an object’s size and type with a short-lived signed HEAD', async () => {
    const facts = await storage.headObject('course-library/x.pdf');
    expect(facts).toEqual({ byteSize: 5009, contentType: 'application/pdf' });
    const last = requests.at(-1)!;
    expect(last.method).toBe('HEAD');
    expect(last.url).toContain('/lib-bucket/course-library/x.pdf');
    expect(last.url).toContain('X-Amz-Expires=30');
  });

  it('reports a missing object as null, and any other failure as an error', async () => {
    expect(await storage.headObject('missing')).toBeNull();
    await expect(storage.headObject('error')).rejects.toThrow(/check failed \(500\)/);
  });

  it('does not follow redirects away from the storage host', async () => {
    await expect(storage.headObject('redirect')).rejects.toThrow();
    await expect(storage.digestObject('redirect', 100_000)).rejects.toThrow();
  });

  it('computes the SHA-256, size and PDF signature of the stored bytes', async () => {
    const digest = await storage.digestObject('course-library/x.pdf', 100_000);
    expect(digest).toEqual({
      byteSize: pdf.length,
      sha256: createHash('sha256').update(pdf).digest('base64'),
      looksLikePdf: true,
    });
  });

  it('notices bytes that are not a PDF', async () => {
    const digest = await storage.digestObject('html', 100_000);
    expect(digest.looksLikePdf).toBe(false);
    expect(digest.byteSize).toBe(24);
  });

  it('refuses an object larger than the limit, announced or not', async () => {
    await expect(storage.digestObject('course-library/x.pdf', 1000)).rejects.toThrow(/too large/);
    await expect(storage.digestObject('lying', 1000)).rejects.toThrow();
  });

  it('fails when the object is missing', async () => {
    await expect(storage.digestObject('missing', 1000)).rejects.toThrow(/read failed \(404\)/);
  });

  it('deletes with a signed DELETE, treats "already gone" as success, and reports real failures', async () => {
    await expect(storage.deleteObject('course-library/x.pdf')).resolves.toBeUndefined();
    expect(requests.at(-1)!.method).toBe('DELETE');
    await expect(storage.deleteObject('gone')).resolves.toBeUndefined();
    await expect(storage.deleteObject('broken')).rejects.toThrow(/delete failed \(500\)/);
  });
});
