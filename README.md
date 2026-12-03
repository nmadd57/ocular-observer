# ocular.observer

Photograph handwritten notes with your phone, have them transcribed by an AI
model running **in your browser**, tidy up the text, and export it as Markdown.

Live at [ocular.observer](https://ocular.observer).

- Photos are processed on your device and never uploaded.
- Crop and rotate, several pages per note.
- Transcriptions are laid out as Markdown: bullets, numbered lists, checkboxes
  and larger headings are recognised from the writing and where it sits, and
  wrapped sentences are rejoined. List detection, headings, line joining, blank
  lines and spell check can each be switched off. With Full page, the Standard reader also runs
  (another 80 MB download) to find which words are on which line, unless Markdown
  formatting is off.
- Markdown editor with preview and a spell checker (US English, with a personal
  word list); notes are saved in your browser.
- Download `.md`, copy, share, or send to [Memos](https://usememos.com) or
  [Outline](https://www.getoutline.com).
- Dark theme by default, with a light one.

## Models

| Engine | Model | Download | Needs |
| --- | --- | --- | --- |
| Standard (default) | [PP-OCRv5 mobile detector](https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det_onnx) and [PP-OCRv6 medium recogniser](https://huggingface.co/PaddlePaddle/PP-OCRv6_medium_rec_onnx) (Apache-2.0) | about 81 MB | any modern browser |
| Full page | [GLM-OCR](https://huggingface.co/onnx-community/GLM-OCR-ONNX) (MIT) | about 650–750 MB | WebGPU and plenty of memory |

Standard runs on [ONNX Runtime Web](https://onnxruntime.ai), Full page on
[Transformers.js](https://github.com/huggingface/transformers.js). Weights come
from Hugging Face on first use, pinned to a specific commit, and are cached by
the browser; the Standard files are also checked against a SHA-256 hash.
The recogniser's character list in `public/models/` is taken from its model
repository (Apache-2.0).

### Where Full page runs

| Setting | Notes |
| --- | --- |
| Automatic | GPU if there is one. If it fails, carries on with the processor and does not try the GPU again until you change the setting |
| Processor only | No GPU needed; reads the whole page at once. About 3 minutes a page on an Intel i5-1334U |
| Graphics (GPU) | Cuts the page into small tiles of a few lines each |

On the GPU the lines found by the Standard detector are packed into 672 × 336
tiles. On Intel Iris Xe (i5-1334U, Linux) the model is correct at that size, but
from 784 × 448 up the image features come back as zeros or the GPU hangs. On the
processor the page is shrunk to 0.6 megapixels to fit in WebAssembly's memory.

Using several processor cores needs cross-origin isolation, which GitHub Pages
cannot enable with headers, so a small service worker (`public/isolate.js`) adds
them. The page reloads once on the first visit.

Handwriting recognition makes mistakes, especially with names and numbers.
Always check the output against the original.

The spelling dictionary is [dictionary-en](https://github.com/wooorm/dictionaries)
(MIT and BSD), served from this site with its licence at `/dict/LICENSE.txt`.

## Exporting to self-hosted apps

Requests go straight from your browser to your instance, which must use HTTPS.
Tokens are forgotten when the tab closes unless you ask to keep them.

### Memos

Create an access token in your account settings and enter it with the instance
address. Memos allows token requests from other sites without extra setup.

### Outline needs a reverse proxy rule

Outline's API does not send CORS headers, so the browser blocks the request
until your reverse proxy adds them. Create an API key in Outline, then allow
this site on `/api/` only.

Caddy:

```
outline.example.com {
	@preflight {
		method OPTIONS
		path /api/*
		header Origin https://ocular.observer
	}
	handle @preflight {
		header Access-Control-Allow-Origin https://ocular.observer
		header Access-Control-Allow-Methods "POST, OPTIONS"
		header Access-Control-Allow-Headers "Authorization, Content-Type, Accept"
		respond 204
	}
	handle {
		@app {
			path /api/*
			header Origin https://ocular.observer
		}
		header @app Access-Control-Allow-Origin https://ocular.observer
		reverse_proxy outline:3000
	}
}
```

nginx:

```nginx
# in the http block
map $http_origin $ocular_origin {
    default "";
    "https://ocular.observer" $http_origin;
}

# in the server block, alongside your existing "location /"
location /api/ {
    add_header Access-Control-Allow-Origin  $ocular_origin always;
    add_header Access-Control-Allow-Methods "POST, OPTIONS" always;
    add_header Access-Control-Allow-Headers "Authorization, Content-Type, Accept" always;
    add_header Vary Origin always;
    if ($request_method = OPTIONS) { return 204; }
    proxy_pass http://outline:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
}
```

Do not add `Access-Control-Allow-Credentials`: this site sends a token and no
cookies.

## Development

Needs Node.js 22.

```sh
npm ci --ignore-scripts
npm run dev
npm test
npm run build
```

## Deployment

Pushing to `main` runs the audit, tests and build, then publishes to GitHub
Pages. DNS for the custom domain:

| Type | Name | Value |
| --- | --- | --- |
| A | `@` | `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153` |
| AAAA | `@` | `2606:50c0:8000::153`, `2606:50c0:8001::153`, `2606:50c0:8002::153`, `2606:50c0:8003::153` |
| CNAME | `www` | `nmadd57.github.io` |

## License

MIT, see [LICENSE](LICENSE). The models and dependencies carry their own
licences.
