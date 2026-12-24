import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

export interface PaginationInfo {
  enabled: boolean;
  currentPage: number;
  totalPages: number;
}

export interface PaginationOptions {
  enabled: boolean;
  pageHeight: number;
  marginTop: number;
  marginBottom: number;
  pageGap: number;
  onPaginationChange?: (info: PaginationInfo) => void;
}

interface BreakEntry {
  pos: number;
  spacerPx: number;
  pageBefore: number;
  inList: boolean;
  indentPx: number;
}

interface PaginationPluginState {
  enabled: boolean;
  breaks: BreakEntry[];
  endSpacerPx: number;
  totalPages: number;
  signature: string;
  decorations: DecorationSet;
}

const PAGINATION_KEY = new PluginKey<PaginationPluginState>("minervaPagination");

// Standard A4 dimensions at 96 DPI (210mm x 297mm, margins 18mm top/bottom, 16mm left/right)
export const A4_PAGE_HEIGHT = 1123;
export const A4_MARGIN_TOP = 68;
export const A4_MARGIN_BOTTOM = 68;
export const A4_PAGE_GAP = 24;

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    pagination: {
      setPaginationEnabled: (enabled: boolean) => ReturnType;
      refreshPagination: () => ReturnType;
    };
  }
}

function buildBreakWidget(
  entry: BreakEntry,
  totalPages: number,
  marginTop: number,
  marginBottom: number,
  pageGap: number
): HTMLElement {
  const tag = entry.inList ? "li" : "div";
  const el = document.createElement(tag);
  el.className = entry.inList
    ? "minerva-pg-break minerva-pg-break-li"
    : "minerva-pg-break";
  el.setAttribute("contenteditable", "false");
  el.setAttribute("data-minerva-pg", "break");
  if (entry.inList && entry.indentPx > 0) {
    el.style.setProperty("--pg-indent", `${entry.indentPx}px`);
  }

  const bottomZone = document.createElement("div");
  bottomZone.className = "minerva-pg-sheet-bottom";
  bottomZone.style.height = `${Math.max(0, Math.round(entry.spacerPx)) + marginBottom}px`;

  const footer = document.createElement("div");
  footer.className = "minerva-pg-footer";
  footer.textContent = `Página ${entry.pageBefore} de ${totalPages}`;
  bottomZone.appendChild(footer);

  const gap = document.createElement("div");
  gap.className = "minerva-pg-gap";
  gap.style.height = `${pageGap}px`;

  const topZone = document.createElement("div");
  topZone.className = "minerva-pg-sheet-top";
  topZone.style.height = `${marginTop}px`;

  el.appendChild(bottomZone);
  el.appendChild(gap);
  el.appendChild(topZone);
  return el;
}

function buildEndWidget(
  endSpacerPx: number,
  totalPages: number,
  marginBottom: number
): HTMLElement {
  const el = document.createElement("div");
  el.className = "minerva-pg-end";
  el.setAttribute("contenteditable", "false");
  el.setAttribute("data-minerva-pg", "end");
  el.style.height = `${Math.max(0, Math.round(endSpacerPx)) + marginBottom}px`;

  const footer = document.createElement("div");
  footer.className = "minerva-pg-footer";
  footer.textContent = `Página ${totalPages} de ${totalPages}`;
  el.appendChild(footer);
  return el;
}

function buildDecorations(
  state: EditorState,
  breaks: BreakEntry[],
  endSpacerPx: number,
  totalPages: number,
  options: PaginationOptions
): DecorationSet {
  const decos: Decoration[] = [];
  for (let i = 0; i < breaks.length; i++) {
    const entry = breaks[i];
    if (entry.pos < 0 || entry.pos > state.doc.content.size) continue;
    decos.push(
      Decoration.widget(
        entry.pos,
        () =>
          buildBreakWidget(
            entry,
            totalPages,
            options.marginTop,
            options.marginBottom,
            options.pageGap
          ),
        {
          side: -1,
          ignoreSelection: true,
          key: `pg-brk-${entry.pos}-${entry.pageBefore}-${Math.round(entry.spacerPx)}-${totalPages}`,
        }
      )
    );
  }

  decos.push(
    Decoration.widget(
      state.doc.content.size,
      () => buildEndWidget(endSpacerPx, totalPages, options.marginBottom),
      {
        side: 1,
        ignoreSelection: true,
        key: `pg-end-${Math.round(endSpacerPx)}-${totalPages}`,
      }
    )
  );

  return DecorationSet.create(state.doc, decos);
}

function getVerticalMargins(el: HTMLElement): { mt: number; mb: number } {
  const cs = window.getComputedStyle(el);
  const mt = parseFloat(cs.marginTop) || 0;
  const mb = parseFloat(cs.marginBottom) || 0;
  return { mt, mb };
}

function computeCurrentPage(breaks: BreakEntry[], selectionFrom: number): number {
  let page = 1;
  for (let i = 0; i < breaks.length; i++) {
    if (selectionFrom >= breaks[i].pos) {
      page++;
    } else {
      break;
    }
  }
  return page;
}

function measureLayout(
  view: EditorView,
  options: PaginationOptions
): { breaks: BreakEntry[]; endSpacerPx: number; totalPages: number; signature: string } {
  const contentHeight = Math.max(
    200,
    options.pageHeight - options.marginTop - options.marginBottom
  );
  const doc = view.state.doc;
  const breaks: BreakEntry[] = [];

  let pageNum = 1;
  let y = 0;
  let prevMb = 0;
  let isFirstOnPage = true;

  const isListType = (name: string) =>
    name === "bulletList" || name === "orderedList" || name === "taskList";

  doc.forEach((node, offset) => {
    const pos = offset;
    const rawDom = view.nodeDOM(pos);
    if (!(rawDom instanceof HTMLElement) || rawDom.hasAttribute("data-minerva-pg")) {
      return;
    }

    const { mt, mb } = getVerticalMargins(rawDom);

    // Explicit manual page break node: keep compact handle at bottom of page N, jump to page N+1
    if (node.type.name === "pageBreak") {
      const h = rawDom.offsetHeight;
      const topGap = isFirstOnPage ? mt : Math.max(prevMb, mt);
      const usedBeforeBreak = y + topGap + h + mb;
      const spacerPx = Math.max(0, contentHeight - usedBeforeBreak);
      breaks.push({
        pos: pos + node.nodeSize,
        spacerPx,
        pageBefore: pageNum,
        inList: false,
        indentPx: 0,
      });
      pageNum++;
      y = 0;
      prevMb = 0;
      isFirstOnPage = true;
      return;
    }

    // Handle lists item-by-item when a list crosses a page boundary
    if (isListType(node.type.name) && node.childCount > 1) {
      const listTopGap = isFirstOnPage ? mt : Math.max(prevMb, mt);
      const totalListH = rawDom.offsetHeight;

      // Fast path: entire list fits on current page
      if (y + listTopGap + totalListH <= contentHeight) {
        y += listTopGap + totalListH;
        prevMb = mb;
        isFirstOnPage = false;
        return;
      }

      // Measure individual list items so long lists break cleanly across pages
      const listPaddingTop = parseFloat(window.getComputedStyle(rawDom).paddingTop) || 0;
      let listCursorY = y + listTopGap + listPaddingTop;
      let itemPrevMb = 0;
      let isFirstItem = true;

      node.forEach((itemNode, itemOffset, itemIndex) => {
        const itemPos = pos + 1 + itemOffset;
        const itemDom = view.nodeDOM(itemPos);
        if (!(itemDom instanceof HTMLElement) || itemDom.hasAttribute("data-minerva-pg")) {
          return;
        }
        const im = getVerticalMargins(itemDom);
        const ih = itemDom.offsetHeight;
        const gap = isFirstItem ? im.mt : Math.max(itemPrevMb, im.mt);

        if (listCursorY + gap + ih > contentHeight && (itemIndex > 0 || !isFirstOnPage)) {
          if (itemIndex === 0) {
            // Break before the entire list
            const spacerPx = Math.max(0, contentHeight - (y + prevMb));
            breaks.push({
              pos,
              spacerPx,
              pageBefore: pageNum,
              inList: false,
              indentPx: 0,
            });
            pageNum++;
            listCursorY = mt + listPaddingTop + im.mt + ih;
          } else {
            // Break right before this <li> inside the list
            const spacerPx = Math.max(0, contentHeight - (listCursorY + itemPrevMb));
            const indentPx = Math.max(0, Math.round(itemDom.offsetLeft));
            breaks.push({
              pos: itemPos,
              spacerPx,
              pageBefore: pageNum,
              inList: true,
              indentPx,
            });
            pageNum++;
            listCursorY = im.mt + ih;
          }
          itemPrevMb = im.mb;
          isFirstItem = false;
          isFirstOnPage = false;
        } else {
          listCursorY += gap + ih;
          itemPrevMb = im.mb;
          isFirstItem = false;
          isFirstOnPage = false;
        }

        // Handle an extraordinarily tall single list item (> 1 full page)
        if (listCursorY > contentHeight) {
          const extra = Math.floor((listCursorY - 1) / contentHeight);
          pageNum += extra;
          listCursorY = listCursorY - extra * contentHeight;
        }
      });

      const listPaddingBottom = parseFloat(window.getComputedStyle(rawDom).paddingBottom) || 0;
      y = listCursorY + listPaddingBottom;
      prevMb = Math.max(itemPrevMb, mb);
      isFirstOnPage = false;
      return;
    }

    // Standard top-level block (paragraph, heading, blockquote, codeBlock, table, image, callout, etc.)
    const h = rawDom.offsetHeight;
    const topGap = isFirstOnPage ? mt : Math.max(prevMb, mt);

    if (!isFirstOnPage && y + topGap + h > contentHeight) {
      const spacerPx = Math.max(0, contentHeight - (y + prevMb));
      breaks.push({
        pos,
        spacerPx,
        pageBefore: pageNum,
        inList: false,
        indentPx: 0,
      });
      pageNum++;
      y = mt + h;
      prevMb = mb;
      isFirstOnPage = false;
    } else {
      y += topGap + h;
      prevMb = mb;
      isFirstOnPage = false;
    }

    // If a single block itself is taller than one page, advance page counter cleanly
    if (y > contentHeight) {
      const extra = Math.floor((y - 1) / contentHeight);
      pageNum += extra;
      y = y - extra * contentHeight;
    }
  });

  const endSpacerPx = Math.max(0, contentHeight - (y + prevMb));
  const totalPages = Math.max(1, pageNum);
  const signature =
    `${totalPages}|${Math.round(endSpacerPx)}|` +
    breaks
      .map(
        (b) => `${b.pos}:${Math.round(b.spacerPx)}:${b.pageBefore}:${b.inList ? 1 : 0}:${b.indentPx}`
      )
      .join(",");

  return { breaks, endSpacerPx, totalPages, signature };
}

export const PaginationExtension = Extension.create<PaginationOptions>({
  name: "pagination",

  addOptions() {
    return {
      enabled: true,
      pageHeight: A4_PAGE_HEIGHT,
      marginTop: A4_MARGIN_TOP,
      marginBottom: A4_MARGIN_BOTTOM,
      pageGap: A4_PAGE_GAP,
      onPaginationChange: undefined,
    };
  },

  addCommands() {
    return {
      setPaginationEnabled:
        (enabled: boolean) =>
        ({ tr, dispatch }) => {
          this.options.enabled = enabled;
          if (dispatch) {
            tr.setMeta(PAGINATION_KEY, { type: "toggle", enabled });
            dispatch(tr);
          }
          return true;
        },
      refreshPagination:
        () =>
        ({ tr, dispatch }) => {
          if (dispatch) {
            tr.setMeta(PAGINATION_KEY, { type: "forceMeasure" });
            dispatch(tr);
          }
          return true;
        },
    };
  },

  addProseMirrorPlugins() {
    const extOptions = this.options;

    return [
      new Plugin<PaginationPluginState>({
        key: PAGINATION_KEY,

        state: {
          init: () => ({
            enabled: extOptions.enabled,
            breaks: [],
            endSpacerPx: Math.max(
              0,
              extOptions.pageHeight - extOptions.marginTop - extOptions.marginBottom
            ),
            totalPages: 1,
            signature: "",
            decorations: DecorationSet.empty,
          }),

          apply(tr, prev, _oldState, newState) {
            const meta = tr.getMeta(PAGINATION_KEY) as
              | { type: "toggle"; enabled: boolean }
              | {
                  type: "layout";
                  breaks: BreakEntry[];
                  endSpacerPx: number;
                  totalPages: number;
                  signature: string;
                }
              | { type: "forceMeasure" }
              | undefined;

            if (meta?.type === "toggle") {
              if (!meta.enabled) {
                return {
                  enabled: false,
                  breaks: [],
                  endSpacerPx: 0,
                  totalPages: 1,
                  signature: "disabled",
                  decorations: DecorationSet.empty,
                };
              }
              return {
                ...prev,
                enabled: true,
                signature: "",
              };
            }

            if (meta?.type === "forceMeasure") {
              if (!prev.enabled) return prev;
              return {
                ...prev,
                signature: "",
              };
            }

            if (meta?.type === "layout") {
              if (!prev.enabled) return prev;
              return {
                enabled: true,
                breaks: meta.breaks,
                endSpacerPx: meta.endSpacerPx,
                totalPages: meta.totalPages,
                signature: meta.signature,
                decorations: buildDecorations(
                  newState,
                  meta.breaks,
                  meta.endSpacerPx,
                  meta.totalPages,
                  extOptions
                ),
              };
            }

            if (!prev.enabled) {
              return prev;
            }

            if (tr.docChanged) {
              return {
                ...prev,
                decorations: prev.decorations.map(tr.mapping, tr.doc),
              };
            }

            return prev;
          },
        },

        props: {
          decorations(state) {
            return PAGINATION_KEY.getState(state)?.decorations ?? DecorationSet.empty;
          },
        },

        view(editorView) {
          let rafId = 0;
          let timerId = 0;
          let destroyed = false;
          let lastNotifiedKey = "";

          const notifyInfo = (state: EditorState) => {
            const ps = PAGINATION_KEY.getState(state);
            if (!ps) return;
            const currentPage = ps.enabled
              ? computeCurrentPage(ps.breaks, state.selection.from)
              : 1;
            const key = `${ps.enabled}|${currentPage}|${ps.totalPages}`;
            if (key !== lastNotifiedKey) {
              lastNotifiedKey = key;
              extOptions.onPaginationChange?.({
                enabled: ps.enabled,
                currentPage,
                totalPages: ps.totalPages,
              });
            }
          };

          const runMeasure = () => {
            rafId = 0;
            if (destroyed) return;
            const ps = PAGINATION_KEY.getState(editorView.state);
            if (!ps || !ps.enabled) {
              notifyInfo(editorView.state);
              return;
            }
            // Skip measuring while hidden (e.g. plain mode or calendar view)
            if (editorView.dom.offsetParent === null || editorView.dom.clientWidth === 0) {
              return;
            }
            const measured = measureLayout(editorView, extOptions);
            if (measured.signature !== ps.signature) {
              const tr = editorView.state.tr.setMeta(PAGINATION_KEY, {
                type: "layout",
                ...measured,
              });
              tr.setMeta("addToHistory", false);
              editorView.dispatch(tr);
            } else {
              notifyInfo(editorView.state);
            }
          };

          const scheduleMeasure = (immediate = false) => {
            if (destroyed) return;
            if (timerId) {
              window.clearTimeout(timerId);
              timerId = 0;
            }
            if (rafId) {
              window.cancelAnimationFrame(rafId);
              rafId = 0;
            }
            if (immediate) {
              rafId = window.requestAnimationFrame(runMeasure);
            } else {
              timerId = window.setTimeout(() => {
                timerId = 0;
                rafId = window.requestAnimationFrame(runMeasure);
              }, 35);
            }
          };

          let ro: ResizeObserver | null = null;
          if (typeof ResizeObserver !== "undefined") {
            let lastWidth = editorView.dom.clientWidth;
            ro = new ResizeObserver(() => {
              const w = editorView.dom.clientWidth;
              if (Math.abs(w - lastWidth) > 1) {
                lastWidth = w;
                if (w > 0) scheduleMeasure(true);
              }
            });
            ro.observe(editorView.dom);
          }

          const onImgLoad = (e: Event) => {
            if ((e.target as HTMLElement | null)?.tagName === "IMG") {
              scheduleMeasure(true);
            }
          };
          editorView.dom.addEventListener("load", onImgLoad, true);

          scheduleMeasure(true);

          return {
            update(view, prevState) {
              const ps = PAGINATION_KEY.getState(view.state);
              const prevPs = PAGINATION_KEY.getState(prevState);

              notifyInfo(view.state);

              if (!ps?.enabled) return;

              const toggledOn = !prevPs?.enabled && ps.enabled;
              const forced = ps.signature === "" && prevPs?.signature !== "";
              if (toggledOn || forced) {
                scheduleMeasure(true);
                return;
              }
              if (view.state.doc !== prevState.doc) {
                scheduleMeasure(false);
              }
            },
            destroy() {
              destroyed = true;
              if (timerId) window.clearTimeout(timerId);
              if (rafId) window.cancelAnimationFrame(rafId);
              ro?.disconnect();
              editorView.dom.removeEventListener("load", onImgLoad, true);
            },
          };
        },
      }),
    ];
  },
});
