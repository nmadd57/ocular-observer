import { defineConfig, type Plugin } from "vite";

// Only added to production builds: the dev server needs inline styles and a websocket.
const CSP = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  "style-src 'self'",
  "img-src 'self' blob: data:",
  "font-src 'self'",
  "manifest-src 'self'",
  // Self-hosted export targets can be on any HTTPS host; models come from Hugging Face.
  "connect-src 'self' blob: data: https: http://localhost:* http://127.0.0.1:*",
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
].join("; ");

const csp = (): Plugin => ({
  name: "csp",
  apply: "build",
  transformIndexHtml: () => [
    { tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: CSP }, injectTo: "head-prepend" },
  ],
});

// The runtime is served from /ort/ (see scripts/copy-ort.mjs), so drop the bundler's second copy.
const dropBundledOrt = (): Plugin => ({
  name: "drop-bundled-ort",
  generateBundle(_, bundle) {
    for (const name of Object.keys(bundle)) if (/ort-wasm.*\.wasm$/.test(name)) delete bundle[name];
  },
});

export default defineConfig({
  plugins: [csp()],
  worker: { format: "es", plugins: () => [dropBundledOrt()] },
  build: { target: "es2023", chunkSizeWarningLimit: 1500 },
});
