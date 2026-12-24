import { api } from "../api";
import type { Folder } from "../types";
import { escapeHtml } from "../utils/date";
import { confirmDialog, folderDialog, showStatusToast } from "../utils/dialogs";
import { icons } from "../utils/icons";

export interface FolderListHooks {
  isViewingTrash: () => boolean;
  onTrashLeft: () => void;
  getActiveFolderId: () => string | null | undefined;
  onMoveNote: (noteId: string, folderId: string | null) => Promise<void>;
  refreshNotes: () => Promise<void>;
  renderNotes: () => void;
}

/** Folders of the sidebar and the folder selector of the open note. */
export class FolderListController {
  public folders: Folder[] = [];
  /** Null for all the notes. */
  public selectedId: string | null = null;
  private root: HTMLElement;
  private hooks: FolderListHooks;
  private listEl: HTMLElement;
  private noteFolderSelectEl: HTMLSelectElement;

  constructor(root: HTMLElement, hooks: FolderListHooks) {
    this.root = root;
    this.hooks = hooks;
    this.listEl = root.querySelector("#folder-list")!;
    this.noteFolderSelectEl = root.querySelector("#note-folder-select")!;
    root.querySelector("#btn-add-folder")!.addEventListener("click", () => void this.promptCreate());
  }

  public async load(): Promise<void> {
    this.folders = await api.listFolders();
    this.render();
  }

  private buildTree(): Array<{ folder: Folder; depth: number }> {
    const byParent = new Map<string | null, Folder[]>();
    const validIds = new Set(this.folders.map((f) => f.id));
    for (const f of this.folders) {
      const pid = f.parentId && validIds.has(f.parentId) ? f.parentId : null;
      const list = byParent.get(pid) ?? [];
      list.push(f);
      byParent.set(pid, list);
    }
    const ordered: Array<{ folder: Folder; depth: number }> = [];
    const visited = new Set<string>();
    const walk = (pid: string | null, depth: number) => {
      for (const f of byParent.get(pid) ?? []) {
        if (visited.has(f.id)) continue;
        visited.add(f.id);
        ordered.push({ folder: f, depth });
        walk(f.id, Math.min(2, depth + 1));
      }
    };
    walk(null, 0);
    return ordered;
  }

  public render(): void {
    this.root.querySelector("#btn-toggle-trash")!.classList.toggle("active", this.hooks.isViewingTrash());
    const tree = this.buildTree();
    const rowAttrs = (id: string | null) =>
      !this.hooks.isViewingTrash() && this.selectedId === id
        ? `class="side-row active" aria-current="true"`
        : `class="side-row"`;
    const rows: string[] = [
      `<div class="folder-row"><button ${rowAttrs(null)} data-folder="">${icons.notes(16)} <span class="side-row-label">Todas las notas</span></button></div>`,
      ...tree.map(
        ({ folder: f, depth }) => `
          <div class="folder-row ${depth > 0 ? `folder-depth-${depth}` : ""}">
            <button ${rowAttrs(f.id)} data-folder="${f.id}" title="${escapeHtml(f.name)}">
              <span class="folder-icon" style="color:${escapeHtml(f.color)}">${icons.folderOpen(16)}</span>
              <span class="side-row-label">${escapeHtml(f.name)}</span>
            </button>
            <button type="button" class="folder-more-btn" data-folder-menu="${f.id}" title="Opciones de carpeta" aria-label="Opciones de ${escapeHtml(f.name)}">${icons.moreHorizontal(15)}</button>
            <div class="folder-action-menu hidden" data-folder-popover="${f.id}">
              <button type="button" data-edit-folder="${f.id}">${icons.edit(12)} <span>Renombrar / subcarpeta</span></button>
              <button type="button" class="danger-link" data-del-folder="${f.id}">${icons.trash(12)} <span>Eliminar</span></button>
            </div>
          </div>`
      ),
    ];
    this.listEl.innerHTML = rows.join("");

    this.listEl.querySelectorAll<HTMLButtonElement>("[data-folder]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        this.hooks.onTrashLeft();
        this.selectedId = btn.dataset.folder || null;
        this.render();
        await this.hooks.refreshNotes();
      });

      btn.addEventListener("dragover", (e) => {
        if (!e.dataTransfer?.types.includes("application/x-minerva-note")) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        btn.classList.add("drop-target");
      });
      btn.addEventListener("dragleave", () => {
        btn.classList.remove("drop-target");
      });
      btn.addEventListener("drop", (e) => {
        btn.classList.remove("drop-target");
        const noteId = e.dataTransfer?.getData("application/x-minerva-note");
        if (!noteId) return;
        e.preventDefault();
        const targetFolderId = btn.dataset.folder || null;
        void this.hooks.onMoveNote(noteId, targetFolderId);
      });
    });

    this.listEl.querySelectorAll<HTMLButtonElement>("[data-folder-menu]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const id = btn.dataset.folderMenu!;
        const menu = this.listEl.querySelector<HTMLElement>(`[data-folder-popover="${id}"]`)!;
        const willOpen = menu.classList.contains("hidden");
        this.listEl
          .querySelectorAll(".folder-action-menu")
          .forEach((m) => m.classList.add("hidden"));
        menu.classList.toggle("hidden", !willOpen);
      });
    });

    this.listEl.querySelectorAll<HTMLButtonElement>("[data-edit-folder]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const id = btn.dataset.editFolder!;
        const f = this.folders.find((x) => x.id === id);
        if (!f) return;
        const res = await folderDialog(
          { id: f.id, name: f.name, color: f.color, parentId: f.parentId },
          this.folders
        );
        if (!res) return;
        try {
          await api.updateFolder(id, res.name, res.color, res.parentId);
          this.folders = await api.listFolders();
          this.render();
          this.hooks.renderNotes();
          showStatusToast(`Carpeta actualizada a "${res.name}"`, "success");
        } catch (err) {
          showStatusToast(String(err), "error");
        }
      });
    });

    this.listEl.querySelectorAll<HTMLButtonElement>("[data-del-folder]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const id = btn.dataset.delFolder!;
        const f = this.folders.find((x) => x.id === id);
        if (!f) return;
        const ok = await confirmDialog({
          title: "Eliminar carpeta",
          message: `¿Eliminar la carpeta "${f.name}"? Las notas que contiene se conservarán en "Todas las notas".`,
          confirmText: "Eliminar carpeta",
          danger: true,
        });
        if (!ok) return;
        await api.deleteFolder(id);
        if (this.selectedId === id) this.selectedId = null;
        this.folders = await api.listFolders();
        this.render();
        await this.hooks.refreshNotes();
        showStatusToast(`Carpeta "${f.name}" eliminada`, "info");
      });
    });

    const currentFolder = this.hooks.getActiveFolderId() ?? "";
    // The tree is in order, so the parents of each folder are the ones seen just before it
    const path: string[] = [];
    this.noteFolderSelectEl.innerHTML = [
      `<option value="">Sin carpeta</option>`,
      ...tree.map(({ folder: f, depth }) => {
        path.splice(depth, path.length, f.name);
        return `<option value="${f.id}" ${currentFolder === f.id ? "selected" : ""}>${escapeHtml(path.join(" / "))}</option>`;
      }),
    ].join("");
  }

  private async promptCreate(): Promise<void> {
    const res = await folderDialog(
      { name: "", color: "#2563EB", parentId: this.selectedId },
      this.folders
    );
    if (!res) return;
    try {
      await api.createFolder(res.name, res.color, res.parentId);
      this.folders = await api.listFolders();
      this.render();
      showStatusToast(`Carpeta "${res.name}" creada`, "success");
    } catch (err) {
      showStatusToast(String(err), "error");
    }
  }
}
