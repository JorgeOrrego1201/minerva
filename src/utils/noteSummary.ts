import type { Note, NoteSummary } from "../types";

/** Same as `EXCERPT_CHARS` in `db/mod.rs`. */
const EXCERPT_LENGTH = 120;
const TAG_REGEX = /(?:^|[\s(])#([\p{L}\p{N}_-]{2,32})/gu;

/** Same rule as `db/tags.rs`, checked against `tags.fixtures.json`. */
export function extractTagsFromText(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(TAG_REGEX)) {
    const tag = match[1].toLocaleLowerCase("es-ES");
    // Ignore pure hex color codes like #2563eb or #fff
    if (/^[0-9a-f]{3}$|^[0-9a-f]{6}$/i.test(tag)) continue;
    found.add(tag);
  }
  return Array.from(found);
}

/** What the lists show of a note: the backend sends the same for the notes it lists. */
export function summarizeNote(note: Note): NoteSummary {
  const { contentHtml, contentPlain, ...rest } = note;
  if (note.isEncrypted) return { ...rest, excerpt: "", tags: [], hasTasks: false };
  return {
    ...rest,
    excerpt: contentPlain.trim().replace(/\s+/g, " ").slice(0, EXCERPT_LENGTH),
    tags: extractTagsFromText(`${note.title} ${contentPlain}`),
    hasTasks: contentHtml.includes('data-type="taskItem"'),
  };
}
