// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api";
import type { Note } from "../types";
import { NotesView } from "./notesView";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("NotesView: guardado al cambiar de nota", () => {
  let root: HTMLElement;
  let view: NotesView;
  let a: Note;
  let b: Note;

  const title = () => root.querySelector<HTMLInputElement>(".note-title-input")!;
  const typeTitle = (value: string) => {
    title().value = value;
    title().dispatchEvent(new Event("input", { bubbles: true }));
  };
  const choose = async (choice: string) => {
    const selector = `[data-choice="${choice}"]`;
    await vi.waitFor(() => expect(document.querySelector(selector)).not.toBeNull());
    document.querySelector<HTMLButtonElement>(`.btn${selector}`)!.click();
  };

  beforeEach(async () => {
    // jsdom has no layout
    document.elementFromPoint = () => null;
    Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
    Range.prototype.getBoundingClientRect = () => new DOMRect();
    Element.prototype.scrollIntoView = () => {};
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });

    root = document.createElement("div");
    document.body.appendChild(root);
    a = await api.createNote({ title: "A", contentHtml: "<p>texto a</p>", contentPlain: "texto a" });
    b = await api.createNote({ title: "B", contentHtml: "<p>texto b</p>", contentPlain: "texto b" });
    view = new NotesView(root);
    await view.load();
    await view.openNoteById(a.id);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it("un guardado lento no escribe sobre la nota abierta después", async () => {
    const original = api.updateNote;
    vi.spyOn(api, "updateNote").mockImplementation(async (input) => {
      await sleep(150);
      return original(input);
    });
    typeTitle("A editada");
    await sleep(500); // el autoguardado ya está en curso
    await view.openNoteById(b.id);
    expect(title().value).toBe("B");
    typeTitle("B editada");
    expect(await view.flushPendingSave()).toBe(true);

    expect(await api.getNote(a.id)).toMatchObject({ title: "A editada", contentPlain: "texto a" });
    expect(await api.getNote(b.id)).toMatchObject({ title: "B editada", contentPlain: "texto b" });
  });

  it("si el guardado falla, no cambia de nota hasta que el usuario decide", async () => {
    const spy = vi.spyOn(api, "updateNote").mockRejectedValue(new Error("disco lleno"));
    typeTitle("A sin guardar");

    let opening = view.openNoteById(b.id);
    await vi.waitFor(() => expect(document.querySelector('[data-choice="retry"]')).not.toBeNull());
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await opening;
    expect(title().value).toBe("A sin guardar");

    opening = view.openNoteById(b.id);
    await vi.waitFor(() => expect(document.querySelector('[data-choice="retry"]')).not.toBeNull());
    spy.mockRestore();
    await choose("retry");
    await opening;
    expect(title().value).toBe("B");
    expect((await api.getNote(a.id))!.title).toBe("A sin guardar");
  });

  it("descartar abandona los cambios y abre la otra nota", async () => {
    vi.spyOn(api, "updateNote").mockRejectedValue(new Error("disco lleno"));
    typeTitle("A descartada");
    const opening = view.openNoteById(b.id);
    await choose("discard");
    await opening;
    expect(title().value).toBe("B");
    expect((await api.getNote(a.id))!.title).toBe("A");
  });

  it("mover de carpeta no reescribe el contenido", async () => {
    const folder = await api.createFolder("Clase", "#2563EB");
    await view.load();
    const update = vi.spyOn(api, "updateNote");
    const select = root.querySelector<HTMLSelectElement>("#note-folder-select")!;
    select.value = folder.id;
    select.dispatchEvent(new Event("change"));
    await vi.waitFor(async () => expect((await api.getNote(a.id))!.folderId).toBe(folder.id));
    expect(update).not.toHaveBeenCalled();
  });
});
