import { api } from "../api";
import type { Note, NoteSnapshot } from "../types";
import { escapeHtml, formatHumanDateTimeEs, formatRelativeDateEs } from "../utils/date";
import { confirmDialog, showStatusToast } from "../utils/dialogs";
import { icons } from "../utils/icons";

export async function openVersionHistoryModal(
  note: Note,
  onRestored: (restored: Note) => Promise<void>
): Promise<void> {
  let snapshots = await api.listNoteSnapshots(note.id);
  let selectedId: string | null = snapshots[0]?.id ?? null;

  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";

  const reasonLabel = (r: string) => {
    switch (r) {
      case "manual":
        return "Manual";
      case "pre-restore":
        return "Respaldo previo";
      default:
        return "Automática";
    }
  };

  const render = () => {
    const selected = snapshots.find((s) => s.id === selectedId) ?? snapshots[0] ?? null;
    if (selected) selectedId = selected.id;

    overlay.innerHTML = `
      <div class="modal-card modal-card-lg" role="dialog" aria-modal="true">
        <div class="modal-header">
          <div class="modal-title-inline">
            ${icons.history(16)}
            <h3>Historial de versiones · ${escapeHtml(note.title || "Sin título")}</h3>
          </div>
          <div class="modal-header-actions">
            <button type="button" class="btn btn-sm btn-ghost" id="vh-save-now">+ Guardar instantánea ahora</button>
            <button type="button" class="icon-btn-xs" data-vh-close title="Cerrar">${icons.close(15)}</button>
          </div>
        </div>
        <div class="vh-body">
          <aside class="vh-list">
            ${
              snapshots.length === 0
                ? `<div class="list-empty-sm">Aún no hay versiones guardadas para esta nota. Pulsa "Guardar instantánea ahora" o sigue editando.</div>`
                : snapshots
                    .map(
                      (s) => `
                        <button type="button" class="vh-item ${s.id === selected?.id ? "active" : ""}" data-snap-id="${s.id}">
                          <div class="vh-item-top">
                            <span class="vh-date">${escapeHtml(formatHumanDateTimeEs(s.createdAt))}</span>
                            <span class="vh-badge">${escapeHtml(reasonLabel(s.reason))}</span>
                          </div>
                          <div class="vh-item-title">${escapeHtml(s.title || "Sin título")}</div>
                          <div class="vh-item-meta">${s.wordCount} palabras · ${escapeHtml(formatRelativeDateEs(s.createdAt))}</div>
                        </button>`
                    )
                    .join("")
            }
          </aside>
          <section class="vh-preview">
            ${
              selected
                ? `
                  <div class="vh-preview-head">
                    <div>
                      <div class="vh-preview-title">${escapeHtml(selected.title || "Sin título")}</div>
                      <div class="vh-preview-sub">Guardada el ${escapeHtml(formatHumanDateTimeEs(selected.createdAt))} · ${selected.wordCount} palabras</div>
                    </div>
                    <div class="vh-preview-actions">
                      <button type="button" class="btn btn-sm btn-danger-ghost" id="vh-delete">Eliminar</button>
                      <button type="button" class="btn btn-sm btn-primary" id="vh-restore">Restaurar esta versión</button>
                    </div>
                  </div>
                  <div class="vh-preview-paper notacal-prosemirror">${selected.contentHtml || "<p></p>"}</div>
                `
                : `<div class="vh-preview-empty">Selecciona una instantánea para previsualizar su contenido.</div>`
            }
          </section>
        </div>
      </div>
    `;

    overlay.querySelectorAll("[data-vh-close]").forEach((btn) => {
      btn.addEventListener("click", close);
    });

    overlay.querySelector("#vh-save-now")?.addEventListener("click", async () => {
      try {
        const snap = await api.createNoteSnapshot(note.id, "manual");
        snapshots = await api.listNoteSnapshots(note.id);
        selectedId = snap.id;
        render();
        showStatusToast("Instantánea guardada", "success");
      } catch (err) {
        showStatusToast(`Error guardando instantánea: ${err}`, "error");
      }
    });

    overlay.querySelectorAll<HTMLButtonElement>("[data-snap-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedId = btn.dataset.snapId!;
        render();
      });
    });

    overlay.querySelector("#vh-delete")?.addEventListener("click", async () => {
      if (!selected) return;
      const ok = await confirmDialog({
        title: "Eliminar versión guardada",
        message: `¿Eliminar la instantánea del ${formatHumanDateTimeEs(selected.createdAt)}? Esta acción no se puede deshacer.`,
        confirmText: "Eliminar versión",
        danger: true,
      });
      if (!ok) return;
      await api.deleteNoteSnapshot(selected.id);
      snapshots = snapshots.filter((s) => s.id !== selected.id);
      selectedId = snapshots[0]?.id ?? null;
      render();
      showStatusToast("Versión eliminada", "info");
    });

    overlay.querySelector("#vh-restore")?.addEventListener("click", async () => {
      if (!selected) return;
      const ok = await confirmDialog({
        title: "Restaurar versión anterior",
        message:
          "Se guardará un respaldo automático de la versión actual antes de restaurar esta instantánea. ¿Continuar?",
        confirmText: "Restaurar versión",
      });
      if (!ok) return;
      try {
        const restored = await api.restoreNoteSnapshot(selected.id);
        close();
        await onRestored(restored);
        showStatusToast("Versión restaurada correctamente", "success");
      } catch (err) {
        showStatusToast(`Error restaurando versión: ${err}`, "error");
      }
    });
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") close();
  };

  const close = () => {
    document.removeEventListener("keydown", onKey);
    overlay.remove();
  };

  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) close();
  });

  document.addEventListener("keydown", onKey);
  document.body.appendChild(overlay);
  render();
}
