import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { S3CompatibleNoteStorage } from '../src/storage/note-objects';

let server: Server;
let storage: S3CompatibleNoteStorage;
const requests: { method?: string; url?: string }[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    requests.push({ method: req.method, url: req.url });
    if (req.url?.includes('/missing')) {
      res.writeHead(404).end();
    } else if (req.url?.includes('/lying')) {
      res.writeHead(200, { 'content-length': '999999999' });
      res.destroy();
    } else if (req.url?.includes('/big')) {
      res.writeHead(200).end(Buffer.alloc(5000, 1));
    } else {
      res.writeHead(200).end(Buffer.from('hello-photo'));
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  storage = new S3CompatibleNoteStorage({
    endpoint: `http://127.0.0.1:${port}`,
    bucket: 'notes-bucket',
    region: 'auto',
    accessKeyId: 'AKIDEXAMPLE',
    secretAccessKey: 'secret',
  });
});
afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

describe('S3CompatibleNoteStorage.readObject', () => {
  it('downloads the object through a signed, short-lived GET', async () => {
    const bytes = await storage.readObject('class-notes/u/n/original', 1000);
    expect(bytes.toString()).toBe('hello-photo');
    const last = requests.at(-1)!;
    expect(last.method).toBe('GET');
    expect(last.url).toContain('/notes-bucket/class-notes/u/n/original');
    expect(last.url).toContain('X-Amz-Signature=');
    expect(last.url).toContain('X-Amz-Expires=60');
  });

  it('fails when the object is missing', async () => {
    await expect(storage.readObject('missing', 1000)).rejects.toThrow(/read failed \(404\)/);
  });

  it('refuses an object larger than the limit, even if the size is not announced', async () => {
    await expect(storage.readObject('big', 1000)).rejects.toThrow(/too large/);
  });

  it('refuses an object whose announced size is over the limit before downloading it', async () => {
    await expect(storage.readObject('lying', 1000)).rejects.toThrow();
  });
});
