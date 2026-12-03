/** The photographs waiting to be transcribed, with rotate and crop. */
import { scaleFor, type Size } from "../ocr/limits";

const MAX_SIDE = 2000;

interface Page {
  original: HTMLCanvasElement;
  current: HTMLCanvasElement;
}

interface Selection {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

function canvasOf(width: number, height: number, paint: (ctx: CanvasRenderingContext2D) => void): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  paint(canvas.getContext("2d")!);
  return canvas;
}

async function decode(file: Blob): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const width = bitmap.width * scale;
  const height = bitmap.height * scale;
  const canvas = canvasOf(width, height, (ctx) => {
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, width, height);
  });
  bitmap.close();
  return canvas;
}

export function createPages(
  el: {
    stage: HTMLElement;
    empty: HTMLElement;
    thumbs: HTMLElement;
    view: HTMLCanvasElement;
    rotate: HTMLButtonElement;
    crop: HTMLButtonElement;
    reset: HTMLButtonElement;
    remove: HTMLButtonElement;
  },
  onChange: (count: number) => void,
) {
  const pages: Page[] = [];
  let selected = 0;
  let selection: Selection | undefined;
  let locked = false;

  const area = () => {
    if (!selection) return;
    const { x0, y0, x1, y1 } = selection;
    const box = { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) };
    return box.w > 20 && box.h > 20 ? box : undefined;
  };

  function paint() {
    const page = pages[selected];
    if (!page) return;
    const { view } = el;
    view.width = page.current.width;
    view.height = page.current.height;
    const ctx = view.getContext("2d")!;
    ctx.drawImage(page.current, 0, 0);
    const box = area();
    if (box) {
      ctx.fillStyle = "rgb(0 0 0 / 0.55)";
      ctx.beginPath();
      ctx.rect(0, 0, view.width, view.height);
      ctx.rect(box.x, box.y, box.w, box.h);
      ctx.fill("evenodd");
      ctx.strokeStyle = "#7aa2f7";
      ctx.lineWidth = Math.max(2, view.width / 300);
      ctx.strokeRect(box.x, box.y, box.w, box.h);
    }
    el.crop.disabled = locked || !box;
  }

  function refresh() {
    selected = Math.max(0, Math.min(selected, pages.length - 1));
    el.stage.hidden = pages.length === 0;
    el.empty.hidden = pages.length > 0;
    el.thumbs.hidden = pages.length < 2;
    el.thumbs.replaceChildren(
      ...pages.map((page, index) => {
        const button = document.createElement("button");
        button.type = "button";
        button.ariaLabel = `Page ${index + 1}`;
        button.ariaCurrent = String(index === selected);
        const height = 112;
        const width = (page.current.width / page.current.height) * height;
        button.append(canvasOf(width, height, (ctx) => ctx.drawImage(page.current, 0, 0, width, height)));
        button.onclick = () => {
          selected = index;
          selection = undefined;
          refresh();
        };
        return button;
      }),
    );
    paint();
    onChange(pages.length);
  }

  function edit(change: (page: Page) => void) {
    const page = pages[selected];
    if (!page || locked) return;
    change(page);
    selection = undefined;
    refresh();
  }

  el.rotate.onclick = () =>
    edit((page) => {
      const source = page.current;
      page.current = canvasOf(source.height, source.width, (ctx) => {
        ctx.translate(source.height, 0);
        ctx.rotate(Math.PI / 2);
        ctx.drawImage(source, 0, 0);
      });
    });
  el.crop.onclick = () => {
    const box = area();
    if (box) {
      edit((page) => {
        const source = page.current;
        page.current = canvasOf(box.w, box.h, (ctx) => ctx.drawImage(source, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h));
      });
    }
  };
  el.reset.onclick = () => edit((page) => (page.current = page.original));
  el.remove.onclick = () => edit(() => pages.splice(selected, 1));

  const point = (event: PointerEvent) => {
    const rect = el.view.getBoundingClientRect();
    const clamp = (v: number) => Math.max(0, Math.min(1, v));
    return {
      x: clamp((event.clientX - rect.left) / rect.width) * el.view.width,
      y: clamp((event.clientY - rect.top) / rect.height) * el.view.height,
    };
  };
  el.view.onpointerdown = (event) => {
    if (locked) return;
    el.view.setPointerCapture(event.pointerId);
    const { x, y } = point(event);
    selection = { x0: x, y0: y, x1: x, y1: y };
    paint();
  };
  el.view.onpointermove = (event) => {
    if (!selection || !el.view.hasPointerCapture(event.pointerId)) return;
    const { x, y } = point(event);
    selection = { ...selection, x1: x, y1: y };
    paint();
  };

  return {
    async add(files: Iterable<File>): Promise<string[]> {
      const failed: string[] = [];
      for (const file of files) {
        if (!file.type.startsWith("image/")) continue;
        try {
          const canvas = await decode(file);
          pages.push({ original: canvas, current: canvas });
          selected = pages.length - 1;
        } catch {
          failed.push(file.name || "image");
        }
      }
      selection = undefined;
      refresh();
      return failed;
    },
    /** One function per page, giving a copy scaled for the model. Can be called again for a smaller one. */
    snapshots(): ((size: Size) => Promise<ImageBitmap>)[] {
      return pages.map(({ current }) => (size: Size) => {
        const scale = scaleFor(current.width, current.height, size);
        return createImageBitmap(current, {
          resizeWidth: Math.max(1, Math.round(current.width * scale)),
          resizeHeight: Math.max(1, Math.round(current.height * scale)),
          resizeQuality: "high",
        });
      });
    },
    lock(value: boolean) {
      locked = value;
      for (const button of [el.rotate, el.reset, el.remove]) button.disabled = value;
      paint();
    },
  };
}
