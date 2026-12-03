import type { EngineId, Placement } from "./engines";
import type { TranscribeRequest, WorkerMessage, Format } from "./protocol";

export type Progress = Exclude<WorkerMessage, { type: "done" | "error" }>;

let worker: Worker | undefined;
let nextId = 1;
let abort: (() => void) | undefined;
let loadedAs: string | undefined;

function stop() {
  worker?.terminate();
  worker = undefined;
}

export function transcribe(
  engine: EngineId,
  placement: Placement,
  format: Format,
  image: ImageBitmap,
  onProgress: (p: Progress) => void,
): Promise<string> {
  // The runtime fixes its thread count when it starts, and a new worker also frees the old model.
  const key = engine === "page" ? `page ${placement}` : engine;
  if (loadedAs !== key) stop();
  loadedAs = key;
  worker ??= new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  const active = worker;
  const id = nextId++;
  return new Promise((resolve, reject) => {
    abort = () => {
      stop();
      reject(new DOMException("Cancelled", "AbortError"));
    };
    active.onmessage = ({ data }: MessageEvent<WorkerMessage>) => {
      if (data.id !== id) return;
      if (data.type === "done") resolve(data.text);
      else if (data.type === "error") {
        // A failed GPU session cannot be reused.
        stop();
        reject(new Error(data.message));
      } else onProgress(data);
    };
    active.onerror = (event) => {
      stop();
      reject(new Error(event.message || "The OCR worker crashed, possibly out of memory."));
    };
    const request: TranscribeRequest = { id, engine, placement, format, image };
    active.postMessage(request, [image]);
  });
}

export function cancel() {
  abort?.();
}
