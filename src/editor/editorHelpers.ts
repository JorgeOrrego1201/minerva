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
