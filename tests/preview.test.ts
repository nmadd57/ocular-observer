// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { renderMarkdown } from "../src/ui/preview";

const html = (source: string) => {
  const div = document.createElement("div");
  div.append(renderMarkdown(source));
  return div.innerHTML;
};

describe("preview", () => {
  it("renders Markdown", () => {
    expect(html("# Hi\n\n- [x] done")).toMatch(/<h1>Hi<\/h1>[\s\S]*checkbox/);
  });
  it("strips anything that could run or phone home", () => {
    const out = html(
      [
        '<script>x()</script><img src="https://e.test/p" onerror="x()">',
        "[a](javascript:x()) ![t](https://e.test/t.png)",
        '<form action="https://e.test"><input type="password"></form>',
        '<a href="https://e.test">ok</a>',
      ].join("\n\n"),
    );
    expect(out).not.toMatch(/<script|onerror|<img|<form|password|javascript:/i);
    expect(out).toContain('rel="noopener noreferrer"');
  });
});
