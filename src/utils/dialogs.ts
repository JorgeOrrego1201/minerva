import { api } from "../api";
import { CATEGORY_PRESETS, type ExportFormat, type ExportResult, type Folder } from "../types";
import { escapeHtml, formatBytes } from "./date";

export interface ConfirmDialogOptions {
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
}

export function confirmDialog(opts: ConfirmDialogOptions): Promise<boolean> {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    overlay.innerHTML = `
      <div class="modal-card modal-card-sm" role="alertdialog" aria-modal="true">
        <div class="modal-header">
          <h3>${escapeHtml(opts.title)}</h3>
          <button class="icon-btn-xs" data-cancel title="Cerrar">✕</button>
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

export function folderDialog(): Promise<{ name: string; color: string } | null> {
  return new Promise((resolve) => {
    let selectedColor = CATEGORY_PRESETS[0].color;
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    overlay.innerHTML = `
      <div class="modal-card modal-card-sm" role="dialog" aria-modal="true">
        <div class="modal-header">
          <h3>Nueva carpeta</h3>
          <button class="icon-btn-xs" data-cancel title="Cerrar">✕</button>
        </div>
        <form class="modal-body" id="folder-dialog-form">
          <div class="form-field">
            <label for="fd-name">Nombre de la carpeta</label>
            <input id="fd-name" type="text" required maxlength="48" placeholder="Ej. Proyectos, Universidad, Compras..." />
          </div>
          <div class="form-field">
            <label>Color identificador</label>
            <div class="category-swatches">
              ${CATEGORY_PRESETS.map(
                (p, i) => `
                  <button type="button" class="cat-swatch ${i === 0 ? "active" : ""}" data-fd-color="${p.color}">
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
              <button type="submit" class="btn btn-primary">Crear carpeta</button>
            </div>
          </div>
        </form>
      </div>
    `;

    const cleanup = (val: { name: string; color: string } | null) => {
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
      cleanup({ name, color: selectedColor });
    });

    document.addEventListener("keydown", onKey);
    document.body.appendChild(overlay);
    input.focus();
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
          <button class="icon-btn-xs" data-cancel title="Cerrar">✕</button>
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

export function showStatusToast(message: string, variant: "info" | "success" | "error" = "info"): void {
  let host = document.querySelector<HTMLElement>("#status-toast-host");
  if (!host) {
    host = document.createElement("div");
    host.id = "status-toast-host";
    host.className = "status-toast-host";
    document.body.appendChild(host);
  }
  const toast = document.createElement("div");
  toast.className = `status-toast status-toast-${variant}`;
  toast.textContent = message;
  host.appendChild(toast);

  window.setTimeout(() => {
    toast.classList.add("fade-out");
    window.setTimeout(() => toast.remove(), 220);
  }, 3200);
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
    </div>
  `;

  toast.querySelector("[data-open-file]")!.addEventListener("click", () => {
    void api.openFileInOs(result.path).catch((e) => showStatusToast(String(e), "error"));
  });
  toast.querySelector("[data-reveal-file]")!.addEventListener("click", () => {
    void api.revealInFolder(result.path).catch((e) => showStatusToast(String(e), "error"));
  });

  host.appendChild(toast);

  window.setTimeout(() => {
    toast.classList.add("fade-out");
    window.setTimeout(() => toast.remove(), 240);
  }, 6500);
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
          <button class="icon-btn-xs" data-cancel title="Cerrar">✕</button>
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
          <button class="icon-btn-xs" data-cancel title="Cerrar">✕</button>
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
