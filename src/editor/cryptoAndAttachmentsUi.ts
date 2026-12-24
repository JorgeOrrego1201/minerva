import { api } from "../api";
import type { AttachmentInfo } from "../types";
import { escapeHtml, formatBytes } from "../utils/date";
import { confirmDialog, showStatusToast } from "../utils/dialogs";
import { icons } from "../utils/icons";

// ==================== ENCRYPTION MODALS ====================

/** Only for new encryptions, as in `encrypt_note`: shorter passwords still open old notes. */
const MIN_PASSWORD_CHARS = 10;

export function promptEncryptPasswordDialog(noteTitle: string): Promise<string | null> {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    overlay.innerHTML = `
      <div class="modal-card modal-card-sm" role="dialog" aria-modal="true">
        <div class="modal-header">
          <div class="modal-title-inline">
            ${icons.shieldLock(16)}
            <h3>Cifrar nota con contraseña</h3>
          </div>
          <button type="button" class="icon-btn-xs" data-cancel title="Cerrar">${icons.close(14)}</button>
        </div>
        <form class="modal-body" id="enc-set-form">
          <p class="dialog-message">
            Se cifrará <strong>«${escapeHtml(noteTitle || "Sin título")}»</strong> localmente con <strong>Argon2id + AES-256-GCM</strong> y se excluirá de las búsquedas mientras esté protegida.
          </p>
          <div class="crypto-warning-box">
            Si olvidas esta contraseña, el contenido cifrado no podrá recuperarse (Minerva es 100% local y no guarda tu clave).
          </div>
          <div class="crypto-limits">
            <strong>Ten en cuenta:</strong>
            <ul>
              <li>El título, las imágenes y los archivos que ya tiene adjuntos <strong>no se cifran</strong>.</li>
              <li>Las copias de seguridad y exportaciones anteriores conservan el texto.</li>
              <li>Se borrará el historial de versiones de esta nota.</li>
            </ul>
          </div>
          <div class="form-field">
            <label for="enc-pass-1">Contraseña (mínimo ${MIN_PASSWORD_CHARS} caracteres)</label>
            <input id="enc-pass-1" type="password" required minlength="${MIN_PASSWORD_CHARS}" autocomplete="new-password" />
          </div>
          <div class="form-field">
            <label for="enc-pass-2">Confirmar contraseña</label>
            <input id="enc-pass-2" type="password" required minlength="${MIN_PASSWORD_CHARS}" autocomplete="new-password" />
          </div>
          <div class="inline-form-error hidden" id="enc-error"></div>
          <div class="modal-footer">
            <span></span>
            <div class="modal-footer-right">
              <button type="button" class="btn btn-ghost" data-cancel>Cancelar</button>
              <button type="submit" class="btn btn-primary">Cifrar nota</button>
            </div>
          </div>
        </form>
      </div>
    `;

    const cleanup = (val: string | null) => {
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
    overlay.querySelectorAll("[data-cancel]").forEach((b) => b.addEventListener("click", () => cleanup(null)));

    const p1 = overlay.querySelector<HTMLInputElement>("#enc-pass-1")!;
    const p2 = overlay.querySelector<HTMLInputElement>("#enc-pass-2")!;
    const errEl = overlay.querySelector<HTMLElement>("#enc-error")!;

    overlay.querySelector<HTMLFormElement>("#enc-set-form")!.addEventListener("submit", (e) => {
      e.preventDefault();
      if ([...p1.value].length < MIN_PASSWORD_CHARS) {
        errEl.textContent = `La contraseña debe tener al menos ${MIN_PASSWORD_CHARS} caracteres.`;
        errEl.classList.remove("hidden");
        return;
      }
      if (p1.value !== p2.value) {
        errEl.textContent = "Las contraseñas no coinciden.";
        errEl.classList.remove("hidden");
        p2.focus();
        return;
      }
      cleanup(p1.value);
    });

    document.addEventListener("keydown", onKey);
    document.body.appendChild(overlay);
    p1.focus();
  });
}

export function promptPasswordConfirmDialog(
  title: string,
  subtitle: string,
  confirmLabel = "Confirmar"
): Promise<string | null> {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    overlay.innerHTML = `
      <div class="modal-card modal-card-sm" role="dialog" aria-modal="true">
        <div class="modal-header">
          <div class="modal-title-inline">
            ${icons.shieldLock(16)}
            <h3>${escapeHtml(title)}</h3>
          </div>
          <button type="button" class="icon-btn-xs" data-cancel title="Cerrar">${icons.close(14)}</button>
        </div>
        <form class="modal-body" id="enc-verify-form">
          <p class="dialog-message">${escapeHtml(subtitle)}</p>
          <div class="form-field">
            <label for="enc-v-pass">Contraseña de la nota</label>
            <input id="enc-v-pass" type="password" required autocomplete="current-password" />
          </div>
          <div class="modal-footer">
            <span></span>
            <div class="modal-footer-right">
              <button type="button" class="btn btn-ghost" data-cancel>Cancelar</button>
              <button type="submit" class="btn btn-primary">${escapeHtml(confirmLabel)}</button>
            </div>
          </div>
        </form>
      </div>
    `;

    const cleanup = (val: string | null) => {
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
    overlay.querySelectorAll("[data-cancel]").forEach((b) => b.addEventListener("click", () => cleanup(null)));

    const input = overlay.querySelector<HTMLInputElement>("#enc-v-pass")!;
    overlay.querySelector<HTMLFormElement>("#enc-verify-form")!.addEventListener("submit", (e) => {
      e.preventDefault();
      if (!input.value) return;
      cleanup(input.value);
    });

    document.addEventListener("keydown", onKey);
    document.body.appendChild(overlay);
    input.focus();
  });
}

// ==================== ATTACHMENTS STRIP CONTROLLER ====================

export class NoteAttachmentsController {
  private stripEl: HTMLElement;
  private listEl: HTMLElement;
  private currentNoteId: string | null = null;
  private readOnly = false;
  private attachments: AttachmentInfo[] = [];

  constructor(stripEl: HTMLElement) {
    this.stripEl = stripEl;
    this.listEl = stripEl.querySelector("#attachments-list")!;
  }

  public async loadForNote(noteId: string | null, readOnly: boolean, isEncryptedLocked: boolean): Promise<void> {
    this.currentNoteId = noteId;
    this.readOnly = readOnly;
    if (!noteId || isEncryptedLocked) {
      this.attachments = [];
      this.stripEl.classList.add("hidden");
      this.listEl.innerHTML = "";
      return;
    }
    try {
      const all = await api.listNoteAttachments(noteId);
      // Display non-image document attachments in the strip (images are rendered inline in the note)
      this.attachments = all.filter((a) => !a.mimeType.startsWith("image/"));
    } catch {
      this.attachments = [];
    }
    this.render();
  }

  public async pickAndAttach(noteId: string): Promise<void> {
    try {
      const path = await api.pickAttachmentFilePath();
      if (!path) return;
      const added = await api.attachFileToNote(noteId, path);
      await this.loadForNote(noteId, this.readOnly, false);
      showStatusToast(`Archivo adjuntado: ${added.originalName}`, "success");
    } catch (err) {
      showStatusToast(`No se pudo adjuntar el archivo: ${err}`, "error");
    }
  }

  private render(): void {
    if (this.attachments.length === 0) {
      this.stripEl.classList.add("hidden");
      this.listEl.innerHTML = "";
      return;
    }
    this.stripEl.classList.remove("hidden");
    this.listEl.innerHTML = this.attachments
      .map(
        (a) => `
          <div class="attachment-chip" data-att-hash="${a.hashSha256}">
            <button type="button" class="attachment-open-btn" data-att-open="${a.hashSha256}" title="Abrir ${escapeHtml(a.originalName)}">
              ${icons.paperclip(14)}
              <span class="att-name">${escapeHtml(a.originalName)}</span>
              <span class="att-size">${escapeHtml(formatBytes(a.sizeBytes))}</span>
            </button>
            ${
              !this.readOnly
                ? `<button type="button" class="attachment-del-btn" data-att-del="${a.hashSha256}" title="Quitar adjunto" aria-label="Quitar adjunto">${icons.close(14)}</button>`
                : ""
            }
          </div>`
      )
      .join("");

    this.listEl.querySelectorAll<HTMLButtonElement>("[data-att-open]").forEach((btn) => {
      btn.addEventListener("click", () => {
        void api.openAttachmentInOs(btn.dataset.attOpen!).catch((e) => showStatusToast(String(e), "error"));
      });
    });

    this.listEl.querySelectorAll<HTMLButtonElement>("[data-att-del]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        if (!this.currentNoteId) return;
        const hash = btn.dataset.attDel!;
        const att = this.attachments.find((x) => x.hashSha256 === hash);
        const ok = await confirmDialog({
          title: "Quitar archivo adjunto",
          message: `¿Desvincular "${att?.originalName ?? "archivo"}" de esta nota?`,
          confirmText: "Quitar",
          danger: true,
        });
        if (!ok) return;
        await api.removeNoteAttachment(this.currentNoteId, hash);
        await this.loadForNote(this.currentNoteId, this.readOnly, false);
        showStatusToast("Adjunto eliminado", "info");
      });
    });
  }
}
