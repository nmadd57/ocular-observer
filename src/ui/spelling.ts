/** A list of doubtful words under the editor, each with likely corrections. */
import { findUnknown, replaceWord, suggestions, type Unknown } from "../spell/check";
import { addPersonalWord, loadSpeller, personalWords } from "../spell/dictionary";

const SHOWN = 30;

export function createSpelling(el: {
  panel: HTMLElement;
  toggle: HTMLButtonElement;
  editor: HTMLTextAreaElement;
  show(): void;
  replace(text: string): void;
  enabled(): boolean;
}) {
  const ignored = new Set<string>();
  let round = 0;

  const known = () => new Set([...personalWords(), ...ignored]);
  const label = (count?: number) => (el.toggle.textContent = count ? `Spelling (${count})` : "Spelling");

  const button = (text: string, onclick: () => void, className = "") =>
    Object.assign(document.createElement("button"), { type: "button", textContent: text, onclick, className });

  async function render() {
    const mine = ++round;
    if (el.panel.hidden) {
      // Only count when the dictionary is wanted: after transcribing or opening the panel.
      const speller = await loadSpeller();
      if (mine === round) label(findUnknown(el.editor.value, speller, known()).length);
      return;
    }
    el.panel.textContent = "Checking…";
    let speller;
    try {
      speller = await loadSpeller();
    } catch (error) {
      el.panel.textContent = error instanceof Error ? error.message : String(error);
      return;
    }
    if (mine !== round) return;
    const unknown = findUnknown(el.editor.value, speller, known());
    label(unknown.length);
    el.panel.textContent = unknown.length ? "" : "No spelling problems found.";
    for (const entry of unknown.slice(0, SHOWN)) {
      const row = document.createElement("div");
      row.className = "row misspelled";
      el.panel.append(row);
      fill(row, entry);
      // Suggestions can be slow, so let the page respond between words.
      await new Promise((resolve) => setTimeout(resolve));
      if (mine !== round) return;
      const options = suggestions(entry.word, speller).map((option) =>
        button(option, () => {
          el.replace(replaceWord(el.editor.value, entry.word, option));
          void render();
        }, "suggestion"),
      );
      row.querySelector(".word")!.after(...options);
    }
    if (unknown.length > SHOWN) el.panel.append(`And ${unknown.length - SHOWN} more.`);
  }

  function fill(row: HTMLElement, { word, count, index }: Unknown) {
    row.append(
      button(count > 1 ? `${word} ×${count}` : word, () => {
        el.show();
        el.editor.focus();
        el.editor.setSelectionRange(index, index + word.length);
      }, "word"),
      button("Ignore", () => {
        ignored.add(word.toLowerCase());
        void render();
      }, "ghost"),
      button("Add", () => {
        addPersonalWord(word);
        void render();
      }, "ghost"),
    );
  }

  el.toggle.onclick = () => {
    el.panel.hidden = !el.panel.hidden;
    el.toggle.ariaExpanded = String(!el.panel.hidden);
    void render();
  };

  function reset() {
    el.panel.hidden = true;
    el.toggle.ariaExpanded = "false";
    round++;
    label();
  }

  return {
    /** Call when the text has changed underneath: after transcribing or switching notes. */
    refresh() {
      if (el.enabled()) void render().catch(() => label());
    },
    reset,
    /** Shows or hides the feature; the dictionary is never loaded while it is off. */
    apply() {
      el.toggle.hidden = !el.enabled();
      if (!el.enabled()) reset();
    },
  };
}
