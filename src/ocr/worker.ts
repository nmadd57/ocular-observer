import {
  AutoModelForImageTextToText,
  AutoProcessor,
  RawImage,
  TextStreamer,
  env,
  type PretrainedModelOptions,
  type ProgressInfo,
} from "@huggingface/transformers";
import { cleanPage } from "./cleanup";
import { ENGINES, type EngineId, type Placement } from "./engines";
import type { TranscribeRequest, WorkerMessage } from "./protocol";
import { readLines, type Report } from "./lines";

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
  const onProcessor = { vision_encoder: "q4", embed_tokens: "fp32", decoder_model_merged: "q4" } as const;
  const options: Record<Placement, Pick<PretrainedModelOptions, "dtype" | "device">> = {
    gpu: { dtype, device: "webgpu" as const },
    mixed: {
      dtype: { ...onProcessor, vision_encoder: dtype },
      device: { vision_encoder: "webgpu", embed_tokens: "wasm", decoder_model_merged: "wasm" } as const,
    },
    cpu: { dtype: onProcessor, device: "wasm" },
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

async function readPage(id: number, image: ImageBitmap, placement: Placement): Promise<string> {
  send({ id, type: "status", message: "Loading model…" });
  pageReader ??= loadPageReader(placement).catch((error) => {
    pageReader = undefined;
    throw error;
  });
  const { processor, network } = await pageReader;

  send({ id, type: "status", message: "Preparing the image…" });
  send({ id, type: "info", message: `Image sent to the model: ${image.width} × ${image.height}` });
  const prompt = processor.apply_chat_template(
    [{ role: "user", content: [{ type: "image" }, { type: "text", text: "Text Recognition:" }] }],
    { add_generation_prompt: true },
  );
  const inputs = await processor(prompt as string, pixels(image));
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
  const { id, engine, placement, image } = data;
  current = id;
  useThreads(engine);
  try {
    const text = await (engine === "page" ? readPage(id, image, placement) : readLines(image, reportFor(id)));
    send({ id, type: "done", text });
  } catch (error) {
    send({ id, type: "error", message: error instanceof Error ? error.message : String(error) });
  } finally {
    image.close();
  }
};
