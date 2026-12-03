export type EngineId = "lines" | "page";

export interface Engine {
  id: EngineId;
  label: string;
  model: string;
  /** Pinned commit, so the weights cannot change under us. */
  revision: string;
  download: string;
  needsWebGPU: boolean;
  description: string;
}

export const ENGINES: Record<EngineId, Engine> = {
  lines: {
    id: "lines",
    label: "Standard",
    model: "Xenova/trocr-base-handwritten",
    revision: "e301d1c4c4d4ece88f164518eb7aee07062eaca2",
    download: "about 345 MB",
    needsWebGPU: false,
    description: "TrOCR. Any modern browser, English handwriting, reads one line at a time.",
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
