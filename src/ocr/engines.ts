export type EngineId = "lines" | "page";

export interface Engine {
  id: EngineId;
  label: string;
  /** Hugging Face repository and pinned commit, for engines loaded by Transformers.js. */
  model?: string;
  revision?: string;
  download: string;
  needsWebGPU: boolean;
  description: string;
}

export const ENGINES: Record<EngineId, Engine> = {
  lines: {
    id: "lines",
    label: "Standard",
    download: "about 81 MB",
    needsWebGPU: false,
    description: "PP-OCR. Any modern browser, including phones. Finds each line and reads it.",
  },
  page: {
    id: "page",
    label: "Full page",
    model: "onnx-community/GLM-OCR-ONNX",
    revision: "aea46198f09e3aa2b63422dd234f1cc66afffe52",
    download: "about 650–750 MB",
    needsWebGPU: true,
    description: "GLM-OCR. Better with layout, lists and mixed languages. Needs WebGPU and plenty of memory.",
  },
};
