import Image from "@tiptap/extension-image";
import { icons } from "../utils/icons";

export const InteractiveImage = Image.extend({
  name: "image",

  addAttributes() {
    return {
      ...this.parent?.(),
      width: {
        default: null,
        parseHTML: (el) => {
          const w = el.getAttribute("data-width") || el.getAttribute("width");
          if (w) {
            const parsed = parseInt(w, 10);
            return Number.isNaN(parsed) ? null : parsed;
          }
          if (el.style.width && el.style.width.endsWith("px")) {
            const parsed = parseInt(el.style.width, 10);
            return Number.isNaN(parsed) ? null : parsed;
          }
          return null;
        },
        renderHTML: (attrs) => {
          if (!attrs.width) return {};
          return {
            "data-width": String(attrs.width),
            style: `width: ${attrs.width}px`,
          };
        },
      },
      align: {
        default: "left",
        parseHTML: (el) => el.getAttribute("data-align") || "left",
        renderHTML: (attrs) => ({
          "data-align": attrs.align || "left",
        }),
      },
      caption: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-caption") || "",
        renderHTML: (attrs) => {
          if (!attrs.caption) return {};
          return { "data-caption": attrs.caption };
        },
      },
    };
  },

  addNodeView() {
    return ({ node, editor, getPos }) => {
      const wrapper = document.createElement("figure");
      wrapper.className = "minerva-image-node minerva-figure";
      wrapper.contentEditable = "false";

      const box = document.createElement("div");
      box.className = "minerva-image-box";

      const img = document.createElement("img");
      img.className = "notacal-image";
      img.draggable = false;

      const toolbar = document.createElement("div");
      toolbar.className = "minerva-image-toolbar";
      toolbar.innerHTML = `
        <button type="button" class="img-tb-btn" data-img-align="left" title="Alinear a la izquierda">Izq</button>
        <button type="button" class="img-tb-btn" data-img-align="center" title="Centrar">Centro</button>
        <button type="button" class="img-tb-btn" data-img-align="right" title="Alinear a la derecha">Der</button>
        <span class="img-tb-sep"></span>
        <button type="button" class="img-tb-btn" data-img-size="reset" title="Tamaño automático">Auto</button>
        <button type="button" class="img-tb-btn" data-img-caption title="Añadir / editar pie de imagen">Pie</button>
        <span class="img-tb-sep"></span>
        <button type="button" class="img-tb-btn img-tb-danger" data-img-delete title="Eliminar imagen">${icons.trash(14)}</button>
      `;

      const handle = document.createElement("div");
      handle.className = "minerva-image-resize-handle";
      handle.title = "Arrastra para redimensionar";

      const captionInput = document.createElement("input");
      captionInput.type = "text";
      captionInput.className = "minerva-image-caption-input hidden";
      captionInput.placeholder = "Escribe un pie de imagen...";

      box.appendChild(img);
      box.appendChild(toolbar);
      box.appendChild(handle);
      wrapper.appendChild(box);
      wrapper.appendChild(captionInput);

      let currentNode = node;

      const updateAttrs = (patch: Record<string, unknown>) => {
        if (!editor.isEditable) return;
        const pos = typeof getPos === "function" ? getPos() : null;
        if (pos === null || pos === undefined) return;
        editor.view.dispatch(
          editor.state.tr.setNodeMarkup(pos, undefined, {
            ...currentNode.attrs,
            ...patch,
          })
        );
      };

      const syncDom = (n: typeof node) => {
        currentNode = n;
        img.src = n.attrs.src || "";
        img.alt = n.attrs.alt || "";
        const align = (n.attrs.align as string) || "left";
        wrapper.setAttribute("data-align", align);
        if (n.attrs.width) {
          box.style.width = `${n.attrs.width}px`;
        } else {
          box.style.width = "";
        }
        toolbar.querySelectorAll<HTMLButtonElement>("[data-img-align]").forEach((b) => {
          b.classList.toggle("active", b.dataset.imgAlign === align);
        });
        const cap = (n.attrs.caption as string) || "";
        if (document.activeElement !== captionInput) {
          captionInput.value = cap;
        }
        captionInput.classList.toggle("hidden", !cap && document.activeElement !== captionInput);
        captionInput.readOnly = !editor.isEditable;
      };

      syncDom(node);

      // Alignment & reset buttons
      toolbar.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      toolbar.addEventListener("click", (e) => {
        e.stopPropagation();
        if (!editor.isEditable) return;
        const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
        if (!btn) return;
        if (btn.dataset.imgAlign) {
          updateAttrs({ align: btn.dataset.imgAlign });
        } else if (btn.dataset.imgSize === "reset") {
          updateAttrs({ width: null });
        } else if ("imgCaption" in btn.dataset) {
          captionInput.classList.remove("hidden");
          captionInput.focus();
          captionInput.select();
        } else if ("imgDelete" in btn.dataset) {
          const pos = typeof getPos === "function" ? getPos() : null;
          if (pos !== null && pos !== undefined) {
            editor.view.dispatch(
              editor.state.tr.delete(pos, pos + currentNode.nodeSize)
            );
            editor.commands.focus();
          }
        }
      });

      captionInput.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Enter" || e.key === "Escape") {
          captionInput.blur();
        }
      });
      captionInput.addEventListener("blur", () => {
        const val = captionInput.value.trim();
        updateAttrs({ caption: val });
        captionInput.classList.toggle("hidden", !val);
      });

      // Drag-to-resize handle
      handle.addEventListener("mousedown", (e) => {
        if (!editor.isEditable) return;
        e.preventDefault();
        e.stopPropagation();
        const startX = e.clientX;
        const startWidth = box.getBoundingClientRect().width;
        wrapper.classList.add("resizing");

        const onMove = (ev: MouseEvent) => {
          const delta = ev.clientX - startX;
          const next = Math.round(Math.max(80, Math.min(920, startWidth + delta)));
          box.style.width = `${next}px`;
        };
        const onUp = (ev: MouseEvent) => {
          window.removeEventListener("mousemove", onMove);
          window.removeEventListener("mouseup", onUp);
          wrapper.classList.remove("resizing");
          const delta = ev.clientX - startX;
          const next = Math.round(Math.max(80, Math.min(920, startWidth + delta)));
          updateAttrs({ width: next });
        };
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
      });

      return {
        dom: wrapper,
        update: (updatedNode) => {
          if (updatedNode.type.name !== "image") return false;
          syncDom(updatedNode);
          return true;
        },
        selectNode: () => {
          wrapper.classList.add("ProseMirror-selectednode");
        },
        deselectNode: () => {
          wrapper.classList.remove("ProseMirror-selectednode");
        },
        stopEvent: (ev) => {
          const target = ev.target as HTMLElement | null;
          if (!target) return false;
          return target === captionInput || Boolean(target.closest(".minerva-image-toolbar"));
        },
      };
    };
  },
});
