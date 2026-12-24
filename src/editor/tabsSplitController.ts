import { api } from "../api";
import type { Note } from "../types";
import { escapeHtml } from "../utils/date";
import { icons } from "../utils/icons";
import { getPlainLanguageBadge } from "./plainEditor";
import { sanitizeNoteHtml } from "./textOperations";

export interface TabsSplitHooks {
  getAllActiveNotes: () => Note[];
  getActiveNoteId: () => string | null;
  isViewVisible: () => boolean;
  onSelectNote: (noteId: string) => Promise<void>;
}

export class TabsSplitController {
  private tabsBarEl: HTMLElement;
  private splitPaneEl: HTMLElement;
  private splitSelectEl: HTMLSelectElement;
  private splitBodyEl: HTMLElement;
  private splitBtnEl: HTMLButtonElement;
  private hooks: TabsSplitHooks;

  private openTabIds: string[] = [];
  private splitOpen = false;
  private splitNoteId: string | null = null;

  constructor(
    tabsBarEl: HTMLElement,
    splitPaneEl: HTMLElement,
    splitSelectEl: HTMLSelectElement,
    splitBodyEl: HTMLElement,
    splitBtnEl: HTMLButtonElement,
    hooks: TabsSplitHooks
  ) {
    this.tabsBarEl = tabsBarEl;
    this.splitPaneEl = splitPaneEl;
    this.splitSelectEl = splitSelectEl;
    this.splitBodyEl = splitBodyEl;
    this.splitBtnEl = splitBtnEl;
    this.hooks = hooks;

    try {
      const saved = JSON.parse(localStorage.getItem("minerva.openNoteTabs") || "[]");
      if (Array.isArray(saved)) {
        this.openTabIds = saved.filter((x): x is string => typeof x === "string").slice(0, 10);
      }
    } catch {
      this.openTabIds = [];
    }

    this.splitBtnEl.addEventListener("click", () => void this.toggleSplit());
    this.splitPaneEl
      .querySelector("#btn-split-close")
      ?.addEventListener("click", () => void this.toggleSplit(false));
    this.splitPaneEl.querySelector("#btn-split-swap")?.addEventListener("click", () => {
      if (!this.splitNoteId) return;
      const targetId = this.splitNoteId;
      const currentMainId = this.hooks.getActiveNoteId();
      this.splitNoteId = currentMainId;
      void this.hooks.onSelectNote(targetId).then(() => this.refreshSplit());
    });
    this.splitSelectEl.addEventListener("change", () => {
      this.splitNoteId = this.splitSelectEl.value || null;
      void this.refreshSplit();
    });

    document.addEventListener("keydown", (e) => {
      const activeId = this.hooks.getActiveNoteId();
      if (
        e.ctrlKey &&
        e.key === "Tab" &&
        this.hooks.isViewVisible() &&
        this.openTabIds.length > 1 &&
        activeId
      ) {
        e.preventDefault();
        const curIdx = this.openTabIds.indexOf(activeId);
        const dir = e.shiftKey ? -1 : 1;
        const nextIdx = (curIdx + dir + this.openTabIds.length) % this.openTabIds.length;
        void this.hooks.onSelectNote(this.openTabIds[nextIdx]);
      }
    });
  }

  public trackTab(noteId: string): void {
    if (!this.openTabIds.includes(noteId)) {
      this.openTabIds.push(noteId);
      if (this.openTabIds.length > 10) this.openTabIds.shift();
      this.persistTabs();
    }
    this.renderTabs();
  }

  public closeTab(noteId: string): void {
    this.openTabIds = this.openTabIds.filter((id) => id !== noteId);
    this.persistTabs();
    if (this.hooks.getActiveNoteId() === noteId && this.openTabIds.length > 0) {
      void this.hooks.onSelectNote(this.openTabIds[this.openTabIds.length - 1]);
    } else {
      this.renderTabs();
    }
  }

  public renderTabs(): void {
    const activeMap = new Map(this.hooks.getAllActiveNotes().map((n) => [n.id, n]));
    const validIds = this.openTabIds.filter((id) => activeMap.has(id));
    if (validIds.length !== this.openTabIds.length) {
      this.openTabIds = validIds;
      this.persistTabs();
    }

    if (validIds.length <= 1) {
      this.tabsBarEl.classList.add("hidden");
      this.tabsBarEl.innerHTML = "";
      return;
    }

    const activeId = this.hooks.getActiveNoteId();
    this.tabsBarEl.classList.remove("hidden");
    this.tabsBarEl.innerHTML = validIds
      .map((id) => {
        const n = activeMap.get(id)!;
        const isCurrent = activeId === id;
        const badge = n.isEncrypted
          ? `<span class="tab-mode-dot tab-enc-dot" title="Cifrada">${icons.shieldLock(12)}</span>`
          : n.editorMode === "plain"
            ? `<span class="tab-mode-dot" title="Estilo Básico">${escapeHtml(getPlainLanguageBadge(n.plainLanguage))}</span>`
            : "";
        return `
          <div class="note-tab ${isCurrent ? "active" : ""}" data-tab-note="${id}" role="tab" aria-selected="${isCurrent}" title="${escapeHtml(n.title || "Sin título")}">
            ${badge}
            <span class="note-tab-title">${escapeHtml(n.title || "Sin título")}</span>
            <button type="button" class="note-tab-close" data-close-tab="${id}" title="Cerrar pestaña" aria-label="Cerrar pestaña">${icons.close(14)}</button>
          </div>`;
      })
      .join("");

    this.tabsBarEl.querySelectorAll<HTMLElement>("[data-tab-note]").forEach((tab) => {
      const id = tab.dataset.tabNote!;
      tab.addEventListener("click", () => {
        if (this.hooks.getActiveNoteId() !== id) void this.hooks.onSelectNote(id);
      });
      tab.addEventListener("auxclick", (e) => {
        if (e.button === 1) {
          e.preventDefault();
          this.closeTab(id);
        }
      });
    });

    this.tabsBarEl.querySelectorAll<HTMLButtonElement>("[data-close-tab]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.closeTab(btn.dataset.closeTab!);
      });
    });
  }

  public async toggleSplit(force?: boolean): Promise<void> {
    this.splitOpen = force !== undefined ? force : !this.splitOpen;
    this.splitPaneEl.classList.toggle("hidden", !this.splitOpen);
    document
      .querySelector("#split-pane-resizer")
      ?.classList.toggle("hidden", !this.splitOpen);
    this.splitBtnEl.classList.toggle("active", this.splitOpen);
    if (this.splitOpen) {
      const mainId = this.hooks.getActiveNoteId();
      if (!this.splitNoteId || this.splitNoteId === mainId) {
        const other = this.hooks.getAllActiveNotes().find((n) => n.id !== mainId && !n.isEncrypted);
        this.splitNoteId = other?.id ?? mainId ?? null;
      }
      await this.refreshSplit();
    }
  }

  public async refreshSplit(): Promise<void> {
    if (!this.splitOpen) return;
    const pool = this.hooks.getAllActiveNotes();
    this.splitSelectEl.innerHTML = pool
      .map(
        (n) =>
          `<option value="${n.id}" ${n.id === this.splitNoteId ? "selected" : ""}>${
            n.isEncrypted
              ? "🔒 "
              : n.editorMode === "plain"
                ? `[${getPlainLanguageBadge(n.plainLanguage)}] `
                : ""
          }${escapeHtml(n.title || "Sin título")}</option>`
      )
      .join("");

    if (!this.splitNoteId) {
      this.splitBodyEl.innerHTML = `<div class="list-empty-sm">Selecciona una nota para consultarla en paralelo.</div>`;
      return;
    }

    const note = await api.getNote(this.splitNoteId);
    if (!note) {
      this.splitBodyEl.innerHTML = `<div class="list-empty-sm">Nota no encontrada.</div>`;
      return;
    }

    if (note.isEncrypted) {
      this.splitBodyEl.innerHTML = `
        <div class="split-note-header">
          <h4>${escapeHtml(note.title || "Sin título")}</h4>
        </div>
        <div class="list-empty-sm">Esta nota está cifrada. Ábrela en el panel principal para desbloquearla con tu contraseña.</div>
      `;
      return;
    }

    if (note.editorMode === "plain") {
      this.splitBodyEl.innerHTML = `
        <div class="split-note-header">
          <h4>${escapeHtml(note.title || "Sin título")}</h4>
          <span class="note-mode-badge">${escapeHtml(getPlainLanguageBadge(note.plainLanguage))}</span>
        </div>
        <pre class="split-plain-pre">${escapeHtml(note.contentPlain || "")}</pre>
      `;
    } else {
      this.splitBodyEl.innerHTML = `
        <div class="split-note-header">
          <h4>${escapeHtml(note.title || "Sin título")}</h4>
        </div>
        <div class="notacal-prosemirror split-rich-preview">${sanitizeNoteHtml(note.contentHtml)}</div>
      `;
    }
  }

  private persistTabs(): void {
    try {
      localStorage.setItem("minerva.openNoteTabs", JSON.stringify(this.openTabIds));
    } catch {
      // ignore
    }
  }
}
