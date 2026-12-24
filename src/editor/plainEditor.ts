import { common, createLowlight } from "lowlight";
import { escapeHtml } from "../utils/date";
import { icons } from "../utils/icons";
import { showStatusToast } from "../utils/dialogs";
import {
  cleanTextWhitespace,
  computeSingleReplacement,
  DEFAULT_FIND_OPTIONS,
  duplicateLinesOrSelection,
  findMatchesInString,
  indentLines,
  moveSelectedLines,
  removeDuplicateLines,
  sortTextLines,
  type FindOptions,
  type StringFindMatch,
} from "./textOperations";
import { transformTextCase, type TextCaseMode } from "./editorHelpers";

const lowlight = createLowlight(common);

export const PLAIN_LANGUAGES: Array<{ value: string; label: string; short: string }> = [
  { value: "plaintext", label: "Texto plano", short: "TXT" },
  { value: "markdown", label: "Markdown", short: "MD" },
  { value: "json", label: "JSON", short: "JSON" },
  { value: "sql", label: "SQL", short: "SQL" },
  { value: "typescript", label: "TypeScript", short: "TS" },
  { value: "javascript", label: "JavaScript", short: "JS" },
  { value: "python", label: "Python", short: "PY" },
  { value: "rust", label: "Rust", short: "RS" },
  { value: "html", label: "HTML / XML", short: "HTML" },
  { value: "css", label: "CSS", short: "CSS" },
  { value: "bash", label: "Bash / Shell", short: "SH" },
  { value: "yaml", label: "YAML", short: "YAML" },
  { value: "java", label: "Java", short: "JAVA" },
  { value: "csharp", label: "C#", short: "C#" },
  { value: "cpp", label: "C / C++", short: "C++" },
  { value: "go", label: "Go", short: "GO" },
  { value: "ini", label: "INI / Config", short: "INI" },
];

export function getPlainLanguageBadge(lang: string): string {
  const found = PLAIN_LANGUAGES.find((l) => l.value === lang);
  return found ? found.short : (lang || "TXT").slice(0, 4).toUpperCase();
}

export interface PlainEditorCallbacks {
  onChange: () => void;
  onLanguageChange: (language: string) => void;
  onCursorOrStatsChange: () => void;
}

export interface PlainCursorInfo {
  line: number;
  column: number;
  totalLines: number;
  selectedChars: number;
  selectedLines: number;
}

interface HastNode {
  type: string;
  value?: string;
  tagName?: string;
  properties?: { className?: string[] };
  children?: HastNode[];
}

function renderHastToHtml(node: HastNode): string {
  if (node.type === "text") {
    return escapeHtml(node.value || "");
  }
  if (node.type === "element") {
    const tag = node.tagName || "span";
    const classes = node.properties?.className;
    const clsAttr = classes && classes.length > 0 ? ` class="${escapeHtml(classes.join(" "))}"` : "";
    const inner = (node.children || []).map(renderHastToHtml).join("");
    return `<${tag}${clsAttr}>${inner}</${tag}>`;
  }
  if (node.children) {
    return node.children.map(renderHastToHtml).join("");
  }
  return "";
}

function decorateWhitespaceHtml(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === " ") {
      out += `<span class="plain-ws-char">·</span>`;
    } else if (ch === "\t") {
      out += `<span class="plain-ws-tab">\t</span>`;
    } else if (ch === "\n") {
      out += `<span class="plain-ws-eol">¶</span>\n`;
    } else if (ch === "&") {
      out += "&amp;";
    } else if (ch === "<") {
      out += "&lt;";
    } else if (ch === ">") {
      out += "&gt;";
    } else {
      out += ch;
    }
  }
  return out;
}

export class PlainCodeEditor {
  private container: HTMLElement;
  private callbacks: PlainEditorCallbacks;
  private language = "plaintext";
  private readOnly = false;
  private wordWrap = true;
  private showInvisibles = false;
  private tabUnit = "  ";
  private spellcheck = false;

  // Find highlight state
  private findTerm = "";
  private findOptions: FindOptions = { ...DEFAULT_FIND_OPTIONS };
  private findMatches: StringFindMatch[] = [];
  private findActiveIndex = 0;

  // DOM refs
  private toolbarEl!: HTMLElement;
  private langSelectEl!: HTMLSelectElement;
  private tabSizeSelectEl!: HTMLSelectElement;
  private wrapBtnEl!: HTMLButtonElement;
  private invisiblesBtnEl!: HTMLButtonElement;
  private linesMenuEl!: HTMLElement;
  private surfaceEl!: HTMLElement;
  private gutterEl!: HTMLElement;
  private stageEl!: HTMLElement;
  private backdropEl!: HTMLElement;
  private textareaEl!: HTMLTextAreaElement;

  private lastRenderedLineCount = 0;
  private lastActiveLine = 1;

  constructor(container: HTMLElement, callbacks: PlainEditorCallbacks) {
    this.container = container;
    this.callbacks = callbacks;
    this.loadPrefs();
    this.render();
    this.bindEvents();
  }

  private loadPrefs(): void {
    try {
      const wrap = localStorage.getItem("minerva.plain.wordWrap");
      if (wrap !== null) this.wordWrap = wrap === "true";
      const inv = localStorage.getItem("minerva.plain.showInvisibles");
      if (inv !== null) this.showInvisibles = inv === "true";
      const tab = localStorage.getItem("minerva.plain.tabUnit");
      if (tab === "  " || tab === "    " || tab === "\t") this.tabUnit = tab;
    } catch {
      // ignore storage errors
    }
  }

  private savePrefs(): void {
    try {
      localStorage.setItem("minerva.plain.wordWrap", String(this.wordWrap));
      localStorage.setItem("minerva.plain.showInvisibles", String(this.showInvisibles));
      localStorage.setItem("minerva.plain.tabUnit", this.tabUnit);
    } catch {
      // ignore storage errors
    }
  }

  private render(): void {
    this.container.innerHTML = `
      <div class="plain-toolbar" id="plain-toolbar">
        <div class="tb-group">
          <span class="plain-mode-pill">${icons.terminal(13)} <span>Modo Básico</span></span>
          <select id="plain-lang-select" class="select-compact plain-lang-select" title="Lenguaje / resaltado de sintaxis" aria-label="Lenguaje / resaltado de sintaxis">
            ${PLAIN_LANGUAGES.map(
              (l) => `<option value="${l.value}">${escapeHtml(l.label)}</option>`
            ).join("")}
          </select>
        </div>
        <span class="tb-sep"></span>
        <div class="tb-group">
          <button type="button" class="tb-btn" id="btn-plain-wrap" title="Ajuste de línea (Word Wrap)">${icons.wrapText(14)}</button>
          <button type="button" class="tb-btn" id="btn-plain-invisibles" title="Mostrar caracteres invisibles (espacios y saltos ¶)">${icons.pilcrow(14)}</button>
          <select id="plain-tab-select" class="select-compact-xs" title="Tamaño de sangría con Tab" aria-label="Tamaño de sangría con Tab">
            <option value="2">Tab: 2 esp</option>
            <option value="4">Tab: 4 esp</option>
            <option value="tab">Tab: real</option>
          </select>
        </div>
        <span class="tb-sep"></span>
        <div class="tb-group">
          <button type="button" class="tb-btn" data-plain-op="moveUp" title="Mover línea arriba (Alt+↑)">${icons.arrowUp(14)}</button>
          <button type="button" class="tb-btn" data-plain-op="moveDown" title="Mover línea abajo (Alt+↓)">${icons.arrowDown(14)}</button>
          <button type="button" class="tb-btn" data-plain-op="duplicate" title="Duplicar línea o selección (Ctrl+D)">${icons.copy(14)}</button>

          <div class="custom-dd-wrap">
            <button type="button" class="tb-btn tb-btn-text" id="btn-plain-lines-menu" title="Operaciones de líneas y texto">
              ${icons.sortAsc(14)} <span>Líneas</span> ${icons.chevronDown(11)}
            </button>
            <div class="custom-dd-menu custom-dd-right hidden" id="menu-plain-lines">
              <div class="dd-menu-title">Operaciones de línea</div>
              <button type="button" class="custom-dd-item" data-plain-op="sortAsc"><span>Ordenar líneas (A → Z)</span></button>
              <button type="button" class="custom-dd-item" data-plain-op="sortDesc"><span>Ordenar líneas (Z → A)</span></button>
              <button type="button" class="custom-dd-item" data-plain-op="dedupe"><span>Eliminar líneas duplicadas</span></button>
              <button type="button" class="custom-dd-item" data-plain-op="cleanWs"><span>Limpiar espacios y saltos sobrantes</span></button>
              <div class="dd-divider"></div>
              <div class="dd-menu-title">Mayúsculas y minúsculas</div>
              <button type="button" class="custom-dd-item" data-plain-case="sentence"><span>Tipo oración</span></button>
              <button type="button" class="custom-dd-item" data-plain-case="upper"><span>MAYÚSCULAS</span></button>
              <button type="button" class="custom-dd-item" data-plain-case="lower"><span>minúsculas</span></button>
              <button type="button" class="custom-dd-item" data-plain-case="title"><span>Tipo Título</span></button>
            </div>
          </div>
        </div>
      </div>

      <div class="plain-editor-surface" id="plain-editor-surface">
        <div class="plain-gutter" id="plain-gutter" aria-hidden="true"></div>
        <div class="plain-stage" id="plain-stage">
          <pre class="plain-backdrop" id="plain-backdrop" aria-hidden="true"></pre>
          <textarea
            id="plain-textarea"
            class="plain-textarea"
            spellcheck="false"
            autocomplete="off"
            autocapitalize="off"
            placeholder="Escribe texto plano, código, JSON, SQL o apuntes rápidos... (Tab indenta, Alt+↑/↓ mueve líneas, Ctrl+D duplica)"
          ></textarea>
        </div>
      </div>
    `;

    this.toolbarEl = this.container.querySelector("#plain-toolbar")!;
    this.langSelectEl = this.container.querySelector("#plain-lang-select")!;
    this.tabSizeSelectEl = this.container.querySelector("#plain-tab-select")!;
    this.wrapBtnEl = this.container.querySelector("#btn-plain-wrap")!;
    this.invisiblesBtnEl = this.container.querySelector("#btn-plain-invisibles")!;
    this.linesMenuEl = this.container.querySelector("#menu-plain-lines")!;
    this.surfaceEl = this.container.querySelector("#plain-editor-surface")!;
    this.gutterEl = this.container.querySelector("#plain-gutter")!;
    this.stageEl = this.container.querySelector("#plain-stage")!;
    this.backdropEl = this.container.querySelector("#plain-backdrop")!;
    this.textareaEl = this.container.querySelector("#plain-textarea")!;

    this.syncToolbarUi();
  }

  private bindEvents(): void {
    this.langSelectEl.addEventListener("change", () => {
      if (this.readOnly) return;
      this.language = this.langSelectEl.value || "plaintext";
      this.syncBackdrop();
      this.callbacks.onLanguageChange(this.language);
    });

    this.wrapBtnEl.addEventListener("click", () => {
      this.wordWrap = !this.wordWrap;
      this.savePrefs();
      this.syncToolbarUi();
      this.syncBackdrop();
      this.syncGutter(true);
    });

    this.invisiblesBtnEl.addEventListener("click", () => {
      this.showInvisibles = !this.showInvisibles;
      this.savePrefs();
      this.syncToolbarUi();
      this.syncBackdrop();
    });

    this.tabSizeSelectEl.addEventListener("change", () => {
      const val = this.tabSizeSelectEl.value;
      this.tabUnit = val === "4" ? "    " : val === "tab" ? "\t" : "  ";
      this.savePrefs();
      this.syncToolbarUi();
    });

    const linesBtn = this.container.querySelector<HTMLButtonElement>("#btn-plain-lines-menu")!;
    linesBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.linesMenuEl.classList.toggle("hidden");
    });

    document.addEventListener("click", () => {
      this.linesMenuEl.classList.add("hidden");
    });

    this.toolbarEl.addEventListener("click", (e) => {
      const opBtn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-plain-op]");
      if (opBtn) {
        e.stopPropagation();
        this.linesMenuEl.classList.add("hidden");
        this.runLineOperation(opBtn.dataset.plainOp!);
        return;
      }
      const caseBtn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-plain-case]");
      if (caseBtn) {
        e.stopPropagation();
        this.linesMenuEl.classList.add("hidden");
        this.applyCaseToSelection(caseBtn.dataset.plainCase as TextCaseMode);
      }
    });

    this.textareaEl.addEventListener("input", () => {
      if (this.readOnly) return;
      this.syncBackdrop();
      this.syncGutter(false);
      this.callbacks.onChange();
      this.callbacks.onCursorOrStatsChange();
    });

    this.textareaEl.addEventListener("scroll", () => {
      this.backdropEl.scrollTop = this.textareaEl.scrollTop;
      this.backdropEl.scrollLeft = this.textareaEl.scrollLeft;
      this.gutterEl.scrollTop = this.textareaEl.scrollTop;
    });

    const onCursorEvent = () => {
      this.syncActiveGutterLine();
      this.callbacks.onCursorOrStatsChange();
    };
    this.textareaEl.addEventListener("keyup", onCursorEvent);
    this.textareaEl.addEventListener("mouseup", onCursorEvent);
    this.textareaEl.addEventListener("click", onCursorEvent);
    this.textareaEl.addEventListener("select", onCursorEvent);

    this.textareaEl.addEventListener("keydown", (e) => {
      if (this.readOnly) return;

      // Tab / Shift+Tab indentation
      if (e.key === "Tab") {
        e.preventDefault();
        const res = indentLines(
          this.textareaEl.value,
          this.textareaEl.selectionStart,
          this.textareaEl.selectionEnd,
          this.tabUnit,
          e.shiftKey
        );
        if (res.changed) this.applyTextEdit(res.text, res.selectionStart, res.selectionEnd);
        return;
      }

      // Auto-indent on Enter
      if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const val = this.textareaEl.value;
        const start = this.textareaEl.selectionStart;
        const end = this.textareaEl.selectionEnd;
        const prevNl = val.lastIndexOf("\n", start - 1);
        const lineStart = prevNl === -1 ? 0 : prevNl + 1;
        const linePrefix = val.slice(lineStart, start);
        const indentMatch = linePrefix.match(/^[ \t]+/);
        if (indentMatch) {
          e.preventDefault();
          const insert = "\n" + indentMatch[0];
          const nextText = val.slice(0, start) + insert + val.slice(end);
          const nextPos = start + insert.length;
          this.applyTextEdit(nextText, nextPos, nextPos);
          return;
        }
      }

      // Alt + Up / Down: move lines
      if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        e.preventDefault();
        this.runLineOperation(e.key === "ArrowUp" ? "moveUp" : "moveDown");
        return;
      }

      // Ctrl + D: duplicate line or selection
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "d") {
        e.preventDefault();
        this.runLineOperation("duplicate");
      }
    });
  }

  public setContent(text: string, language: string): void {
    this.language = language || "plaintext";
    this.langSelectEl.value = PLAIN_LANGUAGES.some((l) => l.value === this.language)
      ? this.language
      : "plaintext";
    this.textareaEl.value = text || "";
    this.textareaEl.scrollTop = 0;
    this.textareaEl.scrollLeft = 0;
    this.backdropEl.scrollTop = 0;
    this.backdropEl.scrollLeft = 0;
    this.gutterEl.scrollTop = 0;
    this.syncBackdrop();
    this.syncGutter(true);
    this.callbacks.onCursorOrStatsChange();
  }

  public getText(): string {
    return this.textareaEl.value;
  }

  public getLanguage(): string {
    return this.language;
  }

  public setReadOnly(locked: boolean): void {
    this.readOnly = locked;
    this.textareaEl.readOnly = locked;
    this.langSelectEl.disabled = locked;
    this.toolbarEl
      .querySelectorAll<HTMLButtonElement>("[data-plain-op], [data-plain-case]")
      .forEach((b) => {
        b.disabled = locked;
      });
    this.surfaceEl.classList.toggle("is-readonly", locked);
  }

  public setToolbarVisible(visible: boolean): void {
    this.toolbarEl.classList.toggle("hidden", !visible);
  }

  public setSpellcheck(enabled: boolean): void {
    this.spellcheck = enabled;
    // Enable spellcheck only when writing plaintext/markdown, not source code
    const shouldCheck = enabled && (this.language === "plaintext" || this.language === "markdown");
    this.textareaEl.spellcheck = shouldCheck;
  }

  public focus(): void {
    this.textareaEl.focus();
  }

  public getCursorInfo(): PlainCursorInfo {
    const val = this.textareaEl.value;
    const start = this.textareaEl.selectionStart || 0;
    const end = this.textareaEl.selectionEnd || 0;
    const before = val.slice(0, start);
    const linesBefore = before.split("\n");
    const line = linesBefore.length;
    const column = linesBefore[linesBefore.length - 1].length + 1;
    const totalLines = val.length === 0 ? 1 : val.split("\n").length;
    const selectedChars = Math.max(0, end - start);
    const selectedLines =
      selectedChars > 0 ? val.slice(start, end).split("\n").length : 0;
    return { line, column, totalLines, selectedChars, selectedLines };
  }

  public getWordStats(): {
    words: number;
    charsWithSpaces: number;
    charsWithoutSpaces: number;
    lines: number;
    selectionWords: number;
    selectionChars: number;
  } {
    const full = this.textareaEl.value;
    const trimmed = full.trim();
    const words = trimmed ? trimmed.split(/\s+/).filter(Boolean).length : 0;
    const charsWithSpaces = full.length;
    const charsWithoutSpaces = full.replace(/\s+/g, "").length;
    const lines = full.length === 0 ? 1 : full.split("\n").length;
    const start = this.textareaEl.selectionStart || 0;
    const end = this.textareaEl.selectionEnd || 0;
    let selectionWords = 0;
    let selectionChars = 0;
    if (end > start) {
      const sel = full.slice(start, end);
      selectionChars = sel.length;
      const st = sel.trim();
      selectionWords = st ? st.split(/\s+/).filter(Boolean).length : 0;
    }
    return { words, charsWithSpaces, charsWithoutSpaces, lines, selectionWords, selectionChars };
  }

  // ==================== FIND & REPLACE ====================

  public setFindHighlight(
    term: string,
    options: FindOptions,
    activeIndex: number,
    scrollIntoView: boolean
  ): { total: number; activeIndex: number; error: string | null } {
    this.findTerm = term;
    this.findOptions = { ...options };
    const { matches, error } = findMatchesInString(this.textareaEl.value, term, options);
    this.findMatches = matches;
    if (error || matches.length === 0) {
      this.findActiveIndex = 0;
      this.syncBackdrop();
      return { total: 0, activeIndex: 0, error };
    }
    this.findActiveIndex = Math.max(0, Math.min(activeIndex, matches.length - 1));
    this.syncBackdrop();

    if (scrollIntoView) {
      this.scrollToMatch(matches[this.findActiveIndex]);
    }
    return { total: matches.length, activeIndex: this.findActiveIndex, error: null };
  }

  public clearFindHighlight(): void {
    this.findTerm = "";
    this.findMatches = [];
    this.findActiveIndex = 0;
    this.syncBackdrop();
  }

  public replaceInPlain(replacement: string, all: boolean): number {
    if (this.readOnly || !this.findTerm) return 0;
    const { matches, error } = findMatchesInString(
      this.textareaEl.value,
      this.findTerm,
      this.findOptions
    );
    if (error || matches.length === 0) return 0;

    const val = this.textareaEl.value;
    if (all) {
      let out = "";
      let cursor = 0;
      for (const m of matches) {
        out += val.slice(cursor, m.start);
        out += computeSingleReplacement(m.text, this.findTerm, replacement, this.findOptions);
        cursor = m.end;
      }
      out += val.slice(cursor);
      this.applyTextEdit(out, 0, 0);
      return matches.length;
    }

    const idx = Math.max(0, Math.min(this.findActiveIndex, matches.length - 1));
    const m = matches[idx];
    const rep = computeSingleReplacement(m.text, this.findTerm, replacement, this.findOptions);
    const nextText = val.slice(0, m.start) + rep + val.slice(m.end);
    this.applyTextEdit(nextText, m.start, m.start + rep.length);
    return 1;
  }

  private scrollToMatch(match: StringFindMatch): void {
    const val = this.textareaEl.value;
    const lineIndex = val.slice(0, match.start).split("\n").length - 1;
    const style = window.getComputedStyle(this.textareaEl);
    const lh = parseFloat(style.lineHeight) || 22;
    const targetTop = Math.max(0, lineIndex * lh - this.textareaEl.clientHeight / 3);
    this.textareaEl.scrollTop = targetTop;
    this.backdropEl.scrollTop = targetTop;
    this.gutterEl.scrollTop = targetTop;
  }

  // ==================== LINE OPERATIONS ====================

  public runLineOperation(op: string): void {
    if (this.readOnly) return;
    const val = this.textareaEl.value;
    const start = this.textareaEl.selectionStart;
    const end = this.textareaEl.selectionEnd;

    if (op === "moveUp" || op === "moveDown") {
      const res = moveSelectedLines(val, start, end, op === "moveUp" ? -1 : 1);
      if (res.changed) this.applyTextEdit(res.text, res.selectionStart, res.selectionEnd);
    } else if (op === "duplicate") {
      const res = duplicateLinesOrSelection(val, start, end);
      if (res.changed) this.applyTextEdit(res.text, res.selectionStart, res.selectionEnd);
    } else if (op === "sortAsc" || op === "sortDesc") {
      const res = sortTextLines(val, start, end, op === "sortAsc" ? "asc" : "desc");
      if (res.changed) {
        this.applyTextEdit(res.text, res.selectionStart, res.selectionEnd);
        showStatusToast(
          op === "sortAsc" ? "Líneas ordenadas (A → Z)" : "Líneas ordenadas (Z → A)",
          "success"
        );
      } else {
        showStatusToast("Las líneas ya están ordenadas", "info");
      }
    } else if (op === "dedupe") {
      const { result, removedCount } = removeDuplicateLines(val, start, end);
      if (result.changed) {
        this.applyTextEdit(result.text, result.selectionStart, result.selectionEnd);
        showStatusToast(
          `Se ${removedCount === 1 ? "eliminó 1 línea duplicada" : `eliminaron ${removedCount} líneas duplicadas`}`,
          "success"
        );
      } else {
        showStatusToast("No se encontraron líneas duplicadas", "info");
      }
    } else if (op === "cleanWs") {
      const res = cleanTextWhitespace(val, start, end);
      if (res.changed) {
        this.applyTextEdit(res.text, res.selectionStart, res.selectionEnd);
        showStatusToast("Espacios y saltos sobrantes limpiados", "success");
      } else {
        showStatusToast("El texto ya está limpio", "info");
      }
    }
  }

  private applyCaseToSelection(mode: TextCaseMode): void {
    if (this.readOnly) return;
    const start = this.textareaEl.selectionStart;
    const end = this.textareaEl.selectionEnd;
    if (end <= start) {
      showStatusToast(
        "Selecciona primero el texto al que quieres cambiar mayúsculas o minúsculas",
        "info"
      );
      return;
    }
    const val = this.textareaEl.value;
    const transformed = transformTextCase(val.slice(start, end), mode);
    const nextText = val.slice(0, start) + transformed + val.slice(end);
    this.applyTextEdit(nextText, start, start + transformed.length);
  }

  private applyTextEdit(nextText: string, selStart: number, selEnd: number): void {
    this.textareaEl.focus();
    this.textareaEl.value = nextText;
    this.textareaEl.setSelectionRange(selStart, selEnd);
    this.syncBackdrop();
    this.syncGutter(false);
    this.callbacks.onChange();
    this.callbacks.onCursorOrStatsChange();
  }

  // ==================== RENDERING & SYNC ====================

  private syncToolbarUi(): void {
    this.wrapBtnEl.classList.toggle("active", this.wordWrap);
    this.invisiblesBtnEl.classList.toggle("active", this.showInvisibles);
    this.tabSizeSelectEl.value =
      this.tabUnit === "    " ? "4" : this.tabUnit === "\t" ? "tab" : "2";
    this.surfaceEl.classList.toggle("is-nowrap", !this.wordWrap);
    this.stageEl.style.setProperty("--plain-tab-size", this.tabUnit === "    " ? "4" : this.tabUnit === "\t" ? "4" : "2");
    this.textareaEl.setAttribute("wrap", this.wordWrap ? "soft" : "off");
    this.setSpellcheck(this.spellcheck);
  }

  private syncBackdrop(): void {
    const text = this.textareaEl.value;
    const trailingBreak = text.endsWith("\n") ? "\n" : "";

    // When find highlights are active, render match marks accurately on top of text
    if (this.findTerm && this.findMatches.length > 0) {
      let html = "";
      let cursor = 0;
      for (let i = 0; i < this.findMatches.length; i++) {
        const m = this.findMatches[i];
        const before = text.slice(cursor, m.start);
        const piece = text.slice(m.start, m.end);
        html += this.showInvisibles ? decorateWhitespaceHtml(before) : escapeHtml(before);
        const cls =
          i === this.findActiveIndex
            ? "minerva-find-match minerva-find-match-active"
            : "minerva-find-match";
        html += `<mark class="${cls}">${this.showInvisibles ? decorateWhitespaceHtml(piece) : escapeHtml(piece)}</mark>`;
        cursor = m.end;
      }
      const rest = text.slice(cursor);
      html += this.showInvisibles ? decorateWhitespaceHtml(rest) : escapeHtml(rest);
      this.backdropEl.innerHTML = html + trailingBreak;
      return;
    }

    if (this.showInvisibles) {
      this.backdropEl.innerHTML = decorateWhitespaceHtml(text) + trailingBreak;
      return;
    }

    // Syntax highlighting via lowlight (only when language != plaintext and reasonably sized)
    if (this.language !== "plaintext" && text.length > 0 && text.length <= 180_000) {
      try {
        const tree = lowlight.registered(this.language)
          ? lowlight.highlight(this.language, text)
          : null;
        if (tree) {
          this.backdropEl.innerHTML =
            renderHastToHtml(tree as unknown as HastNode) + trailingBreak;
          return;
        }
      } catch {
        // Fallback to plain escaped text
      }
    }

    this.backdropEl.innerHTML = escapeHtml(text) + trailingBreak;
  }

  private syncGutter(force: boolean): void {
    const val = this.textareaEl.value;
    const lineCount = val.length === 0 ? 1 : val.split("\n").length;
    const activeLine = this.getCursorInfo().line;

    if (!force && lineCount === this.lastRenderedLineCount && activeLine === this.lastActiveLine) {
      return;
    }
    this.lastRenderedLineCount = lineCount;
    this.lastActiveLine = activeLine;

    const parts: string[] = [];
    for (let i = 1; i <= lineCount; i++) {
      parts.push(
        `<div class="plain-gutter-line${i === activeLine ? " active" : ""}" data-ln="${i}">${i}</div>`
      );
    }
    this.gutterEl.innerHTML = parts.join("");
    this.gutterEl.scrollTop = this.textareaEl.scrollTop;
  }

  private syncActiveGutterLine(): void {
    const activeLine = this.getCursorInfo().line;
    if (activeLine === this.lastActiveLine) return;
    this.gutterEl.querySelector(".plain-gutter-line.active")?.classList.remove("active");
    this.gutterEl
      .querySelector(`[data-ln="${activeLine}"]`)
      ?.classList.add("active");
    this.lastActiveLine = activeLine;
  }
}
