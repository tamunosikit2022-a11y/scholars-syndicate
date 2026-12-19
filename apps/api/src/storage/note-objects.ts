import { createHash, createHmac } from 'node:crypto';

export interface NoteUploadRequest {
  noteId: string;
  ownerId: string;
  objectKey: string;
  contentType: string;
  byteSize: number;
  sha256: string;
}

export interface NoteUploadPolicy {
  uploadUrl: string;
  fields: Record<string, string>;
  expiresAt: Date;
}

export interface NoteObjectStorage {
  createUploadPolicy(input: NoteUploadRequest, now: Date): NoteUploadPolicy;
  verifyUploadedObject(input: NoteUploadRequest): Promise<boolean>;
  createReadUrl(objectKey: string, now: Date): string;
  /** Reads a whole object into memory; throws if it is missing or larger than maxBytes. */
  readObject(objectKey: string, maxBytes: number): Promise<Buffer>;
  deleteObject(objectKey: string): Promise<void>;
}

export interface S3CompatibleStorageConfig {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export const ALGORITHM = 'AWS4-HMAC-SHA256';
export const SERVICE = 's3';
export const REQUEST_TERMINATOR = 'aws4_request';
const UPLOAD_POLICY_SECONDS = 180;
const DOWNLOAD_URL_SECONDS = 300;

export function hmac(key: string | Buffer, value: string): Buffer {
  return createHmac('sha256', key).update(value, 'utf8').digest();
}

export function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function signingKey(secret: string, date: string, region: string): Buffer {
  const dateKey = hmac(`AWS4${secret}`, date);
  const regionKey = hmac(dateKey, region);
  const serviceKey = hmac(regionKey, SERVICE);
  return hmac(serviceKey, REQUEST_TERMINATOR);
}

export function amzDate(date: Date): string {
  return date.toISOString().replace(/[:-]|\.\d{3}/g, '');
}

export function awsEncode(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

export function canonicalPath(pathname: string): string {
  return pathname
    .split('/')
    .map((part) => awsEncode(decodeURIComponent(part)))
    .join('/');
}

export function canonicalQuery(params: Record<string, string>): string {
  return (
    Object.entries(params)
      .map(([key, value]) => [awsEncode(key), awsEncode(value)] as const)
      // SigV4 sorts by plain byte order (so "X-Amz-…" comes before "response-…"), not by alphabet.
      .sort(([keyA, valueA], [keyB, valueB]) =>
        keyA === keyB ? (valueA < valueB ? -1 : valueA > valueB ? 1 : 0) : keyA < keyB ? -1 : 1,
      )
      .map(([key, value]) => `${key}=${value}`)
      .join('&')
  );
}

/** Private, path-style S3 POST uploads with signed size, MIME and SHA-256 constraints. */
export class S3CompatibleNoteStorage implements NoteObjectStorage {
  private readonly endpoint: URL;

  constructor(private readonly config: S3CompatibleStorageConfig) {
    this.endpoint = new URL(config.endpoint);
  }

  createUploadPolicy(input: NoteUploadRequest, now: Date): NoteUploadPolicy {
    const date = amzDate(now);
    const shortDate = date.slice(0, 8);
    const scope = `${shortDate}/${this.config.region}/${SERVICE}/${REQUEST_TERMINATOR}`;
    const credential = `${this.config.accessKeyId}/${scope}`;
    const expiresAt = new Date(now.getTime() + UPLOAD_POLICY_SECONDS * 1000);
    const objectUrl = this.objectUrl(input.objectKey);
    const fields: Record<string, string> = {
      key: input.objectKey,
      'Content-Type': input.contentType,
      success_action_status: '201',
      'x-amz-algorithm': ALGORITHM,
      'x-amz-credential': credential,
      'x-amz-date': date,
      'x-amz-checksum-algorithm': 'SHA256',
      'x-amz-checksum-sha256': input.sha256,
      'x-amz-meta-note-id': input.noteId,
      'x-amz-meta-owner-id': input.ownerId,
    };
    const policy = Buffer.from(
      JSON.stringify({
        expiration: expiresAt.toISOString(),
        conditions: [
          { bucket: this.config.bucket },
          { key: input.objectKey },
          { 'Content-Type': input.contentType },
          { success_action_status: '201' },
          { 'x-amz-algorithm': ALGORITHM },
          { 'x-amz-credential': credential },
          { 'x-amz-date': date },
          { 'x-amz-checksum-algorithm': 'SHA256' },
          { 'x-amz-checksum-sha256': input.sha256 },
          { 'x-amz-meta-note-id': input.noteId },
          { 'x-amz-meta-owner-id': input.ownerId },
          ['content-length-range', input.byteSize, input.byteSize],
        ],
      }),
      'utf8',
    ).toString('base64');
    fields.policy = policy;
    fields['x-amz-signature'] = hmac(
      signingKey(this.config.secretAccessKey, shortDate, this.config.region),
      policy,
    ).toString('hex');
    return { uploadUrl: objectUrl.toString(), fields, expiresAt };
  }

  async verifyUploadedObject(input: NoteUploadRequest): Promise<boolean> {
    const url = this.presignedUrl('HEAD', input.objectKey, 30);
    const response = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return false;
    return (
      Number(response.headers.get('content-length')) === input.byteSize &&
      response.headers.get('content-type')?.split(';')[0]?.trim() === input.contentType &&
      response.headers.get('x-amz-checksum-sha256') === input.sha256 &&
      response.headers.get('x-amz-meta-note-id') === input.noteId &&
      response.headers.get('x-amz-meta-owner-id') === input.ownerId
    );
  }

  createReadUrl(objectKey: string, now: Date): string {
    return this.presignedUrl('GET', objectKey, DOWNLOAD_URL_SECONDS, now).toString();
  }

  async readObject(objectKey: string, maxBytes: number): Promise<Buffer> {
    const url = this.presignedUrl('GET', objectKey, 60);
    const response = await fetch(url, {
      signal: AbortSignal.timeout(30_000),
      redirect: 'manual',
    });
    if (!response.ok) throw new Error(`Object storage read failed (${response.status})`);
    const declared = Number(response.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > maxBytes)
      throw new Error('Stored object too large');
    if (!response.body) throw new Error('Stored object has no body');
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel();
          throw new Error('Stored object too large');
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(chunks, totalBytes);
  }

  async deleteObject(objectKey: string): Promise<void> {
    const url = this.presignedUrl('DELETE', objectKey, 30);
    const response = await fetch(url, { method: 'DELETE', signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`Object storage delete failed (${response.status})`);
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
  ): URL {
    const url = this.objectUrl(objectKey);
    const date = amzDate(now);
    const shortDate = date.slice(0, 8);
    const scope = `${shortDate}/${this.config.region}/${SERVICE}/${REQUEST_TERMINATOR}`;
    const params = {
      'X-Amz-Algorithm': ALGORITHM,
      'X-Amz-Credential': `${this.config.accessKeyId}/${scope}`,
      'X-Amz-Date': date,
      'X-Amz-Expires': String(expiresIn),
      'X-Amz-SignedHeaders': 'host',
    };
    const query = canonicalQuery(params);
    const canonicalRequest = [
      method,
      canonicalPath(url.pathname),
      query,
      `host:${url.host}\n`,
      'host',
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
