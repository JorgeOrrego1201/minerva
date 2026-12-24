import { api } from "../api";
import type { Note, NoteSnapshot } from "../types";
import { escapeHtml, formatHumanDateTimeEs, formatRelativeDateEs } from "../utils/date";
import { confirmDialog, showStatusToast } from "../utils/dialogs";
import { icons } from "../utils/icons";
import { sanitizeNoteHtml } from "./textOperations";

interface DiffToken {
  type: "same" | "add" | "del";
  text: string;
}

function computeLineWordDiff(oldText: string, newText: string): {
  tokens: DiffToken[];
  added: number;
  removed: number;
} {
  const tokenize = (s: string) =>
    s
      .replace(/\r\n/g, "\n")
      .split(/(\s+)/)
      .filter((t) => t.length > 0);

  const a = tokenize(oldText);
  const b = tokenize(newText);

  // Guard size so LCS stays instant even on very large notes
  if (a.length * b.length > 260_000) {
    const aLines = oldText.replace(/\r\n/g, "\n").split("\n");
    const bLines = newText.replace(/\r\n/g, "\n").split("\n");
    return computeLcsDiff(aLines, bLines, "\n");
  }
  return computeLcsDiff(a, b, "");
}

function computeLcsDiff(
  a: string[],
  b: string[],
  joinSep: string
): { tokens: DiffToken[]; added: number; removed: number } {
  const n = a.length;
  const m = b.length;
  const dp: Int32Array[] = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));

  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const tokens: DiffToken[] = [];
  let added = 0;
  let removed = 0;
  let i = 0;
  let j = 0;

  while (i < n && j < m) {
    if (a[i] === b[j]) {
      tokens.push({ type: "same", text: a[i] + joinSep });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      tokens.push({ type: "del", text: a[i] + joinSep });
      if (a[i].trim()) removed++;
      i++;
    } else {
      tokens.push({ type: "add", text: b[j] + joinSep });
      if (b[j].trim()) added++;
      j++;
    }
  }
  while (i < n) {
    tokens.push({ type: "del", text: a[i] + joinSep });
    if (a[i].trim()) removed++;
    i++;
  }
  while (j < m) {
    tokens.push({ type: "add", text: b[j] + joinSep });
    if (b[j].trim()) added++;
    j++;
  }

  return { tokens, added, removed };
}

export async function openVersionHistoryModal(
  note: Note,
  onRestored: (restored: Note) => Promise<void>
): Promise<void> {
  let snapshots = await api.listNoteSnapshots(note.id);
  let selectedId: string | null = snapshots[0]?.id ?? null;
  let viewMode: "preview" | "diff" = "preview";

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

  const renderDiffHtml = (snap: NoteSnapshot): string => {
    const diff = computeLineWordDiff(snap.contentPlain || "", note.contentPlain || "");
    const titleChanged = (snap.title || "") !== (note.title || "");
    const body = diff.tokens
      .map((t) => {
        const esc = escapeHtml(t.text);
        if (t.type === "add") return `<ins class="vh-diff-add">${esc}</ins>`;
        if (t.type === "del") return `<del class="vh-diff-del">${esc}</del>`;
        return esc;
      })
      .join("");

    return `
      <div class="vh-diff-legend">
        <span>Comparando instantánea seleccionada → <strong>versión actual</strong></span>
        <span class="vh-diff-stats">
          <span class="vh-stat-add">+${diff.added} añadidas</span>
          <span class="vh-stat-del">−${diff.removed} eliminadas</span>
        </span>
      </div>
      ${
        titleChanged
          ? `<div class="vh-diff-title-row">Título: <del class="vh-diff-del">${escapeHtml(snap.title)}</del> → <ins class="vh-diff-add">${escapeHtml(note.title)}</ins></div>`
          : ""
      }
      <div class="vh-diff-body">${
        diff.added === 0 && diff.removed === 0 && !titleChanged
          ? `<div class="vh-diff-identical">No hay diferencias de texto respecto a la versión actual.</div>`
          : body
      }</div>
    `;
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
                      <div class="vh-mode-tabs" role="tablist">
                        <button type="button" class="vh-mode-tab ${viewMode === "preview" ? "active" : ""}" data-vh-mode="preview">Vista previa</button>
                        <button type="button" class="vh-mode-tab ${viewMode === "diff" ? "active" : ""}" data-vh-mode="diff">${icons.diff(12)} Comparar (Diff)</button>
                      </div>
                      <button type="button" class="btn btn-sm btn-danger-ghost" id="vh-delete">Eliminar</button>
                      <button type="button" class="btn btn-sm btn-primary" id="vh-restore">Restaurar</button>
                    </div>
                  </div>
                  ${
                    viewMode === "diff"
                      ? `<div class="vh-diff-wrap">${renderDiffHtml(selected)}</div>`
                      : `<div class="vh-preview-paper notacal-prosemirror">${sanitizeNoteHtml(selected.contentHtml)}</div>`
                  }
                `
                : `<div class="vh-preview-empty">Selecciona una instantánea para previsualizar o comparar su contenido.</div>`
            }
          </section>
        </div>
      </div>
    `;

    overlay.querySelectorAll("[data-vh-close]").forEach((btn) => {
      btn.addEventListener("click", close);
    });

    overlay.querySelectorAll<HTMLButtonElement>("[data-vh-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        viewMode = btn.dataset.vhMode as "preview" | "diff";
        render();
      });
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
