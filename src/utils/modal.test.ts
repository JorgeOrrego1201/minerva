// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { CommandPalette, type CommandPaletteSources } from "./commandPalette";
import { confirmDialog, linkDialog, showStatusToast } from "./dialogs";
import { isModalOpen } from "./modal";

const escape = () =>
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
const dialogs = () => [...document.querySelectorAll("dialog[open]")];
const focused = () => document.activeElement?.textContent?.trim();

describe("modales", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("Escape cierra solo el modal superior", async () => {
    const link = linkDialog();
    const confirm = confirmDialog({ title: "Descartar", message: "¿Seguro?", danger: true });
    escape();
    expect(await confirm).toBe(false);
    expect(dialogs()).toHaveLength(1);
    escape();
    expect(await link).toBeNull();
    expect(isModalOpen()).toBe(false);
  });

  it("en una acción destructiva el foco empieza en Cancelar", async () => {
    const danger = confirmDialog({ title: "Eliminar", message: "¿Eliminar?", confirmText: "Eliminar", danger: true });
    expect(focused()).toBe("Cancelar");
    escape();
    await danger;
    const normal = confirmDialog({ title: "Restaurar", message: "¿Continuar?", confirmText: "Restaurar" });
    expect(focused()).toBe("Restaurar");
    escape();
    await normal;
  });

  it("los avisos quedan dentro del modal abierto y sobreviven a su cierre", async () => {
    const confirm = confirmDialog({ title: "Título", message: "Mensaje" });
    showStatusToast("Falló", "error");
    const toast = document.querySelector('[role="alert"]')!;
    expect(toast.closest("dialog")).toBe(dialogs()[0]);
    escape();
    await confirm;
    expect(toast.isConnected).toBe(true);
    expect(toast.closest("dialog")).toBeNull();
  });
});

describe("paleta", () => {
  it("busca sin distinguir tildes y anuncia la opción activa", () => {
    Element.prototype.scrollIntoView = () => {};
    const noop = () => {};
    const sources = new Proxy({} as CommandPaletteSources, {
      get: (_t, key) => (String(key).startsWith("get") ? () => [] : noop),
    });
    new CommandPalette(sources).open();
    const input = document.querySelector<HTMLInputElement>("#palette-input")!;
    input.value = "guia rapida";
    input.dispatchEvent(new Event("input"));
    const active = document.getElementById(input.getAttribute("aria-activedescendant")!)!;
    expect(active.textContent).toContain("Guía rápida");
    expect(active.getAttribute("aria-selected")).toBe("true");
  });
});
