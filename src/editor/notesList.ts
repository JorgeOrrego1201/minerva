import { api } from "../api";
import type { Folder, Note, NoteSummary } from "../types";
import { escapeHtml, formatRelativeDateEs } from "../utils/date";
import { icons } from "../utils/icons";
import { summarizeNote } from "../utils/noteSummary";
import { getPlainLanguageBadge } from "./plainEditor";

type SortBy = "updated" | "created" | "title" | "mode";
type QuickFilter = "all" | "rich" | "plain" | "tasks" | "encrypted";

export interface NotesListHooks {
  getFolders: () => Folder[];
  getSelectedFolderId: () => string | null;
  getActiveNoteId: () => string | null;
  onSelectNote: (noteId: string) => Promise<void>;
  onContextMenu: (note: NoteSummary, x: number, y: number) => void;
  /** The search leaves the trash. */
  onTrashLeft: () => void;
  onRefreshed: () => void;
  onSavedShown: (noteId: string, titleChanged: boolean) => void;
}

/** Notes of the sidebar: active and trashed, with their search, tags, filters and order. */
export class NotesListController {
  /** Notes of the selected folder that match the search. */
  public notes: NoteSummary[] = [];
  /** Every note outside the trash. */
  public allNotes: NoteSummary[] = [];
  public trashedNotes: NoteSummary[] = [];
  public viewingTrash = false;
  public selectedTag: string | null = null;
  public searchQuery = "";
  /** Saves shown so far: a list requested before one of them is out of date. */
  private shownSaves = 0;
  private sortBy: SortBy = "updated";
  private quickFilter: QuickFilter = "all";
  private searchTimer: number | null = null;
  private root: HTMLElement;
  private hooks: NotesListHooks;
  private listEl: HTMLElement;
  private headingEl: HTMLElement;
  private emptyTrashBtnEl: HTMLButtonElement;
  private searchInputEl: HTMLInputElement;
  private tagsSectionEl: HTMLElement;
  private tagListEl: HTMLElement;

  constructor(root: HTMLElement, hooks: NotesListHooks) {
    this.root = root;
    this.hooks = hooks;
    this.listEl = root.querySelector("#notes-list")!;
    this.headingEl = root.querySelector("#notes-list-heading")!;
    this.emptyTrashBtnEl = root.querySelector("#btn-empty-trash")!;
    this.searchInputEl = root.querySelector("#notes-search-input")!;
    this.tagsSectionEl = root.querySelector("#tags-section")!;
    this.tagListEl = root.querySelector("#tag-list")!;
    this.bindFilters();
    this.bindList();
  }

  /** Notes on screen before applying the tag and the quick filter. */
  public shownPool(): NoteSummary[] {
    return this.viewingTrash ? this.trashedNotes : this.notes;
  }

  public clearSearch(): void {
    this.searchQuery = "";
    this.searchInputEl.value = "";
  }

  public collectAllTags(): string[] {
    const counts = new Map<string, number>();
    for (const n of this.allNotes) {
      for (const t of n.tags) {
        counts.set(t, (counts.get(t) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([tag]) => tag);
  }

  private renderTags(): void {
    const tags = this.collectAllTags();
    this.tagsSectionEl.classList.toggle("hidden", tags.length === 0 || this.viewingTrash);
    this.root
      .querySelector("#btn-clear-tag")!
      .classList.toggle("hidden", !this.selectedTag);

    if (tags.length === 0) {
      this.tagListEl.innerHTML = "";
      return;
    }

    this.tagListEl.innerHTML = tags
      .slice(0, 14)
      .map(
        (t) =>
          `<button type="button" class="tag-chip ${this.selectedTag === t ? "active" : ""}" data-tag-filter="${escapeHtml(t)}">#${escapeHtml(t)}</button>`
      )
      .join("");

    this.tagListEl.querySelectorAll<HTMLButtonElement>("[data-tag-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tag = btn.dataset.tagFilter!;
        this.selectedTag = this.selectedTag === tag ? null : tag;
        this.renderTags();
        this.render();
      });
    });
  }

  public async refresh(): Promise<void> {
    const cleanQuery = this.searchQuery.trim();
    const isTagSearch = cleanQuery.startsWith("#") && cleanQuery.length > 1;
    const ftsParam = isTagSearch ? null : cleanQuery || null;

    const savesBefore = this.shownSaves;
    const [activeList, allActive, trashedList] = await Promise.all([
      api.listNotes(this.hooks.getSelectedFolderId(), ftsParam),
      this.hooks.getSelectedFolderId() || ftsParam ? api.listNotes(null, null) : Promise.resolve(null),
      api.listTrashedNotes(),
    ]);

    if (this.shownSaves !== savesBefore) return this.refresh();

    const tagQuery = cleanQuery.slice(1).toLocaleLowerCase("es-ES");
    this.notes = isTagSearch
      ? activeList.filter((n) => n.tags.some((t) => t.includes(tagQuery)))
      : activeList;
    this.allNotes = allActive ?? activeList;
    this.trashedNotes = trashedList;

    const badge = this.root.querySelector("#trash-count-badge");
    if (badge) badge.textContent = String(this.trashedNotes.length);

    this.headingEl.textContent = this.viewingTrash
      ? "Papelera"
      : this.selectedTag
        ? `Notas · #${this.selectedTag}`
        : "Notas";
    this.emptyTrashBtnEl.classList.toggle(
      "hidden",
      !this.viewingTrash || this.trashedNotes.length === 0
    );

    this.renderTags();
    this.render();
    this.hooks.onRefreshed();
  }

  /** Updates only the saved note: reading and drawing every note again would interrupt typing. */
  public async showSaved(saved: Note): Promise<void> {
    const cached = this.allNotes.find((n) => n.id === saved.id);
    if (!cached || this.viewingTrash || this.searchQuery.trim()) return this.refresh();
    this.shownSaves++;

    // Folder, pin and lock have their own commands and may have changed during the write
    const { folderId, isPinned, isLocked } = cached;
    const summary = { ...summarizeNote(saved), folderId, isPinned, isLocked };
    const update = (list: NoteSummary[]) => list.map((n) => (n.id === saved.id ? summary : n));
    this.notes = update(this.notes);
    this.allNotes = update(this.allNotes).sort(
      (a, b) => Number(b.isPinned) - Number(a.isPinned) || b.updatedAt.localeCompare(a.updatedAt)
    );

    if (cached.tags.join() !== summary.tags.join()) this.renderTags();
    this.updateNoteCard(saved.id);
    this.hooks.onSavedShown(saved.id, cached.title !== summary.title);
  }

  /** Draws one card again, in the position it has now. */
  private updateNoteCard(noteId: string): void {
    const items = this.visibleNotes();
    const index = items.findIndex((n) => n.id === noteId);
    const old = this.findNoteCard(noteId);
    if (index < 0 && !old) return;
    if (index < 0 || !old) return this.render();

    const hadFocus = old === document.activeElement;
    const next = this.listEl.children[index];
    const holder = document.createElement("template");
    holder.innerHTML = this.noteCardHtml(items[index]).trim();
    const card = holder.content.firstElementChild as HTMLElement;
    if (next === old) {
      old.replaceWith(card);
    } else {
      old.remove();
      this.listEl.insertBefore(card, this.listEl.children[index] ?? null);
    }
    if (hadFocus) card.focus({ preventScroll: true });
  }

  private findNoteCard(noteId: string): HTMLElement | null {
    return this.listEl.querySelector<HTMLElement>(`[data-note-id="${noteId}"]`);
  }

  public markActive(): void {
    const old = this.listEl.querySelector(".note-card.active");
    old?.classList.remove("active");
    old?.removeAttribute("aria-current");
    const activeId = this.hooks.getActiveNoteId();
    const card = activeId ? this.findNoteCard(activeId) : null;
    card?.classList.add("active");
    card?.setAttribute("aria-current", "true");
  }

  /** Notes of the current view, with its filters and order. */
  private visibleNotes(): NoteSummary[] {
    let items = [...(this.viewingTrash ? this.trashedNotes : this.notes)];
    if (!this.viewingTrash && this.selectedTag) {
      items = items.filter((n) => n.tags.includes(this.selectedTag!));
    }

    if (!this.viewingTrash && this.quickFilter !== "all") {
      items = items.filter((n) => {
        switch (this.quickFilter) {
          case "rich":
            return n.editorMode !== "plain";
          case "plain":
            return n.editorMode === "plain";
          case "tasks":
            return n.hasTasks;
          case "encrypted":
            return n.isEncrypted;
          default:
            return true;
        }
      });
    }

    if (!this.viewingTrash) {
      items.sort((a, b) => {
        if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
        switch (this.sortBy) {
          case "created":
            return b.createdAt.localeCompare(a.createdAt);
          case "title":
            return (a.title || "").localeCompare(b.title || "", "es", { sensitivity: "base" });
          case "mode":
            if (a.editorMode !== b.editorMode) return a.editorMode === "plain" ? 1 : -1;
            return b.updatedAt.localeCompare(a.updatedAt);
          default:
            return b.updatedAt.localeCompare(a.updatedAt);
        }
      });
    }

    return items;
  }

  public render(): void {
    const items = this.visibleNotes();
    if (items.length === 0) {
      this.listEl.innerHTML = `<div class="list-empty">${
        this.viewingTrash
          ? "La papelera está vacía."
          : `No hay notas ${this.searchQuery || this.selectedTag || this.quickFilter !== "all" ? "que coincidan" : "en esta vista"}.`
      }</div>`;
      return;
    }

    this.listEl.innerHTML = items.map((n) => this.noteCardHtml(n)).join("");
  }

  private noteCardHtml(n: NoteSummary): string {
    const active = this.hooks.getActiveNoteId() === n.id;
    const folder = n.folderId ? this.hooks.getFolders().find((f) => f.id === n.folderId) : null;
    const snippet = n.isEncrypted
      ? "Contenido cifrado"
      : (n.excerpt || "Sin contenido").slice(0, 88);
    const modeBadge = n.isEncrypted
      ? `<span class="note-mode-badge note-enc-badge" title="Nota cifrada (Argon2id + AES-256-GCM)">${icons.shieldLock(10)}</span>`
      : n.editorMode === "plain"
        ? `<span class="note-mode-badge" title="Nota en Estilo Básico (${escapeHtml(n.plainLanguage)})">${escapeHtml(getPlainLanguageBadge(n.plainLanguage))}</span>`
        : "";
    const lockIcon =
      n.isLocked && !n.isEncrypted
        ? `<span class="lock-inline" title="Solo lectura">${icons.lock(11)}</span>`
        : "";
    return `
      <div class="note-card ${active ? "active" : ""}" data-note-id="${n.id}" draggable="${!n.deletedAt}" tabindex="0" role="button"${active ? ' aria-current="true"' : ""}>
        <div class="note-card-top">
          <span class="note-card-title">${n.isPinned ? `<span class="pin-inline" title="Fijada">${icons.pin(12)}</span>` : ""}${lockIcon}${escapeHtml(n.title || "Sin título")}</span>
          ${modeBadge}
        </div>
        <div class="note-card-meta">
          <span class="note-date">${escapeHtml(formatRelativeDateEs(n.deletedAt ?? n.updatedAt))}</span>
          <span class="note-card-snippet">${escapeHtml(snippet)}</span>
          ${folder ? `<span class="dot" style="background:${escapeHtml(folder.color)}" title="${escapeHtml(folder.name)}"></span><span class="sr-only">Carpeta ${escapeHtml(folder.name)}</span>` : ""}
        </div>
      </div>
    `;
  }

  /** One listener for all the cards, so that a single one can be drawn again. */
  private bindList(): void {
    const list = this.listEl;
    const cardOf = (e: Event) => (e.target as Element).closest<HTMLElement>("[data-note-id]");
    list.addEventListener("click", (e) => {
      const card = cardOf(e);
      if (card) void this.hooks.onSelectNote(card.dataset.noteId!);
    });
    list.addEventListener("keydown", (e) => {
      const card = cardOf(e);
      if (!card || (e.key !== "Enter" && e.key !== " ")) return;
      e.preventDefault();
      void this.hooks.onSelectNote(card.dataset.noteId!);
    });
    list.addEventListener("contextmenu", (e) => {
      const card = cardOf(e);
      if (!card) return;
      e.preventDefault();
      const note = this.shownPool().find((n) => n.id === card.dataset.noteId);
      if (note) this.hooks.onContextMenu(note, e.clientX, e.clientY);
    });
    list.addEventListener("dragstart", (e) => {
      const card = cardOf(e);
      if (!card) return;
      if (card.getAttribute("draggable") !== "true") {
        e.preventDefault();
        return;
      }
      e.dataTransfer?.setData("application/x-minerva-note", card.dataset.noteId!);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
      card.classList.add("dragging");
    });
    list.addEventListener("dragend", (e) => cardOf(e)?.classList.remove("dragging"));
  }

  private bindFilters(): void {
    const filterBar = this.root.querySelector<HTMLElement>("#notes-filter-bar")!;
    const filterBtn = this.root.querySelector<HTMLButtonElement>("#btn-toggle-filters")!;
    filterBtn.addEventListener("click", () => {
      const open = filterBar.classList.toggle("hidden") === false;
      filterBtn.setAttribute("aria-expanded", String(open));
    });
    // With the bar closed, the button shows that the list is not the usual one
    const markFilters = () => {
      const changed = this.sortBy !== "updated" || this.quickFilter !== "all";
      filterBtn.classList.toggle("active", changed);
      filterBtn.title = changed ? "Ordenar y filtrar (hay ajustes activos)" : "Ordenar y filtrar";
    };

    const sortSelect = this.root.querySelector<HTMLSelectElement>("#notes-sort-select")!;
    sortSelect.addEventListener("change", () => {
      this.sortBy = sortSelect.value as SortBy;
      markFilters();
      this.render();
    });
    const filterSelect = this.root.querySelector<HTMLSelectElement>("#notes-filter-select")!;
    filterSelect.addEventListener("change", () => {
      this.quickFilter = filterSelect.value as QuickFilter;
      markFilters();
      this.render();
    });
    this.root.querySelector("#btn-clear-tag")!.addEventListener("click", () => {
      this.selectedTag = null;
      this.renderTags();
      this.render();
    });
    this.searchInputEl.addEventListener("input", () => {
      this.searchQuery = this.searchInputEl.value;
      if (this.viewingTrash) {
        this.viewingTrash = false;
        this.hooks.onTrashLeft();
      }
      if (this.searchTimer) window.clearTimeout(this.searchTimer);
      this.searchTimer = window.setTimeout(() => void this.refresh(), 180);
    });
  }
}
