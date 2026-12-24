import { api } from "../api";
import type { Folder, GlobalSearchHit } from "../types";
import { escapeHtml, formatRelativeDateEs } from "../utils/date";
import { icons } from "../utils/icons";
import { closeModal, createModal, openModal } from "../utils/modal";
import { getPlainLanguageBadge } from "./plainEditor";

// ==================== SPECIAL SYMBOLS PICKER ====================

const SYMBOL_GROUPS: Array<{ title: string; symbols: string[] }> = [
  {
    title: "Monedas y matemáticas",
    symbols: ["€", "£", "¥", "¢", "±", "×", "÷", "≤", "≥", "≠", "≈", "∞", "√", "°", "‰", "½", "¼", "¾"],
  },
  {
    title: "Flechas y estado",
    symbols: ["→", "←", "↑", "↓", "↔", "⇒", "⇐", "⇔", "✓", "✗", "★", "☆", "•", "▸", "◆", "☐", "☑"],
  },
  {
    title: "Tipografía y legal",
    symbols: ["—", "–", "…", "©", "®", "™", "§", "¶", "«", "»", "¿", "¡", "†", "‡"],
  },
  {
    title: "Letras griegas",
    symbols: ["α", "β", "γ", "δ", "ε", "θ", "λ", "μ", "π", "σ", "φ", "ω", "Δ", "Σ", "Ω"],
  },
];

export function openSymbolsPickerModal(onInsert: (symbol: string) => void): void {
  const overlay = createModal();
  overlay.innerHTML = `
    <div class="modal-card modal-card-sm">
      <div class="modal-header">
        <h3>Insertar símbolo especial</h3>
        <button type="button" class="icon-btn-xs" data-close title="Cerrar (Esc)" aria-label="Cerrar">${icons.close(14)}</button>
      </div>
      <div class="modal-body symbols-modal-body">
        ${SYMBOL_GROUPS.map(
          (g) => `
            <div class="symbol-group">
              <div class="symbol-group-title">${escapeHtml(g.title)}</div>
              <div class="symbol-grid">
                ${g.symbols
                  .map(
                    (sym) =>
                      `<button type="button" class="symbol-btn" data-sym="${escapeHtml(sym)}" title="Insertar ${escapeHtml(sym)}">${escapeHtml(sym)}</button>`
                  )
                  .join("")}
              </div>
            </div>`
        ).join("")}
      </div>
    </div>
  `;

  const close = () => {
    closeModal(overlay);
  };
  overlay.querySelector("[data-close]")!.addEventListener("click", close);
  overlay.querySelectorAll<HTMLButtonElement>("[data-sym]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const sym = btn.dataset.sym!;
      close();
      onInsert(sym);
    });
  });

  openModal(overlay, { onDismiss: close, focus: "[data-sym]" });
}

// ==================== ADD COMMENT MODAL ====================

export function promptCommentDialog(quote: string): Promise<string | null> {
  return new Promise((resolve) => {
    const overlay = createModal();
    overlay.innerHTML = `
      <div class="modal-card modal-card-sm">
        <div class="modal-header">
          <div class="modal-title-inline">
            ${icons.messageSquare(15)}
            <h3>Añadir comentario marginal</h3>
          </div>
          <button type="button" class="icon-btn-xs" data-cancel title="Cerrar" aria-label="Cerrar">${icons.close(14)}</button>
        </div>
        <form class="modal-body" id="comment-dialog-form">
          ${
            quote
              ? `<blockquote class="comment-quote-preview">“${escapeHtml(quote.slice(0, 140))}${quote.length > 140 ? "…" : ""}”</blockquote>`
              : ""
          }
          <div class="form-field">
            <label for="cmt-body">Comentario o nota de revisión</label>
            <textarea id="cmt-body" rows="3" required maxlength="600" placeholder="Escribe una observación, pendiente o recordatorio sobre este fragmento..."></textarea>
          </div>
          <div class="modal-footer">
            <span></span>
            <div class="modal-footer-right">
              <button type="button" class="btn btn-ghost" data-cancel>Cancelar</button>
              <button type="submit" class="btn btn-primary">Guardar comentario</button>
            </div>
          </div>
        </form>
      </div>
    `;

    const cleanup = (val: string | null) => {
      closeModal(overlay);
      resolve(val);
    };
    overlay.querySelectorAll("[data-cancel]").forEach((el) => {
      el.addEventListener("click", () => cleanup(null));
    });

    const ta = overlay.querySelector<HTMLTextAreaElement>("#cmt-body")!;
    overlay.querySelector<HTMLFormElement>("#comment-dialog-form")!.addEventListener("submit", (e) => {
      e.preventDefault();
      const body = ta.value.trim();
      if (!body) return;
      cleanup(body);
    });

    openModal(overlay, { onDismiss: () => cleanup(null), focus: "#cmt-body" });
  });
}

// ==================== GLOBAL SEARCH MODAL (Ctrl+Shift+F) ====================

function formatSafeFtsSnippet(raw: string): string {
  const escaped = escapeHtml(raw);
  return escaped
    .replace(/\[\[H\]\]/g, `<mark class="global-search-mark">`)
    .replace(/\[\[\/H\]\]/g, "</mark>");
}

export function openGlobalSearchModal(
  folders: Folder[],
  onSelectHit: (noteId: string, query: string) => void
): void {
  const existing = document.querySelector<HTMLDialogElement>("#minerva-global-search-overlay");
  if (existing) {
    closeModal(existing);
    return;
  }

  const folderMap = new Map(folders.map((f) => [f.id, f]));
  let hits: GlobalSearchHit[] = [];
  let selectedIdx = 0;
  let timer: number | null = null;

  const overlay = createModal();
  overlay.id = "minerva-global-search-overlay";
  overlay.innerHTML = `
    <div class="modal-card modal-card-md global-search-card">
      <div class="palette-search-row">
        <span class="palette-icon">${icons.search(16)}</span>
        <input id="gs-input" class="palette-input" type="text" placeholder="Buscar texto en todas las notas..." autocomplete="off" role="combobox" aria-label="Buscar texto en todas las notas" aria-expanded="true" aria-autocomplete="list" aria-controls="gs-list" />
        <kbd class="palette-kbd">Esc</kbd>
      </div>
      <div class="gs-results" id="gs-results" tabindex="0">
        <div class="gs-empty">Escribe una o más palabras para buscar en todas tus notas con extractos resaltados.</div>
      </div>
      <div class="palette-footer">
        <span><kbd class="palette-kbd">↑↓</kbd> Navegar</span>
        <span><kbd class="palette-kbd">Enter</kbd> Abrir nota y resaltar coincidencia</span>
      </div>
    </div>
  `;

  const input = overlay.querySelector<HTMLInputElement>("#gs-input")!;
  const resultsEl = overlay.querySelector<HTMLElement>("#gs-results")!;

  const close = () => {
    if (timer) window.clearTimeout(timer);
    closeModal(overlay);
  };

  const markActive = () => {
    input.setAttribute("aria-activedescendant", `gs-opt-${selectedIdx}`);
    resultsEl.querySelectorAll<HTMLElement>(".gs-hit-item").forEach((el, idx) => {
      el.classList.toggle("selected", idx === selectedIdx);
      el.setAttribute("aria-selected", String(idx === selectedIdx));
    });
  };

  const moveActive = (step: number) => {
    selectedIdx = (selectedIdx + step + hits.length) % hits.length;
    markActive();
    resultsEl.querySelector(".gs-hit-item.selected")?.scrollIntoView({ block: "nearest" });
  };

  const renderResults = () => {
    input.removeAttribute("aria-activedescendant");
    const q = input.value.trim();
    if (!q) {
      resultsEl.innerHTML = `<div class="gs-empty">Escribe una o más palabras para buscar en todas tus notas con extractos resaltados.</div>`;
      return;
    }
    if (hits.length === 0) {
      resultsEl.innerHTML = `<div class="gs-empty">No se encontraron coincidencias para «${escapeHtml(q)}».</div>`;
      return;
    }

    const options = hits
      .map((h, i) => {
        const folder = h.folderId ? folderMap.get(h.folderId) : null;
        const badge =
          h.editorMode === "plain"
            ? `<span class="note-mode-badge">${escapeHtml(getPlainLanguageBadge(h.plainLanguage))}</span>`
            : "";
        return `
          <div role="option" id="gs-opt-${i}" class="gs-hit-item" data-gs-idx="${i}">
            <div class="gs-hit-head">
              <span class="gs-hit-title">${escapeHtml(h.title || "Sin título")}</span>
              <span class="gs-hit-right">
                ${badge}
                ${folder ? `<span class="mini-tag"><span class="dot" style="background:${escapeHtml(folder.color)}"></span>${escapeHtml(folder.name)}</span>` : ""}
                <span class="note-date">${escapeHtml(formatRelativeDateEs(h.updatedAt))}</span>
              </span>
            </div>
            <div class="gs-hit-snippet">${formatSafeFtsSnippet(h.snippet || "")}</div>
          </div>`;
      })
      .join("");
    resultsEl.innerHTML = `<div id="gs-list" class="gs-list" role="listbox" aria-label="Resultados">${options}</div>`;
    markActive();

    resultsEl.querySelectorAll<HTMLElement>("[data-gs-idx]").forEach((btn) => {
      btn.addEventListener("mouseenter", () => {
        selectedIdx = Number(btn.dataset.gsIdx);
        markActive();
      });
      btn.addEventListener("click", () => {
        const hit = hits[Number(btn.dataset.gsIdx)];
        if (hit) {
          const query = input.value.trim();
          close();
          onSelectHit(hit.noteId, query);
        }
      });
    });
  };

  const runSearch = async () => {
    const q = input.value.trim();
    if (!q) {
      hits = [];
      selectedIdx = 0;
      renderResults();
      return;
    }
    try {
      hits = await api.searchNotesGlobal(q);
      selectedIdx = 0;
      renderResults();
    } catch {
      hits = [];
      renderResults();
    }
  };

  input.addEventListener("input", () => {
    if (timer) window.clearTimeout(timer);
    timer = window.setTimeout(() => void runSearch(), 140);
  });

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" && hits.length > 0) {
      e.preventDefault();
      moveActive(1);
    } else if (e.key === "ArrowUp" && hits.length > 0) {
      e.preventDefault();
      moveActive(-1);
    } else if (e.key === "Enter" && hits[selectedIdx]) {
      e.preventDefault();
      const hit = hits[selectedIdx];
      const query = input.value.trim();
      close();
      onSelectHit(hit.noteId, query);
    }
  };


  overlay.addEventListener("keydown", onKey);
  openModal(overlay, { onDismiss: close, focus: "#gs-input", label: "Buscar en todas las notas" });
}
