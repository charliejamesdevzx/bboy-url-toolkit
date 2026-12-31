# bboy-url-toolkit

Encode, decode, parse, clean and inspect URLs from the command line or JavaScript. Everything runs locally: the tool never contacts a URL, and there are no runtime dependencies.

## Install

Requires Node.js 22 or later.

```bash
npm install --global github:charliejamesdevzx/bboy-url-toolkit#v1.0.0
```

## Command line

Every command takes its input as an argument or, if there is none, from standard input, which must be UTF-8. Use standard input for a URL that contains a password, because arguments are visible to other processes and saved in shell history.

```console
$ bboy-url-toolkit encode 'café&crème'
caf%C3%A9%26cr%C3%A8me

$ bboy-url-toolkit decode '50%zz'
Error: Malformed percent sequence at position 3: "%" must be followed by two hexadecimal digits

$ bboy-url-toolkit clean 'https://shop.example/item?id=7&utm_source=mail&fbclid=abc'
https://shop.example/item?id=7
Removed: "utm_source", "fbclid"

$ bboy-url-toolkit inspect 'https://bank.example@0x7f.1/login'
userinfo: Text before "@" is a username, not the site. The real host is 127.0.0.1
ip-host: The host is the IP address 127.0.0.1, not a domain name
obfuscated-ip: The IP address is written in an unusual notation that hides 127.0.0.1
```

`encode` and `decode` have three modes:

| `--mode`              | Use it for                                                                              |
| --------------------- | --------------------------------------------------------------------------------------- |
| `component` (default) | One value, such as a path segment. Everything reserved is escaped.                      |
| `url`                 | A whole URL. Punctuation such as `/` and `?` is kept. An existing `%` is escaped again. |
| `form`                | Form data (`application/x-www-form-urlencoded`), where a space is `+`.                  |

`parse` prints JSON. A username or password is always replaced with `***`. Query parameters are a list of `{ "name", "value" }` pairs, so order and repeated names are kept.

`clean` removes parameters starting with `utm_` and a fixed list of click identifiers such as `gclid`, `fbclid` and `msclkid`. Add your own with `--param <name>`. The cleaned URL goes to standard output and the removed names to standard error.

`clean` and `inspect` accept `--json`. Exit codes are `0` for success, `1` for invalid input or when `inspect` finds something, and `2` for a usage error.

## What inspect looks for

| Code                                                                     | Meaning                                                                                            |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `script-scheme`                                                          | `javascript:`, `vbscript:` or `data:`                                                              |
| `non-http-scheme`                                                        | Any other scheme that is not `http:` or `https:`                                                   |
| `userinfo`                                                               | Text before `@`, often used to imitate another site                                                |
| `ip-host`, `obfuscated-ip`                                               | An IP address as the host, or one in decimal, octal, hexadecimal or shortened form                 |
| `punycode-host`                                                          | A host with non-ASCII characters                                                                   |
| `mixed-script-host`, `lookalike-host`                                    | A host label that mixes alphabets, or uses only Cyrillic or Greek letters that resemble Latin ones |
| `encoded-host`, `backslash`, `hidden-whitespace`, `invisible-characters` | Characters that make a URL read differently from how a browser treats it                           |
| `double-encoding`, `malformed-encoding`                                  | Percent sequences that are encoded twice or cannot be decoded                                      |

These are heuristics. Legitimate URLs can trigger them, such as any internationalized domain name, and a harmful URL can trigger none of them. A misspelled ASCII domain such as `examp1e.com` is not detected.

## Library

```js
import { clean, decode, encode, inspect, parse } from 'bboy-url-toolkit';

encode('a b', 'form'); // 'a+b'
decode('a%20b'); // 'a b'
parse('https://example.com/?a=1&a=2').params; // [{ name: 'a', value: '1' }, { name: 'a', value: '2' }]
clean('https://example.com/?utm_id=1', { extra: ['ref'] }); // { url: 'https://example.com/', removed: ['utm_id'] }
inspect('https://example.com/'); // []
```

Invalid input throws a `UrlError`, whose message never repeats the URL.

## Limits and security

- Input is limited to 1 million characters.
- `parse`, `clean` and `inspect` need an absolute URL and use the URL parser built into Node.js, which normalizes its output: the host is lowercased and default ports are dropped.
- Only the username and password are hidden. Secrets in the path, query or fragment, such as `?token=`, are shown.
- `clean` keeps any username and password in the URL, and ignores tracking data in the path or fragment. Removing a parameter can break a signed URL.
- On a terminal, `encode` and `decode` show control characters as `\u001b` rather than sending them. Redirected output is exact.

See [SECURITY.md](SECURITY.md) to report a vulnerability and [CONTRIBUTING.md](CONTRIBUTING.md) to contribute.

## License

[MIT](LICENSE)
