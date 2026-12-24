import { describe, expect, it } from "vitest";
import type { Note } from "../types";
import { extractTagsFromText, summarizeNote } from "./noteSummary";
import fixtures from "./tags.fixtures.json";

const note: Note = {
  id: "1",
  folderId: null,
  title: "Compra #urgente",
  contentHtml: '<ul data-type="taskList"><li data-type="taskItem">Pan</li></ul>',
  contentPlain: "  Pan\n\n y leche #casa",
  isPinned: false,
  editorMode: "rich",
  plainLanguage: "plaintext",
  isLocked: false,
  isEncrypted: false,
  deletedAt: null,
  createdAt: "2026-01-01T10:00:00",
  updatedAt: "2026-01-01T10:00:00",
};

describe("etiquetas", () => {
  it.each(fixtures)("$text", ({ text, tags }) => {
    expect(extractTagsFromText(text)).toEqual(tags);
  });
});

describe("resumen de una nota", () => {
  it("lleva el comienzo del texto, las etiquetas y las tareas, sin el contenido", () => {
    const summary = summarizeNote(note);
    expect(summary).toMatchObject({
      excerpt: "Pan y leche #casa",
      tags: ["urgente", "casa"],
      hasTasks: true,
    });
    expect(summary).not.toHaveProperty("contentHtml");
    expect(summary).not.toHaveProperty("contentPlain");
  });

  it("no revela nada de una nota cifrada", () => {
    expect(summarizeNote({ ...note, isEncrypted: true })).toMatchObject({
      excerpt: "",
      tags: [],
      hasTasks: false,
    });
  });
});
