import { afterEach, describe, expect, it, vi } from "vitest";
import { baseUrl } from "../src/export/http";
import { fileName, toMarkdown } from "../src/export/markdown";
import { sendToMemos } from "../src/export/memos";
import { sendToOutline } from "../src/export/outline";
import { cleanLine, cleanPage } from "../src/ocr/cleanup";
import { SIZES, isGpuFailure, scaleFor } from "../src/ocr/limits";
import { binarize, estimateSkew, findLines, removeRules, type Bitmask } from "../src/ocr/segment";
import { duration, joinWrappedLines, toggleLinePrefix, wrapSelection } from "../src/ui/format";

/** Draws "words" as rows of short vertical strokes, optionally sloped and on ruled paper. */
function page({ slope = 0, rules = false, shadow = false } = {}) {
  const width = 600;
  const height = 400;
  const gray = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) gray[y * width + x] = shadow ? 235 - Math.round((x / width) * 100) : 235;
  }
  const set = (x: number, y: number, v: number) => {
    const row = Math.round(y + x * Math.tan((slope * Math.PI) / 180));
    if (row >= 0 && row < height) gray[row * width + x] = v;
  };
  for (const top of [60, 150, 240]) {
    for (let x = 60; x < 450; x += 9) for (let y = top; y < top + 28; y++) for (let k = 0; k < 3; k++) set(x + k, y, 30);
    if (rules) for (let x = 0; x < width; x++) for (let y = top + 36; y < top + 38; y++) set(x, y, 110);
  }
  return binarize(gray, width, height);
}

describe("line segmentation", () => {
  it("finds each line of writing", () => {
    const lines = findLines(removeRules(page()));
    expect(lines).toHaveLength(3);
    expect(lines[0]!.y).toBeLessThanOrEqual(60);
    expect(lines[0]!.y + lines[0]!.h).toBeGreaterThanOrEqual(88);
    expect(lines[0]!.w).toBeLessThan(430);
  });
  it("ignores ruled paper and uneven light", () => {
    expect(findLines(removeRules(page({ rules: true, shadow: true })))).toHaveLength(3);
  });
  it("does not let leftover slivers widen a line", () => {
    const mask = page();
    for (let x = 560; x < 575; x++) mask.data[75 * mask.width + x] = 1;
    expect(findLines(removeRules(mask))[0]!.w).toBeLessThan(430);
  });
  it("measures the slope of a tilted page", () => {
    expect(estimateSkew(page({ slope: 3 }))).toBeCloseTo(3, 0);
    expect(estimateSkew(page())).toBe(0);
  });
  it("returns nothing for a blank page", () => {
    const blank: Bitmask = { data: new Uint8Array(10000), width: 100, height: 100 };
    expect(findLines(blank)).toEqual([]);
    expect(estimateSkew(blank)).toBe(0);
  });
});

describe("model limits", () => {
  it("caps the area of images for the Full page model", () => {
    for (const size of SIZES.page) {
      const scale = scaleFor(3000, 2250, size);
      expect(3000 * scale * 2250 * scale).toBeLessThanOrEqual(size.maxPixels * 1.001);
    }
    expect(scaleFor(400, 300, SIZES.page[0]!)).toBe(1);
  });
  it("tells a lost graphics device from other failures", () => {
    expect(isGpuFailure("failed to call OrtRun(). ... [Device] is lost.")).toBe(true);
    expect(isGpuFailure("Failed to fetch")).toBe(false);
  });
});

describe("text cleanup", () => {
  it("removes stray leading marks but keeps real text", () => {
    expect(cleanLine('" Call the vendor')).toBe("Call the vendor");
    expect(cleanLine('"Quoted" word')).toBe('"Quoted" word');
    expect(cleanLine(" . ")).toBe("");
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
