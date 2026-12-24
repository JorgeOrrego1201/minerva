/**
 * Shared behaviour of every modal: native `<dialog>` for focus containment and return,
 * a stack so `Escape` only reaches the top one, and notices kept above and usable.
 */

interface OpenModal {
  dialog: HTMLDialogElement;
  onDismiss: () => void;
}

export interface ModalOptions {
  /** Called on `Escape` or a click on the backdrop. It decides whether to call `closeModal`. */
  onDismiss: () => void;
  /** Selector of the element that receives the focus. By default, the first control. */
  focus?: string;
  /** Accessible name. By default, the text of the first `h3`. */
  label?: string;
  /** For questions that interrupt the user. */
  alert?: boolean;
}

/** Everything outside a modal is inert, so these are moved into the top one. */
const NOTICE_HOSTS = "#status-toast-host, #alert-toast-stack";

const stack: OpenModal[] = [];

function topModal(): OpenModal | undefined {
  // A dialog removed without closeModal must not block the rest of the app
  while (stack.length > 0 && !stack[stack.length - 1].dialog.isConnected) stack.pop();
  return stack[stack.length - 1];
}

export function isModalOpen(): boolean {
  return topModal() !== undefined;
}

/** Where a notice must be placed to stay visible and clickable. */
export function noticeLayer(): HTMLElement {
  return topModal()?.dialog ?? document.body;
}

function moveNotices(): void {
  const layer = noticeLayer();
  document.querySelectorAll(NOTICE_HOSTS).forEach((host) => {
    if (host.parentElement !== layer) layer.appendChild(host);
  });
}

export function createModal(): HTMLDialogElement {
  const dialog = document.createElement("dialog");
  dialog.className = "modal-overlay";
  dialog.tabIndex = -1;

  // Selecting text and releasing outside the card also ends in a click on the backdrop
  let pressedBackdrop = false;
  dialog.addEventListener("mousedown", (e) => {
    pressedBackdrop = e.target === dialog;
  });
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog && pressedBackdrop) topModal()?.onDismiss();
  });
  dialog.addEventListener("cancel", (e) => {
    if (e.target === dialog) e.preventDefault();
  });
  return dialog;
}

export function openModal(dialog: HTMLDialogElement, opts: ModalOptions): void {
  dialog.setAttribute("role", opts.alert ? "alertdialog" : "dialog");
  dialog.setAttribute("aria-label", opts.label ?? dialog.querySelector("h3")?.textContent?.trim() ?? "");
  const message = dialog.querySelector<HTMLElement>(".dialog-message");
  if (opts.alert && message) {
    message.id ||= `dialog-message-${Date.now()}`;
    dialog.setAttribute("aria-describedby", message.id);
  }

  if (!dialog.open) {
    document.body.appendChild(dialog);
    dialog.showModal();
    stack.push({ dialog, onDismiss: opts.onDismiss });
    moveNotices();
  }
  if (opts.focus) dialog.querySelector<HTMLElement>(opts.focus)?.focus();
}

export function closeModal(dialog: HTMLDialogElement): void {
  const index = stack.findIndex((m) => m.dialog === dialog);
  if (index < 0) return;
  stack.splice(index, 1);
  moveNotices();
  dialog.close(); // returns the focus to where it was
  dialog.remove();
  const top = topModal()?.dialog;
  if (top && !top.contains(document.activeElement)) top.focus();
}

document.addEventListener("keydown", (e) => {
  const top = topModal();
  if (e.key !== "Escape" || !top || e.defaultPrevented) return;
  e.preventDefault();
  top.onDismiss();
});
