export interface Size {
  maxSide: number;
  maxPixels: number;
}

/**
 * Image sizes to try, largest first. The Full page model's memory use grows
 * roughly with the square of the pixel count, so its limit is on area.
 */
export const SIZES = {
  // Line detection leaves slivers of ruled paper behind on larger images.
  lines: [{ maxSide: 1600, maxPixels: Infinity }],
  page: [
    { maxSide: 1600, maxPixels: 1_000_000 },
    { maxSide: 1200, maxPixels: 550_000 },
  ],
} satisfies Record<string, Size[]>;

export function scaleFor(width: number, height: number, { maxSide, maxPixels }: Size): number {
  return Math.min(1, maxSide / Math.max(width, height), Math.sqrt(maxPixels / (width * height)));
}

/** A lost or exhausted graphics device, as opposed to, say, a failed download. */
export function isGpuFailure(message: string): boolean {
  return /device.{0,12}lost|mapAsync|OrtRun|out of memory|bad_alloc|allocat|worker crashed/i.test(message);
}
