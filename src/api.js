import { DEFAULT_BASE_URL, SERVER_NAME, SERVER_VERSION } from './meta.js';

const REQUEST_TIMEOUT_MS = 15000;

export class DominionApiError extends Error {
  constructor(message, { status = 0, body = null, code = 'api_error' } = {}) {
    super(message);
    this.name = 'DominionApiError';
    this.status = status;
    this.body = body;
    this.code = code;
  }
}

export function getBaseUrl() {
  const raw = (process.env.DOMINION_BASE_URL || DEFAULT_BASE_URL).trim();
  return (raw || DEFAULT_BASE_URL).replace(/\/+$/, '');
}

/**
 * GET a JSON endpoint on the DOMINION board and return the parsed body.
 * Throws DominionApiError on network failure, non-2xx HTTP status or `{ ok: false }`.
 */
export async function apiGet(path, params = {}) {
  const url = new URL(getBaseUrl() + path);
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    url.searchParams.set(key, String(value));
  }

  let res;
  try {
    res = await fetch(url, {
      method: 'GET',
      headers: {
        accept: 'application/json',
        'user-agent': `${SERVER_NAME}/${SERVER_VERSION} (+https://dominionai.kr)`
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
  } catch (err) {
    const reason = err && err.name === 'TimeoutError' ? `timed out after ${REQUEST_TIMEOUT_MS} ms` : (err && err.message) || String(err);
    throw new DominionApiError(`Could not reach ${url.origin}: ${reason}`, { code: 'network_error' });
  }

  const text = await res.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }

  if (!res.ok || !body || typeof body !== 'object' || body.ok === false) {
    const code = body && typeof body.error === 'string' ? body.error : (res.ok ? 'invalid_response' : 'http_error');
    throw new DominionApiError(
      `dominionai.kr responded with HTTP ${res.status}${body && body.error ? ` (${body.error})` : ''}`,
      { status: res.status, body: body && typeof body === 'object' ? body : null, code }
    );
  }

  return body;
}
