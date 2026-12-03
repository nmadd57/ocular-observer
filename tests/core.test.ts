import { afterEach, describe, expect, it, vi } from "vitest";
import { baseUrl } from "../src/export/http";
import { fileName, toMarkdown } from "../src/export/markdown";
import { sendToMemos } from "../src/export/memos";
import { sendToOutline } from "../src/export/outline";
import { cleanPage } from "../src/ocr/cleanup";
import { detectorSize, linesFromMap } from "../src/ocr/detect";
import { assemble } from "../src/ocr/layout";
import { decode, recogniserWidth } from "../src/ocr/recognize";
import { TILE, tiles } from "../src/ocr/tiles";
import { SIZES, isGpuFailure, placements, scaleFor } from "../src/ocr/limits";
import { duration, joinWrappedLines, toggleLinePrefix, wrapSelection } from "../src/ui/format";

/** A detector map with solid bars where text would be. */
function map(bars: { x: number; y: number; w: number; h: number; slope?: number; p?: number }[]) {
  const width = 480;
  const height = 320;
  const data = new Float32Array(width * height);
  for (const { x, y, w, h, slope = 0, p = 0.9 } of bars) {
    for (let dx = 0; dx < w; dx++) {
      const top = Math.round(y + dx * Math.tan((slope * Math.PI) / 180));
      for (let dy = 0; dy < h; dy++) data[(top + dy) * width + x + dx] = p;
    }
  }
  return linesFromMap(data, width, height);
}

describe("line detection", () => {
  it("finds lines in reading order and grows their boxes", () => {
    const lines = map([{ x: 40, y: 200, w: 200, h: 12 }, { x: 40, y: 60, w: 300, h: 12 }]);
    expect(lines.map((l) => Math.round(l.cy))).toEqual([66, 206]);
    expect(lines[0]!.height).toBeGreaterThan(24);
  });
  it("measures slope", () => {
    const [line] = map([{ x: 40, y: 60, w: 300, h: 14, slope: 5 }]);
    expect((line!.angle * 180) / Math.PI).toBeCloseTo(5, 0);
  });
  it("joins words on one line but not separate columns", () => {
    expect(map([{ x: 40, y: 60, w: 80, h: 14 }, { x: 135, y: 60, w: 80, h: 14 }])).toHaveLength(1);
    expect(map([{ x: 40, y: 60, w: 80, h: 14 }, { x: 300, y: 60, w: 80, h: 14 }])).toHaveLength(2);
  });
  it("ignores faint and tiny marks", () => {
    expect(map([{ x: 40, y: 60, w: 200, h: 12, p: 0.4 }, { x: 10, y: 10, w: 3, h: 3 }])).toEqual([]);
  });
  it("sizes the detector input in multiples of 32", () => {
    expect(detectorSize(1500, 2000)).toEqual({ width: 736, height: 960 });
  });
});

describe("GPU tiles", () => {
  const line = (cy: number, width = 900, height = 80) => ({ cx: 100 + width / 2, cy, width, height, angle: 0 });
  it("keeps every line, in order, inside tiles of the fixed size", () => {
    const lines = Array.from({ length: 17 }, (_, i) => line(100 + i * 90, i % 3 ? 900 : 400));
    const out = tiles(lines);
    expect(out.flat().map((p) => p.line)).toEqual(lines);
    expect(out.length).toBeGreaterThan(2);
    for (const { line: l, x, y, scale } of out.flat()) {
      expect(x - (l.width * scale) / 2).toBeGreaterThanOrEqual(0);
      expect(x + (l.width * scale) / 2).toBeLessThanOrEqual(TILE.width);
      expect(y + (l.height * scale) / 2).toBeLessThanOrEqual(TILE.height);
      expect(l.height * scale).toBeGreaterThan(30);
    }
  });
  it("shrinks a line that is too large on its own, and handles none", () => {
    const only = tiles([line(500, 3000, 900)])[0]![0]!;
    expect(900 * only.scale).toBeLessThanOrEqual(TILE.height);
    expect(tiles([])).toEqual([]);
  });
});

describe("line recognition", () => {
  it("collapses repeats, drops blanks and adds spaces", () => {
    const characters = ["a", "b"];
    const steps = [1, 1, 0, 1, 3, 2];
    const probabilities = new Float32Array(steps.length * 4);
    steps.forEach((c, i) => (probabilities[i * 4 + c] = 0.8));
    const { text, score } = decode(probabilities, steps.length, 4, characters);
    expect(text).toBe("aa b");
    expect(score).toBeCloseTo(0.8);
    expect(recogniserWidth(480, 96)).toBe(240);
  });
  it("rebuilds rows and paragraphs", () => {
    const at = (cx: number, cy: number) => ({ cx, cy, width: 80, height: 20, angle: 0 });
    const text = assemble([
      { line: at(50, 20), text: "one" },
      { line: at(250, 22), text: "two" },
      { line: at(50, 45), text: "three" },
      { line: at(50, 120), text: "four" },
    ]);
    expect(text).toBe("one two\nthree\n\nfour");
  });
});

describe("model limits", () => {
  it("caps the area of images for the Full page model", () => {
    const size = SIZES.pageOnProcessor;
    const scale = scaleFor(3000, 2250, size);
    expect(3000 * scale * 2250 * scale).toBeLessThanOrEqual(size.maxPixels * 1.001);
    expect(scaleFor(400, 300, size)).toBe(1);
  });
  it("does not go back to a GPU that failed, unless asked", () => {
    expect(placements("auto", true, false)).toEqual(["gpu", "cpu"]);
    expect(placements("auto", true, true)).toEqual(["cpu"]);
    expect(placements("auto", false, false)).toEqual(["cpu"]);
    expect(placements("gpu", true, true)).toEqual(["gpu"]);
  });
  it("tells a lost graphics device from other failures", () => {
    expect(isGpuFailure("failed to call OrtRun(). ... [Device] is lost.")).toBe(true);
    expect(isGpuFailure("Failed to fetch")).toBe(false);
  });
});

describe("text cleanup", () => {
  it("removes code fences around a page", () => {
    expect(cleanPage("```markdown\n# A\n```")).toBe("# A");
  });
  it("formats elapsed time", () => {
    expect(duration(9_900)).toBe("9s");
    expect(duration(65_000)).toBe("1m 05s");
  });
  it("joins wrapped lines but leaves lists alone", () => {
    expect(joinWrappedLines("one two\nthree hyphen-\nated\n\n- a\n- b")).toBe("one two three hyphenated\n\n- a\n- b");
  });
  it("toggles line prefixes and wraps selections", () => {
    const listed = toggleLinePrefix({ text: "a\nb", start: 0, end: 3 }, "- ");
    expect(listed.text).toBe("- a\n- b");
    expect(toggleLinePrefix(listed, "- ").text).toBe("a\nb");
    expect(toggleLinePrefix(listed, "- [ ] ").text).toBe("- [ ] a\n- [ ] b");
    expect(wrapSelection({ text: "a b", start: 2, end: 3 }, "**").text).toBe("a **b**");
  });
});

describe("export", () => {
  afterEach(() => vi.unstubAllGlobals());
  const note = { title: "Plan", body: "text\n" };
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

  it("builds Markdown and safe file names", () => {
    expect(toMarkdown(note)).toBe("# Plan\n\ntext\n");
    expect(fileName("Café: ../notes?")).toBe("cafe-notes.md");
    expect(fileName("", new Date("2026-01-02T00:00:00Z"))).toBe("note-2026-01-02.md");
  });
  it("only sends tokens over HTTPS or to this machine", () => {
    expect(baseUrl("memos.example.com/")).toBe("https://memos.example.com");
    expect(baseUrl("https://example.com/wiki/")).toBe("https://example.com/wiki");
    expect(baseUrl("http://localhost:5230")).toBe("http://localhost:5230");
    expect(() => baseUrl("http://example.com")).toThrow(/https/);
    expect(() => baseUrl("javascript://x")).toThrow();
    expect(() => baseUrl("https://a:b@example.com")).toThrow();
  });
  it("posts to Memos and falls back to the older API", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(reply({ message: "Not Found" }, 404)).mockResolvedValueOnce(reply({ name: "memos/abc" }));
    vi.stubGlobal("fetch", fetch);
    await expect(sendToMemos("https://m.test", "t", note, "PRIVATE")).resolves.toBe("https://m.test/memos/abc");
    expect(fetch.mock.calls.map((c) => c[0])).toEqual(["https://m.test/api/memos", "https://m.test/api/v1/memos"]);
    expect(fetch.mock.calls[0]![1]).toMatchObject({ credentials: "omit", redirect: "error" });
  });
  it("does not retry Memos on a bad token", async () => {
    const fetch = vi.fn().mockResolvedValue(reply({ message: "bad token" }, 401));
    vi.stubGlobal("fetch", fetch);
    await expect(sendToMemos("https://m.test", "t", note, "PRIVATE")).rejects.toThrow(/401: bad token/);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("creates an Outline document and keeps the link on the instance", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(reply({ data: { url: "/doc/plan-1" } })).mockResolvedValueOnce(reply({ data: { url: "javascript:alert(1)" } }));
    vi.stubGlobal("fetch", fetch);
    await expect(sendToOutline("https://o.test", "t", note, "c1")).resolves.toBe("https://o.test/doc/plan-1");
    expect(JSON.parse(fetch.mock.calls[0]![1].body)).toEqual({ title: "Plan", text: "text", collectionId: "c1", publish: true });
    await expect(sendToOutline("https://o.test", "t", note, "")).resolves.toBe("https://o.test");
  });
});
