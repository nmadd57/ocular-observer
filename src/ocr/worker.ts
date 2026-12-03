import {
  AutoModelForImageTextToText,
  AutoProcessor,
  RawImage,
  TextStreamer,
  env,
  pipeline,
  type ImageToTextPipeline,
  type ProgressInfo,
} from "@huggingface/transformers";
import { cleanLine, cleanPage } from "./cleanup";
import { ENGINES } from "./engines";
import type { TranscribeRequest, WorkerMessage } from "./protocol";
import { binarize, estimateSkew, findLines, flatten, removeRules, toGray, type Box } from "./segment";

const oldSafari = /^((?!chrome|android).)*version\/(1\d|2[0-5])\b.*safari/i.test(navigator.userAgent);
const variant = oldSafari && !("gpu" in navigator) ? "" : ".asyncify";
const ortBase = new URL(`${import.meta.env.BASE_URL}ort/`, self.location.origin).href;
env.backends.onnx.wasm!.wasmPaths = {
  mjs: `${ortBase}ort-wasm-simd-threaded${variant}.mjs`,
  wasm: `${ortBase}ort-wasm-simd-threaded${variant}.wasm`,
};
env.useWasmCache = false;
env.allowLocalModels = false;

type Send = (message: WorkerMessage) => void;
const send: Send = (message) => self.postMessage(message);

let current = 0;
const onProgress = (info: ProgressInfo) => {
  if (info.status === "progress_total") send({ id: current, type: "download", loaded: info.loaded, total: info.total });
};

let lineReader: Promise<ImageToTextPipeline> | undefined;
let pageReader: ReturnType<typeof loadPageReader> | undefined;

function loadLineReader() {
  const { model, revision } = ENGINES.lines;
  return pipeline("image-to-text", model, { revision, dtype: "q8", device: "wasm", progress_callback: onProgress });
}

async function loadPageReader() {
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) throw new Error("This browser has no usable WebGPU adapter. Use the Standard engine instead.");
  const dtype = adapter.features.has("shader-f16") ? "q4f16" : "q4";
  const { vendor, architecture, description } = adapter.info ?? {};
  const gpu = [vendor, architecture, description].filter(Boolean).join(" ") || "not disclosed";
  const buffer = Math.round(adapter.limits.maxBufferSize / 2 ** 20);
  send({ id: current, type: "info", message: `GPU: ${gpu}; largest buffer ${buffer} MB; weights ${dtype}` });
  const { model, revision } = ENGINES.page;
  const processor = await AutoProcessor.from_pretrained(model, { revision });
  const network = await AutoModelForImageTextToText.from_pretrained(model, {
    revision,
    dtype,
    device: "webgpu",
    // The repository's config does not list the external weight files of the q4 builds.
    use_external_data_format: true,
    progress_callback: onProgress,
  });
  return { processor, network };
}

function draw(image: ImageBitmap, degrees = 0): OffscreenCanvas {
  const canvas = new OffscreenCanvas(image.width, image.height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, image.width, image.height);
  ctx.translate(image.width / 2, image.height / 2);
  ctx.rotate((degrees * Math.PI) / 180);
  ctx.drawImage(image, -image.width / 2, -image.height / 2);
  return canvas;
}

function pixels(canvas: OffscreenCanvas, box: Box): RawImage {
  const { data } = canvas.getContext("2d")!.getImageData(box.x, box.y, box.w, box.h);
  return new RawImage(data, box.w, box.h, 4).rgb();
}

function grayOf(canvas: OffscreenCanvas): Uint8Array {
  const { width, height } = canvas;
  return toGray(canvas.getContext("2d")!.getImageData(0, 0, width, height).data, width, height);
}

const maskOf = (canvas: OffscreenCanvas) => binarize(grayOf(canvas), canvas.width, canvas.height);

async function readLines(id: number, image: ImageBitmap): Promise<string> {
  send({ id, type: "status", message: "Loading model…" });
  lineReader ??= loadLineReader().catch((error) => {
    lineReader = undefined;
    throw error;
  });
  const reader = await lineReader;

  send({ id, type: "status", message: "Finding lines…" });
  let page = draw(image);
  const skew = estimateSkew(maskOf(page));
  if (Math.abs(skew) >= 0.25) page = draw(image, -skew);
  const gray = grayOf(page);
  const found = findLines(removeRules(binarize(gray, page.width, page.height)));
  const clean = new RawImage(flatten(gray, page.width, page.height), page.width, page.height, 1).rgb();
  const boxes = found.length ? found : [{ x: 0, y: 0, w: page.width, h: page.height }];

  const lines: string[] = [];
  for (const [index, box] of boxes.entries()) {
    send({ id, type: "status", message: `Reading line ${index + 1} of ${boxes.length}…` });
    const line = await clean.clone().crop([box.x, box.y, box.x + box.w - 1, box.y + box.h - 1]);
    const output = await reader(line, { max_new_tokens: 96 });
    const text = cleanLine((output as { generated_text: string }[])[0]?.generated_text ?? "");
    // A gap much taller than the line itself starts a new paragraph.
    const previous = boxes[index - 1];
    if (previous && box.y - (previous.y + previous.h) > box.h * 0.9) lines.push("");
    if (text) lines.push(text);
    send({ id, type: "partial", text: lines.join("\n") });
  }
  return lines.join("\n").trim();
}

async function readPage(id: number, image: ImageBitmap): Promise<string> {
  send({ id, type: "status", message: "Loading model…" });
  pageReader ??= loadPageReader().catch((error) => {
    pageReader = undefined;
    throw error;
  });
  const { processor, network } = await pageReader;

  send({ id, type: "status", message: "Preparing the image…" });
  send({ id, type: "info", message: `Image sent to the model: ${image.width} × ${image.height}` });
  const canvas = draw(image);
  const prompt = processor.apply_chat_template(
    [{ role: "user", content: [{ type: "image" }, { type: "text", text: "Text Recognition:" }] }],
    { add_generation_prompt: true },
  );
  const inputs = await processor(prompt as string, pixels(canvas, { x: 0, y: 0, w: canvas.width, h: canvas.height }));
  // The two slow stages before any text appears happen inside generate().
  const encode = Object.getPrototypeOf(network).encode_image;
  (network as any).encode_image = async (...args: unknown[]) => {
    send({ id, type: "status", message: "Step 1 of 3: looking at the image…" });
    const features = await encode.apply(network, args);
    send({ id, type: "status", message: "Step 2 of 3: working out the first word…" });
    return features;
  };
  send({ id, type: "info", message: `Input length: ${inputs.input_ids.dims.at(-1)} tokens` });
  let partial = "";
  let tokens = 0;
  let firstToken = 0;
  const streamer = new TextStreamer(processor.tokenizer!, {
    skip_prompt: true,
    skip_special_tokens: true,
    token_callback_function: () => {
      firstToken ||= performance.now();
      tokens++;
      const seconds = (performance.now() - firstToken) / 1000;
      const rate = tokens > 1 ? ` (${((tokens - 1) / seconds).toFixed(1)} per second)` : "";
      send({ id, type: "status", message: `Step 3 of 3: writing, ${tokens} tokens${rate}` });
    },
    callback_function: (chunk: string) => {
      partial += chunk;
      send({ id, type: "partial", text: partial });
    },
  });
  const output = (await network.generate({ ...inputs, max_new_tokens: 2048, do_sample: false, streamer })) as any;
  const start = inputs.input_ids.dims.at(-1);
  return cleanPage(processor.batch_decode(output.slice(null, [start, null]), { skip_special_tokens: true })[0] ?? "");
}

self.onmessage = async ({ data }: MessageEvent<TranscribeRequest>) => {
  const { id, engine, image } = data;
  current = id;
  try {
    const text = await (engine === "page" ? readPage(id, image) : readLines(id, image));
    send({ id, type: "done", text });
  } catch (error) {
    send({ id, type: "error", message: error instanceof Error ? error.message : String(error) });
  } finally {
    image.close();
  }
};
