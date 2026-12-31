#!/usr/bin/env node
import { isUtf8 } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { clean, decode, encode, inspect, parse, UrlError } from '../src/index.js';

const HELP = `Usage: bboy-url-toolkit <command> [input] [options]

Reads standard input when no input is given. Never contacts the URL.

  encode     Percent-encode text
  decode     Decode percent-encoded text
  parse      Show the parts of a URL as JSON
  clean      Remove known tracking parameters
  inspect    Look for signs of a deceptive URL

  -m, --mode <component|url|form>   For encode and decode (default component)
  -p, --param <name>                For clean: also remove this parameter (repeatable)
  --json                            For clean and inspect: write JSON
  -h, --help                        Show this help

Exit codes: 0 success, 1 invalid input or inspect findings, 2 usage error`;

const COMMANDS = ['encode', 'decode', 'parse', 'clean', 'inspect'];

/** @param {string} message @param {number} code */
function stop(message, code) {
  console.error(message);
  process.exitCode = code;
}

/** @param {string} text */
const escapeUnits = (text) =>
  text
    .split('')
    .map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`)
    .join('');

/**
 * JSON in which invisible and control characters are always escaped.
 * @param {unknown} value
 * @param {number} [indent]
 */
const json = (value, indent) =>
  JSON.stringify(value, null, indent).replace(/[\u007f-\u009f\p{Cf}]/gu, escapeUnits);

/**
 * Decoded text can hold terminal escape sequences, so make them visible on a terminal.
 * Redirected output is exact.
 * @param {string} text
 */
const forOutput = (text) =>
  process.stdout.isTTY
    ? text.replace(/[\p{Cc}\p{Cf}]/gu, (c) => (c === '\n' || c === '\t' ? c : escapeUnits(c)))
    : text;

function readInput() {
  const bytes = readFileSync(0);
  // Decoding would replace invalid bytes, so the result would describe some other text.
  if (!isUtf8(bytes)) throw new UrlError('Standard input is not valid UTF-8');
  return bytes.toString('utf8').replace(/\r?\n$/, '');
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      mode: { type: 'string', short: 'm', default: 'component' },
      param: { type: 'string', short: 'p', multiple: true, default: [] },
      json: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) return console.log(HELP);
  const [command, argument, ...extra] = positionals;
  if (!command || !COMMANDS.includes(command) || extra.length > 0) return stop(HELP, 2);
  const input = argument ?? readInput();

  if (command === 'encode' || command === 'decode') {
    const mode = /** @type {import('../src/index.js').Mode} */ (values.mode);
    return console.log(forOutput(command === 'encode' ? encode(input, mode) : decode(input, mode)));
  }
  if (command === 'parse') {
    return console.log(json(parse(input), 2));
  }
  if (command === 'clean') {
    const result = clean(input, { extra: values.param });
    if (values.json) return console.log(json(result, 2));
    console.log(result.url);
    if (result.removed.length > 0)
      console.error(`Removed: ${result.removed.map((name) => json(name)).join(', ')}`);
    return;
  }
  const findings = inspect(input);
  if (findings.length > 0) process.exitCode = 1;
  if (values.json) return console.log(json(findings, 2));
  if (findings.length === 0) {
    return console.log('No warning signs found. This does not prove the URL is safe.');
  }
  for (const { code, message } of findings) console.log(`${code}: ${message}`);
}

try {
  main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  stop(`Error: ${message}`, error instanceof UrlError ? 1 : 2);
}
