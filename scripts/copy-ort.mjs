// Serve the ONNX Runtime WebAssembly from our own origin instead of a CDN.
import { copyFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const from = new URL("../node_modules/onnxruntime-web/dist/", import.meta.url);
const to = new URL("../public/ort/", import.meta.url);
mkdirSync(fileURLToPath(to), { recursive: true });
for (const variant of ["", ".asyncify"]) {
  for (const ext of ["mjs", "wasm"]) {
    const name = `ort-wasm-simd-threaded${variant}.${ext}`;
    copyFileSync(new URL(name, from), new URL(name, to));
  }
}
