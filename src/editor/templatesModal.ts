import { api } from "../api";
import type { NoteTemplate } from "../types";
import { escapeHtml } from "../utils/date";
import { confirmDialog, showStatusToast } from "../utils/dialogs";
import { icons } from "../utils/icons";

export async function openTemplatesGalleryModal(
  onPickTemplate: (tpl: NoteTemplate) => Promise<void>
): Promise<void> {
  let templates = await api.listTemplates();

  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") close();
  };

  const close = () => {
    document.removeEventListener("keydown", onKey);
    overlay.remove();
  };

  const render = () => {
    overlay.innerHTML = `
      <div class="modal-card modal-card-md" role="dialog" aria-modal="true">
        <div class="modal-header">
          <div class="modal-title-inline">
            ${icons.templates(16)}
            <h3>Plantillas de notas</h3>
          </div>
          <button type="button" class="icon-btn-xs" data-tpl-close title="Cerrar">${icons.close(15)}</button>
        </div>
        <div class="modal-body">
          <p class="tpl-intro">Elige una plantilla para crear una nota nueva o guarda cualquiera de tus notas como plantilla desde el menú superior.</p>
          <div class="tpl-grid">
            ${templates
              .map(
                (t) => `
                  <div class="tpl-card" data-tpl-use="${t.id}" role="button" tabindex="0">
                    <div class="tpl-card-head">
                      <span class="tpl-cat">${escapeHtml(t.category)}</span>
                      ${
                        !t.isBuiltin
                          ? `<button type="button" class="icon-btn-xs tpl-del" data-tpl-del="${t.id}" title="Eliminar plantilla">${icons.trash(13)}</button>`
                          : ""
                      }
                    </div>
                    <div class="tpl-card-title">${escapeHtml(t.name)}</div>
                    <p class="tpl-card-desc">${escapeHtml(t.description || "Plantilla personalizada")}</p>
                  </div>`
              )
              .join("")}
          </div>
        </div>
      </div>
    `;

    overlay.querySelectorAll("[data-tpl-close]").forEach((b) => b.addEventListener("click", close));

    overlay.querySelectorAll<HTMLButtonElement>("[data-tpl-del]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const id = btn.dataset.tplDel!;
        const tpl = templates.find((t) => t.id === id);
        if (!tpl) return;
        const ok = await confirmDialog({
          title: "Eliminar plantilla",
          message: `¿Eliminar la plantilla "${tpl.name}"?`,
          confirmText: "Eliminar",
          danger: true,
        });
        if (!ok) return;
        await api.deleteTemplate(id);
        templates = templates.filter((t) => t.id !== id);
        render();
        showStatusToast("Plantilla eliminada", "info");
      });
    });

    overlay.querySelectorAll<HTMLElement>("[data-tpl-use]").forEach((card) => {
      const trigger = async () => {
        const tpl = templates.find((t) => t.id === card.dataset.tplUse);
        if (!tpl) return;
        close();
        await onPickTemplate(tpl);
      };
      card.addEventListener("click", () => void trigger());
      card.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          void trigger();
        }
      });
    });
  };

  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) close();
  });

  document.addEventListener("keydown", onKey);
  document.body.appendChild(overlay);
  render();
}
