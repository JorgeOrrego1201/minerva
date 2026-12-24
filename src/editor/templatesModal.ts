import { api } from "../api";
import type { NoteTemplate } from "../types";
import { escapeHtml } from "../utils/date";
import { confirmDialog, showStatusToast } from "../utils/dialogs";
import { icons } from "../utils/icons";
import { closeModal, createModal, openModal } from "../utils/modal";

export async function openTemplatesGalleryModal(
  onPickTemplate: (tpl: NoteTemplate) => Promise<void>
): Promise<void> {
  let templates = await api.listTemplates();

  const overlay = createModal();
  // Redrawn on its own: notices are placed next to it, inside the dialog
  const content = document.createElement("div");
  content.className = "modal-content";
  overlay.appendChild(content);


  const close = () => {
    closeModal(overlay);
  };

  const render = () => {
    content.innerHTML = `
      <div class="modal-card modal-card-md">
        <div class="modal-header">
          <div class="modal-title-inline">
            ${icons.templates(16)}
            <h3>Plantillas de notas</h3>
          </div>
          <button type="button" class="icon-btn-xs" data-tpl-close title="Cerrar" aria-label="Cerrar">${icons.close(15)}</button>
        </div>
        <div class="modal-body">
          <p class="tpl-intro">Elige una plantilla para crear una nota nueva o guarda cualquiera de tus notas como plantilla desde el menú superior.</p>
          <div class="tpl-grid">
            ${templates
              .map(
                (t) => `
                  <div class="tpl-card" data-tpl-use="${t.id}">
                    <div class="tpl-card-head">
                      <span class="tpl-cat">${escapeHtml(t.category)}</span>
                      ${
                        !t.isBuiltin
                          ? `<button type="button" class="icon-btn-xs tpl-del" data-tpl-del="${t.id}" title="Eliminar plantilla" aria-label="Eliminar plantilla ${escapeHtml(t.name)}">${icons.trash(13)}</button>`
                          : ""
                      }
                    </div>
                    <button type="button" class="tpl-card-title">${escapeHtml(t.name)}</button>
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
    });
  };


  render();
  openModal(overlay, { onDismiss: close, focus: ".tpl-card-title" });
}
