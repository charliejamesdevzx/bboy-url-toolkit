import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../bin/cli.js', import.meta.url));

/** @param {string[]} args @param {string | Buffer} [input] */
const run = (args, input = '') =>
  spawnSync(process.execPath, [CLI, ...args], { input, encoding: 'utf8', timeout: 10_000 });

test('encodes and decodes arguments and standard input', () => {
  assert.equal(run(['encode', 'a b&c']).stdout, 'a%20b%26c\n');
  assert.equal(run(['encode', '--mode', 'form'], 'a b\n').stdout, 'a+b\n');
  assert.equal(run(['decode', '-m', 'form', 'a+b%0A']).stdout, 'a b\n\n');
  assert.equal(run(['encode', '--', '--x y']).stdout, '--x%20y\n');
  assert.equal(run(['encode', '']).stdout, '\n');
});

test('parse hides credentials and escapes invisible characters', () => {
  const url = 'https://alice:example-password@e.test/?q=%E2%80%AE%1B';
  const result = run(['parse'], url);
  assert.equal(JSON.parse(result.stdout).params[0].value, '\u202e\u001b');
  assert.match(result.stdout, /\\u202e\\u001b/);
  assert.doesNotMatch(result.stdout, /alice|example-password/);
});

test('clean writes only the URL to standard output', () => {
  const result = run(['clean', '-p', 'ref', 'https://e.test/?ref=a&utm_id=1&k=v']);
  assert.equal(result.stdout, 'https://e.test/?k=v\n');
  assert.equal(result.stderr, 'Removed: "ref", "utm_id"\n');
  assert.deepEqual(JSON.parse(run(['clean', '--json', 'https://e.test/']).stdout).removed, []);
});

test('uses distinct exit codes', () => {
  assert.equal(run(['--help']).status, 0);
  assert.equal(run(['inspect', 'https://e.test/']).status, 0);
  const found = run(['inspect', '--json', 'javascript:alert(1)']);
  assert.equal(found.status, 1);
  assert.equal(JSON.parse(found.stdout)[0].code, 'script-scheme');
  const malformed = run(['decode', '%zz']);
  assert.equal(malformed.status, 1);
  assert.match(malformed.stderr, /position 1/);
  assert.equal(run(['parse', 'nope']).status, 1);
  assert.equal(run([]).status, 2);
  assert.equal(run(['fetch', 'https://e.test/']).status, 2);
  assert.equal(run(['encode', 'a', 'b']).status, 2);
  assert.equal(run(['encode', '--mode', 'x', 'a']).status, 2);
  assert.equal(run(['encode', '--wat']).status, 2);
});

test('refuses standard input that is not UTF-8 instead of altering it', () => {
  for (const command of ['encode', 'decode', 'parse', 'clean', 'inspect']) {
    const result = run([command], Buffer.from('https://e.test/caf\xe9', 'latin1'));
    assert.equal(result.status, 1, command);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /not valid UTF-8/);
  }
  // A replacement character that is really in the input is ordinary text.
  assert.equal(run(['encode'], '\uFFFDé').stdout, '%EF%BF%BD%C3%A9\n');
});
