import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import {
  buildFindRegex,
  DEFAULT_FIND_OPTIONS,
  type FindOptions,
} from "./textOperations";

export interface FindMatchRange {
  from: number;
  to: number;
  text: string;
}

export interface FindHighlightStorage {
  term: string;
  options: FindOptions;
  activeIndex: number;
  matches: FindMatchRange[];
}

export const findHighlightPluginKey = new PluginKey("minervaFindHighlight");

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    findHighlight: {
      setFindHighlight: (
        term: string,
        activeIndex: number,
        options?: FindOptions
      ) => ReturnType;
      clearFindHighlight: () => ReturnType;
    };
  }
}

export function computeFindMatches(
  doc: {
    descendants: (
      cb: (node: { isText: boolean; text?: string }, pos: number) => void
    ) => void;
  },
  needle: string,
  options: FindOptions = DEFAULT_FIND_OPTIONS
): { matches: FindMatchRange[]; error: string | null } {
  if (!needle) return { matches: [], error: null };
  const { regex, error } = buildFindRegex(needle, options);
  if (error || !regex) return { matches: [], error };

  const ranges: FindMatchRange[] = [];

  doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return;
    regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(node.text)) !== null) {
      if (match[0].length === 0) {
        regex.lastIndex += 1;
        if (regex.lastIndex > node.text.length) break;
        continue;
      }
      ranges.push({
        from: pos + match.index,
        to: pos + match.index + match[0].length,
        text: match[0],
      });
      if (ranges.length >= 20000) break;
    }
  });
  return { matches: ranges, error: null };
}

export const FindHighlight = Extension.create({
  name: "findHighlight",

  addStorage(): FindHighlightStorage {
    return {
      term: "",
      options: { ...DEFAULT_FIND_OPTIONS },
      activeIndex: 0,
      matches: [],
    };
  },

  addCommands() {
    return {
      setFindHighlight:
        (term: string, activeIndex: number, options?: FindOptions) =>
        ({ tr, dispatch }) => {
          const opts = options ? { ...options } : { ...DEFAULT_FIND_OPTIONS };
          this.storage.term = term;
          this.storage.options = opts;
          this.storage.activeIndex = activeIndex;
          if (dispatch) {
            dispatch(
              tr.setMeta(findHighlightPluginKey, {
                term,
                activeIndex,
                options: opts,
              })
            );
          }
          return true;
        },
      clearFindHighlight:
        () =>
        ({ tr, dispatch }) => {
          this.storage.term = "";
          this.storage.options = { ...DEFAULT_FIND_OPTIONS };
          this.storage.activeIndex = 0;
          this.storage.matches = [];
          if (dispatch) {
            dispatch(
              tr.setMeta(findHighlightPluginKey, {
                term: "",
                activeIndex: 0,
                options: { ...DEFAULT_FIND_OPTIONS },
              })
            );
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
            const options = (ext.storage.options as FindOptions) || DEFAULT_FIND_OPTIONS;
            if (!term) {
              ext.storage.matches = [];
              return DecorationSet.empty;
            }
            const { matches, error } = computeFindMatches(state.doc, term, options);
            ext.storage.matches = matches;
            if (error || matches.length === 0) return DecorationSet.empty;

            const activeIdx = Math.max(
              0,
              Math.min(ext.storage.activeIndex as number, matches.length - 1)
            );
            ext.storage.activeIndex = activeIdx;

            const decorations = matches.map((m, i) =>
              Decoration.inline(m.from, m.to, {
                class:
                  i === activeIdx
                    ? "minerva-find-match minerva-find-match-active"
                    : "minerva-find-match",
              })
            );
            return DecorationSet.create(state.doc, decorations);
          },
        },
      }),
    ];
  },
});
