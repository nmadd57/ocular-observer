export interface Size {
  maxSide: number;
  maxPixels: number;
}

/**
 * Image sizes per engine. The Full page model's memory use grows roughly with
 * the square of the pixel count, so its limit is on area.
 */
export const SIZES = {
  lines: { maxSide: 2000, maxPixels: Infinity },
  // On the GPU the page is cut into tiles, so it can arrive at full size.
  page: { maxSide: 2000, maxPixels: Infinity },
  // WebAssembly can address 4 GB at most, which a larger image overflows.
  pageOnProcessor: { maxSide: 1600, maxPixels: 600_000 },
} satisfies Record<string, Size>;

export function scaleFor(width: number, height: number, { maxSide, maxPixels }: Size): number {
  return Math.min(1, maxSide / Math.max(width, height), Math.sqrt(maxPixels / (width * height)));
}

/** A lost or exhausted graphics device, as opposed to, say, a failed download. */
export function isGpuFailure(message: string): boolean {
  return /device.{0,12}lost|empty result|mapAsync|OrtRun|out of memory|bad_alloc|allocat|worker crashed/i.test(message);
}

export type Choice = "auto" | "gpu" | "cpu";

/**
 * Where to try the Full page model, in order. A GPU that has failed once is not
 * tried again automatically: a hang resets the graphics for the whole desktop.
 */
export function placements(choice: Choice, hasGpu: boolean, gpuFailed: boolean): ("gpu" | "cpu")[] {
  if (choice !== "auto") return [choice];
  return hasGpu && !gpuFailed ? ["gpu", "cpu"] : ["cpu"];
}
