import type { EngineId, Placement } from "./engines";

export interface TranscribeRequest {
  id: number;
  engine: EngineId;
  placement: Placement;
  /** Lay the text out as Markdown. */
  format: boolean;
  image: ImageBitmap;
}

export type WorkerMessage =
  | { id: number; type: "download"; loaded: number; total: number }
  | { id: number; type: "status"; message: string }
  /** Technical notes for the details log. */
  | { id: number; type: "info"; message: string }
  | { id: number; type: "partial"; text: string }
  | { id: number; type: "done"; text: string }
  | { id: number; type: "error"; message: string };
