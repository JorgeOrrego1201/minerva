import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import { icons } from "../utils/icons";
import { showStatusToast } from "../utils/dialogs";

const CODE_LANGUAGES: Array<{ value: string; label: string }> = [
  { value: "plaintext", label: "Texto plano" },
  { value: "typescript", label: "TypeScript" },
  { value: "javascript", label: "JavaScript" },
  { value: "python", label: "Python" },
  { value: "rust", label: "Rust" },
  { value: "html", label: "HTML / XML" },
  { value: "css", label: "CSS" },
  { value: "sql", label: "SQL" },
  { value: "json", label: "JSON" },
  { value: "bash", label: "Bash / Shell" },
  { value: "java", label: "Java" },
  { value: "csharp", label: "C#" },
  { value: "cpp", label: "C / C++" },
  { value: "go", label: "Go" },
  { value: "yaml", label: "YAML" },
  { value: "markdown", label: "Markdown" },
];

export const CodeBlockWithLanguage = CodeBlockLowlight.extend({
  addKeyboardShortcuts() {
    return {
      ...this.parent?.(),
      Tab: () => {
        if (!this.editor.isActive("codeBlock")) return false;
        return this.editor.commands.insertContent("  ");
      },
      "Shift-Tab": () => {
        if (!this.editor.isActive("codeBlock")) return false;
        const { state } = this.editor;
        const { from } = state.selection;
        const textBefore = state.doc.textBetween(Math.max(1, from - 2), from);
        if (textBefore === "  ") {
          this.editor.commands.deleteRange({ from: from - 2, to: from });
          return true;
        }
        if (textBefore.endsWith(" ") || textBefore.endsWith("\t")) {
          this.editor.commands.deleteRange({ from: from - 1, to: from });
          return true;
        }
        return true;
      },
    };
  },

  addNodeView() {
    return ({ node, editor, getPos }) => {
      const wrapper = document.createElement("div");
      wrapper.className = "code-block-node-wrap";

      const header = document.createElement("div");
      header.className = "code-block-header";
      header.contentEditable = "false";

      const select = document.createElement("select");
      select.className = "code-lang-select";
      select.title = "Lenguaje de resaltado de sintaxis";
      select.ariaLabel = select.title;
      select.innerHTML = CODE_LANGUAGES.map(
        (l) => `<option value="${l.value}">${l.label}</option>`
      ).join("");

      const actionsRight = document.createElement("div");
      actionsRight.className = "code-block-header-actions";

      const wrapBtn = document.createElement("button");
      wrapBtn.type = "button";
      wrapBtn.className = "code-copy-btn";
      wrapBtn.title = "Alternar ajuste de línea (Word Wrap)";
      wrapBtn.innerHTML = `${icons.wrapText(12)} <span>Ajustar</span>`;

      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "code-copy-btn";
      copyBtn.title = "Copiar código";
      copyBtn.innerHTML = `${icons.copy(12)} <span>Copiar</span>`;

      actionsRight.appendChild(wrapBtn);
      actionsRight.appendChild(copyBtn);

      header.appendChild(select);
      header.appendChild(actionsRight);

      const body = document.createElement("div");
      body.className = "code-block-body";

      const gutter = document.createElement("div");
      gutter.className = "code-block-gutter";
      gutter.contentEditable = "false";
      gutter.setAttribute("aria-hidden", "true");

      const pre = document.createElement("pre");
      const code = document.createElement("code");
      pre.appendChild(code);

      body.appendChild(gutter);
      body.appendChild(pre);

      wrapper.appendChild(header);
      wrapper.appendChild(body);

      let currentNode = node;
      let wrapped = false;

      const sync = (n: typeof node) => {
        currentNode = n;
        const lang = (n.attrs.language as string) || "plaintext";
        if (!CODE_LANGUAGES.some((l) => l.value === lang)) {
          const opt = document.createElement("option");
          opt.value = lang;
          opt.textContent = lang;
          select.appendChild(opt);
        }
        select.value = lang;
        select.disabled = !editor.isEditable;
        code.className = lang ? `language-${lang}` : "";

        const lineCount = Math.max(1, n.textContent.split("\n").length);
        let nums = "";
        for (let i = 1; i <= lineCount; i++) {
          nums += `<div>${i}</div>`;
        }
        gutter.innerHTML = nums;
      };

      sync(node);

      select.addEventListener("change", () => {
        if (!editor.isEditable) return;
        const pos = typeof getPos === "function" ? getPos() : null;
        if (pos === null || pos === undefined) return;
        editor.view.dispatch(
          editor.state.tr.setNodeMarkup(pos, undefined, {
            ...currentNode.attrs,
            language: select.value,
          })
        );
      });

      wrapBtn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      wrapBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        wrapped = !wrapped;
        wrapper.classList.toggle("is-wrapped", wrapped);
        wrapBtn.classList.toggle("active", wrapped);
      });

      copyBtn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      copyBtn.addEventListener("click", async (e) => {
        e.stopPropagation();
        try {
          await navigator.clipboard.writeText(currentNode.textContent);
          showStatusToast("Código copiado al portapapeles", "success");
        } catch {
          showStatusToast("No se pudo copiar el código", "error");
        }
      });

      return {
        dom: wrapper,
        contentDOM: code,
        update: (updatedNode) => {
          if (updatedNode.type !== this.type) return false;
          sync(updatedNode);
          return true;
        },
        stopEvent: (event) => {
          const target = event.target as HTMLElement | null;
          return Boolean(target && target.closest(".code-block-header"));
        },
      };
    };
  },
});
