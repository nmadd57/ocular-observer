# Security

Please report vulnerabilities privately through
[GitHub security advisories](https://github.com/nmadd57/ocular-observer/security/advisories/new).

## Design

- Static site with no server and no analytics. Photos stay on the device.
- A Content Security Policy limits scripts to this origin. The ONNX Runtime is
  served from this origin, not a CDN.
- Model weights are pinned to a commit on Hugging Face, and the Standard engine's
  files are verified by SHA-256 before use.
- Markdown preview is sanitised, and remote images are blocked.
- API tokens are sent only over HTTPS (or to localhost), without cookies or
  redirects.

## Known limits

- Tokens you choose to remember are stored unencrypted in browser storage. Use a
  token you can revoke.
- Notes are stored unencrypted in browser storage.
- `connect-src` allows any HTTPS host, because export targets are user-defined.
- GitHub Pages cannot set response headers, so framing is refused by script
  rather than by `frame-ancestors`. A service worker adds the cross-origin
  isolation headers to same-origin responses only; it stores nothing.

## Automation

Dependabot, secret scanning with push protection, CodeQL, and `npm audit` on
every push and weekly.
