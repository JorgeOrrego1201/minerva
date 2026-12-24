import type { Editor } from "@tiptap/core";
import { icons } from "../utils/icons";
import { showStatusToast } from "../utils/dialogs";

const CELL_BG_SWATCHES = [
  { label: "Sin color", value: "" },
  { label: "Gris suave", value: "#F1F5F9" },
  { label: "Azul suave", value: "#DBEAFE" },
  { label: "Verde suave", value: "#DCFCE7" },
  { label: "Amarillo suave", value: "#FEF9C3" },
  { label: "Naranja suave", value: "#FFEDD5" },
  { label: "Rosa suave", value: "#FCE7F3" },
  { label: "Violeta suave", value: "#EDE9FE" },
];

export class TableFloatingBar {
  private editor: Editor;
  private el: HTMLElement;
  private colorPopEl: HTMLElement;

  constructor(editor: Editor) {
    this.editor = editor;
    this.el = document.createElement("div");
    this.el.className = "table-floating-bar hidden";
    this.el.innerHTML = `
      <button type="button" class="tfb-btn" data-tcmd="addRowBefore" title="Insertar fila arriba">↑+F</button>
      <button type="button" class="tfb-btn" data-tcmd="addRowAfter" title="Insertar fila abajo">↓+F</button>
      <button type="button" class="tfb-btn" data-tcmd="delRow" title="Eliminar fila">−F</button>
      <span class="tfb-sep"></span>
      <button type="button" class="tfb-btn" data-tcmd="addColBefore" title="Insertar columna izquierda">←+C</button>
      <button type="button" class="tfb-btn" data-tcmd="addColAfter" title="Insertar columna derecha">→+C</button>
      <button type="button" class="tfb-btn" data-tcmd="delCol" title="Eliminar columna">−C</button>
      <span class="tfb-sep"></span>
      <button type="button" class="tfb-btn" data-tcmd="merge" title="Combinar celdas seleccionadas">${icons.mergeCells(15)}</button>
      <button type="button" class="tfb-btn" data-tcmd="split" title="Dividir celda">${icons.splitCell(15)}</button>
      <button type="button" class="tfb-btn" data-tcmd="sortAsc" title="Ordenar tabla por esta columna (A → Z)">${icons.sortAsc(15)}</button>
      <div class="tfb-color-wrap">
        <button type="button" class="tfb-btn" id="tfb-bg-trigger" title="Color de fondo de celda">
          <span class="tfb-color-dot"></span>
        </button>
        <div class="tfb-color-pop hidden" id="tfb-bg-pop">
          ${CELL_BG_SWATCHES.map(
            (s) =>
              `<button type="button" class="tfb-swatch${s.value === "" ? " tfb-swatch-clear" : ""}" data-cell-bg="${s.value}" style="${s.value ? `background:${s.value}` : ""}" title="${s.label}">${s.value === "" ? "×" : ""}</button>`
          ).join("")}
        </div>
      </div>
      <span class="tfb-sep"></span>
      <button type="button" class="tfb-btn" data-tcmd="header" title="Alternar fila de encabezado">Enc</button>
      <button type="button" class="tfb-btn tfb-danger" data-tcmd="deleteTable" title="Eliminar tabla">${icons.trash(15)}</button>
    `;
    document.body.appendChild(this.el);

    this.colorPopEl = this.el.querySelector("#tfb-bg-pop")!;

    this.el.addEventListener("mousedown", (e) => {
      e.preventDefault();
    });

    this.el.querySelector("#tfb-bg-trigger")!.addEventListener("click", (e) => {
      e.stopPropagation();
      this.colorPopEl.classList.toggle("hidden");
    });

    this.colorPopEl.addEventListener("click", (e) => {
      e.stopPropagation();
      const sw = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-cell-bg]");
      if (!sw || !this.editor.isEditable) return;
      const color = sw.dataset.cellBg || null;
      this.editor.chain().focus().setCellAttribute("backgroundColor", color).run();
      this.colorPopEl.classList.add("hidden");
    });

    this.el.addEventListener("click", (e) => {
      e.stopPropagation();
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-tcmd]");
      if (!btn || !this.editor.isEditable) return;
      this.colorPopEl.classList.add("hidden");
      const cmd = btn.dataset.tcmd!;
      const chain = this.editor.chain().focus();
      switch (cmd) {
        case "addRowBefore":
          chain.addRowBefore().run();
          break;
        case "addRowAfter":
          chain.addRowAfter().run();
          break;
        case "delRow":
          chain.deleteRow().run();
          break;
        case "addColBefore":
          chain.addColumnBefore().run();
          break;
        case "addColAfter":
          chain.addColumnAfter().run();
          break;
        case "delCol":
          chain.deleteColumn().run();
          break;
        case "merge":
          if (!this.editor.can().mergeCells()) {
            showStatusToast("Selecciona 2 o más celdas para combinarlas", "info");
          } else {
            chain.mergeCells().run();
          }
          break;
        case "split":
          if (!this.editor.can().splitCell()) {
            showStatusToast("Esta celda no está combinada", "info");
          } else {
            chain.splitCell().run();
          }
          break;
        case "sortAsc":
          this.sortCurrentTableColumn();
          break;
        case "header":
          chain.toggleHeaderRow().run();
          break;
        case "deleteTable":
          chain.deleteTable().run();
          this.hide();
          break;
      }
      this.update();
    });
  }

  public hide(): void {
    this.el.classList.add("hidden");
    this.colorPopEl.classList.add("hidden");
  }

  public destroy(): void {
    this.el.remove();
  }

  public update(): void {
    if (!this.editor.isEditable || !this.editor.isActive("table")) {
      this.hide();
      return;
    }

    const { $from } = this.editor.state.selection;
    let tablePos = -1;
    for (let d = $from.depth; d >= 1; d--) {
      if ($from.node(d).type.name === "table") {
        tablePos = $from.before(d);
        break;
      }
    }
    if (tablePos < 0) {
      this.hide();
      return;
    }

    const dom = this.editor.view.nodeDOM(tablePos) as HTMLElement | null;
    const tableEl = dom?.querySelector("table") ?? dom;
    if (!tableEl || typeof tableEl.getBoundingClientRect !== "function") {
      this.hide();
      return;
    }

    const tableRect = tableEl.getBoundingClientRect();
    if (tableRect.bottom < 40 || tableRect.top > window.innerHeight - 20) {
      this.hide();
      return;
    }

    // Update enabled/disabled state for merge & split
    const mergeBtn = this.el.querySelector<HTMLButtonElement>('[data-tcmd="merge"]');
    const splitBtn = this.el.querySelector<HTMLButtonElement>('[data-tcmd="split"]');
    if (mergeBtn) mergeBtn.disabled = !this.editor.can().mergeCells();
    if (splitBtn) splitBtn.disabled = !this.editor.can().splitCell();

    this.el.classList.remove("hidden");
    const barRect = this.el.getBoundingClientRect();
    const left = Math.min(
      window.innerWidth - barRect.width - 12,
      Math.max(12, tableRect.left + (tableRect.width - barRect.width) / 2)
    );
    let top = tableRect.top - barRect.height - 8;
    if (top < 54) {
      top = Math.min(window.innerHeight - barRect.height - 12, tableRect.bottom + 8);
    }
    this.el.style.left = `${left}px`;
    this.el.style.top = `${top}px`;
  }

  private sortCurrentTableColumn(): void {
    const { $from } = this.editor.state.selection;
    let tableDepth = -1;
    let rowDepth = -1;
    let cellColIndex = 0;

    for (let d = $from.depth; d >= 1; d--) {
      const name = $from.node(d).type.name;
      if (name === "tableRow" && rowDepth === -1) {
        rowDepth = d;
        cellColIndex = $from.index(d);
      }
      if (name === "table") {
        tableDepth = d;
        break;
      }
    }
    if (tableDepth < 0) return;

    const tableNode = $from.node(tableDepth);
    if (tableNode.childCount < 2) {
      showStatusToast("Se necesitan al menos 2 filas para ordenar", "info");
      return;
    }

    const rows: import("@tiptap/pm/model").Node[] = [];
    tableNode.forEach((r) => rows.push(r));

    const firstRowIsHeader =
      rows[0].childCount > 0 && rows[0].child(0).type.name === "tableHeader";
    const headerRows = firstRowIsHeader ? [rows[0]] : [];
    const bodyRows = firstRowIsHeader ? rows.slice(1) : rows;
    if (bodyRows.length < 2) {
      showStatusToast("Se necesitan al menos 2 filas de datos para ordenar", "info");
      return;
    }

    const getCellText = (row: import("@tiptap/pm/model").Node) => {
      if (cellColIndex < row.childCount) {
        return row.child(cellColIndex).textContent.trim();
      }
      return "";
    };

    const sortedBody = [...bodyRows].sort((a, b) =>
      getCellText(a).localeCompare(getCellText(b), "es", { sensitivity: "base", numeric: true })
    );

    const newRows = [...headerRows, ...sortedBody];
    const tablePos = $from.before(tableDepth);
    const newTable = tableNode.copy(
      (tableNode.content.constructor as typeof import("@tiptap/pm/model").Fragment).fromArray(
        newRows
      )
    );
    this.editor.view.dispatch(
      this.editor.state.tr.replaceWith(tablePos, tablePos + tableNode.nodeSize, newTable)
    );
    showStatusToast("Filas ordenadas por la columna actual (A → Z)", "success");
  }
}
