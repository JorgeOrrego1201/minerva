import { CATEGORY_PRESETS } from "../types";
import { escapeHtml } from "./date";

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
