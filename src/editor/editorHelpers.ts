import type { Editor } from "@tiptap/core";

// ==================== FORMAT PAINTER ====================

export interface CopiedFormatStyle {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  code: boolean;
  superscript: boolean;
  subscript: boolean;
  color: string | null;
  fontFamily: string | null;
  fontSize: string | null;
  highlight: string | null;
}

export function captureFormatStyle(editor: Editor): CopiedFormatStyle {
  const textAttrs = editor.getAttributes("textStyle");
  const hlAttrs = editor.getAttributes("highlight");
  return {
    bold: editor.isActive("bold"),
    italic: editor.isActive("italic"),
    underline: editor.isActive("underline"),
    strike: editor.isActive("strike"),
    code: editor.isActive("code"),
    superscript: editor.isActive("superscript"),
    subscript: editor.isActive("subscript"),
    color: (textAttrs.color as string) || null,
    fontFamily: (textAttrs.fontFamily as string) || null,
    fontSize: (textAttrs.fontSize as string) || null,
    highlight: editor.isActive("highlight") ? ((hlAttrs.color as string) || "#FEF08A") : null,
  };
}

export function applyFormatStyle(editor: Editor, style: CopiedFormatStyle): void {
  const chain = editor.chain().focus().unsetAllMarks();
  if (style.bold) chain.setBold();
  if (style.italic) chain.setItalic();
  if (style.underline) chain.setUnderline();
  if (style.strike) chain.setStrike();
  if (style.code) chain.setCode();
  if (style.superscript) chain.setSuperscript();
  if (style.subscript) chain.setSubscript();
  if (style.color) chain.setColor(style.color);
  if (style.fontFamily) chain.setFontFamily(style.fontFamily);
  if (style.fontSize) chain.setFontSize(style.fontSize);
  if (style.highlight) chain.setHighlight({ color: style.highlight });
  chain.run();
}

// ==================== TEXT CASE TRANSFORMS ====================

export type TextCaseMode = "sentence" | "upper" | "lower" | "title";

export function transformTextCase(input: string, mode: TextCaseMode): string {
  switch (mode) {
    case "upper":
      return input.toLocaleUpperCase("es-ES");
    case "lower":
      return input.toLocaleLowerCase("es-ES");
    case "title":
      return input
        .toLocaleLowerCase("es-ES")
        .replace(/(^|[\s\-/(¿¡"'])(\p{L})/gu, (_m, sep: string, ch: string) => {
          return sep + ch.toLocaleUpperCase("es-ES");
        });
    case "sentence": {
      const lower = input.toLocaleLowerCase("es-ES");
      return lower.replace(
        /(^|[.!?]\s+|\n+)(\p{L})/gu,
        (_m, prefix: string, ch: string) => prefix + ch.toLocaleUpperCase("es-ES")
      );
    }
  }
}

export function applyTextCaseToSelection(editor: Editor, mode: TextCaseMode): boolean {
  const { from, to, empty } = editor.state.selection;
  if (empty) return false;
  const tr = editor.state.tr;
  let changed = false;

  const replacements: Array<{ start: number; end: number; next: string }> = [];
  editor.state.doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isText || !node.text) return;
    const start = Math.max(from, pos);
    const end = Math.min(to, pos + node.text.length);
    if (start >= end) return;
    const slice = node.text.slice(start - pos, end - pos);
    const next = transformTextCase(slice, mode);
    if (next !== slice) {
      replacements.push({ start, end, next });
    }
  });

  // Apply from end to start so positions remain valid
  for (let i = replacements.length - 1; i >= 0; i--) {
    const r = replacements[i];
    tr.insertText(r.next, r.start, r.end);
    changed = true;
  }

  if (changed) {
    editor.view.dispatch(tr);
  }
  return changed;
}

// ==================== DOCUMENT STATISTICS ====================

export interface DocumentStats {
  words: number;
  charsWithSpaces: number;
  charsWithoutSpaces: number;
  paragraphs: number;
  readingTimeLabel: string;
  selectionWords: number;
  selectionChars: number;
}

export function computeDocumentStats(editor: Editor): DocumentStats {
  const fullText = editor.getText({ blockSeparator: "\n" });
  const trimmed = fullText.trim();
  const words = trimmed ? trimmed.split(/\s+/).filter(Boolean).length : 0;
  const charsWithSpaces = trimmed.length;
  const charsWithoutSpaces = trimmed.replace(/\s+/g, "").length;

  let paragraphs = 0;
  editor.state.doc.descendants((node) => {
    if (
      (node.type.name === "paragraph" || node.type.name === "heading") &&
      node.textContent.trim().length > 0
    ) {
      paragraphs += 1;
    }
  });

  const minutesFloat = words / 200;
  let readingTimeLabel: string;
  if (words === 0) {
    readingTimeLabel = "0 seg";
  } else if (minutesFloat < 1) {
    readingTimeLabel = `${Math.max(1, Math.round(minutesFloat * 60))} seg`;
  } else {
    const mins = Math.ceil(minutesFloat);
    readingTimeLabel = `${mins} ${mins === 1 ? "min" : "min"}`;
  }

  const { from, to, empty } = editor.state.selection;
  let selectionWords = 0;
  let selectionChars = 0;
  if (!empty) {
    const selText = editor.state.doc.textBetween(from, to, " ").trim();
    selectionWords = selText ? selText.split(/\s+/).filter(Boolean).length : 0;
    selectionChars = selText.length;
  }

  return {
    words,
    charsWithSpaces,
    charsWithoutSpaces,
    paragraphs,
    readingTimeLabel,
    selectionWords,
    selectionChars,
  };
}

// ==================== DOCUMENT OUTLINE ====================

export interface OutlineHeading {
  level: number;
  text: string;
  pos: number;
  index: number;
}

export function extractDocumentOutline(editor: Editor): OutlineHeading[] {
  const headings: OutlineHeading[] = [];
  let idx = 0;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === "heading") {
      const text = node.textContent.trim();
      if (text) {
        headings.push({
          level: Number(node.attrs.level) || 1,
          text,
          pos,
          index: idx++,
        });
      }
    }
  });
  return headings;
}

// ==================== TAGS (#tags) & WIKI LINKS ([[Nota]]) ====================

const TAG_REGEX = /(?:^|[\s(])#([\p{L}\p{N}_-]{2,32})/gu;

export function extractTagsFromText(text: string): string[] {
  if (!text) return [];
  const found = new Set<string>();
  let match: RegExpExecArray | null;
  TAG_REGEX.lastIndex = 0;
  while ((match = TAG_REGEX.exec(text)) !== null) {
    const tag = match[1].toLocaleLowerCase("es-ES");
    // Ignore pure hex color codes like #2563eb or #fff
    if (/^[0-9a-f]{3}$|^[0-9a-f]{6}$/i.test(tag)) continue;
    found.add(tag);
  }
  return Array.from(found);
}

// ==================== RICH EDITOR BLOCK / LINE OPERATIONS ====================

function findMovableBlockContext(editor: Editor): {
  parentPos: number;
  parentNode: import("@tiptap/pm/model").Node;
  childIndex: number;
  blockPos: number;
  blockNode: import("@tiptap/pm/model").Node;
} | null {
  const { $from } = editor.state.selection;
  // Prefer moving listItem/taskItem inside its immediate list container
  for (let depth = $from.depth; depth >= 1; depth--) {
    const node = $from.node(depth);
    if (node.type.name === "listItem" || node.type.name === "taskItem") {
      const parentDepth = depth - 1;
      const parentNode = $from.node(parentDepth);
      const parentPos = parentDepth === 0 ? 0 : $from.before(parentDepth);
      const childIndex = $from.index(parentDepth);
      const blockPos = $from.before(depth);
      return { parentPos, parentNode, childIndex, blockPos, blockNode: node };
    }
  }
  // Otherwise move top-level block inside doc
  if ($from.depth >= 1) {
    const parentNode = editor.state.doc;
    const childIndex = $from.index(0);
    const blockPos = $from.before(1);
    const blockNode = $from.node(1);
    return { parentPos: 0, parentNode, childIndex, blockPos, blockNode };
  }
  return null;
}

export function moveRichBlock(editor: Editor, direction: -1 | 1): boolean {
  const ctx = findMovableBlockContext(editor);
  if (!ctx) return false;
  const { parentNode, childIndex, blockPos, blockNode } = ctx;
  const targetIndex = childIndex + direction;
  if (targetIndex < 0 || targetIndex >= parentNode.childCount) return false;

  const { selection } = editor.state;
  const relOffset = Math.max(1, selection.from - blockPos);
  const tr = editor.state.tr;

  if (direction === -1) {
    const prevNode = parentNode.child(targetIndex);
    const prevPos = blockPos - prevNode.nodeSize;
    tr.delete(blockPos, blockPos + blockNode.nodeSize);
    tr.insert(prevPos, blockNode);
    const nextCursor = Math.min(prevPos + relOffset, prevPos + blockNode.nodeSize - 1);
    tr.setSelection(
      (selection.constructor as typeof import("@tiptap/pm/state").Selection).near(
        tr.doc.resolve(Math.max(1, nextCursor))
      )
    );
  } else {
    const nextNode = parentNode.child(targetIndex);
    const nextEnd = blockPos + blockNode.nodeSize + nextNode.nodeSize;
    const insertPos = nextEnd - blockNode.nodeSize;
    tr.delete(blockPos, blockPos + blockNode.nodeSize);
    tr.insert(insertPos, blockNode);
    const nextCursor = Math.min(insertPos + relOffset, insertPos + blockNode.nodeSize - 1);
    tr.setSelection(
      (selection.constructor as typeof import("@tiptap/pm/state").Selection).near(
        tr.doc.resolve(Math.max(1, nextCursor))
      )
    );
  }

  editor.view.dispatch(tr.scrollIntoView());
  return true;
}

export function duplicateRichBlockOrSelection(editor: Editor): boolean {
  const { selection } = editor.state;
  if (!selection.empty) {
    const slice = editor.state.doc.slice(selection.from, selection.to);
    const tr = editor.state.tr.insert(selection.to, slice.content);
    editor.view.dispatch(tr.scrollIntoView());
    return true;
  }
  const ctx = findMovableBlockContext(editor);
  if (!ctx) return false;
  const { blockPos, blockNode } = ctx;
  const insertAt = blockPos + blockNode.nodeSize;
  const tr = editor.state.tr.insert(insertAt, blockNode.copy(blockNode.content));
  const nextPos = Math.min(insertAt + 1, tr.doc.content.size);
  tr.setSelection(
    (selection.constructor as typeof import("@tiptap/pm/state").Selection).near(
      tr.doc.resolve(nextPos)
    )
  );
  editor.view.dispatch(tr.scrollIntoView());
  return true;
}

export function sortRichBlocks(
  editor: Editor,
  direction: "asc" | "desc"
): { changed: boolean; reason?: string } {
  const { $from } = editor.state.selection;
  // 1. If inside a list (bullet, ordered, task), sort the list's items
  for (let depth = $from.depth; depth >= 1; depth--) {
    const node = $from.node(depth);
    if (
      node.type.name === "bulletList" ||
      node.type.name === "orderedList" ||
      node.type.name === "taskList"
    ) {
      if (node.childCount < 2) return { changed: false, reason: "Se necesitan al menos 2 elementos para ordenar" };
      const items: import("@tiptap/pm/model").Node[] = [];
      node.forEach((child) => items.push(child));
      const sorted = [...items].sort((a, b) =>
        direction === "asc"
          ? a.textContent.localeCompare(b.textContent, "es", { sensitivity: "base", numeric: true })
          : b.textContent.localeCompare(a.textContent, "es", { sensitivity: "base", numeric: true })
      );
      const listPos = $from.before(depth);
      const newList = node.copy(
        (node.content.constructor as typeof import("@tiptap/pm/model").Fragment).fromArray(sorted)
      );
      const tr = editor.state.tr.replaceWith(listPos, listPos + node.nodeSize, newList);
      editor.view.dispatch(tr);
      return { changed: true };
    }
  }

  // 2. Otherwise sort selected top-level blocks (if multi-block selection)
  const { from, to } = editor.state.selection;
  const selectedIndices: number[] = [];
  let offset = 0;
  for (let i = 0; i < editor.state.doc.childCount; i++) {
    const child = editor.state.doc.child(i);
    const start = offset;
    const end = offset + child.nodeSize;
    offset = end;
    if (end > from && start < to) {
      selectedIndices.push(i);
    }
  }
  if (selectedIndices.length < 2) {
    return {
      changed: false,
      reason: "Coloca el cursor en una lista o selecciona 2 o más párrafos para ordenar",
    };
  }
  const firstIdx = selectedIndices[0];
  const lastIdx = selectedIndices[selectedIndices.length - 1];
  let rangeStart = 0;
  for (let i = 0; i < firstIdx; i++) rangeStart += editor.state.doc.child(i).nodeSize;
  let rangeEnd = rangeStart;
  const blocks: import("@tiptap/pm/model").Node[] = [];
  for (let i = firstIdx; i <= lastIdx; i++) {
    const c = editor.state.doc.child(i);
    blocks.push(c);
    rangeEnd += c.nodeSize;
  }
  const sorted = [...blocks].sort((a, b) =>
    direction === "asc"
      ? a.textContent.localeCompare(b.textContent, "es", { sensitivity: "base", numeric: true })
      : b.textContent.localeCompare(a.textContent, "es", { sensitivity: "base", numeric: true })
  );
  const tr = editor.state.tr.replaceWith(rangeStart, rangeEnd, sorted);
  editor.view.dispatch(tr);
  return { changed: true };
}

export function dedupeRichBlocks(editor: Editor): { removedCount: number } {
  const { $from } = editor.state.selection;
  // If inside a list, deduplicate items in that list
  for (let depth = $from.depth; depth >= 1; depth--) {
    const node = $from.node(depth);
    if (
      node.type.name === "bulletList" ||
      node.type.name === "orderedList" ||
      node.type.name === "taskList"
    ) {
      const seen = new Set<string>();
      const kept: import("@tiptap/pm/model").Node[] = [];
      let removedCount = 0;
      node.forEach((child) => {
        const key = child.textContent.trim();
        if (key && seen.has(key)) {
          removedCount += 1;
        } else {
          if (key) seen.add(key);
          kept.push(child);
        }
      });
      if (removedCount === 0) return { removedCount: 0 };
      const listPos = $from.before(depth);
      const newList = node.copy(
        (node.content.constructor as typeof import("@tiptap/pm/model").Fragment).fromArray(kept)
      );
      editor.view.dispatch(editor.state.tr.replaceWith(listPos, listPos + node.nodeSize, newList));
      return { removedCount };
    }
  }

  // Otherwise deduplicate consecutive or repeated top-level paragraphs in document
  const seen = new Set<string>();
  const kept: import("@tiptap/pm/model").Node[] = [];
  let removedCount = 0;
  editor.state.doc.forEach((child) => {
    if (child.type.name === "paragraph") {
      const key = child.textContent.trim();
      if (key && seen.has(key)) {
        removedCount += 1;
        return;
      }
      if (key) seen.add(key);
    }
    kept.push(child);
  });
  if (removedCount === 0) return { removedCount: 0 };
  editor.view.dispatch(editor.state.tr.replaceWith(0, editor.state.doc.content.size, kept));
  return { removedCount };
}

export function cleanRichWhitespace(editor: Editor): boolean {
  const kept: import("@tiptap/pm/model").Node[] = [];
  let prevEmptyPara = false;
  let changed = false;

  editor.state.doc.forEach((child) => {
    const isEmptyPara = child.type.name === "paragraph" && child.textContent.trim() === "" && child.childCount === 0;
    if (isEmptyPara && prevEmptyPara) {
      changed = true;
      return;
    }
    prevEmptyPara = isEmptyPara;
    kept.push(child);
  });

  if (changed && kept.length > 0) {
    editor.view.dispatch(editor.state.tr.replaceWith(0, editor.state.doc.content.size, kept));
  }
  return changed;
}

// ==================== CHECKLIST PROGRESS & MANAGEMENT ====================

export function getChecklistProgress(editor: Editor): { total: number; done: number } {
  let total = 0;
  let done = 0;
  editor.state.doc.descendants((node) => {
    if (node.type.name === "taskItem") {
      total += 1;
      if (node.attrs.checked) done += 1;
    }
  });
  return { total, done };
}

export function manageChecklistItems(
  editor: Editor,
  mode: "moveBottom" | "removeCompleted"
): number {
  const { tr, doc } = editor.state;
  const targets: Array<{ pos: number; node: import("@tiptap/pm/model").Node }> = [];
  doc.descendants((node, pos) => {
    if (node.type.name === "taskList") {
      targets.push({ pos, node });
      return false;
    }
    return true;
  });

  let affected = 0;
  for (let i = targets.length - 1; i >= 0; i--) {
    const { pos, node } = targets[i];
    const pending: import("@tiptap/pm/model").Node[] = [];
    const completed: import("@tiptap/pm/model").Node[] = [];
    node.forEach((child) => {
      if (child.attrs.checked) completed.push(child);
      else pending.push(child);
    });
    if (completed.length === 0) continue;

    if (mode === "moveBottom") {
      const next = [...pending, ...completed];
      const origOrder: import("@tiptap/pm/model").Node[] = [];
      for (let k = 0; k < node.childCount; k++) origOrder.push(node.child(k));
      const same = next.every((n, idx) => n === origOrder[idx]);
      if (same) continue;
      affected += completed.length;
      const newList = node.copy(
        (node.content.constructor as typeof import("@tiptap/pm/model").Fragment).fromArray(next)
      );
      tr.replaceWith(pos, pos + node.nodeSize, newList);
    } else {
      affected += completed.length;
      if (pending.length === 0) {
        tr.delete(pos, pos + node.nodeSize);
      } else {
        const newList = node.copy(
          (node.content.constructor as typeof import("@tiptap/pm/model").Fragment).fromArray(pending)
        );
        tr.replaceWith(pos, pos + node.nodeSize, newList);
      }
    }
  }

  if (affected > 0) {
    editor.view.dispatch(tr);
  }
  return affected;
}
