export type EngineId = "lines" | "page";

/** Where the Full page model runs. "mixed" looks at the image on the GPU and writes on the processor. */
export type Placement = "gpu" | "mixed" | "cpu";

export interface Engine {
  id: EngineId;
  label: string;
  /** Hugging Face repository and pinned commit, for engines loaded by Transformers.js. */
  model?: string;
  revision?: string;
  download: string;
  description: string;
}

export const ENGINES: Record<EngineId, Engine> = {
  lines: {
    id: "lines",
    label: "Standard",
    download: "about 81 MB",
    description: "PP-OCR. Any modern browser, including phones. Finds each line and reads it.",
  },
  page: {
    id: "page",
    label: "Full page",
    model: "onnx-community/GLM-OCR-ONNX",
    revision: "aea46198f09e3aa2b63422dd234f1cc66afffe52",
    download: "about 650–750 MB",
    description: "GLM-OCR. Better with layout, lists and mixed languages. Large, and slow without a capable GPU.",
  },
};
