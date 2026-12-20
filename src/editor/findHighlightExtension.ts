import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

export interface FindMatchRange {
  from: number;
  to: number;
}

export interface FindHighlightStorage {
  term: string;
  activeIndex: number;
  matches: FindMatchRange[];
}

export const findHighlightPluginKey = new PluginKey("minervaFindHighlight");

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    findHighlight: {
      setFindHighlight: (term: string, activeIndex: number) => ReturnType;
      clearFindHighlight: () => ReturnType;
    };
  }
}

export function computeFindMatches(doc: { descendants: (cb: (node: { isText: boolean; text?: string }, pos: number) => void) => void }, needle: string): FindMatchRange[] {
  if (!needle) return [];
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(escaped, "gi");
  const ranges: FindMatchRange[] = [];

  doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return;
    regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(node.text)) !== null) {
      ranges.push({
        from: pos + match.index,
        to: pos + match.index + match[0].length,
      });
      if (match[0].length === 0) break;
    }
  });
  return ranges;
}

export const FindHighlight = Extension.create({
  name: "findHighlight",

  addStorage(): FindHighlightStorage {
    return {
      term: "",
      activeIndex: 0,
      matches: [],
    };
  },

  addCommands() {
    return {
      setFindHighlight:
        (term: string, activeIndex: number) =>
        ({ tr, dispatch }) => {
          this.storage.term = term;
          this.storage.activeIndex = activeIndex;
          if (dispatch) {
            dispatch(tr.setMeta(findHighlightPluginKey, { term, activeIndex }));
          }
          return true;
        },
      clearFindHighlight:
        () =>
        ({ tr, dispatch }) => {
          this.storage.term = "";
          this.storage.activeIndex = 0;
          this.storage.matches = [];
          if (dispatch) {
            dispatch(tr.setMeta(findHighlightPluginKey, { term: "", activeIndex: 0 }));
          }
          return true;
        },
    };
  },

  addProseMirrorPlugins() {
    const ext = this;
    return [
      new Plugin({
        key: findHighlightPluginKey,
        props: {
          decorations(state) {
            const term = ext.storage.term as string;
            if (!term) {
              ext.storage.matches = [];
              return DecorationSet.empty;
            }
            const matches = computeFindMatches(state.doc, term);
            ext.storage.matches = matches;
            if (matches.length === 0) return DecorationSet.empty;

            const activeIdx = Math.max(0, Math.min(ext.storage.activeIndex as number, matches.length - 1));
            ext.storage.activeIndex = activeIdx;

            const decorations = matches.map((m, i) =>
              Decoration.inline(m.from, m.to, {
                class: i === activeIdx ? "minerva-find-match minerva-find-match-active" : "minerva-find-match",
              })
            );
            return DecorationSet.create(state.doc, decorations);
          },
        },
      }),
    ];
  },
});
