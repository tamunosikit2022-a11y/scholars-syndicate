import { createHash } from 'node:crypto';
import {
  ALGORITHM,
  REQUEST_TERMINATOR,
  SERVICE,
  amzDate,
  awsEncode,
  canonicalPath,
  canonicalQuery,
  hmac,
  sha256,
  signingKey,
  type S3CompatibleStorageConfig,
} from './note-objects';

export interface LibraryUploadTarget {
  objectKey: string;
  contentType: string;
}

export interface LibraryUploadUrl {
  uploadUrl: string;
  /** Headers the browser must send with the PUT, exactly as given (they are part of the signature). */
  headers: Record<string, string>;
  expiresAt: Date;
}

export interface StoredObjectFacts {
  byteSize: number;
  contentType: string | null;
}

export interface StoredObjectDigest {
  byteSize: number;
  /** Standard base64 SHA-256 of the stored bytes. */
  sha256: string;
  /** True when the first bytes are the PDF signature. */
  looksLikePdf: boolean;
}

/** Private object storage for course library PDFs. */
export interface LibraryObjectStorage {
  createUploadUrl(target: LibraryUploadTarget, now: Date): LibraryUploadUrl;
  /** The stored object's size and type, or null when nothing is stored under that key. */
  headObject(objectKey: string): Promise<StoredObjectFacts | null>;
  /** Streams the stored object through SHA-256 without holding it in memory. Throws past maxBytes. */
  digestObject(objectKey: string, maxBytes: number): Promise<StoredObjectDigest>;
  createReadUrl(
    objectKey: string,
    downloadName: string,
    now: Date,
  ): { url: string; expiresAt: Date };
  deleteObject(objectKey: string): Promise<void>;
}

const UPLOAD_URL_SECONDS = 600;
const READ_URL_SECONDS = 300;

/** A file name that is safe to put inside a Content-Disposition header. */
export function safeDownloadName(title: string): string {
  const cleaned = title
    .normalize('NFKD')
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/["\\/:*?<>|;%]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
  return `${cleaned || 'document'}.pdf`;
}

/**
 * Private, path-style S3 storage using presigned URLs only (PUT to upload, GET to read), which is the
 * part of the S3 interface that Backblaze B2 documents as supported. Nothing here is a public link.
 */
export class S3CompatibleLibraryStorage implements LibraryObjectStorage {
  private readonly endpoint: URL;

  constructor(private readonly config: S3CompatibleStorageConfig) {
    this.endpoint = new URL(config.endpoint);
  }

  createUploadUrl(target: LibraryUploadTarget, now: Date): LibraryUploadUrl {
    const url = this.presignedUrl('PUT', target.objectKey, UPLOAD_URL_SECONDS, now, {
      signedHeaders: { 'content-type': target.contentType },
    });
    return {
      uploadUrl: url.toString(),
      headers: { 'Content-Type': target.contentType },
      expiresAt: new Date(now.getTime() + UPLOAD_URL_SECONDS * 1000),
    };
  }

  async headObject(objectKey: string): Promise<StoredObjectFacts | null> {
    const url = this.presignedUrl('HEAD', objectKey, 30);
    const response = await fetch(url, {
      method: 'HEAD',
      signal: AbortSignal.timeout(10_000),
      redirect: 'manual',
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`Object storage check failed (${response.status})`);
    const size = Number(response.headers.get('content-length'));
    if (!Number.isFinite(size)) throw new Error('Object storage did not report a size');
    return {
      byteSize: size,
      contentType: response.headers.get('content-type')?.split(';')[0]?.trim() ?? null,
    };
  }

  async digestObject(objectKey: string, maxBytes: number): Promise<StoredObjectDigest> {
    const url = this.presignedUrl('GET', objectKey, 120);
    const response = await fetch(url, { signal: AbortSignal.timeout(120_000), redirect: 'manual' });
    if (!response.ok) throw new Error(`Object storage read failed (${response.status})`);
    const declared = Number(response.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > maxBytes)
      throw new Error('Stored object too large');
    if (!response.body) throw new Error('Stored object has no body');
    const hash = createHash('sha256');
    const reader = response.body.getReader();
    let total = 0;
    let head = Buffer.alloc(0);
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw new Error('Stored object too large');
        }
        if (head.length < 5) head = Buffer.concat([head, value.subarray(0, 5 - head.length)]);
        hash.update(value);
      }
    } finally {
      reader.releaseLock();
    }
    return {
      byteSize: total,
      sha256: hash.digest('base64'),
      looksLikePdf: head.subarray(0, 5).toString('latin1') === '%PDF-',
    };
  }

  createReadUrl(objectKey: string, downloadName: string, now: Date) {
    const url = this.presignedUrl('GET', objectKey, READ_URL_SECONDS, now, {
      query: {
        'response-content-type': 'application/pdf',
        'response-content-disposition': `inline; filename="${safeDownloadName(downloadName)}"`,
      },
    });
    return { url: url.toString(), expiresAt: new Date(now.getTime() + READ_URL_SECONDS * 1000) };
  }

  async deleteObject(objectKey: string): Promise<void> {
    const url = this.presignedUrl('DELETE', objectKey, 30);
    const response = await fetch(url, {
      method: 'DELETE',
      signal: AbortSignal.timeout(10_000),
      redirect: 'manual',
    });
    // Deleting something that is already gone is fine.
    if (!response.ok && response.status !== 404) {
      throw new Error(`Object storage delete failed (${response.status})`);
    }
  }

  private objectUrl(objectKey: string): URL {
    const url = new URL(this.endpoint);
    const prefix = url.pathname.replace(/\/+$/, '');
    url.pathname = `${prefix}/${awsEncode(this.config.bucket)}/${objectKey
      .split('/')
      .map(awsEncode)
      .join('/')}`;
    url.search = '';
    url.hash = '';
    return url;
  }

  private presignedUrl(
    method: string,
    objectKey: string,
    expiresIn: number,
    now = new Date(),
    extra: { signedHeaders?: Record<string, string>; query?: Record<string, string> } = {},
  ): URL {
    const url = this.objectUrl(objectKey);
    const date = amzDate(now);
    const shortDate = date.slice(0, 8);
    const scope = `${shortDate}/${this.config.region}/${SERVICE}/${REQUEST_TERMINATOR}`;
    const headers: Record<string, string> = { host: url.host, ...extra.signedHeaders };
    const headerNames = Object.keys(headers).sort();
    const signedHeaders = headerNames.join(';');
    const params: Record<string, string> = {
      'X-Amz-Algorithm': ALGORITHM,
      'X-Amz-Credential': `${this.config.accessKeyId}/${scope}`,
      'X-Amz-Date': date,
      'X-Amz-Expires': String(expiresIn),
      'X-Amz-SignedHeaders': signedHeaders,
      ...extra.query,
    };
    const query = canonicalQuery(params);
    const canonicalHeaders = headerNames
      .map((name) => `${name}:${headers[name]!.trim()}\n`)
      .join('');
    const canonicalRequest = [
      method,
      canonicalPath(url.pathname),
      query,
      canonicalHeaders,
      signedHeaders,
      'UNSIGNED-PAYLOAD',
    ].join('\n');
    const stringToSign = [ALGORITHM, date, scope, sha256(canonicalRequest)].join('\n');
    const signature = hmac(
      signingKey(this.config.secretAccessKey, shortDate, this.config.region),
      stringToSign,
    ).toString('hex');
    url.search = `${query}&X-Amz-Signature=${signature}`;
    return url;
  }
}
