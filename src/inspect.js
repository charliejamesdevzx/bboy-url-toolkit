import { isIP } from 'node:net';
import { domainToUnicode } from 'node:url';
import { findMalformed, toUrl } from './index.js';

/** @typedef {{ code: string, message: string }} Finding */

const SCRIPT_SCHEMES = ['javascript:', 'vbscript:', 'data:'];
const NETWORK_SCHEMES = ['http:', 'https:', 'ws:', 'wss:', 'ftp:'];

/** Scripts that may legitimately appear in one word. Modelled on Unicode UTS 39. */
const SCRIPTS = Object.entries({
  Latin: /\p{Script=Latin}/u,
  Cyrillic: /\p{Script=Cyrillic}/u,
  Greek: /\p{Script=Greek}/u,
  Armenian: /\p{Script=Armenian}/u,
  Hebrew: /\p{Script=Hebrew}/u,
  Arabic: /\p{Script=Arabic}/u,
  Cherokee: /\p{Script=Cherokee}/u,
  Han: /\p{Script=Han}/u,
  Hiragana: /\p{Script=Hiragana}/u,
  Katakana: /\p{Script=Katakana}/u,
  Bopomofo: /\p{Script=Bopomofo}/u,
  Hangul: /\p{Script=Hangul}/u,
});
const COMPATIBLE = [
  ['Latin', 'Han', 'Hiragana', 'Katakana'],
  ['Latin', 'Han', 'Bopomofo'],
  ['Latin', 'Han', 'Hangul'],
];
/** Labels made only of Cyrillic or Greek letters that look like Latin ones. */
const LOOKALIKE = /^[аеорсухіјѕһԁԛԝӏкмтвнгαοικνρτυχγ\d-]+$/u;
const INVISIBLE = /[\p{Cf}\u115f\u1160\u3164\uffa0]/u;

/** @param {string} label @returns {string[]} */
const scriptsIn = (label) =>
  SCRIPTS.filter(([, pattern]) => pattern.test(label)).map(([name]) => name);

/**
 * The host as it was typed, before normalization. Only meaningful for network schemes.
 * @param {string} text
 */
function typedHost(text) {
  const rest = text
    .replace(/[\t\n\r]/g, '')
    .replace(/^[^:]*:/, '')
    .replace(/^[/\\]+/, '');
  const authority = rest.split(/[/\\?#]/, 1)[0] ?? '';
  const host = authority.slice(authority.lastIndexOf('@') + 1);
  return host.startsWith('[') ? host : host.replace(/:\d*$/, '');
}

/**
 * Looks for signs that a URL may not be what it seems. These are heuristics: a finding is not
 * proof of malice, and an empty list is not proof of safety. The URL is never contacted.
 * @param {string} text
 * @returns {Finding[]}
 */
export function inspect(text) {
  const url = toUrl(text);
  /** @type {Finding[]} */
  const findings = [];
  /** @param {boolean} condition @param {string} code @param {string} message */
  const check = (condition, code, message) => {
    if (condition) findings.push({ code, message });
  };
  const trimmed = text.trim();
  const network = NETWORK_SCHEMES.includes(url.protocol);
  const web = url.protocol === 'http:' || url.protocol === 'https:';

  check(
    SCRIPT_SCHEMES.includes(url.protocol),
    'script-scheme',
    `The ${url.protocol} scheme can run code or carry a whole page instead of linking to a site`,
  );
  check(
    !web && !SCRIPT_SCHEMES.includes(url.protocol),
    'non-http-scheme',
    `The scheme is ${url.protocol} rather than http: or https:`,
  );
  check(
    url.username !== '' || url.password !== '',
    'userinfo',
    `Text before "@" is a username, not the site. The real host is ${url.hostname || '(none)'}`,
  );
  check(
    /[\t\n\r]/.test(trimmed),
    'hidden-whitespace',
    'Contains tabs or line breaks, which browsers silently remove',
  );
  check(
    network && (trimmed.split(/[?#]/, 1)[0] ?? '').includes('\\'),
    'backslash',
    'Contains a backslash, which browsers treat as "/"',
  );

  if (network) inspectHost(url.hostname, typedHost(trimmed), check);

  const tail = url.pathname + url.search + url.hash;
  const malformed = findMalformed(tail);
  let decoded = '';
  if (!malformed) decoded = decodeURIComponent(tail);
  check(
    INVISIBLE.test(text) || INVISIBLE.test(decoded),
    'invisible-characters',
    'Contains invisible or text-direction characters that can disguise the address',
  );
  check(
    /%25[\da-f]{2}/i.test(tail),
    'double-encoding',
    'Contains a percent sequence that is itself encoded, such as %252F',
  );
  check(
    malformed !== undefined,
    'malformed-encoding',
    'Contains a percent sequence that cannot be decoded as UTF-8',
  );
  return findings;
}

/**
 * @param {string} hostname
 * @param {string} typed
 * @param {(condition: boolean, code: string, message: string) => void} check
 */
function inspectHost(hostname, typed, check) {
  if (isIP(hostname.replace(/^\[|\]$/g, '')) !== 0) {
    check(true, 'ip-host', `The host is the IP address ${hostname}, not a domain name`);
    check(
      !hostname.startsWith('[') && typed !== hostname,
      'obfuscated-ip',
      `The IP address is written in an unusual notation that hides ${hostname}`,
    );
    check(
      hostname.startsWith('[::ffff:'),
      'obfuscated-ip',
      'The host is an IPv4 address written in IPv6 form',
    );
    return;
  }
  check(typed.includes('%'), 'encoded-host', 'The host name contains percent-encoded characters');
  const unicode = domainToUnicode(hostname) || hostname;
  check(
    /(?:^|\.)xn--/.test(hostname),
    'punycode-host',
    `The host uses non-ASCII characters: ${hostname} is displayed as ${unicode}`,
  );
  for (const label of unicode.split('.')) {
    const scripts = scriptsIn(label);
    check(
      scripts.length > 1 &&
        !COMPATIBLE.some((group) => scripts.every((name) => group.includes(name))),
      'mixed-script-host',
      `The host label "${label}" mixes alphabets: ${scripts.join(', ')}`,
    );
    check(
      /[^\d-]/.test(label) && LOOKALIKE.test(label),
      'lookalike-host',
      `The host label "${label}" is made only of letters that resemble Latin ones`,
    );
  }
}
