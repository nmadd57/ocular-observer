import type { FormatOptions } from "../format/markdown";
import type { EngineId, Placement } from "./engines";

export type Format = FormatOptions | false;

export interface TranscribeRequest {
  id: number;
  engine: EngineId;
  placement: Placement;
  /** How to lay the text out as Markdown, or false to leave it as read. */
  format: Format;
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
