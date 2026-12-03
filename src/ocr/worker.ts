import {
  AutoModelForImageTextToText,
  AutoProcessor,
  RawImage,
  TextStreamer,
  env,
  type PretrainedModelOptions,
  type ProgressInfo,
} from "@huggingface/transformers";
import { align } from "../format/align";
import { toMarkdownLines, type Piece } from "../format/markdown";
import { cleanPage } from "./cleanup";
import { ENGINES, type EngineId, type Placement } from "./engines";
import type { Format, TranscribeRequest, WorkerMessage } from "./protocol";
import type { Read } from "./layout";
import { context, locateLines, readEach, readLines, unload, type Report } from "./lines";
import { TILE, tiles, type Placed } from "./tiles";

const oldSafari = /^((?!chrome|android).)*version\/(1\d|2[0-5])\b.*safari/i.test(navigator.userAgent);
const variant = oldSafari && !("gpu" in navigator) ? "" : ".asyncify";
const ortBase = new URL(`${import.meta.env.BASE_URL}ort/`, self.location.origin).href;
env.backends.onnx.wasm!.wasmPaths = {
  mjs: `${ortBase}ort-wasm-simd-threaded${variant}.mjs`,
  wasm: `${ortBase}ort-wasm-simd-threaded${variant}.wasm`,
};
env.useWasmCache = false;
env.allowLocalModels = false;
let threads = 1;
/**
 * Several cores need cross-origin isolation (see isolate.ts). The large model
 * gains from many; the small ones get slower beyond two on mixed fast and slow cores.
 */
function useThreads(engine: EngineId) {
  const most = engine === "page" ? 8 : 2;
  threads = self.crossOriginIsolated ? Math.max(1, Math.min(most, navigator.hardwareConcurrency - 2)) : 1;
  env.backends.onnx.wasm!.numThreads = threads;
}

type Send = (message: WorkerMessage) => void;
const send: Send = (message) => self.postMessage(message);

let current = 0;
const onProgress = (info: ProgressInfo) => {
  if (info.status === "progress_total") send({ id: current, type: "download", loaded: info.loaded, total: info.total });
};

let pageReader: ReturnType<typeof loadPageReader> | undefined;

async function graphics() {
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) throw new Error("This browser has no usable WebGPU adapter. Run Full page on the processor instead.");
  const dtype = adapter.features.has("shader-f16") ? ("q4f16" as const) : ("q4" as const);
  const { vendor, architecture, description } = adapter.info ?? {};
  const gpu = [vendor, architecture, description].filter(Boolean).join(" ") || "not disclosed";
  const buffer = Math.round(adapter.limits.maxBufferSize / 2 ** 20);
  send({ id: current, type: "info", message: `GPU: ${gpu}; largest buffer ${buffer} MB; GPU weights ${dtype}` });
  return dtype;
}

async function loadPageReader(placement: Placement) {
  send({ id: current, type: "info", message: `Running on: ${placement}; processor threads: ${threads}` });
  const dtype = placement === "cpu" ? ("q4" as const) : await graphics();
  // The processor runtime cannot run the quantised word embeddings, so it gets the full-precision build.
  const options: Record<Placement, Pick<PretrainedModelOptions, "dtype" | "device">> = {
    gpu: { dtype, device: "webgpu" },
    cpu: { dtype: { vision_encoder: "q4", embed_tokens: "fp32", decoder_model_merged: "q4" }, device: "wasm" },
  };
  const model = ENGINES.page.model!;
  const revision = ENGINES.page.revision!;
  const processor = await AutoProcessor.from_pretrained(model, { revision });
  const network = await AutoModelForImageTextToText.from_pretrained(model, {
    revision,
    ...options[placement],
    // The repository's config does not list the external weight files of the q4 builds.
    use_external_data_format: true,
    progress_callback: onProgress,
  });
  return { processor, network };
}

/** The image on white paper, as the plain RGB the model wants. */
function pixels(image: ImageBitmap): RawImage {
  const ctx = new OffscreenCanvas(image.width, image.height).getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, image.width, image.height);
  ctx.drawImage(image, 0, 0);
  const { data } = ctx.getImageData(0, 0, image.width, image.height);
  return new RawImage(data, image.width, image.height, 4).rgb();
}

function reportFor(id: number): Report {
  return {
    download: (loaded, total) => send({ id, type: "download", loaded, total }),
    status: (message) => send({ id, type: "status", message }),
    info: (message) => send({ id, type: "info", message }),
    partial: (text) => send({ id, type: "partial", text }),
  };
}

type PageReader = Awaited<ReturnType<typeof loadPageReader>>;

/** One pass of the model over one image. */
async function recognise({ processor, network }: PageReader, id: number, image: RawImage, step: string, before: string) {
  const prompt = processor.apply_chat_template(
    [{ role: "user", content: [{ type: "image" }, { type: "text", text: "Text Recognition:" }] }],
    { add_generation_prompt: true },
  );
  const inputs = await processor(prompt as string, image);
  // The two slow stages before any text appears happen inside generate().
  const encode = Object.getPrototypeOf(network).encode_image;
  (network as any).encode_image = async (...args: unknown[]) => {
    send({ id, type: "status", message: `${step}looking at the image…` });
    const features = await encode.apply(network, args);
    // A graphics device that has given up can hand back zeros without saying so.
    const values: ArrayLike<number> = (features.dims ? features : Object.values(features)[0] as any).data;
    let largest = 0;
    for (let i = 0; i < values.length && largest === 0; i++) largest = Math.abs(values[i]!);
    if (largest === 0) throw new Error("The GPU returned an empty result: device lost.");
    send({ id, type: "status", message: `${step}working out the first word…` });
    return features;
  };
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
      send({ id, type: "status", message: `${step}writing, ${tokens} tokens${rate}` });
    },
    callback_function: (chunk: string) => {
      partial += chunk;
      send({ id, type: "partial", text: before + partial });
    },
  });
  const output = (await network.generate({ ...inputs, max_new_tokens: 2048, do_sample: false, streamer })) as any;
  const start = inputs.input_ids.dims.at(-1);
  return cleanPage(processor.batch_decode(output.slice(null, [start, null]), { skip_special_tokens: true })[0] ?? "");
}

/** The lines of one tile, each turned level, on white. */
function compose(page: ImageBitmap, placed: Placed[]): RawImage {
  const ctx = context(TILE.width, TILE.height);
  for (const { line, x, y, scale } of placed) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.beginPath();
    ctx.rect(-line.width / 2, -line.height / 2, line.width, line.height);
    ctx.clip();
    ctx.rotate(-line.angle);
    ctx.translate(-line.cx, -line.cy);
    ctx.drawImage(page, 0, 0);
    ctx.restore();
  }
  return new RawImage(ctx.getImageData(0, 0, TILE.width, TILE.height).data, TILE.width, TILE.height, 4).rgb();
}

async function readPage(id: number, image: ImageBitmap, placement: Placement, format: Format): Promise<string> {
  const report = { ...reportFor(id), partial: () => {} };
  // Formatting needs to know what is on each line, which the large model does not say.
  let reads: Read[] | undefined;
  if (format) {
    reads = await readEach(image, report);
    await unload();
  }

  // Find the lines first: the detector is small, and a blank page needs no large model.
  let groups: Placed[][] | undefined;
  if (placement === "gpu") {
    send({ id, type: "status", message: "Finding lines…" });
    groups = tiles(reads?.map((read) => read.line) ?? (await locateLines(image, report)));
    if (!groups.length) return "";
    const count = groups.reduce((sum, group) => sum + group.length, 0);
    send({ id, type: "info", message: `Image ${image.width} × ${image.height}: ${count} lines in ${groups.length} tiles` });
  }

  send({ id, type: "status", message: "Loading model…" });
  pageReader ??= loadPageReader(placement).catch((error) => {
    pageReader = undefined;
    throw error;
  });
  const reader = await pageReader;

  if (!groups) {
    send({ id, type: "info", message: `Image sent to the model: ${image.width} × ${image.height}` });
    const whole = await recognise(reader, id, pixels(image), "", "");
    return format && reads ? toMarkdownLines(align(whole, reads, format.lists), format, image.width) : whole;
  }
  let text = "";
  const pieces: Piece[] = [];
  for (const [index, group] of groups.entries()) {
    const before = text ? `${text}\n` : "";
    const part = await recognise(reader, id, compose(image, group), `Part ${index + 1} of ${groups.length}: `, before);
    text = before + part;
    send({ id, type: "partial", text });
    if (format && reads) {
      const anchors = group.map((placed) => reads.find((read) => read.line === placed.line)!);
      pieces.push(...align(part, anchors, format.lists));
    }
  }
  return format && reads ? toMarkdownLines(pieces, format, image.width) : text.trim();
}

self.onmessage = async ({ data }: MessageEvent<TranscribeRequest>) => {
  const { id, engine, placement, format, image } = data;
  current = id;
  useThreads(engine);
  try {
    const text = await (engine === "page" ? readPage(id, image, placement, format) : readLines(image, format, reportFor(id)));
    send({ id, type: "done", text });
  } catch (error) {
    send({ id, type: "error", message: error instanceof Error ? error.message : String(error) });
  } finally {
    image.close();
  }
};
