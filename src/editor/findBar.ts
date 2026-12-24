import type { Editor } from "@tiptap/core";
import { showStatusToast } from "../utils/dialogs";
import { computeFindMatches } from "./findHighlightExtension";
import type { PlainCodeEditor } from "./plainEditor";
import { computeSingleReplacement, DEFAULT_FIND_OPTIONS, type FindOptions } from "./textOperations";

export interface FindBarHooks {
  getEditor: () => Editor | null;
  getPlainEditor: () => PlainCodeEditor | null;
  hasActiveNote: () => boolean;
  isActiveNotePlain: () => boolean;
  isActiveNoteEditable: () => boolean;
}

/** Find and replace inside the open note (Ctrl+F), in both editors. */
export class FindBarController {
  private root: HTMLElement;
  private hooks: FindBarHooks;
  private barEl: HTMLElement;
  private inputEl: HTMLInputElement;
  private replaceEl: HTMLInputElement;
  private countEl: HTMLElement;
  private activeIndex = 0;
  private options: FindOptions = { ...DEFAULT_FIND_OPTIONS };

  constructor(root: HTMLElement, hooks: FindBarHooks) {
    this.root = root;
    this.hooks = hooks;
    this.barEl = root.querySelector("#find-bar")!;
    this.inputEl = root.querySelector("#find-input")!;
    this.replaceEl = root.querySelector("#replace-input")!;
    this.countEl = root.querySelector("#find-count")!;
    this.bindEvents();
  }

  /** Marks the matches again after an edit, if the bar is open. */
  public contentChanged(): void {
    if (!this.barEl.classList.contains("hidden")) this.sync(false);
  }

  public openWith(query: string): void {
    this.inputEl.value = query;
    this.toggle(true);
  }

  public setReadOnly(readOnly: boolean): void {
    this.replaceEl.disabled = readOnly;
    this.root.querySelector<HTMLButtonElement>("#btn-replace-one")!.disabled = readOnly;
    this.root.querySelector<HTMLButtonElement>("#btn-replace-all")!.disabled = readOnly;
  }

  public toggle(forceOpen = false): void {
    if (!this.hooks.hasActiveNote()) return;
    const isHidden = this.barEl.classList.contains("hidden");
    if (!forceOpen && !isHidden) {
      this.close();
      return;
    }
    this.barEl.classList.remove("hidden");
    this.inputEl.focus();
    this.inputEl.select();
    this.sync(true);
  }

  public close(): void {
    const plainEditor = this.hooks.getPlainEditor();
    const editor = this.hooks.getEditor();
    this.barEl.classList.add("hidden");
    this.activeIndex = 0;
    this.countEl.classList.remove("find-error");
    editor?.commands.clearFindHighlight();
    plainEditor?.clearFindHighlight();
  }

  private step(delta: -1 | 1): void {
    const plainEditor = this.hooks.getPlainEditor();
    const editor = this.hooks.getEditor();
    const term = this.inputEl.value;
    if (!term) return;
    if (this.hooks.isActiveNotePlain() && plainEditor) {
      const probe = plainEditor.setFindHighlight(term, this.options, this.activeIndex, false);
      if (probe.error || probe.total === 0) {
        this.countEl.textContent = probe.error ? "Regex inválida" : "0 coincidencias";
        this.countEl.classList.toggle("find-error", Boolean(probe.error));
        return;
      }
      this.activeIndex = (this.activeIndex + delta + probe.total) % probe.total;
      this.sync(true);
      return;
    }
    if (!editor) return;
    const { matches, error } = computeFindMatches(editor.state.doc, term, this.options);
    if (error || matches.length === 0) {
      this.countEl.textContent = error ? "Regex inválida" : "0 coincidencias";
      this.countEl.classList.toggle("find-error", Boolean(error));
      return;
    }
    this.activeIndex = (this.activeIndex + delta + matches.length) % matches.length;
    this.sync(true);
  }

  private sync(scrollIntoView: boolean): void {
    const plainEditor = this.hooks.getPlainEditor();
    const editor = this.hooks.getEditor();
    const term = this.inputEl.value;
    this.countEl.classList.remove("find-error");

    if (!term) {
      this.countEl.textContent = "0 coincidencias";
      editor?.commands.clearFindHighlight();
      plainEditor?.clearFindHighlight();
      return;
    }

    if (this.hooks.isActiveNotePlain() && plainEditor) {
      const res = plainEditor.setFindHighlight(
        term,
        this.options,
        this.activeIndex,
        scrollIntoView
      );
      if (res.error) {
        this.countEl.textContent = "Regex inválida";
        this.countEl.classList.add("find-error");
        return;
      }
      if (res.total === 0) {
        this.activeIndex = 0;
        this.countEl.textContent = "0 coincidencias";
        return;
      }
      this.activeIndex = res.activeIndex;
      this.countEl.textContent = `${this.activeIndex + 1} / ${res.total}`;
      return;
    }

    if (!editor) return;
    const { matches, error } = computeFindMatches(editor.state.doc, term, this.options);
    if (error) {
      this.activeIndex = 0;
      this.countEl.textContent = "Regex inválida";
      this.countEl.classList.add("find-error");
      editor.commands.clearFindHighlight();
      return;
    }
    if (matches.length === 0) {
      this.activeIndex = 0;
      this.countEl.textContent = "0 coincidencias";
      editor.commands.setFindHighlight(term, 0, this.options);
      return;
    }
    this.activeIndex = Math.max(0, Math.min(this.activeIndex, matches.length - 1));
    this.countEl.textContent = `${this.activeIndex + 1} / ${matches.length}`;
    editor.commands.setFindHighlight(term, this.activeIndex, this.options);

    if (scrollIntoView) {
      window.requestAnimationFrame(() => {
        const activeEl = this.root.querySelector<HTMLElement>("#editor-paper .minerva-find-match-active");
        activeEl?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    }
  }

  private replace(all: boolean): void {
    const plainEditor = this.hooks.getPlainEditor();
    const editor = this.hooks.getEditor();
    if (!this.hooks.isActiveNoteEditable()) return;
    const needle = this.inputEl.value;
    if (!needle) return;
    const replacement = this.replaceEl.value;

    if (this.hooks.isActiveNotePlain() && plainEditor) {
      const count = plainEditor.replaceInPlain(replacement, all);
      if (count > 0) {
        if (all) {
          this.activeIndex = 0;
          this.sync(false);
          showStatusToast(`Se reemplazaron ${count} coincidencias`, "success");
        } else {
          this.sync(true);
        }
      }
      return;
    }

    if (!editor) return;
    const { matches, error } = computeFindMatches(editor.state.doc, needle, this.options);
    if (error || matches.length === 0) return;

    const tr = editor.state.tr;
    if (all) {
      for (const range of [...matches].reverse()) {
        const rep = computeSingleReplacement(range.text, needle, replacement, this.options);
        tr.insertText(rep, range.from, range.to);
      }
      editor.view.dispatch(tr);
      this.activeIndex = 0;
      this.sync(false);
      showStatusToast(`Se reemplazaron ${matches.length} coincidencias`, "success");
    } else {
      const idx = Math.max(0, Math.min(this.activeIndex, matches.length - 1));
      const range = matches[idx];
      const rep = computeSingleReplacement(range.text, needle, replacement, this.options);
      tr.insertText(rep, range.from, range.to);
      editor.view.dispatch(tr);
      this.sync(true);
    }
  }

  private bindEvents(): void {
    // Find & Replace with Highlight + Aa / \b / Regex + Prev/Next + Escape
    this.root.querySelector("#btn-toggle-find")!.addEventListener("click", () => this.toggle());
    this.root.querySelector("#btn-close-find")!.addEventListener("click", () => this.close());
    this.root.querySelector("#btn-find-prev")!.addEventListener("click", () => this.step(-1));
    this.root.querySelector("#btn-find-next")!.addEventListener("click", () => this.step(1));

    const caseBtn = this.root.querySelector<HTMLButtonElement>("#btn-find-case")!;
    const wordBtn = this.root.querySelector<HTMLButtonElement>("#btn-find-word")!;
    const regexBtn = this.root.querySelector<HTMLButtonElement>("#btn-find-regex")!;
    const toggleFindOpt = (key: keyof FindOptions, btn: HTMLButtonElement) => {
      this.options[key] = !this.options[key];
      btn.classList.toggle("active", this.options[key]);
      this.activeIndex = 0;
      this.sync(true);
    };
    caseBtn.addEventListener("click", () => toggleFindOpt("caseSensitive", caseBtn));
    wordBtn.addEventListener("click", () => toggleFindOpt("wholeWord", wordBtn));
    regexBtn.addEventListener("click", () => toggleFindOpt("useRegex", regexBtn));

    this.inputEl.addEventListener("input", () => {
      this.activeIndex = 0;
      this.sync(true);
    });
    this.inputEl.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        this.close();
      } else if (e.key === "Enter") {
        e.preventDefault();
        this.step(e.shiftKey ? -1 : 1);
      }
    });
    this.replaceEl.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        this.close();
      } else if (e.key === "Enter") {
        e.preventDefault();
        this.replace(false);
      }
    });
    this.root
      .querySelector("#btn-replace-one")!
      .addEventListener("click", () => this.replace(false));
    this.root
      .querySelector("#btn-replace-all")!
      .addEventListener("click", () => this.replace(true));

    document.addEventListener("keydown", (e) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === "f" &&
        !this.root.classList.contains("hidden") &&
        this.hooks.hasActiveNote()
      ) {
        e.preventDefault();
        this.toggle(true);
      }
    });
  }
}
