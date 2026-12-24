// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { CommandPalette } from "./commandPalette";

describe("paleta rápida", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it("encuentra notas por su texto sin mover la selección", async () => {
    Element.prototype.scrollIntoView = () => {};
    vi.spyOn(api, "searchNotesGlobal").mockResolvedValue([
      {
        noteId: "n1",
        title: "Acta",
        folderId: null,
        editorMode: "rich",
        plainLanguage: "plaintext",
        snippet: "tratamos el [[H]]tema[[/H]] pendiente",
        updatedAt: "2026-01-01T10:00:00",
      },
    ]);
    const onOpenNote = vi.fn();
    const noop = () => {};
    const palette = new CommandPalette({
      getNotes: () => [],
      getEvents: () => [],
      onOpenNote,
      onOpenEvent: noop,
      onNewNote: noop,
      onNewReminder: noop,
      onGoNotes: noop,
      onGoCalendar: noop,
      onToggleSidebar: noop,
      onToggleFocusMode: noop,
      onToggleTheme: noop,
      onOpenSettings: noop,
    });
    palette.open();
    const input = document.querySelector<HTMLInputElement>("#palette-input")!;
    input.value = "tema";
    input.dispatchEvent(new Event("input"));
    const selected = document.querySelector(".palette-item.selected")!.textContent;

    await vi.waitFor(() => expect(document.body.textContent).toContain("Acta"));
    expect(document.body.textContent).toContain("tratamos el tema pendiente");
    expect(document.querySelector(".palette-item.selected")!.textContent).toBe(selected);
    document.querySelector<HTMLElement>(".palette-item")!.click();
    expect(onOpenNote).toHaveBeenCalledWith("n1");
  });
});
