/** The Standard engine: find each line of writing, then read the lines one at a time. */
import * as ort from "onnxruntime-web/webgpu";
import { toMarkdownLines } from "../format/markdown";
import { detectorInput, detectorSize, linesFromMap, type Line } from "./detect";
import { download, type ModelFile } from "./download";
import { assemble, type Read } from "./layout";
import type { Format } from "./protocol";
import { LINE_HEIGHT, decode, recogniserInput, recogniserWidth } from "./recognize";

const HF = "https://huggingface.co/PaddlePaddle";
const DETECTOR: ModelFile = {
  url: `${HF}/PP-OCRv5_mobile_det_onnx/resolve/e6f4fa85f00e168c862bc462aebca69eef9b3d3d/inference.onnx`,
  sha256: "a431985659dc921974177a95adcfbb90fd9e51989a5e04d70d0b75f597b6e61d",
  bytes: 4826518,
};
const RECOGNISER: ModelFile = {
  url: `${HF}/PP-OCRv6_medium_rec_onnx/resolve/50c7eacafc52fa7bcf4194e8cd08e46f8558504b/inference.onnx`,
  sha256: "9c09abf0957f7968c7586464b7397b84ad2387a0497a351af40e9acc71b673ba",
  bytes: 76554979,
};
/** Readings the model is less sure of than this are usually background clutter. */
const MIN_CONFIDENCE = 0.5;

export interface Report {
  download(loaded: number, total: number): void;
  status(message: string): void;
  info(message: string): void;
  partial(text: string): void;
}

let progress: number[] = [0, 0];

function fetchModel(index: 0 | 1, report: Report) {
  const files = [DETECTOR, RECOGNISER];
  return download(files[index]!, (bytes) => {
    progress[index] = bytes;
    report.download(progress[0]! + progress[1]!, files.slice(0, index === 0 ? 1 : 2).reduce((sum, f) => sum + f.bytes, 0));
  });
}

const options: ort.InferenceSession.SessionOptions = { executionProviders: ["wasm"] };
let detectorSession: Promise<ort.InferenceSession> | undefined;

function loadDetector(report: Report) {
  detectorSession ??= fetchModel(0, report)
    .then((data) => ort.InferenceSession.create(data, options))
    .catch((error) => {
      detectorSession = undefined;
      throw error;
    });
  return detectorSession;
}

async function load(report: Report) {
  const [detector, data] = await Promise.all([loadDetector(report), fetchModel(1, report)]);
  const response = await fetch(`${import.meta.env.BASE_URL}models/pp-ocrv6-characters.json`);
  if (!response.ok) throw new Error("Could not load the character list.");
  const characters: string[] = await response.json();
  return { detector, recogniser: await ort.InferenceSession.create(data, options), characters };
}

let models: ReturnType<typeof load> | undefined;

async function run(session: ort.InferenceSession, data: Float32Array, width: number, height: number) {
  const input = new ort.Tensor("float32", data, [1, 3, height, width]);
  const output = await session.run({ [session.inputNames[0]!]: input });
  return output[session.outputNames[0]!]!;
}

export function context(width: number, height: number) {
  const ctx = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingQuality = "high";
  return ctx;
}

/** Cuts one line out of the page, turned level and scaled to the recogniser's height. */
function cut(page: ImageBitmap, line: Line): ImageData {
  const width = recogniserWidth(line.width, line.height);
  const ctx = context(width, LINE_HEIGHT);
  ctx.translate(width / 2, LINE_HEIGHT / 2);
  ctx.scale(width / line.width, LINE_HEIGHT / line.height);
  ctx.rotate(-line.angle);
  ctx.translate(-line.cx, -line.cy);
  ctx.drawImage(page, 0, 0);
  return ctx.getImageData(0, 0, width, LINE_HEIGHT);
}

async function findLines(session: ort.InferenceSession, page: ImageBitmap): Promise<Line[]> {
  const { width, height } = detectorSize(page.width, page.height);
  const ctx = context(width, height);
  ctx.drawImage(page, 0, 0, width, height);
  const map = await run(session, detectorInput(ctx.getImageData(0, 0, width, height).data, width, height), width, height);
  // Both sides are scaled by almost the same factor; use their mean so rectangles stay rectangles.
  const scale = (page.width / width + page.height / height) / 2;
  return linesFromMap(map.data as Float32Array, width, height).map((line) => ({
    angle: line.angle,
    cx: line.cx * (page.width / width),
    cy: line.cy * (page.height / height),
    width: line.width * scale,
    height: line.height * scale,
  }));
}

/** Where the lines of writing are, using only the small detector model. */
export async function locateLines(page: ImageBitmap, report: Report): Promise<Line[]> {
  return findLines(await loadDetector(report), page);
}

/** Every line of writing on the page with the Standard engine's reading of it. */
export async function readEach(page: ImageBitmap, report: Report): Promise<Read[]> {
  report.status("Loading model…");
  models ??= load(report).catch((error) => {
    models = undefined;
    throw error;
  });
  const { detector, recogniser, characters } = await models;

  report.status("Finding lines…");
  const lines = await findLines(detector, page);
  report.info(`Image ${page.width} × ${page.height}; found ${lines.length} lines`);

  const reads: Read[] = [];
  for (const [index, line] of lines.entries()) {
    report.status(`Reading line ${index + 1} of ${lines.length}…`);
    const image = cut(page, line);
    const output = await run(recogniser, recogniserInput(image.data, image.width, image.height), image.width, image.height);
    const [, steps, classes] = output.dims as number[];
    const { text, score } = decode(output.data as Float32Array, steps!, classes!, characters);
    reads.push({ line, text: score >= MIN_CONFIDENCE ? text : "" });
    report.partial(assemble(reads));
  }
  return reads;
}

export async function readLines(page: ImageBitmap, format: Format, report: Report): Promise<string> {
  const reads = await readEach(page, report);
  return format ? toMarkdownLines(reads, format, page.width) : assemble(reads);
}

/** Frees the line reader's memory before a larger model needs it. */
export async function unload() {
  const loaded = await models?.catch(() => undefined);
  models = detectorSession = undefined;
  await Promise.all([loaded?.detector.release(), loaded?.recogniser.release()]);
}
