import { api } from "../api";
import {
  CATEGORY_PRESETS,
  type ExportFormat,
  type ExportResult,
  type Folder,
  type NoteEditorMode,
} from "../types";
import { escapeHtml, formatBytes } from "./date";
import { icons } from "./icons";
import { PLAIN_LANGUAGES } from "../editor/plainEditor";

export interface ConfirmDialogOptions {
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
}

export interface StatusToastOptions {
  actionLabel?: string;
  onAction?: () => void;
  durationMs?: number;
}

export function friendlyErrorMessage(err: unknown): string {
  const raw = String(err ?? "Error inesperado").replace(/^Error:\s*/i, "");
  const low = raw.toLowerCase();
  if (low.includes("os error 32") || low.includes("being used by another process")) {
    return "El archivo está abierto en otro programa (por ejemplo Word o un lector PDF). Ciérralo e inténtalo de nuevo.";
  }
  if (low.includes("os error 5") || low.includes("access is denied") || low.includes("permission denied")) {
    return "No hay permisos de escritura en esa carpeta. Prueba guardando en Documentos\\Minerva.";
  }
  if (low.includes("sqlite_busy") || low.includes("database is locked")) {
    return "La base de datos está ocupada en este momento. Reintenta en unos segundos.";
  }
  if (low.includes("printtopdf")) {
    return "No se pudo generar el PDF directo. Comprueba que la ruta destino sea válida o usa Imprimir.";
  }
  return raw;
}

export function confirmDialog(opts: ConfirmDialogOptions): Promise<boolean> {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    overlay.innerHTML = `
      <div class="modal-card modal-card-sm" role="alertdialog" aria-modal="true">
        <div class="modal-header">
          <h3>${escapeHtml(opts.title)}</h3>
          <button class="icon-btn-xs" data-cancel title="Cerrar">${icons.close(14)}</button>
        </div>
        <div class="modal-body">
          <p class="dialog-message">${escapeHtml(opts.message)}</p>
          <div class="modal-footer">
            <span></span>
            <div class="modal-footer-right">
              <button class="btn btn-ghost" data-cancel>${escapeHtml(opts.cancelText ?? "Cancelar")}</button>
              <button class="btn ${opts.danger ? "btn-danger" : "btn-primary"}" data-confirm>${escapeHtml(opts.confirmText ?? "Confirmar")}</button>
            </div>
          </div>
        </div>
      </div>
    `;

    const cleanup = (result: boolean) => {
      document.removeEventListener("keydown", onKey);
      overlay.remove();
      resolve(result);
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") cleanup(false);
    };

    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) cleanup(false);
    });
    overlay.querySelectorAll("[data-cancel]").forEach((el) => {
      el.addEventListener("click", () => cleanup(false));
    });
    overlay.querySelector("[data-confirm]")!.addEventListener("click", () => cleanup(true));

    document.addEventListener("keydown", onKey);
    document.body.appendChild(overlay);
    overlay.querySelector<HTMLButtonElement>("[data-confirm]")?.focus();
  });
}

/** Asks what to do with edits that could not be saved. Null keeps the note open. */
export function unsavedNoteDialog(title: string): Promise<"retry" | "copy" | "discard" | null> {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    overlay.innerHTML = `
      <div class="modal-card modal-card-sm" role="alertdialog" aria-modal="true" aria-labelledby="unsaved-title" aria-describedby="unsaved-desc">
        <div class="modal-header">
          <h3 id="unsaved-title">No se pudo guardar la nota</h3>
          <button type="button" class="icon-btn-xs" data-choice="" title="Cerrar" aria-label="Cerrar">${icons.close(14)}</button>
        </div>
        <div class="modal-body">
          <p class="dialog-message" id="unsaved-desc">Los últimos cambios de "${escapeHtml(title)}" no están guardados. Si los descartas, se perderán.</p>
          <div class="modal-footer">
            <button type="button" class="btn btn-danger-ghost" data-choice="discard">Descartar cambios</button>
            <div class="modal-footer-right">
              <button type="button" class="btn btn-ghost" data-choice="copy">Copiar texto</button>
              <button type="button" class="btn btn-primary" data-choice="retry">Reintentar</button>
            </div>
          </div>
        </div>
      </div>
    `;

    const cleanup = (result: "retry" | "copy" | "discard" | null) => {
      document.removeEventListener("keydown", onKey);
      overlay.remove();
      resolve(result);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") cleanup(null);
    };

    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) cleanup(null);
    });
    overlay.querySelectorAll<HTMLButtonElement>("[data-choice]").forEach((btn) => {
      btn.addEventListener("click", () => {
        cleanup((btn.dataset.choice || null) as "retry" | "copy" | "discard" | null);
      });
    });

    document.addEventListener("keydown", onKey);
    document.body.appendChild(overlay);
    overlay.querySelector<HTMLButtonElement>('[data-choice="retry"]')?.focus();
  });
}

export function folderDialog(
  initial?: { id?: string; name: string; color: string; parentId?: string | null },
  allFolders: Folder[] = []
): Promise<{ name: string; color: string; parentId: string | null } | null> {
  return new Promise((resolve) => {
    const isEdit = Boolean(initial?.name);
    let selectedColor = initial?.color || CATEGORY_PRESETS[0].color;
    const selectedParent = initial?.parentId ?? "";

    // Compute depth and disallow self/descendants or depth >= 2 as parent (max 3 levels total)
    const byId = new Map(allFolders.map((f) => [f.id, f]));
    const getDepth = (id: string): number => {
      let d = 0;
      let cur = byId.get(id);
      const seen = new Set<string>();
      while (cur?.parentId && !seen.has(cur.id)) {
        seen.add(cur.id);
        d += 1;
        cur = byId.get(cur.parentId);
      }
      return d;
    };
    const isDescendantOf = (candidateId: string, ancestorId: string): boolean => {
      let cur = byId.get(candidateId);
      const seen = new Set<string>();
      while (cur?.parentId && !seen.has(cur.id)) {
        if (cur.parentId === ancestorId) return true;
        seen.add(cur.id);
        cur = byId.get(cur.parentId);
      }
      return false;
    };

    const validParents = allFolders.filter((f) => {
      if (initial?.id && (f.id === initial.id || isDescendantOf(f.id, initial.id))) return false;
      return getDepth(f.id) < 2;
    });

    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    overlay.innerHTML = `
      <div class="modal-card modal-card-sm" role="dialog" aria-modal="true">
        <div class="modal-header">
          <h3>${isEdit ? "Editar carpeta" : "Nueva carpeta"}</h3>
          <button class="icon-btn-xs" data-cancel title="Cerrar">${icons.close(14)}</button>
        </div>
        <form class="modal-body" id="folder-dialog-form">
          <div class="form-field">
            <label for="fd-name">Nombre de la carpeta</label>
            <input id="fd-name" type="text" required maxlength="48" value="${escapeHtml(initial?.name ?? "")}" placeholder="Ej. Proyectos, Universidad, Compras..." />
          </div>
          ${
            validParents.length > 0
              ? `<div class="form-field">
                  <label for="fd-parent">Carpeta padre (opcional · subcarpeta)</label>
                  <select id="fd-parent">
                    <option value="">Ninguna (carpeta principal)</option>
                    ${validParents
                      .map((f) => {
                        const prefix = getDepth(f.id) > 0 ? "↳ " : "";
                        return `<option value="${f.id}" ${selectedParent === f.id ? "selected" : ""}>${prefix}${escapeHtml(f.name)}</option>`;
                      })
                      .join("")}
                  </select>
                </div>`
              : ""
          }
          <div class="form-field">
            <label>Color identificador</label>
            <div class="category-swatches">
              ${CATEGORY_PRESETS.map(
                (p) => `
                  <button type="button" class="cat-swatch ${selectedColor.toLowerCase() === p.color.toLowerCase() ? "active" : ""}" data-fd-color="${p.color}">
                    <span class="dot" style="background:${p.color}"></span>
                    <span>${p.name}</span>
                  </button>`
              ).join("")}
            </div>
          </div>
          <div class="modal-footer">
            <span></span>
            <div class="modal-footer-right">
              <button type="button" class="btn btn-ghost" data-cancel>Cancelar</button>
              <button type="submit" class="btn btn-primary">${isEdit ? "Guardar cambios" : "Crear carpeta"}</button>
            </div>
          </div>
        </form>
      </div>
    `;

    const cleanup = (val: { name: string; color: string; parentId: string | null } | null) => {
      document.removeEventListener("keydown", onKey);
      overlay.remove();
      resolve(val);
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") cleanup(null);
    };

    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) cleanup(null);
    });
    overlay.querySelectorAll("[data-cancel]").forEach((el) => {
      el.addEventListener("click", () => cleanup(null));
    });
    overlay.querySelectorAll<HTMLButtonElement>("[data-fd-color]").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedColor = btn.dataset.fdColor!;
        overlay.querySelectorAll("[data-fd-color]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
      });
    });

    const input = overlay.querySelector<HTMLInputElement>("#fd-name")!;
    overlay.querySelector<HTMLFormElement>("#folder-dialog-form")!.addEventListener("submit", (e) => {
      e.preventDefault();
      const name = input.value.trim();
      if (!name) return;
      const parentId =
        overlay.querySelector<HTMLSelectElement>("#fd-parent")?.value || null;
      cleanup({ name, color: selectedColor, parentId });
    });

    document.addEventListener("keydown", onKey);
    document.body.appendChild(overlay);
    input.focus();
    if (isEdit) input.select();
  });
}

export function linkDialog(currentUrl = ""): Promise<{ url: string; remove?: boolean } | null> {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    overlay.innerHTML = `
      <div class="modal-card modal-card-sm" role="dialog" aria-modal="true">
        <div class="modal-header">
          <h3>${currentUrl ? "Editar enlace" : "Insertar enlace"}</h3>
          <button class="icon-btn-xs" data-cancel title="Cerrar">${icons.close(14)}</button>
        </div>
        <form class="modal-body" id="link-dialog-form">
          <div class="form-field">
            <label for="ld-url">Dirección URL</label>
            <input id="ld-url" type="text" required placeholder="https://ejemplo.com" value="${escapeHtml(currentUrl)}" />
          </div>
          <div class="modal-footer">
            <div class="modal-footer-left">
              ${currentUrl ? `<button type="button" class="btn btn-danger-ghost" id="ld-remove">Quitar enlace</button>` : ""}
            </div>
            <div class="modal-footer-right">
              <button type="button" class="btn btn-ghost" data-cancel>Cancelar</button>
              <button type="submit" class="btn btn-primary">Aplicar</button>
            </div>
          </div>
        </form>
      </div>
    `;

    const cleanup = (val: { url: string; remove?: boolean } | null) => {
      document.removeEventListener("keydown", onKey);
      overlay.remove();
      resolve(val);
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") cleanup(null);
    };

    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) cleanup(null);
    });
    overlay.querySelectorAll("[data-cancel]").forEach((el) => {
      el.addEventListener("click", () => cleanup(null));
    });
    overlay.querySelector("#ld-remove")?.addEventListener("click", () => {
      cleanup({ url: "", remove: true });
    });

    const input = overlay.querySelector<HTMLInputElement>("#ld-url")!;
    overlay.querySelector<HTMLFormElement>("#link-dialog-form")!.addEventListener("submit", (e) => {
      e.preventDefault();
      let url = input.value.trim();
      if (!url) return;
      if (!/^(https?:\/\/|mailto:)/i.test(url)) {
        url = `https://${url}`;
      }
      cleanup({ url });
    });

    document.addEventListener("keydown", onKey);
    document.body.appendChild(overlay);
    input.focus();
    input.select();
  });
}

export function showStatusToast(
  message: string,
  variant: "info" | "success" | "error" = "info",
  options: StatusToastOptions = {}
): void {
  let host = document.querySelector<HTMLElement>("#status-toast-host");
  if (!host) {
    host = document.createElement("div");
    host.id = "status-toast-host";
    host.className = "status-toast-host";
    document.body.appendChild(host);
  }

  const hasAction = Boolean(options.actionLabel && options.onAction);
  const isError = variant === "error";
  const displayMsg = isError ? friendlyErrorMessage(message) : message;
  const duration = options.durationMs ?? (isError ? 7200 : hasAction ? 5600 : 3200);

  const toast = document.createElement("div");
  toast.className = `status-toast status-toast-${variant}${hasAction || isError ? " status-toast-interactive" : ""}`;
  toast.innerHTML = `
    <span class="status-toast-msg">${escapeHtml(displayMsg)}</span>
    ${hasAction ? `<button type="button" class="toast-mini-btn" data-toast-action>${escapeHtml(options.actionLabel!)}</button>` : ""}
    ${isError || hasAction ? `<button type="button" class="status-toast-close" data-toast-close title="Cerrar">${icons.close(12)}</button>` : ""}
  `;

  let removed = false;
  const dismiss = () => {
    if (removed) return;
    removed = true;
    toast.classList.add("fade-out");
    window.setTimeout(() => toast.remove(), 220);
  };

  const timer = window.setTimeout(dismiss, duration);

  toast.querySelector("[data-toast-action]")?.addEventListener("click", () => {
    window.clearTimeout(timer);
    dismiss();
    options.onAction?.();
  });
  toast.querySelector("[data-toast-close]")?.addEventListener("click", () => {
    window.clearTimeout(timer);
    dismiss();
  });

  host.appendChild(toast);
}

export function showExportSuccessToast(result: ExportResult, labelPrefix = "Exportado"): void {
  let host = document.querySelector<HTMLElement>("#status-toast-host");
  if (!host) {
    host = document.createElement("div");
    host.id = "status-toast-host";
    host.className = "status-toast-host";
    document.body.appendChild(host);
  }
  const filename = result.path.split(/[\\/]/).pop() || result.path;
  const sizeStr = result.bytesWritten > 0 ? ` (${formatBytes(result.bytesWritten)})` : "";
  const toast = document.createElement("div");
  toast.className = "status-toast status-toast-success status-toast-action";
  toast.innerHTML = `
    <div class="toast-action-text">${escapeHtml(labelPrefix)}: <strong>${escapeHtml(filename)}</strong>${escapeHtml(sizeStr)}</div>
    <div class="toast-action-btns">
      <button type="button" class="toast-mini-btn" data-open-file>Abrir archivo</button>
      <button type="button" class="toast-mini-btn" data-reveal-file>Mostrar en carpeta</button>
      <button type="button" class="status-toast-close" data-toast-close title="Cerrar">${icons.close(12)}</button>
    </div>
  `;

  const dismiss = () => {
    toast.classList.add("fade-out");
    window.setTimeout(() => toast.remove(), 240);
  };
  const timer = window.setTimeout(dismiss, 7000);

  toast.querySelector("[data-open-file]")!.addEventListener("click", () => {
    void api.openFileInOs(result.path).catch((e) => showStatusToast(String(e), "error"));
  });
  toast.querySelector("[data-reveal-file]")!.addEventListener("click", () => {
    void api.revealInFolder(result.path).catch((e) => showStatusToast(String(e), "error"));
  });
  toast.querySelector("[data-toast-close]")!.addEventListener("click", () => {
    window.clearTimeout(timer);
    dismiss();
  });

  host.appendChild(toast);
}

export function saveTemplateDialog(
  defaultName: string
): Promise<{ name: string; description: string; category: string } | null> {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    overlay.innerHTML = `
      <div class="modal-card modal-card-sm" role="dialog" aria-modal="true">
        <div class="modal-header">
          <h3>Guardar nota como plantilla</h3>
          <button class="icon-btn-xs" data-cancel title="Cerrar">${icons.close(14)}</button>
        </div>
        <form class="modal-body" id="tpl-save-form">
          <div class="form-field">
            <label for="tpl-name">Nombre de la plantilla</label>
            <input id="tpl-name" type="text" required maxlength="64" value="${escapeHtml(defaultName)}" placeholder="Ej. Informe semanal" />
          </div>
          <div class="form-field">
            <label for="tpl-category">Categoría</label>
            <input id="tpl-category" type="text" maxlength="32" value="Personalizada" placeholder="Trabajo, Estudio, Personal..." />
          </div>
          <div class="form-field">
            <label for="tpl-desc">Descripción breve (opcional)</label>
            <input id="tpl-desc" type="text" maxlength="120" placeholder="Para qué sirve esta plantilla..." />
          </div>
          <div class="modal-footer">
            <span></span>
            <div class="modal-footer-right">
              <button type="button" class="btn btn-ghost" data-cancel>Cancelar</button>
              <button type="submit" class="btn btn-primary">Guardar plantilla</button>
            </div>
          </div>
        </form>
      </div>
    `;

    const cleanup = (val: { name: string; description: string; category: string } | null) => {
      document.removeEventListener("keydown", onKey);
      overlay.remove();
      resolve(val);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") cleanup(null);
    };
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) cleanup(null);
    });
    overlay.querySelectorAll("[data-cancel]").forEach((el) => {
      el.addEventListener("click", () => cleanup(null));
    });
    const nameInput = overlay.querySelector<HTMLInputElement>("#tpl-name")!;
    overlay.querySelector<HTMLFormElement>("#tpl-save-form")!.addEventListener("submit", (e) => {
      e.preventDefault();
      const name = nameInput.value.trim();
      if (!name) return;
      const category =
        overlay.querySelector<HTMLInputElement>("#tpl-category")!.value.trim() || "Personalizada";
      const description = overlay.querySelector<HTMLInputElement>("#tpl-desc")!.value.trim();
      cleanup({ name, description, category });
    });
    document.addEventListener("keydown", onKey);
    document.body.appendChild(overlay);
    nameInput.focus();
    nameInput.select();
  });
}

export function batchExportDialog(
  folders: Folder[],
  defaultFolderId: string | null
): Promise<{
  folderId: string | null;
  format: Exclude<ExportFormat, "pdf">;
  asZip: boolean;
} | null> {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    overlay.innerHTML = `
      <div class="modal-card modal-card-sm" role="dialog" aria-modal="true">
        <div class="modal-header">
          <h3>Exportación en lote</h3>
          <button class="icon-btn-xs" data-cancel title="Cerrar">${icons.close(14)}</button>
        </div>
        <form class="modal-body" id="batch-exp-form">
          <div class="form-field">
            <label for="be-scope">Notas a exportar</label>
            <select id="be-scope">
              <option value="">Todas las notas activas</option>
              ${folders
                .map(
                  (f) =>
                    `<option value="${f.id}" ${defaultFolderId === f.id ? "selected" : ""}>Carpeta: ${escapeHtml(f.name)}</option>`
                )
                .join("")}
            </select>
          </div>
          <div class="form-field">
            <label for="be-format">Formato de los archivos</label>
            <select id="be-format">
              <option value="md">Markdown (.md)</option>
              <option value="docx">Microsoft Word (.docx)</option>
              <option value="odt">OpenDocument Text (.odt)</option>
              <option value="html">HTML autónomo (.html)</option>
              <option value="txt">Texto plano (.txt)</option>
            </select>
          </div>
          <label class="checkbox-inline">
            <input type="checkbox" id="be-zip" checked />
            <span>Empaquetar en un archivo .zip dentro de la carpeta de exportaciones</span>
          </label>
          <div class="modal-footer">
            <span></span>
            <div class="modal-footer-right">
              <button type="button" class="btn btn-ghost" data-cancel>Cancelar</button>
              <button type="submit" class="btn btn-primary">Exportar ahora</button>
            </div>
          </div>
        </form>
      </div>
    `;

    const cleanup = (
      val: { folderId: string | null; format: Exclude<ExportFormat, "pdf">; asZip: boolean } | null
    ) => {
      document.removeEventListener("keydown", onKey);
      overlay.remove();
      resolve(val);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") cleanup(null);
    };
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) cleanup(null);
    });
    overlay.querySelectorAll("[data-cancel]").forEach((el) => {
      el.addEventListener("click", () => cleanup(null));
    });
    overlay.querySelector<HTMLFormElement>("#batch-exp-form")!.addEventListener("submit", (e) => {
      e.preventDefault();
      const folderId = overlay.querySelector<HTMLSelectElement>("#be-scope")!.value || null;
      const format = overlay.querySelector<HTMLSelectElement>("#be-format")!
        .value as Exclude<ExportFormat, "pdf">;
      const asZip = overlay.querySelector<HTMLInputElement>("#be-zip")!.checked;
      cleanup({ folderId, format, asZip });
    });
    document.addEventListener("keydown", onKey);
    document.body.appendChild(overlay);
  });
}

export interface NewNoteStyleChoice {
  mode: NoteEditorMode;
  plainLanguage: string;
  remember: boolean;
}

export function newNoteStyleDialog(): Promise<NewNoteStyleChoice | null> {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    overlay.innerHTML = `
      <div class="modal-card modal-card-md" role="dialog" aria-modal="true" aria-label="Elegir estilo de nueva nota">
        <div class="modal-header">
          <div class="modal-title-inline">
            ${icons.notes(16)}
            <h3>¿Cómo quieres crear esta nota en blanco?</h3>
          </div>
          <button type="button" class="icon-btn-xs" data-cancel title="Cerrar (Esc)">${icons.close(15)}</button>
        </div>
        <div class="modal-body">
          <div class="note-style-cards">
            <div class="note-style-card" data-pick-mode="plain" tabindex="0" role="button">
              <div class="nsc-head">
                <span class="nsc-icon nsc-icon-plain">${icons.terminal(20)}</span>
                <kbd class="palette-kbd">1</kbd>
              </div>
              <h4>Estilo Básico · Texto y Código</h4>
              <p>Ligero y directo, al estilo <strong>Notepad++</strong>: números de línea, resaltado de sintaxis, indentación con Tab, ajuste de línea y operaciones de líneas.</p>
              <div class="nsc-lang-row" data-stop-pick>
                <label for="nsc-plain-lang">Sintaxis inicial:</label>
                <select id="nsc-plain-lang" class="select-compact-xs">
                  ${PLAIN_LANGUAGES.map(
                    (l) => `<option value="${l.value}">${escapeHtml(l.label)}</option>`
                  ).join("")}
                </select>
              </div>
              <span class="nsc-cta">Crear nota básica →</span>
            </div>

            <div class="note-style-card" data-pick-mode="rich" tabindex="0" role="button">
              <div class="nsc-head">
                <span class="nsc-icon nsc-icon-rich">${icons.notes(20)}</span>
                <kbd class="palette-kbd">2</kbd>
              </div>
              <h4>Estilo Completo · Documento</h4>
              <p>Edición enriquecida al estilo <strong>MS Word / Google Docs</strong>: tipografía, encabezados, tablas, imágenes, listas de tareas, esquema y menú <code>/</code>.</p>
              <div class="nsc-badges">
                <span>Tipografía</span><span>Tablas</span><span>Imágenes</span><span>Checklists</span>
              </div>
              <span class="nsc-cta">Crear documento completo →</span>
            </div>
          </div>

          <label class="checkbox-inline nsc-remember-row">
            <input type="checkbox" id="nsc-remember" />
            <span>Usar siempre mi elección al crear notas en blanco (puedes cambiarlo luego en Preferencias)</span>
          </label>
        </div>
      </div>
    `;

    const langSelect = overlay.querySelector<HTMLSelectElement>("#nsc-plain-lang")!;
    const rememberCheck = overlay.querySelector<HTMLInputElement>("#nsc-remember")!;

    const cleanup = (val: NewNoteStyleChoice | null) => {
      document.removeEventListener("keydown", onKey);
      overlay.remove();
      resolve(val);
    };

    const pick = (mode: NoteEditorMode) => {
      cleanup({
        mode,
        plainLanguage: langSelect.value || "plaintext",
        remember: rememberCheck.checked,
      });
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        cleanup(null);
        return;
      }
      if (document.activeElement === langSelect) return;
      if (e.key === "1") {
        e.preventDefault();
        pick("plain");
      } else if (e.key === "2") {
        e.preventDefault();
        pick("rich");
      }
    };

    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) cleanup(null);
    });
    overlay.querySelectorAll("[data-cancel]").forEach((el) => {
      el.addEventListener("click", () => cleanup(null));
    });
    overlay.querySelectorAll<HTMLElement>("[data-stop-pick]").forEach((el) => {
      el.addEventListener("click", (e) => e.stopPropagation());
    });
    overlay.querySelectorAll<HTMLElement>("[data-pick-mode]").forEach((card) => {
      const mode = card.dataset.pickMode as NoteEditorMode;
      card.addEventListener("click", () => pick(mode));
      card.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          pick(mode);
        }
      });
    });

    document.addEventListener("keydown", onKey);
    document.body.appendChild(overlay);
    overlay.querySelector<HTMLElement>('[data-pick-mode="rich"]')?.focus();
  });
}

export function openShortcutsHelpModal(): void {
  const existing = document.querySelector("#minerva-help-overlay");
  if (existing) {
    existing.remove();
    return;
  }

  const overlay = document.createElement("div");
  overlay.id = "minerva-help-overlay";
  overlay.className = "modal-overlay";
  overlay.innerHTML = `
    <div class="modal-card modal-card-md" role="dialog" aria-modal="true" aria-label="Guía rápida y atajos de teclado">
      <div class="modal-header">
        <div class="modal-title-inline">
          ${icons.helpCircle(16)}
          <h3>Guía rápida y atajos de Minerva</h3>
        </div>
        <button type="button" class="icon-btn-xs" data-help-close title="Cerrar">${icons.close(15)}</button>
      </div>
      <div class="modal-body help-modal-body">
        <div class="help-section">
          <h4>Navegación general</h4>
          <div class="help-shortcuts-grid">
            <span>Paleta rápida (notas, eventos y acciones)</span><kbd class="palette-kbd">Ctrl + K</kbd>
            <span>Ir a Notas / Ir a Agenda</span><span><kbd class="palette-kbd">Ctrl + 1</kbd> / <kbd class="palette-kbd">Ctrl + 2</kbd></span>
            <span>Nueva nota o recordatorio</span><kbd class="palette-kbd">Ctrl + N</kbd>
            <span>Mostrar u ocultar panel lateral</span><kbd class="palette-kbd">Ctrl + \\</kbd>
            <span>Modo enfoque sin distracciones</span><kbd class="palette-kbd">Ctrl + Shift + \\</kbd>
            <span>Abrir esta guía de ayuda</span><kbd class="palette-kbd">F1</kbd>
          </div>
        </div>

        <div class="help-section">
          <h4>Editor de notas y productividad</h4>
          <div class="help-shortcuts-grid">
            <span>Guardar y crear instantánea de versión</span><kbd class="palette-kbd">Ctrl + S</kbd>
            <span>Buscar y reemplazar (Aa, palabra, Regex)</span><kbd class="palette-kbd">Ctrl + F</kbd>
            <span>Buscar en todas las notas (FTS5 con contexto)</span><kbd class="palette-kbd">Ctrl + Shift + F</kbd>
            <span>Cambiar entre pestañas de notas abiertas</span><kbd class="palette-kbd">Ctrl + Tab</kbd>
            <span>Pegar sin formato (solo texto)</span><kbd class="palette-kbd">Ctrl + Shift + V</kbd>
            <span>Copiar y aplicar formato (Brocha)</span><span><kbd class="palette-kbd">Ctrl+Alt+C</kbd> / <kbd class="palette-kbd">V</kbd></span>
            <span>Mover línea / bloque arriba o abajo</span><span><kbd class="palette-kbd">Alt + ↑</kbd> / <kbd class="palette-kbd">↓</kbd></span>
            <span>Duplicar línea o selección</span><kbd class="palette-kbd">Ctrl + D</kbd>
            <span>Mostrar u ocultar Esquema del documento</span><kbd class="palette-kbd">Ctrl + Shift + O</kbd>
            <span>Abrir Historial de versiones</span><kbd class="palette-kbd">Ctrl + Shift + H</kbd>
            <span>Zoom del documento (acercar / alejar / 100%)</span><span><kbd class="palette-kbd">Ctrl + +</kbd> / <kbd class="palette-kbd">−</kbd> / <kbd class="palette-kbd">0</kbd></span>
          </div>
        </div>

        <div class="help-section">
          <h4>Comandos rápidos al escribir</h4>
          <div class="help-tips-list">
            <div><code>/</code> en una línea vacía abre el menú de bloques (títulos, listas, tablas, código, fecha).</div>
            <div><code>[[</code> enlaza con otra nota o crea una nota nueva conectada.</div>
            <div><code>#etiqueta</code> clasifica notas y permite filtrarlas desde el panel izquierdo.</div>
            <div>En listas de tareas, pulsa el icono de calendario a la derecha para agendar un recordatorio vinculado.</div>
          </div>
        </div>
      </div>
    </div>
  `;

  const close = () => {
    document.removeEventListener("keydown", onKey);
    overlay.remove();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") close();
  };
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) close();
  });
  overlay.querySelector("[data-help-close]")!.addEventListener("click", close);
  document.addEventListener("keydown", onKey);
  document.body.appendChild(overlay);
}
