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

  it("el título va dentro de la página en Estilo Completo y sobre el editor en Básico", async () => {
    const inPage = () => title().closest("#editor-scroll-wrap") !== null;
    const crumb = () => root.querySelector("#crumb-title")!.textContent;
    expect(inPage()).toBe(true);
    expect(crumb()).toBe("A");

    const plain = await api.createNote({ title: "", contentHtml: "", contentPlain: "x", editorMode: "plain" });
    await view.openNoteById(plain.id);
    expect(inPage()).toBe(false);
    expect(crumb()).toBe("Sin título");
    typeTitle("Script");
    expect(crumb()).toBe("Script");

    await view.openNoteById(a.id);
    expect(inPage()).toBe(true);
    expect(title().value).toBe("A");
    await view.flushPendingSave();
    expect(await api.getNote(plain.id)).toMatchObject({ title: "Script" });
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

  it("al guardar solo cambia la tarjeta de esa nota, y la pone la primera", async () => {
    await view.openNoteById(b.id);
    const card = (id: string) => root.querySelector<HTMLElement>(`[data-note-id="${id}"]`)!;
    const untouched = card(a.id);
    const listed = vi.spyOn(api, "listNotes");
    vi.spyOn(api, "updateNote").mockImplementation(async (input) => ({
      ...b,
      ...input,
      updatedAt: "2999-01-01T00:00:00",
    }));
    typeTitle("B #nueva");
    expect(await view.flushPendingSave()).toBe(true);

    expect(listed).not.toHaveBeenCalled();
    expect(card(a.id)).toBe(untouched);
    expect(root.querySelector(".note-card")).toBe(card(b.id));
    expect(card(b.id).querySelector(".note-card-title")!.textContent).toBe("B #nueva");
    expect(card(b.id).classList.contains("active")).toBe(true);
    expect(root.querySelector('[data-tag-filter="nueva"]')).not.toBeNull();
    expect(view.getAllNotes()[0].id).toBe(b.id);
  });

  it("una lista pedida antes de guardar no devuelve la nota a su estado anterior", async () => {
    const old = await api.listNotes();
    let answer!: (notes: typeof old) => void;
    vi.spyOn(api, "listNotes").mockImplementationOnce(() => new Promise((r) => (answer = r)));
    const loading = view.load();
    await vi.waitFor(() => expect(answer).toBeDefined());
    typeTitle("A guardada");
    expect(await view.flushPendingSave()).toBe(true);
    answer(old);
    await loading;
    expect(view.getAllNotes().find((n) => n.id === a.id)!.title).toBe("A guardada");
  });

  it("muestra las notas que enlazan con la abierta", async () => {
    await api.createNote({
      title: "Origen",
      contentHtml: `<p><a href="minerva-note://${a.id}">[[A]]</a></p>`,
      contentPlain: "[[A]]",
    });
    await view.openNoteById(a.id);
    await vi.waitFor(() =>
      expect(root.querySelector("[data-backlink-id]")?.textContent).toContain("Origen")
    );
    await view.openNoteById(b.id);
    await sleep(20);
    expect(root.querySelector("#backlinks-heading")!.closest(".hidden")).not.toBeNull();
  });
});

describe("NotesView: notas cifradas", () => {
  const PASS = "contraseña larga";
  let root: HTMLElement;
  let view: NotesView;
  let secret: Note;
  let other: Note;

  const editorText = () => root.querySelector(".ProseMirror")!.textContent ?? "";
  const unlock = async () => {
    root.querySelector<HTMLInputElement>("#encrypted-gate-input")!.value = PASS;
    root.querySelector("#encrypted-gate-form")!.dispatchEvent(new Event("submit", { cancelable: true }));
    await vi.waitFor(() => expect(editorText()).toContain("Plan secreto"));
  };
  const more = (action: string) =>
    root.querySelector<HTMLButtonElement>(`[data-note-more="${action}"]`)!.click();
  const contextMenu = async (id: string, action: string) => {
    root
      .querySelector(`[data-note-id="${id}"]`)!
      .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    document.querySelector<HTMLButtonElement>(`[data-ctx="${action}"]`)!.click();
  };
  const submitPassword = async (value: string) => {
    await vi.waitFor(() => expect(document.querySelector("#enc-v-pass")).not.toBeNull());
    document.querySelector<HTMLInputElement>("#enc-v-pass")!.value = value;
    document.querySelector("#enc-verify-form")!.dispatchEvent(new Event("submit", { cancelable: true }));
  };

  beforeEach(async () => {
    document.elementFromPoint = () => null;
    Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
    Range.prototype.getBoundingClientRect = () => new DOMRect();
    Element.prototype.scrollIntoView = () => {};
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    root = document.createElement("div");
    document.body.appendChild(root);
    secret = await api.createNote({ title: "S", contentHtml: "<h1>Plan secreto</h1>", contentPlain: "Plan secreto" });
    other = await api.createNote({ title: "O", contentHtml: "<p>otra</p>", contentPlain: "otra" });
    await api.createNoteComment({ noteId: secret.id, anchorId: "a", quote: "Plan", body: "comentario secreto" });
    await api.encryptNote(secret.id, PASS);
    view = new NotesView(root);
    await view.load();
    await view.openNoteById(secret.id);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it("deshacer no trae el texto de la nota anterior", async () => {
    await unlock();
    await view.openNoteById(other.id);
    const editor = (view as unknown as { editor: { commands: { undo(): boolean } } }).editor;
    editor.commands.undo();
    expect(editorText()).toBe("otra");
  });

  it("al bloquear no queda nada legible en pantalla", async () => {
    await unlock();
    view.toggleOutline();
    root.querySelector<HTMLButtonElement>("#btn-toggle-comments")!.click();
    await vi.waitFor(() => expect(root.textContent).toContain("comentario secreto"));
    expect(root.querySelector("#outline-list")!.textContent).toContain("Plan secreto");
    root.querySelector<HTMLButtonElement>("#btn-relock-encrypted")!.click();
    await vi.waitFor(() => expect(editorText()).toBe(""));
    expect(root.textContent).not.toMatch(/Plan secreto|comentario secreto/);
  });

  it("los comentarios de una nota cifrada se guardan cifrados", async () => {
    await unlock();
    root.querySelector<HTMLButtonElement>("#btn-toggle-comments")!.click();
    root.querySelector<HTMLButtonElement>("[data-cmt-toggle]")!.click();
    await vi.waitFor(async () =>
      expect((await api.decryptNoteView(secret.id, PASS)).comments[0].resolved).toBe(true)
    );
    expect(await api.listNoteComments(secret.id)).toHaveLength(0);
  });

  it("duplicar crea una copia cifrada, aunque esté bloqueada", async () => {
    const create = vi.spyOn(api, "createNote");
    await contextMenu(secret.id, "duplicate");
    await vi.waitFor(async () =>
      expect((await api.listNotes()).filter((n) => n.title === "S (copia)")).toHaveLength(1)
    );
    const copy = (await api.listNotes()).find((n) => n.title === "S (copia)")!;
    expect(copy.isEncrypted).toBe(true);
    expect((await api.decryptNoteView(copy.id, PASS)).plain).toBe("Plan secreto");
    expect(create).not.toHaveBeenCalled();
  });

  it("exportar desde el menú pide la contraseña y exporta el texto", async () => {
    const exported = vi.spyOn(api, "quickExportNote");
    await contextMenu(secret.id, "export-docx");
    await submitPassword(PASS);
    await vi.waitFor(() => expect(exported).toHaveBeenCalled());
    expect(exported.mock.calls[0][0].html).toBe("<h1>Plan secreto</h1>");
  });

  it("bloqueada no se exporta en blanco", async () => {
    const exported = vi.spyOn(api, "quickExportNote");
    await view.quickExportActiveNote("docx");
    expect(exported).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("Desbloquea la nota");
  });

  it("cambiar de estilo conserva el cifrado", async () => {
    await unlock();
    more("convert-mode");
    await vi.waitFor(() => expect(document.querySelector("[data-confirm]")).not.toBeNull());
    document.querySelector<HTMLButtonElement>("[data-confirm]")!.click();
    await vi.waitFor(async () => expect((await api.getNote(secret.id))!.editorMode).toBe("plain"));
    expect((await api.getNote(secret.id))!.contentPlain).toBe("");
    expect((await api.decryptNoteView(secret.id, PASS)).plain).toBe("Plan secreto");
  });
});
