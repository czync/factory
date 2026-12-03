const TOKEN_COOKIE_NAMES = [
  'harness_session',
  '_harness_session',
  'harness_token',
  'harnessToken',
  'token',
  'access_token',
  'accessToken',
  'auth_token',
  'bearer_token',
];

const COOKIE_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const API_TOKEN_RE = /^(?:sat|pat)\.[A-Za-z0-9._-]+$/;
const JWT_RE = /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const MAX_COOKIE_HEADER_LENGTH = 8192;

export interface HarnessCookieCredential {
  cookieHeader: string;
  tokenCookieName: string;
  tokenKind: 'session' | 'api-token';
  apiToken?: string;
  tokenLength: number;
}

interface CookiePair {
  name: string;
  value: string;
}

function invalid(message: string): Error {
  return new Error(message);
}

export function cookieHeaderHasControlChar(value: string): boolean {
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (code <= 31 || code === 127) return true;
  }
  return false;
}

function normalizeCookieInput(raw: string): string {
  const header = raw.trim().replace(/^\uFEFF/, '').replace(/^cookie\s*:\s*/i, '');
  if (!header) throw invalid('Cookie header did not contain a session token');
  if (header.length > MAX_COOKIE_HEADER_LENGTH) throw invalid('Cookie header is too long');
  if (cookieHeaderHasControlChar(header)) throw invalid('Invalid cookie header');
  return header;
}

function parsePairs(header: string): CookiePair[] {
  const pairs: CookiePair[] = [];
  for (const chunk of header.split(';')) {
    const idx = chunk.indexOf('=');
    if (idx <= 0) continue;
    const name = chunk.slice(0, idx).trim();
    const value = chunk.slice(idx + 1).trim();
    if (!COOKIE_NAME_RE.test(name) || !value || cookieHeaderHasControlChar(value)) continue;
    pairs.push({ name, value });
  }
  return pairs;
}

function namesOf(pairs: CookiePair[]): string {
  return pairs.map((pair) => pair.name).join(', ');
}

function findByName(pairs: CookiePair[], cookieName: string): CookiePair | undefined {
  const wanted = cookieName.toLowerCase();
  return pairs.find((pair) => pair.name.toLowerCase() === wanted);
}

function choosePair(pairs: CookiePair[], cookieName?: string): CookiePair {
  if (cookieName) {
    if (!COOKIE_NAME_RE.test(cookieName)) throw invalid('Invalid cookie name');
    const found = findByName(pairs, cookieName);
    if (!found) {
      throw invalid(
        `Cookie "${cookieName}" was not in the header. Cookies present: ${namesOf(pairs)}`,
      );
    }
    return found;
  }
  for (const name of TOKEN_COOKIE_NAMES) {
    const found = findByName(pairs, name);
    if (found) return found;
  }
  const tokenLike = pairs.find((pair) => API_TOKEN_RE.test(pair.value) || JWT_RE.test(pair.value));
  if (tokenLike) return tokenLike;
  if (pairs.length === 1) return pairs[0]!;
  throw invalid(
    `Could not tell which cookie holds the Harness token. Pass --cookie-name. Cookies present: ${namesOf(pairs)}`,
  );
}

function credentialFrom(name: string, value: string, cookieHeader: string): HarnessCookieCredential {
  const apiToken = API_TOKEN_RE.test(value);
  return {
    cookieHeader: apiToken ? '' : cookieHeader,
    tokenCookieName: name,
    tokenKind: apiToken ? 'api-token' : 'session',
    ...(apiToken ? { apiToken: value } : {}),
    tokenLength: value.length,
  };
}

// Isolate the Harness credential from a Cookie header the operator copied once.
// Session cookies are replayed as a Cookie header. Official sat./pat. values are
// returned separately so the REST client can send x-api-key. The raw secret is
// not included in errors.
export function extractHarnessCookieCredential(
  raw: string,
  cookieName?: string,
): HarnessCookieCredential {
  const header = normalizeCookieInput(raw);
  if (!header.includes('=')) {
    const name = cookieName || 'harness_session';
    if (!COOKIE_NAME_RE.test(name)) throw invalid('Invalid cookie name');
    return credentialFrom(name, header, `${name}=${header}`);
  }
  const pairs = parsePairs(header);
  if (pairs.length === 0) throw invalid('Cookie header did not contain a session token');
  const chosen = choosePair(pairs, cookieName);
  const cookieHeader = pairs.map((pair) => `${pair.name}=${pair.value}`).join('; ');
  return credentialFrom(chosen.name, chosen.value, cookieHeader);
}
