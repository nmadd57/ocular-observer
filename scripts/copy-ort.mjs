// Serve the ONNX Runtime WebAssembly and the spelling dictionary from our own origin.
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

const words = new URL("../node_modules/dictionary-en/", import.meta.url);
const dict = new URL("../public/dict/", import.meta.url);
mkdirSync(fileURLToPath(dict), { recursive: true });
for (const [source, name] of [["index.aff", "en.aff"], ["index.dic", "en.dic"], ["license", "LICENSE.txt"]]) {
  copyFileSync(new URL(source, words), new URL(name, dict));
}
