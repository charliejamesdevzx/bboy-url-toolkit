import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  clean,
  decode,
  encode,
  inspect,
  MAX_INPUT_LENGTH,
  parse,
  TRACKING_PARAMS,
  UrlError,
} from '../src/index.js';

const TEXTS = ['', 'a b+c&d=e', 'é 日本 😀', "100% !'()*~", 'a/b?c#d', '\u0000\n\t', '%20', '[]'];

/** @param {string} url */
const codes = (url) => inspect(url).map((finding) => finding.code);

test('encode matches published examples', () => {
  // RFC 3986 section 2.5 examples, and the URL Standard's form serializer rules.
  assert.equal(encode('À'), '%C3%80');
  assert.equal(encode('ア'), '%E3%82%A2');
  assert.equal(encode('a b*c~', 'form'), 'a+b*c%7E');
  assert.equal(encode('https://e.test/a b?q=é#x', 'url'), 'https://e.test/a%20b?q=%C3%A9#x');
  assert.equal(encode('http://[::1]/a b', 'url'), 'http://[::1]/a%20b');
  assert.equal(encode('%5B', 'url'), '%255B');
});

test('decode reverses encode in every mode', () => {
  for (const text of TEXTS) {
    assert.equal(decode(encode(text)), text);
    assert.equal(decode(encode(text, 'form'), 'form'), text);
    assert.equal(decode(encode(text, 'url'), 'url'), text);
    assert.equal(new URLSearchParams(`x=${encode(text, 'form')}`).get('x'), text);
  }
  assert.equal(decode('a+b'), 'a+b');
  assert.equal(decode('a+b%2B', 'form'), 'a b+');
  assert.equal(decode('a%2Fb%20c', 'url'), 'a%2Fb c');
});

test('malformed sequences are rejected exactly when decodeURIComponent rejects them', () => {
  const bad = ['%', 'ab%', '%4', '%zz', 'x%C3', '%C3%28', '%80', '%ED%A0%80', '%C0%AF', '%FF'];
  for (const text of [...bad, '%F4%90%80%80', '%F0%9F%98%80', '%C3%A9', '%00', '%25', '%E2%82']) {
    let ok = true;
    try {
      decodeURIComponent(text);
    } catch {
      ok = false;
    }
    if (ok) assert.equal(decode(text), decodeURIComponent(text));
    else assert.throws(() => decode(text), UrlError, text);
  }
  for (const text of bad) assert.throws(() => decode(text), UrlError, text);
  assert.throws(() => decode('ok%20%4x'), { offset: 5, message: /position 6: "%" must be/ });
  assert.throws(() => decode('%20%FF'), { offset: 3, message: /position 4 is not valid UTF-8/ });
  assert.throws(() => encode('\ud800'), UrlError);
  assert.throws(() => encode('\ud800', 'form'), UrlError);
});

test('parse returns every part and keeps parameter order and repeats', () => {
  assert.deepEqual(parse('https://Example.test:8443/a%20b?x=1&y=a+b&x=2&__proto__=z#frag'), {
    href: 'https://example.test:8443/a%20b?x=1&y=a+b&x=2&__proto__=z#frag',
    scheme: 'https',
    username: '',
    password: '',
    hostname: 'example.test',
    unicodeHostname: 'example.test',
    port: '8443',
    path: '/a%20b',
    params: [
      { name: 'x', value: '1' },
      { name: 'y', value: 'a b' },
      { name: 'x', value: '2' },
      { name: '__proto__', value: 'z' },
    ],
    fragment: 'frag',
  });
  assert.equal(parse('https://bücher.test/').hostname, 'xn--bcher-kva.test');
  assert.equal(parse('https://xn--bcher-kva.test/').unicodeHostname, 'bücher.test');
  assert.equal(parse('http://[::1]:80/').unicodeHostname, '[::1]');
});

test('credentials are always hidden', () => {
  const url = 'https://alice:example-password@e.test/';
  const hidden = JSON.stringify(parse(url));
  assert.doesNotMatch(hidden, /alice|example-password/);
  assert.equal(parse(url).href, 'https://***:***@e.test/');
  assert.equal(parse('https://:example-password@e.test/').password, '***');
  const { username, password } = parse('https://e.test/');
  assert.deepEqual([username, password], ['', '']);
});

test('errors never repeat the input', () => {
  for (const text of ['//alice:example-password@e.test', 'https://alice:example-password@[x', '']) {
    for (const action of [parse, clean, inspect]) {
      assert.throws(
        () => action(text),
        (error) => error instanceof UrlError && !/alice|example-password/.test(error.message),
      );
    }
  }
});

test('clean removes only tracking parameters and leaves the rest byte for byte', () => {
  assert.deepEqual(clean('https://e.test/?b=%7e+x&utm_source=n&a=&b=2&GCLID=1&flag#utm_x=1'), {
    url: 'https://e.test/?b=%7e+x&a=&b=2&flag#utm_x=1',
    removed: ['utm_source', 'GCLID'],
  });
  assert.equal(clean('https://e.test/?%75tm_id=1').url, 'https://e.test/');
  assert.equal(clean('https://e.test/?q=utm_source&utm=1').removed.length, 0);
  assert.equal(clean('https://e.test/?a=1&&b=2').url, 'https://e.test/?a=1&&b=2');
  assert.equal(clean('https://e.test/?ref=1&a=2', { extra: ['REF'] }).url, 'https://e.test/?a=2');
  for (const name of TRACKING_PARAMS) {
    assert.equal(clean(`https://e.test/?${name}=1&k=2`).url, 'https://e.test/?k=2');
  }
});

test('inspect accepts ordinary URLs', () => {
  for (const url of [
    'https://example.test/',
    'http://localhost:8080/a?b=c%20d#e',
    'https://example.test/user@host?mail=a@b.test',
    'https://example.test/%E6%97%A5?q=100%25',
    'https://sub-1.example.test?a=\\',
  ]) {
    assert.deepEqual(inspect(url), [], url);
  }
});

test('inspect flags schemes', () => {
  for (const url of ['javascript:alert(1)', ' JaVa\nScript:alert(1)', 'data:text/html,x']) {
    assert.ok(codes(url).includes('script-scheme'), url);
  }
  for (const url of ['file:///etc/passwd', 'ftp://e.test/', 'mailto:a@b.test', 'custom:x']) {
    assert.deepEqual(codes(url), ['non-http-scheme'], url);
  }
});

test('inspect flags hosts that are not what they seem', () => {
  const [finding] = inspect('https://bank.test@evil.test/');
  assert.equal(finding?.code, 'userinfo');
  assert.match(finding?.message ?? '', /real host is evil\.test/);
  assert.ok(codes('https://bank.test\\@evil.test/').includes('backslash'));
  assert.ok(codes('https://e%78ample.test/').includes('encoded-host'));
  assert.deepEqual(codes('https://ex\tample.test/'), ['hidden-whitespace']);
});

test('inspect flags IP addresses, especially in odd notation', () => {
  assert.deepEqual(codes('http://127.0.0.1:80/'), ['ip-host']);
  assert.deepEqual(codes('http://[::1]/'), ['ip-host']);
  for (const host of [
    '2130706433',
    '0x7f000001',
    '0177.0.0.1',
    '127.1',
    '0x7f.1:8080',
    '%3127.0.0.1',
    '１２７.0.0.1',
    'user@2130706433',
    '[::ffff:127.0.0.1]',
  ]) {
    assert.ok(codes(`http://${host}/`).includes('obfuscated-ip'), host);
  }
});

test('inspect flags punycode, mixed alphabets and lookalikes', () => {
  assert.deepEqual(codes('https://bücher.test/'), ['punycode-host']);
  assert.deepEqual(codes('https://日本語テストabc.test/'), ['punycode-host']);
  // "аpple" with a Cyrillic first letter, then an all-Cyrillic lookalike of "apple".
  assert.deepEqual(codes('https://\u0430pple.test/'), ['punycode-host', 'mixed-script-host']);
  assert.deepEqual(codes('https://xn--pple-43d.test/'), ['punycode-host', 'mixed-script-host']);
  assert.deepEqual(codes('https://\u0430\u0440\u0440\u04cf\u0435.test/'), [
    'punycode-host',
    'lookalike-host',
  ]);
  assert.deepEqual(codes('https://пример.test/'), ['punycode-host']);
});

test('inspect flags suspicious encoding', () => {
  assert.deepEqual(codes('https://e.test/%252e%252e/'), ['double-encoding']);
  assert.deepEqual(codes('https://e.test/?q=%zz'), ['malformed-encoding']);
  assert.deepEqual(codes('https://e.test/%E2%80%AEfdp.exe'), ['invisible-characters']);
  assert.deepEqual(codes('https://e.test/\u200b'), ['invisible-characters']);
});

test('enforces the size limit and stays fast at it', () => {
  const long = 'x'.repeat(MAX_INPUT_LENGTH + 1);
  for (const action of [encode, decode, parse, clean, inspect]) {
    assert.throws(() => action(long), RangeError);
  }
  assert.throws(() => decode(/** @type {any} */ (null)), TypeError);
  assert.throws(() => encode('a', /** @type {any} */ ('toString')), RangeError);
  const start = performance.now();
  decode('%C3%A9'.repeat(MAX_INPUT_LENGTH / 6));
  for (const filler of ['&', '@', '%25', '\\', 'a.', '/']) {
    const url = 'http://e.test/?'.padEnd(MAX_INPUT_LENGTH - 2, filler);
    inspect(url);
    clean(url);
  }
  assert.ok(performance.now() - start < 10_000);
});

test('clean strips only real trackers and keeps literal question marks and raw encoding', () => {
  const base = 'https://example.com/p';
  /** @type {Array<[string, string, string[]]>} */
  const cases = [
    ['?a?b=1&gclid=x', '?a?b=1', ['gclid']],
    ['??gclid=keep&gclid=drop', '??gclid=keep', ['gclid']],
    ['??utm_source=keep&utm_source=drop', '??utm_source=keep', ['utm_source']],
    [
      '?gclid=x&?q=a%20b+c%2f%2F~%7E&utm_medium=x&flag&e=',
      '??q=a%20b+c%2f%2F~%7E&flag&e=',
      ['gclid', 'utm_medium'],
    ],
    ['?a=b?utm_source=c', '?a=b?utm_source=c', []],
  ];
  for (const [input, url, removed] of cases) {
    assert.deepEqual(clean(base + input), { url: base + url, removed }, input);
  }
});
