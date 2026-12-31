import { domainToUnicode } from 'node:url';

export { inspect } from './inspect.js';

/** Ceiling on input size, in characters. */
export const MAX_INPUT_LENGTH = 1_000_000;
/** Placeholder used wherever a username or password is hidden. */
export const REDACTED = '***';

/**
 * @typedef {'component' | 'url' | 'form'} Mode
 * @typedef {{ name: string, value: string }} Param
 * @typedef {{
 *   href: string, scheme: string, username: string, password: string, hostname: string,
 *   unicodeHostname: string, port: string, path: string, params: Param[], fragment: string,
 * }} ParsedUrl
 */

/** The input is not something this operation can process. */
export class UrlError extends Error {
  /** @param {string} message @param {number} [offset] zero-based position of the problem */
  constructor(message, offset) {
    super(message);
    this.name = 'UrlError';
    this.offset = offset;
  }
}

/** @param {unknown} text @returns {asserts text is string} */
export function assertInput(text) {
  if (typeof text !== 'string') throw new TypeError('Input must be a string');
  if (text.length > MAX_INPUT_LENGTH) {
    throw new RangeError(`Input exceeds ${MAX_INPUT_LENGTH} characters`);
  }
}

/** @param {string} mode @returns {asserts mode is Mode} */
function assertMode(mode) {
  if (!['component', 'url', 'form'].includes(mode)) {
    throw new RangeError('Mode must be component, url or form');
  }
}

/**
 * Parses an absolute URL. The error never repeats the input, which may hold a password.
 * @param {string} text
 */
export function toUrl(text) {
  assertInput(text);
  try {
    return new URL(text);
  } catch {
    throw new UrlError('Not a valid absolute URL (a scheme such as https:// is required)');
  }
}

/**
 * Percent-encodes text. `component` escapes everything reserved, `url` keeps URL punctuation,
 * and `form` follows application/x-www-form-urlencoded, where a space becomes "+".
 * @param {string} text
 * @param {Mode} [mode]
 */
export function encode(text, mode = 'component') {
  assertInput(text);
  assertMode(mode);
  try {
    // encodeURI predates IPv6 and escapes the brackets around an address, so put them back.
    // A bracket that was already escaped is now %255B, so it is not affected.
    if (mode === 'url') return encodeURI(text).replaceAll('%5B', '[').replaceAll('%5D', ']');
    const encoded = encodeURIComponent(text);
    return mode === 'form' ? new URLSearchParams([['', text]]).toString().slice(1) : encoded;
  } catch {
    throw new UrlError('Text contains an unpaired surrogate and cannot be encoded as UTF-8');
  }
}

/** @param {number} byte @returns {number} length of the UTF-8 sequence this byte starts */
function sequenceLength(byte) {
  if (byte < 0x80) return 1;
  if (byte < 0xe0) return 2;
  return byte < 0xf0 ? 3 : 4;
}

/**
 * Finds the first percent sequence that cannot be decoded.
 * @param {string} text
 * @returns {{ offset: number, message: string } | undefined}
 */
export function findMalformed(text) {
  let pos = text.indexOf('%');
  while (pos !== -1) {
    const hex = text.slice(pos + 1, pos + 3);
    if (!/^[\da-f]{2}$/i.test(hex)) {
      return {
        offset: pos,
        message: `Malformed percent sequence at position ${pos + 1}: "%" must be followed by two hexadecimal digits`,
      };
    }
    const end = pos + 3 * sequenceLength(Number.parseInt(hex, 16));
    try {
      decodeURIComponent(text.slice(pos, end));
    } catch {
      return {
        offset: pos,
        message: `Percent sequence at position ${pos + 1} is not valid UTF-8`,
      };
    }
    pos = text.indexOf('%', end);
  }
  return undefined;
}

/**
 * Reverses `encode`. In `url` mode, escapes for reserved characters such as %2F stay as they are.
 * @param {string} text
 * @param {Mode} [mode]
 */
export function decode(text, mode = 'component') {
  assertInput(text);
  assertMode(mode);
  const problem = findMalformed(text);
  if (problem) throw new UrlError(problem.message, problem.offset);
  if (mode === 'url') return decodeURI(text);
  return decodeURIComponent(mode === 'form' ? text.replaceAll('+', ' ') : text);
}

/**
 * Splits a URL into its parts using the WHATWG rules that browsers follow. Query parameters are
 * a list, so order and repeated names are kept. A username and password are always replaced.
 * @param {string} text
 * @returns {ParsedUrl}
 */
export function parse(text) {
  const url = toUrl(text);
  const username = url.username ? REDACTED : '';
  const password = url.password ? REDACTED : '';
  url.username = username;
  url.password = password;
  return {
    href: url.href,
    scheme: url.protocol.slice(0, -1),
    username,
    password,
    hostname: url.hostname,
    unicodeHostname: domainToUnicode(url.hostname) || url.hostname,
    port: url.port,
    path: url.pathname,
    params: Array.from(url.searchParams, ([name, value]) => ({ name, value })),
    fragment: url.hash.slice(1),
  };
}

/** Parameter names removed by `clean`, besides everything starting with "utm_". */
export const TRACKING_PARAMS = Object.freeze([
  '_ga',
  '_gl',
  '_hsenc',
  '_hsmi',
  '_openstat',
  'dclid',
  'epik',
  'fbclid',
  'gbraid',
  'gclid',
  'gclsrc',
  'igsh',
  'igshid',
  'li_fat_id',
  'mc_cid',
  'mc_eid',
  'mkt_tok',
  'msclkid',
  'oly_anon_id',
  'oly_enc_id',
  'srsltid',
  'ttclid',
  'twclid',
  'vero_id',
  'wbraid',
  'yclid',
]);

/**
 * Removes known tracking parameters. The remaining parameters keep their order and encoding.
 * @param {string} text
 * @param {{ extra?: string[] }} [options] more parameter names to remove
 * @returns {{ url: string, removed: string[] }}
 */
export function clean(text, { extra = [] } = {}) {
  const url = toUrl(text);
  const blocked = new Set([...TRACKING_PARAMS, ...extra.map((name) => name.toLowerCase())]);
  /** @type {string[]} */
  const removed = [];
  const kept = url.search
    .slice(1)
    .split('&')
    .filter((part) => {
      // Supply the query delimiter so a literal leading question mark survives parsing.
      const name = new URLSearchParams(`?${part}`).keys().next().value ?? '';
      const lower = name.toLowerCase();
      if (!lower.startsWith('utm_') && !blocked.has(lower)) return true;
      removed.push(name);
      return false;
    });
  if (removed.length > 0) {
    const query = kept.join('&');
    // The search setter also consumes one leading question mark.
    url.search = query ? `?${query}` : '';
  }
  return { url: url.href, removed };
}
