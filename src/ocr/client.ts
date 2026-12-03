import type { EngineId } from "./engines";
import type { TranscribeRequest, WorkerMessage } from "./protocol";

export type Progress = Exclude<WorkerMessage, { type: "done" | "error" }>;

let worker: Worker | undefined;
let nextId = 1;
let abort: (() => void) | undefined;

function stop() {
  worker?.terminate();
  worker = undefined;
}

export function transcribe(engine: EngineId, image: ImageBitmap, onProgress: (p: Progress) => void): Promise<string> {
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
    const request: TranscribeRequest = { id, engine, image };
    active.postMessage(request, [image]);
  });
}

export function cancel() {
  abort?.();
}
