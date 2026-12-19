import { AiProviderError, AiRateLimitedError } from './types';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const MIN_RETRY_MS = 5_000;
const MAX_RETRY_MS = 6 * 60 * 60 * 1000;
const DEFAULT_RETRY_MS = 60_000;
const REQUEST_TIMEOUT_MS = 60_000;

function retryAfterMs(response: Response): number {
  const header = response.headers.get('retry-after');
  const seconds = header === null ? NaN : Number(header);
  const ms = Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : DEFAULT_RETRY_MS;
  return Math.min(Math.max(ms, MIN_RETRY_MS), MAX_RETRY_MS);
}

/**
 * POSTs JSON and returns the parsed reply. Every failure becomes a typed error whose message is a short
 * code: provider response bodies are never copied into errors or logs, because they can echo a student's note.
 */
export async function postJson(
  fetchImpl: FetchLike,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  signal?: AbortSignal,
): Promise<unknown> {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch {
    throw new AiProviderError('ai_network_error', true);
  }
  if (response.status === 429) throw new AiRateLimitedError(retryAfterMs(response));
  if (response.status === 401 || response.status === 403) {
    throw new AiProviderError('ai_auth_failed', false);
  }
  if (response.status === 404) throw new AiProviderError('ai_model_not_found', false);
  if (response.status >= 500) throw new AiProviderError('ai_server_error', true);
  if (!response.ok) throw new AiProviderError('ai_request_rejected', false);
  try {
    return (await response.json()) as unknown;
  } catch {
    throw new AiProviderError('ai_unreadable_reply', true);
  }
}
