export interface FindOptions {
  caseSensitive: boolean;
  wholeWord: boolean;
  useRegex: boolean;
}

export interface StringFindMatch {
  start: number;
  end: number;
  text: string;
}

export const DEFAULT_FIND_OPTIONS: FindOptions = {
  caseSensitive: false,
  wholeWord: false,
  useRegex: false,
};

export function escapeRegExpLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function buildFindRegex(
  needle: string,
  options: FindOptions
): { regex: RegExp | null; error: string | null } {
  if (!needle) return { regex: null, error: null };

  const flags = options.caseSensitive ? "gu" : "giu";
  let source = options.useRegex ? needle : escapeRegExpLiteral(needle);

  if (options.wholeWord) {
    // Unicode-aware word boundary approximation (supports accented Spanish letters)
    source = `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`;
  }

  try {
    return { regex: new RegExp(source, flags), error: null };
  } catch {
    return { regex: null, error: "Expresión regular inválida" };
  }
}

export function findMatchesInString(
  text: string,
  needle: string,
  options: FindOptions
): { matches: StringFindMatch[]; error: string | null } {
  if (!needle) return { matches: [], error: null };
  const { regex, error } = buildFindRegex(needle, options);
  if (error || !regex) return { matches: [], error };

  const matches: StringFindMatch[] = [];
  regex.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    if (m[0].length === 0) {
      regex.lastIndex += 1;
      if (regex.lastIndex > text.length) break;
      continue;
    }
    matches.push({
      start: m.index,
      end: m.index + m[0].length,
      text: m[0],
    });
    if (matches.length >= 20000) break;
  }
  return { matches, error: null };
}

export function computeSingleReplacement(
  matchedText: string,
  needle: string,
  replacement: string,
  options: FindOptions
): string {
  if (!options.useRegex) return replacement;
  const { regex } = buildFindRegex(needle, options);
  if (!regex) return replacement;
  const nonGlobalFlags = options.caseSensitive ? "u" : "iu";
  try {
    const singleRegex = new RegExp(regex.source, nonGlobalFlags);
    return matchedText.replace(singleRegex, replacement);
  } catch {
    return replacement;
  }
}

// ==================== LINE & TEXT OPERATIONS ====================

export interface TextEditResult {
  text: string;
  selectionStart: number;
  selectionEnd: number;
  changed: boolean;
}

function getLineBoundsForSelection(
  text: string,
  selStart: number,
  selEnd: number
): { lineStart: number; lineEnd: number } {
  const safeStart = Math.max(0, Math.min(selStart, text.length));
  let safeEnd = Math.max(safeStart, Math.min(selEnd, text.length));
  // If selection ends exactly at start of a new line (after \n) and isn't empty, don't include that next line
  if (safeEnd > safeStart && text[safeEnd - 1] === "\n") {
    safeEnd -= 1;
  }
  const prevNl = text.lastIndexOf("\n", safeStart - 1);
  const lineStart = prevNl === -1 ? 0 : prevNl + 1;
  const nextNl = text.indexOf("\n", safeEnd);
  const lineEnd = nextNl === -1 ? text.length : nextNl;
  return { lineStart, lineEnd };
}

export function moveSelectedLines(
  text: string,
  selStart: number,
  selEnd: number,
  direction: -1 | 1
): TextEditResult {
  const { lineStart, lineEnd } = getLineBoundsForSelection(text, selStart, selEnd);

  if (direction === -1) {
    if (lineStart === 0) {
      return { text, selectionStart: selStart, selectionEnd: selEnd, changed: false };
    }
    const prevLineEnd = lineStart - 1;
    const prevPrevNl = text.lastIndexOf("\n", prevLineEnd - 1);
    const prevLineStart = prevPrevNl === -1 ? 0 : prevPrevNl + 1;

    const prevLine = text.slice(prevLineStart, prevLineEnd);
    const block = text.slice(lineStart, lineEnd);
    const nextText =
      text.slice(0, prevLineStart) + block + "\n" + prevLine + text.slice(lineEnd);
    const shift = prevLine.length + 1;
    return {
      text: nextText,
      selectionStart: Math.max(0, selStart - shift),
      selectionEnd: Math.max(0, selEnd - shift),
      changed: true,
    };
  } else {
    if (lineEnd >= text.length) {
      return { text, selectionStart: selStart, selectionEnd: selEnd, changed: false };
    }
    const nextLineStart = lineEnd + 1;
    const nextLineNl = text.indexOf("\n", nextLineStart);
    const nextLineEnd = nextLineNl === -1 ? text.length : nextLineNl;

    const block = text.slice(lineStart, lineEnd);
    const nextLine = text.slice(nextLineStart, nextLineEnd);
    const nextText =
      text.slice(0, lineStart) + nextLine + "\n" + block + text.slice(nextLineEnd);
    const shift = nextLine.length + 1;
    return {
      text: nextText,
      selectionStart: selStart + shift,
      selectionEnd: selEnd + shift,
      changed: true,
    };
  }
}

export function duplicateLinesOrSelection(
  text: string,
  selStart: number,
  selEnd: number
): TextEditResult {
  if (selEnd > selStart) {
    const selected = text.slice(selStart, selEnd);
    const nextText = text.slice(0, selEnd) + selected + text.slice(selEnd);
    return {
      text: nextText,
      selectionStart: selEnd,
      selectionEnd: selEnd + selected.length,
      changed: true,
    };
  }
  const { lineStart, lineEnd } = getLineBoundsForSelection(text, selStart, selEnd);
  const line = text.slice(lineStart, lineEnd);
  const nextText = text.slice(0, lineEnd) + "\n" + line + text.slice(lineEnd);
  const shift = line.length + 1;
  return {
    text: nextText,
    selectionStart: selStart + shift,
    selectionEnd: selEnd + shift,
    changed: true,
  };
}

export function indentLines(
  text: string,
  selStart: number,
  selEnd: number,
  indentUnit: string,
  outdent: boolean
): TextEditResult {
  if (!outdent && selStart === selEnd) {
    const nextText = text.slice(0, selStart) + indentUnit + text.slice(selEnd);
    const nextPos = selStart + indentUnit.length;
    return { text: nextText, selectionStart: nextPos, selectionEnd: nextPos, changed: true };
  }

  const { lineStart, lineEnd } = getLineBoundsForSelection(text, selStart, selEnd);
  const block = text.slice(lineStart, lineEnd);
  const lines = block.split("\n");

  let firstDelta = 0;
  let totalDelta = 0;

  const updated = lines.map((line, idx) => {
    if (!outdent) {
      if (idx === 0) firstDelta = indentUnit.length;
      totalDelta += indentUnit.length;
      return indentUnit + line;
    }
    let removed = 0;
    if (line.startsWith("\t")) {
      removed = 1;
    } else if (indentUnit !== "\t" && line.startsWith(indentUnit)) {
      removed = indentUnit.length;
    } else {
      const m = line.match(/^ +/);
      if (m) removed = Math.min(m[0].length, indentUnit === "\t" ? 4 : indentUnit.length);
    }
    if (idx === 0) firstDelta = -removed;
    totalDelta -= removed;
    return line.slice(removed);
  });

  if (totalDelta === 0) {
    return { text, selectionStart: selStart, selectionEnd: selEnd, changed: false };
  }

  const nextText = text.slice(0, lineStart) + updated.join("\n") + text.slice(lineEnd);
  return {
    text: nextText,
    selectionStart: Math.max(lineStart, selStart + firstDelta),
    selectionEnd: Math.max(lineStart, selEnd + totalDelta),
    changed: true,
  };
}

export function sortTextLines(
  text: string,
  selStart: number,
  selEnd: number,
  direction: "asc" | "desc"
): TextEditResult {
  const hasSelection = selEnd > selStart;
  const { lineStart, lineEnd } = hasSelection
    ? getLineBoundsForSelection(text, selStart, selEnd)
    : { lineStart: 0, lineEnd: text.length };

  const block = text.slice(lineStart, lineEnd);
  const lines = block.split("\n");
  const sorted = [...lines].sort((a, b) =>
    direction === "asc"
      ? a.localeCompare(b, "es", { sensitivity: "base", numeric: true })
      : b.localeCompare(a, "es", { sensitivity: "base", numeric: true })
  );
  const joined = sorted.join("\n");
  if (joined === block) {
    return { text, selectionStart: selStart, selectionEnd: selEnd, changed: false };
  }
  const nextText = text.slice(0, lineStart) + joined + text.slice(lineEnd);
  return {
    text: nextText,
    selectionStart: lineStart,
    selectionEnd: lineStart + joined.length,
    changed: true,
  };
}

export function removeDuplicateLines(
  text: string,
  selStart: number,
  selEnd: number
): { result: TextEditResult; removedCount: number } {
  const hasSelection = selEnd > selStart;
  const { lineStart, lineEnd } = hasSelection
    ? getLineBoundsForSelection(text, selStart, selEnd)
    : { lineStart: 0, lineEnd: text.length };

  const block = text.slice(lineStart, lineEnd);
  const lines = block.split("\n");
  const seen = new Set<string>();
  const unique: string[] = [];
  let removedCount = 0;

  for (const line of lines) {
    const key = line.trimEnd();
    if (key.length > 0 && seen.has(key)) {
      removedCount += 1;
      continue;
    }
    if (key.length > 0) seen.add(key);
    unique.push(line);
  }

  if (removedCount === 0) {
    return {
      result: { text, selectionStart: selStart, selectionEnd: selEnd, changed: false },
      removedCount: 0,
    };
  }

  const joined = unique.join("\n");
  const nextText = text.slice(0, lineStart) + joined + text.slice(lineEnd);
  return {
    result: {
      text: nextText,
      selectionStart: lineStart,
      selectionEnd: lineStart + joined.length,
      changed: true,
    },
    removedCount,
  };
}

export function cleanTextWhitespace(
  text: string,
  selStart: number,
  selEnd: number
): TextEditResult {
  const hasSelection = selEnd > selStart;
  const { lineStart, lineEnd } = hasSelection
    ? getLineBoundsForSelection(text, selStart, selEnd)
    : { lineStart: 0, lineEnd: text.length };

  const block = text.slice(lineStart, lineEnd);
  const cleaned = block
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");

  if (cleaned === block) {
    return { text, selectionStart: selStart, selectionEnd: selEnd, changed: false };
  }
  const nextText = text.slice(0, lineStart) + cleaned + text.slice(lineEnd);
  return {
    text: nextText,
    selectionStart: lineStart,
    selectionEnd: lineStart + cleaned.length,
    changed: true,
  };
}

// ==================== SMART PASTE HTML SANITIZER ====================

/**
 * Cleans external pasted HTML (from web pages, Word, PDFs) so fixed dark/light
 * colors or noisy inline styles do not break readability in Minerva's light/dark themes.
 */
export function sanitizeExternalPastedHtml(html: string): string {
  if (!html || typeof DOMParser === "undefined") return html;
  try {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const body = doc.body;
    if (!body) return html;

    // Remove unsafe or noisy tags
    body.querySelectorAll("script, style, meta, link, title, o\\:p").forEach((el) => el.remove());

    body.querySelectorAll<HTMLElement>("*").forEach((el) => {
      // Strip MSO/class noise except Minerva's own classes
      const cls = el.getAttribute("class") || "";
      if (cls && !cls.includes("notacal-") && !cls.includes("minerva-") && !cls.includes("language-")) {
        el.removeAttribute("class");
      }
      el.removeAttribute("id");

      const styleAttr = el.getAttribute("style");
      if (!styleAttr) return;

      // Remove fixed black/white text colors and opaque white/black backgrounds from external sources
      const kept: string[] = [];
      for (const decl of styleAttr.split(";")) {
        const idx = decl.indexOf(":");
        if (idx < 0) continue;
        const prop = decl.slice(0, idx).trim().toLowerCase();
        const val = decl.slice(idx + 1).trim();
        if (!prop || !val) continue;

        if (prop === "background" || prop === "background-color") {
          // Keep deliberate highlight marks only on <mark>
          if (el.tagName === "MARK") {
            kept.push(`${prop}: ${val}`);
          }
          continue;
        }
        if (prop === "color") {
          const low = val.toLowerCase().replace(/\s+/g, "");
          const isNearBlackOrWhite =
            low === "#000" ||
            low === "#000000" ||
            low === "black" ||
            low === "#111" ||
            low === "#111111" ||
            low === "#222" ||
            low === "#222222" ||
            low === "#333" ||
            low === "#333333" ||
            low === "#fff" ||
            low === "#ffffff" ||
            low === "white" ||
            /^rgb\((?:[0-4]?\d),\s*(?:[0-4]?\d),\s*(?:[0-4]?\d)\)$/.test(low) ||
            /^rgb\((?:2[3-5]\d),\s*(?:2[3-5]\d),\s*(?:2[3-5]\d)\)$/.test(low);
          if (!isNearBlackOrWhite) {
            kept.push(`${prop}: ${val}`);
          }
          continue;
        }
        if (
          prop === "text-align" ||
          prop === "font-weight" ||
          prop === "font-style" ||
          prop === "text-decoration"
        ) {
          kept.push(`${prop}: ${val}`);
        }
      }

      if (kept.length > 0) {
        el.setAttribute("style", kept.join("; "));
      } else {
        el.removeAttribute("style");
      }
    });

    return body.innerHTML;
  } catch {
    return html;
  }
}

const UNSAFE_ELEMENTS = [
  "script", "style", "link", "meta", "base", "title", "iframe", "frame", "frameset", "object",
  "embed", "applet", "textarea", "select", "svg", "math", "template",
  "noscript", "noembed", "noframes", "xmp", "plaintext", "audio", "video", "portal",
].join(",");

const UNSAFE_ATTRIBUTES = new Set([
  "srcdoc", "srcset", "action", "formaction", "ping", "background", "poster", "xlink:href",
]);

function isSafeUrl(attr: string, value: string): boolean {
  // Browsers ignore control characters and whitespace inside a scheme ("java\nscript:")
  const url = value.replace(/[\u0000-\u0020\u007f-\u00a0]/g, "").toLowerCase();
  const scheme = /^([^/?#:]*):/.exec(url)?.[1];
  if (scheme === undefined) return true;
  if (attr === "src") {
    return scheme === "http" || scheme === "https" || url.startsWith("data:image/");
  }
  return ["http", "https", "mailto", "minerva-note"].includes(scheme);
}

/**
 * Removes anything able to run code from note HTML. Required for imported documents and for
 * every `innerHTML` that renders `contentHtml` outside TipTap, whose schema already filters it.
 */
export function sanitizeNoteHtml(html: string): string {
  if (!html) return "<p></p>";
  // DOMParser documents are inert: no scripts, handlers or image loads
  const doc = new DOMParser().parseFromString(html, "text/html");
  const body = doc.body;
  body.querySelectorAll(UNSAFE_ELEMENTS).forEach((el) => el.remove());
  // Some web pages wrap the whole document in a form: drop the tag, keep its content
  body.querySelectorAll("form, button").forEach((el) => el.replaceWith(...Array.from(el.childNodes)));

  const comments = doc.createTreeWalker(body, NodeFilter.SHOW_COMMENT);
  const commentNodes: Node[] = [];
  while (comments.nextNode()) commentNodes.push(comments.currentNode);
  commentNodes.forEach((node) => node.parentNode?.removeChild(node));

  body.querySelectorAll("*").forEach((el) => {
    // Checklists are stored with a checkbox; no other input belongs in a note
    if (el.tagName === "INPUT" && el.getAttribute("type")?.toLowerCase() !== "checkbox") {
      el.remove();
      return;
    }
    for (const { name, value } of Array.from(el.attributes)) {
      const attr = name.toLowerCase();
      if (
        attr.startsWith("on") ||
        UNSAFE_ATTRIBUTES.has(attr) ||
        ((attr === "href" || attr === "src") && !isSafeUrl(attr, value))
      ) {
        el.removeAttribute(name);
      }
    }
  });

  return body.innerHTML || "<p></p>";
}

export function plainTextToSafeHtml(plainText: string, language = "plaintext"): string {
  const escaped = plainText
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  const safeLang = language.replace(/[^a-z0-9_-]/gi, "") || "plaintext";
  return `<pre><code class="language-${safeLang}">${escaped}</code></pre>`;
}

export function plainTextToRichParagraphsHtml(plainText: string): string {
  if (!plainText.trim()) return "<p></p>";
  const normalized = plainText.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  return lines
    .map((line) => {
      const esc = line
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
      return `<p>${esc || "<br>"}</p>`;
    })
    .join("");
}
