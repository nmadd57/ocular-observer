import "./styles.css";
import { isolate } from "./isolate";
import { listCollections, sendToOutline } from "./export/outline";
import { sendToMemos, type Visibility } from "./export/memos";
import { fileName, toMarkdown } from "./export/markdown";
import { tidy } from "./format/markdown";
import { cancel, transcribe } from "./ocr/client";
import { ENGINES, type EngineId, type Placement } from "./ocr/engines";
import { SIZES, isGpuFailure, placements, type Choice } from "./ocr/limits";
import { loadCurrentId, loadNotes, loadSettings, newNote, saveNotes, saveSettings, type StoredNote } from "./store";
import { createProgress } from "./ui/progress";
import { createSpelling } from "./ui/spelling";
import { joinWrappedLines, toggleLinePrefix, wrapSelection, type Edit } from "./ui/format";
import { createPages } from "./ui/pages";
import { renderMarkdown } from "./ui/preview";

// GitHub Pages cannot send frame-ancestors, so refuse to run inside someone else's page.
if (window.top !== window.self) {
  document.body.replaceChildren("ocular.observer cannot be used inside a frame.");
  throw new Error("framed");
}

const $ = <T extends HTMLElement = HTMLButtonElement>(id: string) => document.getElementById(id) as T;
const title = $<HTMLInputElement>("title");
const body = $<HTMLTextAreaElement>("body");
const noteList = $<HTMLSelectElement>("notes");
const preview = $<HTMLDivElement>("preview");
const result = $<HTMLParagraphElement>("result");
const status = $<HTMLParagraphElement>("status");
const bar = $<HTMLProgressElement>("bar");
const dialog = $<HTMLDialogElement>("settings");
const form = dialog.querySelector("form")!;

const settings = loadSettings();
let notes = loadNotes();
let note: StoredNote = notes.find((n) => n.id === loadCurrentId()) ?? notes[0] ?? newNote();
if (!notes.includes(note)) notes.unshift(note);
let pageCount = 0;
let running = false;
let spelling: ReturnType<typeof createSpelling> | undefined;
let stopRequested = false;
let hasGpu = false;

function say(message: string, error = false, link?: string) {
  result.textContent = message;
  result.classList.toggle("error", error);
  if (link) {
    const a = Object.assign(document.createElement("a"), { href: link, target: "_blank", rel: "noopener noreferrer" });
    a.textContent = "Open";
    result.append(" ", a);
  }
}
const explain = (error: unknown) => (error instanceof Error ? error.message : String(error));

/* ---------- Theme ---------- */
function setTheme(theme: "dark" | "light") {
  document.documentElement.dataset.theme = theme;
  $("theme").textContent = theme === "dark" ? "Light" : "Dark";
  document.querySelector('meta[name="theme-color"]')!.setAttribute("content", theme === "dark" ? "#0d1117" : "#f6f8fa");
  localStorage.setItem("ocular.theme", theme);
}
setTheme(localStorage.getItem("ocular.theme") === "light" ? "light" : "dark");
$("theme").onclick = () => setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");

/* ---------- Notes and editor ---------- */
function listNotes() {
  noteList.replaceChildren(
    ...notes.map((n) => new Option(n.title || n.body.trim().split("\n")[0]?.replace(/^(#{1,6}|- \[[ x]\]|-|\d+\.)\s+/, "").slice(0, 50) || "Empty note", n.id)),
  );
  noteList.value = note.id;
}

function showNote() {
  title.value = note.title;
  body.value = note.body;
  listNotes();
  if (!preview.hidden) preview.replaceChildren(renderMarkdown(body.value));
  spelling?.reset();
  say("");
}

let saveTimer: number | undefined;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  try {
    saveNotes(notes, note.id);
  } catch {
    say("The browser could not save your notes. Download anything you want to keep.", true);
  }
}
function changed() {
  note.title = title.value;
  note.body = body.value;
  note.updated = Date.now();
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    persist();
    listNotes();
  }, 400);
}
title.oninput = body.oninput = changed;
addEventListener("pagehide", () => saveTimer !== undefined && persist());

noteList.onchange = () => {
  persist();
  note = notes.find((n) => n.id === noteList.value) ?? note;
  showNote();
  persist();
};
$("new-note").onclick = () => {
  note = newNote();
  notes = [note, ...notes.filter((n) => n.title || n.body)];
  showNote();
  persist();
};
$("delete-note").onclick = () => {
  if ((note.title || note.body) && !confirm("Delete this note?")) return;
  notes = notes.filter((n) => n !== note);
  note = notes[0] ?? newNote();
  if (!notes.length) notes = [note];
  showNote();
  persist();
};

const previewToggle = $("toggle-preview");
function setPreview(on: boolean) {
  preview.hidden = !on;
  body.hidden = on;
  previewToggle.ariaPressed = String(on);
  if (on) preview.replaceChildren(renderMarkdown(body.value));
}
previewToggle.onclick = () => setPreview(preview.hidden === true);

function apply(change: (edit: Edit) => Edit) {
  setPreview(false);
  const next = change({ text: body.value, start: body.selectionStart, end: body.selectionEnd });
  body.focus();
  // execCommand is the only way to keep the browser's undo history.
  body.setSelectionRange(0, body.value.length);
  if (!document.execCommand("insertText", false, next.text)) body.value = next.text;
  body.setSelectionRange(next.start, next.end);
  changed();
}
for (const button of document.querySelectorAll<HTMLButtonElement>("[data-prefix]")) {
  button.onclick = () => apply((edit) => toggleLinePrefix(edit, button.dataset.prefix!));
}
for (const button of document.querySelectorAll<HTMLButtonElement>("[data-wrap]")) {
  button.onclick = () => apply((edit) => wrapSelection(edit, button.dataset.wrap!));
}
$("join").onclick = () => apply(({ text }) => ({ text: joinWrappedLines(text), start: 0, end: 0 }));
$("tidy").onclick = () => apply(({ text }) => ({ text: tidy(text), start: 0, end: 0 }));
spelling = createSpelling({
  panel: $("spelling"),
  toggle: $("toggle-spelling"),
  editor: body,
  show: () => setPreview(false),
  replace: (text) => apply(() => ({ text, start: 0, end: 0 })),
  enabled: () => settings.spelling,
});
const features = $<HTMLFieldSetElement>("features");
const toggles = [
  ["format", "format"],
  ["lists", "lists"],
  ["headings", "headings"],
  ["wrap", "wrap"],
  ["spacing", "spacing"],
  ["spell", "spelling"],
] as const;
function showFeatures() {
  for (const id of ["lists", "headings", "wrap", "spacing"]) $<HTMLInputElement>(id).disabled = !settings.format;
  spelling!.apply();
}
for (const [id, key] of toggles) {
  const box = $<HTMLInputElement>(id);
  box.checked = settings[key];
  box.onchange = () => {
    settings[key] = box.checked;
    saveSettings(settings);
    showFeatures();
  };
}
showFeatures();
const chosenFormat = () => {
  const { format, lists, headings, wrap, spacing } = settings;
  return format ? { lists, headings, wrap, spacing } : false;
};

/* ---------- Photos ---------- */
const pages = createPages(
  {
    stage: $("stage"),
    empty: $("empty"),
    thumbs: $("thumbs"),
    view: $<HTMLCanvasElement>("page"),
    rotate: $("rotate"),
    crop: $("crop"),
    reset: $("reset"),
    remove: $("remove"),
  },
  (count) => {
    pageCount = count;
    $("transcribe").disabled = running || count === 0;
  },
);

async function addFiles(files: Iterable<File>) {
  if (running) return;
  const failed = await pages.add(files);
  $("progress").hidden = failed.length === 0;
  if (failed.length) {
    status.textContent = `Could not read ${failed.join(", ")}. Try a JPEG or PNG.`;
    status.classList.add("error");
    bar.hidden = true;
    $("details").hidden = true;
    $("timing").textContent = "";
  }
}
for (const id of ["camera", "files"]) {
  const input = $<HTMLInputElement>(id);
  input.onchange = async () => {
    await addFiles([...(input.files ?? [])]);
    input.value = "";
  };
}
const capture = $<HTMLElement>("capture");
addEventListener("dragover", (event) => {
  event.preventDefault();
  capture.classList.add("dragging");
});
addEventListener("dragleave", (event) => !event.relatedTarget && capture.classList.remove("dragging"));
addEventListener("drop", (event) => {
  event.preventDefault();
  capture.classList.remove("dragging");
  void addFiles([...(event.dataTransfer?.files ?? [])]);
});
addEventListener("paste", (event) => {
  const files = [...(event.clipboardData?.files ?? [])];
  if (files.length) {
    event.preventDefault();
    void addFiles(files);
  }
});

/* ---------- Transcription ---------- */
const progress = createProgress({ status, timing: $("timing"), log: $("log") });
$("copy-log").onclick = async () => {
  try {
    await navigator.clipboard.writeText($("log").textContent ?? "");
    $("copy-log").textContent = "Copied";
  } catch {
    $("copy-log").textContent = "Select the text above to copy it";
  }
};
const engineBox = $<HTMLFieldSetElement>("engines");
for (const engine of Object.values(ENGINES)) {
  const label = Object.assign(document.createElement("label"), { className: "engine" });
  const radio = Object.assign(document.createElement("input"), { type: "radio", name: "engine", value: engine.id });
  const text = document.createElement("span");
  const name = Object.assign(document.createElement("b"), { textContent: engine.label });
  const detail = Object.assign(document.createElement("small"), { textContent: `${engine.description} Download ${engine.download}.` });
  text.append(name, detail);
  label.append(radio, text);
  engineBox.append(label);
}
const radio = (id: EngineId) => engineBox.querySelector<HTMLInputElement>(`input[value="${id}"]`)!;

const placement = $<HTMLSelectElement>("placement");
placement.value = settings.pageDevice;
const selectedEngine = () => (engineBox.querySelector<HTMLInputElement>("input:checked")?.value ?? "lines") as EngineId;
const showPlacement = () => ($("placement-row").hidden = selectedEngine() !== "page");

async function chooseEngine() {
  radio(settings.engine === "page" ? "page" : "lines").checked = true;
  showPlacement();
  hasGpu = Boolean(await navigator.gpu?.requestAdapter().catch(() => null));
  if (!hasGpu) for (const option of placement.options) option.disabled = option.value === "gpu";
  if (!placement.value || placement.selectedOptions[0]?.disabled) placement.value = "auto";
}
void chooseEngine();
engineBox.onchange = () => {
  settings.engine = selectedEngine();
  saveSettings(settings);
  showPlacement();
};
placement.onchange = () => {
  settings.pageDevice = placement.value;
  // Choosing again is how to give the GPU another chance.
  settings.gpuFailed = false;
  saveSettings(settings);
};

function setRunning(value: boolean) {
  running = value;
  pages.lock(value);
  engineBox.disabled = value;
  features.disabled = value;
  placement.disabled = value;
  $("transcribe").disabled = value || pageCount === 0;
  $("cancel").hidden = !value;
}

function append(text: string, target: StoredNote) {
  target.body = [target.body.trimEnd(), text].filter(Boolean).join("\n\n");
  target.updated = Date.now();
  if (target === note) {
    body.value = target.body;
    setPreview(!preview.hidden);
  }
  persist();
  listNotes();
}

$("transcribe").onclick = async () => {
  const engine = selectedEngine();
  const target = note;
  const partial = $<HTMLPreElement>("partial");
  setRunning(true);
  stopRequested = false;
  progress.start();
  progress.note(`Engine: ${ENGINES[engine].label}`);
  $("details").hidden = false;
  $("copy-log").textContent = "Copy details";
  $("progress").hidden = false;
  status.classList.remove("error");
  bar.hidden = false;
  // Ask the browser not to evict the model when space runs short.
  void navigator.storage?.persist?.();
  try {
    const snapshots = pages.snapshots();
    for (const [index, snapshot] of snapshots.entries()) {
      const prefix = snapshots.length > 1 ? `Page ${index + 1} of ${snapshots.length}: ` : "";
      const tries: Placement[] = engine === "page" ? placements(placement.value as Choice, hasGpu, settings.gpuFailed) : ["cpu"];
      let text: string;
      for (let attempt = 0; ; attempt++) {
        partial.textContent = "";
        bar.removeAttribute("value");
        const image = await snapshot(SIZES[engine === "page" && tries[attempt] === "cpu" ? "pageOnProcessor" : engine]);
        if (stopRequested) throw new DOMException("Cancelled", "AbortError");
        try {
          text = await transcribe(engine, tries[attempt]!, chosenFormat(), image, (update) => {
            if (update.type === "download") {
              const mb = (n: number) => Math.round(n / 1e6);
              progress.show(`${prefix}Loading model: ${mb(update.loaded)} of ${mb(update.total)} MB`, "download");
              if (update.total) bar.value = update.loaded / update.total;
            } else if (update.type === "status") {
              // A running token count is one stage, not a new log line each time.
              progress.show(prefix + update.message, prefix + update.message.replace(/, \d+ tokens.*/, ""));
              bar.removeAttribute("value");
            } else if (update.type === "info") progress.note(update.message);
            else partial.textContent = update.text;
          });
          break;
        } catch (error) {
          if (stopRequested || engine !== "page" || !isGpuFailure(explain(error))) throw error;
          if (tries[attempt] !== "cpu") {
            settings.gpuFailed = true;
            saveSettings(settings);
          }
          if (attempt + 1 >= tries.length) throw error;
          progress.note(explain(error));
          progress.show(`${prefix}The graphics device failed. Continuing on the processor, which takes longer…`);
        }
      }
      if (text) append(text, target);
      else say("No writing was found on a page. Try cropping closer or better light.", true);
    }
    progress.finish("Done. Check the text against your notes.");
    spelling?.refresh();
    partial.textContent = "";
    bar.hidden = true;
  } catch (error) {
    const cancelled = error instanceof DOMException && error.name === "AbortError";
    const message = explain(error);
    if (cancelled) progress.finish("Cancelled.");
    else if (engine === "page" && isGpuFailure(message)) {
      progress.note(message);
      progress.finish("The Full page model failed on this device. Try another \u201cRun Full page on\u201d setting, or use Standard.");
    } else progress.finish(`Transcription failed: ${message}`);
    status.classList.toggle("error", !cancelled);
    bar.hidden = true;
  } finally {
    setRunning(false);
  }
};
$("cancel").onclick = () => {
  stopRequested = true;
  cancel();
};

/* ---------- Export ---------- */
function current() {
  if (!note.title.trim() && !note.body.trim()) {
    say("There is nothing to export yet.", true);
    return;
  }
  return { title: note.title, body: note.body };
}
const asFile = () => new File([toMarkdown(note)], fileName(note.title), { type: "text/markdown" });

$("download").onclick = () => {
  if (!current()) return;
  const file = asFile();
  const url = URL.createObjectURL(file);
  Object.assign(document.createElement("a"), { href: url, download: file.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  say(`Saved ${file.name}.`);
};
$("copy").onclick = async () => {
  if (!current()) return;
  try {
    await navigator.clipboard.writeText(toMarkdown(note));
    say("Copied.");
  } catch (error) {
    say(`Could not copy: ${explain(error)}`, true);
  }
};
// Android only shares a short list of file types, so share the text itself.
if ("share" in navigator) {
  $("share").hidden = false;
  $("share").onclick = () => {
    if (current()) void navigator.share({ title: note.title || "Note", text: toMarkdown(note) }).catch(() => {});
  };
}

async function send(button: HTMLButtonElement, name: string, run: () => Promise<string>) {
  button.disabled = true;
  say(`Sending to ${name}…`);
  try {
    say(`Sent to ${name}.`, false, await run());
  } catch (error) {
    say(explain(error), true);
  } finally {
    button.disabled = false;
  }
}
$("to-memos").onclick = () => {
  const value = current();
  if (!value) return;
  if (!settings.memosUrl || !settings.memosToken) return openSettings();
  void send($("to-memos"), "Memos", () =>
    sendToMemos(settings.memosUrl, settings.memosToken, value, settings.memosVisibility as Visibility),
  );
};
$("to-outline").onclick = () => {
  const value = current();
  if (!value) return;
  if (!settings.outlineUrl || !settings.outlineToken) return openSettings();
  void send($("to-outline"), "Outline", () =>
    sendToOutline(settings.outlineUrl, settings.outlineToken, value, settings.outlineCollection),
  );
};

/* ---------- Settings ---------- */
const field = <T extends HTMLInputElement | HTMLSelectElement = HTMLInputElement>(name: string) =>
  form.elements.namedItem(name) as T;
const TEXT_FIELDS = ["memosUrl", "memosToken", "memosVisibility", "outlineUrl", "outlineToken", "outlineCollection"] as const;
const collectionSelect = field<HTMLSelectElement>("outlineCollection");
const collectionsStatus = $<HTMLParagraphElement>("collections-status");

function openSettings() {
  if (settings.outlineCollection && ![...collectionSelect.options].some((o) => o.value === settings.outlineCollection)) {
    collectionSelect.add(new Option("Previously chosen collection", settings.outlineCollection));
  }
  for (const name of TEXT_FIELDS) field(name).value = settings[name];
  field("rememberTokens").checked = settings.rememberTokens;
  collectionsStatus.textContent = "";
  dialog.returnValue = "";
  dialog.showModal();
}
$("open-settings").onclick = openSettings;
$("close-settings").onclick = () => dialog.close();
// Let people type "memos.example.com" without the scheme.
for (const name of ["memosUrl", "outlineUrl"]) {
  field(name).onchange = () => {
    const value = field(name).value.trim();
    if (value && !value.includes("://")) field(name).value = `https://${value}`;
  };
}
$("load-collections").onclick = async () => {
  collectionsStatus.classList.remove("error");
  collectionsStatus.textContent = "Loading…";
  try {
    const list = await listCollections(field("outlineUrl").value, field("outlineToken").value);
    const chosen = collectionSelect.value;
    collectionSelect.replaceChildren(
      new Option("Save as draft (no collection)", ""),
      ...list.map((c) => new Option(c.name, c.id)),
    );
    collectionSelect.value = list.some((c) => c.id === chosen) ? chosen : "";
    collectionsStatus.textContent = `Found ${list.length} collections.`;
  } catch (error) {
    collectionsStatus.textContent = explain(error);
    collectionsStatus.classList.add("error");
  }
};
dialog.onclose = () => {
  if (dialog.returnValue !== "save") return;
  for (const name of TEXT_FIELDS) settings[name] = field(name).value.trim();
  settings.rememberTokens = field("rememberTokens").checked;
  saveSettings(settings);
  say("Settings saved.");
};

showNote();

void isolate();
