import type { ExportFormat } from "../types";
import { escapeHtml } from "../utils/date";
import { icons } from "../utils/icons";

export const HEADING_STYLES = [
  { id: "p", label: "Texto normal", previewSize: "13.5px", previewWeight: "400" },
  { id: "h1", label: "Título 1", previewSize: "19px", previewWeight: "700" },
  { id: "h2", label: "Título 2", previewSize: "16px", previewWeight: "700" },
  { id: "h3", label: "Título 3", previewSize: "14px", previewWeight: "600" },
  { id: "h4", label: "Título 4", previewSize: "13px", previewWeight: "600" },
];

export const FONT_FAMILIES = [
  { label: "Predeterminada", value: "" },
  { label: "Segoe UI", value: "'Segoe UI', system-ui, sans-serif" },
  { label: "Calibri", value: "Calibri, 'Segoe UI', sans-serif" },
  { label: "Arial", value: "Arial, Helvetica, sans-serif" },
  { label: "Verdana", value: "Verdana, Geneva, sans-serif" },
  { label: "Trebuchet MS", value: "'Trebuchet MS', sans-serif" },
  { label: "Georgia", value: "Georgia, serif" },
  { label: "Times New Roman", value: "'Times New Roman', Times, serif" },
  { label: "Garamond", value: "Garamond, Georgia, serif" },
  { label: "Consolas", value: "Consolas, 'Courier New', monospace" },
  { label: "Courier New", value: "'Courier New', Courier, monospace" },
];

const FONT_SIZE_PRESETS = [8, 9, 10, 11, 12, 14, 15, 16, 18, 20, 22, 24, 26, 28, 32, 36, 48, 72];

const LINE_HEIGHT_PRESETS = [
  { value: "1", label: "1,0 · Sencillo" },
  { value: "1.15", label: "1,15 · Compacto" },
  { value: "1.5", label: "1,5 · Estándar" },
  { value: "1.75", label: "1,75 · Cómodo" },
  { value: "2", label: "2,0 · Doble" },
  { value: "2.5", label: "2,5 · Amplio" },
];

const PARA_SPACE_PRESETS = [0, 4, 6, 8, 12, 16, 24];

const TEXT_COLORS = [
  { value: "#37352F", label: "Negro" },
  { value: "#787774", label: "Gris" },
  { value: "#9F6B53", label: "Marrón" },
  { value: "#D9730D", label: "Naranja" },
  { value: "#CB912F", label: "Amarillo" },
  { value: "#448361", label: "Verde" },
  { value: "#337EA9", label: "Azul" },
  { value: "#9065B0", label: "Morado" },
  { value: "#C14C8A", label: "Rosa" },
  { value: "#D44C47", label: "Rojo" },
];

const HIGHLIGHT_COLORS = [
  { value: "#FEF08A", label: "Amarillo" },
  { value: "#FADEC9", label: "Naranja" },
  { value: "#DBEDDB", label: "Verde" },
  { value: "#D3E5EF", label: "Azul" },
  { value: "#E8DEEE", label: "Morado" },
  { value: "#F5E0E9", label: "Rosa" },
  { value: "#FFE2DD", label: "Rojo" },
  { value: "#E3E2E0", label: "Gris" },
];

const EXPORT_FORMAT_ITEMS: Array<{ fmt: ExportFormat; badge: string; label: string }> = [
  { fmt: "docx", badge: ".docx", label: "Word" },
  { fmt: "pdf", badge: ".pdf", label: "PDF" },
  { fmt: "odt", badge: ".odt", label: "LibreOffice" },
  { fmt: "md", badge: ".md", label: "Markdown" },
  { fmt: "html", badge: ".html", label: "HTML" },
  { fmt: "txt", badge: ".txt", label: "Texto" },
];

const TABLE_GRID_ROWS = 8;
const TABLE_GRID_COLS = 8;

/** HTML of the notes view: sidebar, editor and its toolbars. The controllers bind it. */
export function notesShellHtml(): string {
  const gridCells: string[] = [];
  for (let r = 1; r <= TABLE_GRID_ROWS; r++) {
    for (let c = 1; c <= TABLE_GRID_COLS; c++) {
      gridCells.push(
        `<div class="tg-picker-cell" data-r="${r}" data-c="${c}" role="button" aria-label="${r} por ${c}"></div>`
      );
    }
  }

  return `
    <div class="notes-layout" id="notes-layout">
      <aside class="app-sidebar notes-sidebar">
        <div data-nav-slot="top"></div>
        <div class="sidebar-create">
          <button class="btn btn-primary" id="btn-new-note" title="Nueva nota (Ctrl+N)">
            ${icons.plus(15)} <span>Nueva nota</span>
          </button>
          <button type="button" class="icon-btn" id="btn-open-templates" title="Crear una nota usando una plantilla" aria-label="Plantillas">${icons.templates(15)}</button>
          <button type="button" class="icon-btn" id="btn-import-doc" title="Importar archivo .docx, .md, .html o .txt" aria-label="Importar">${icons.upload(15)}</button>
        </div>

        <div class="sidebar-scroll">
          <section class="folders-section">
            <div class="section-header-row">
              <button type="button" class="section-label section-toggle" data-section-toggle="folders" aria-controls="folder-list">${icons.chevronRightSm(12)} Carpetas</button>
              <div class="section-row-actions">
                <button class="icon-btn-xs" id="btn-batch-export" title="Exportar varias notas en lote (.zip)" aria-label="Exportar en lote">${icons.zipBox(14)}</button>
                <button class="icon-btn-xs" id="btn-add-folder" title="Crear carpeta" aria-label="Crear carpeta">${icons.plus(15)}</button>
              </div>
            </div>
            <div id="folder-list"></div>
          </section>

          <section class="sidebar-section hidden" id="tags-section">
            <div class="section-header-row">
              <button type="button" class="section-label section-toggle" data-section-toggle="tags" aria-controls="tag-list">${icons.chevronRightSm(12)} Etiquetas</button>
              <button class="btn-link hidden" id="btn-clear-tag">Quitar filtro</button>
            </div>
            <div class="tag-chips" id="tag-list"></div>
          </section>

          <section class="sidebar-section notes-list-section">
            <div class="section-header-row">
              <span class="section-label" id="notes-list-heading">Notas</span>
              <div class="section-row-actions">
                <button class="btn-link danger-link hidden" id="btn-empty-trash">Vaciar papelera</button>
                <button type="button" class="icon-btn-xs" id="btn-global-search" title="Buscar en el contenido de todas las notas (Ctrl+Shift+F)" aria-label="Búsqueda global">${icons.searchAll(15)}</button>
                <button type="button" class="icon-btn-xs" id="btn-toggle-filters" title="Ordenar y filtrar" aria-label="Ordenar y filtrar" aria-expanded="false" aria-controls="notes-filter-bar">${icons.filter(14)}</button>
              </div>
            </div>
            <div class="search-box">
              <span class="search-icon">${icons.search(14)}</span>
              <input id="notes-search-input" type="search" placeholder="Buscar notas o #etiquetas" aria-label="Buscar notas o etiquetas" autocomplete="off" />
            </div>
            <div class="notes-filter-bar hidden" id="notes-filter-bar">
              <label>Ordenar por
                <select id="notes-sort-select" class="select-compact-xs">
                  <option value="updated">Recientes</option>
                  <option value="created">Creación</option>
                  <option value="title">Título A–Z</option>
                  <option value="mode">Por estilo</option>
                </select>
              </label>
              <label>Mostrar
                <select id="notes-filter-select" class="select-compact-xs">
                  <option value="all">Todas</option>
                  <option value="rich">Completo</option>
                  <option value="plain">Básico</option>
                  <option value="tasks">Con tareas</option>
                  <option value="encrypted">Cifradas</option>
                </select>
              </label>
            </div>
            <div class="notes-list" id="notes-list"></div>
          </section>
        </div>

        <div class="sidebar-trash">
          <button class="side-row" id="btn-toggle-trash">
            ${icons.trash(16)} <span class="side-row-label">Papelera</span>
            <span class="trash-count" id="trash-count-badge">0</span>
          </button>
        </div>
        <div data-nav-slot="bottom"></div>
      </aside>

      <div class="pane-resizer" id="notes-sidebar-resizer" role="separator" aria-orientation="vertical" title="Arrastra para ajustar el ancho de la barra lateral (doble clic para restablecer)"></div>

      <section class="editor-area">
        <div class="editor-empty-state" id="editor-empty-state">
          <button class="icon-btn empty-sidebar-toggle" data-toggle-notes-sidebar title="Ocultar barra lateral (Ctrl+\\)">${icons.panelLeft(16)}</button>
          <h3>Empieza a escribir</h3>
          <p>Elige una nota de la lista o crea una nueva.</p>
          <div class="empty-state-actions">
            <button class="side-row" id="btn-empty-new-note">${icons.plus(16)} <span class="side-row-label">Nota en blanco</span> <span class="side-row-hint">Ctrl N</span></button>
            <button class="side-row" id="btn-empty-templates">${icons.templates(16)} <span class="side-row-label">Usar una plantilla</span></button>
            <button class="side-row" id="btn-empty-import">${icons.upload(16)} <span class="side-row-label">Importar un documento</span> <span class="side-row-hint">.docx .md .html .txt</span></button>
          </div>
        </div>

        <div class="editor-pane hidden" id="editor-pane">
          <div class="notes-tabs-bar hidden" id="notes-tabs-bar" role="group" aria-label="Notas abiertas"></div>

          <div class="trash-banner hidden" id="trash-banner">
            <span>Esta nota está en la papelera (solo lectura).</span>
            <div class="trash-banner-actions">
              <button class="btn btn-sm btn-primary" id="btn-restore-note">Restaurar</button>
              <button class="btn btn-sm btn-danger" id="btn-purge-note">Eliminar definitivamente</button>
            </div>
          </div>

          <div class="lock-banner hidden" id="lock-banner">
            <span>${icons.lock(14)} Esta nota está bloqueada en modo solo lectura para evitar ediciones accidentales.</span>
            <button class="btn btn-sm btn-ghost" id="btn-unlock-note">Desbloquear edición</button>
          </div>

          <div class="encrypted-banner hidden" id="encrypted-banner">
            <span>${icons.shieldLock(14)} Nota cifrada desbloqueada en esta sesión (se bloqueará automáticamente tras 5 min de inactividad).</span>
            <div class="trash-banner-actions">
              <button class="btn btn-sm btn-ghost" id="btn-relock-encrypted">Bloquear ahora</button>
              <button class="btn btn-sm btn-danger-ghost" id="btn-remove-encryption">Quitar cifrado</button>
            </div>
          </div>

          <div class="editor-topbar">
            <button class="icon-btn sidebar-toggle-btn" data-toggle-notes-sidebar title="Ocultar barra lateral (Ctrl+\\)">${icons.panelLeft(16)}</button>
            <select id="note-folder-select" class="crumb-folder" title="Carpeta de la nota" aria-label="Carpeta"></select>
            <span class="crumb-sep" aria-hidden="true">/</span>
            <span class="crumb-title" id="crumb-title" aria-hidden="true"></span>
            <div class="editor-topbar-actions">
              <button class="icon-btn" id="btn-pin-note" title="Fijar nota">${icons.pin(16)}</button>
              <button class="icon-btn" id="btn-lock-note" title="Bloquear en modo solo lectura">${icons.unlock(16)}</button>
              <button class="icon-btn btn-icon-badge" id="btn-toggle-comments" title="Comentarios marginales de la nota">
                ${icons.messageSquare(16)}
                <span class="mini-count-badge hidden" id="comments-count-badge">0</span>
              </button>
              <button class="icon-btn" id="btn-toggle-split" title="Vista dividida lado a lado (Split View)">${icons.columns(16)}</button>
              <button class="icon-btn" id="btn-toggle-find" title="Buscar y reemplazar (Ctrl+F)">${icons.search(16)}</button>

              <!-- Compact 2-mode Export Popover -->
              <div class="dropdown-wrap">
                <button class="btn-topbar-pill" id="btn-export-menu" title="Exportar o imprimir esta nota">
                  ${icons.download(14)} <span>Exportar</span>
                </button>
                <div class="dropdown-menu export-popover hidden" id="export-dropdown">
                  <div class="export-mode-tabs" role="tablist">
                    <button type="button" class="exp-tab active" data-export-mode="quick" role="tab">Rápido</button>
                    <button type="button" class="exp-tab" data-export-mode="saveAs" role="tab">Guardar como...</button>
                  </div>
                  <div class="export-mode-hint" id="export-mode-hint">Guarda en 1 clic en Documentos\\Minerva</div>
                  <div class="export-format-grid">
                    ${EXPORT_FORMAT_ITEMS.map(
                      (item) => `
                        <button type="button" class="exp-fmt-btn" data-export-fmt="${item.fmt}">
                          <span class="exp-fmt-ext">${item.badge}</span>
                          <span class="exp-fmt-name">${item.label}</span>
                        </button>`
                    ).join("")}
                  </div>
                  <div class="dd-divider"></div>
                  <button type="button" data-export-action="print">Imprimir (diálogo del sistema)</button>
                  <button type="button" data-export-action="batch">Exportar varias notas (.zip)</button>
                  <button type="button" data-export-action="open-folder">Abrir carpeta de exportaciones</button>
                </div>
              </div>

              <!-- More Note Actions Menu -->
              <div class="dropdown-wrap">
                <button class="icon-btn" id="btn-note-more" title="Más acciones de la nota (Esquema, Historial, Plantilla, Papelera)">${icons.moreHorizontal(16)}</button>
                <div class="dropdown-menu hidden" id="note-more-dropdown">
                  <div class="topbar-overflow is-empty" id="topbar-overflow"></div>
                  <button type="button" class="dd-icon-row" data-note-more="outline">
                    <span class="dd-row-left">${icons.outline(14)} <span>Esquema del documento</span></span>
                    <span class="dd-check hidden" id="more-outline-check">${icons.check(13)}</span>
                  </button>
                  <button type="button" class="dd-icon-row" data-note-more="history">
                    <span class="dd-row-left">${icons.history(14)} <span>Historial de versiones</span></span>
                  </button>
                  <button type="button" class="dd-icon-row" data-note-more="save-template">
                    <span class="dd-row-left">${icons.templates(14)} <span>Guardar como plantilla</span></span>
                  </button>
                  <button type="button" class="dd-icon-row" data-note-more="attach-file">
                    <span class="dd-row-left">${icons.paperclip(14)} <span>Adjuntar archivo (PDF, ZIP, etc.)</span></span>
                  </button>
                  <button type="button" class="dd-icon-row" data-note-more="encrypt-toggle">
                    <span class="dd-row-left">${icons.shieldLock(14)} <span id="more-encrypt-label">Cifrar con contraseña</span></span>
                  </button>
                  <button type="button" class="dd-icon-row" data-note-more="convert-mode">
                    <span class="dd-row-left">${icons.switchMode(14)} <span id="more-convert-mode-label">Convertir a Estilo Básico</span></span>
                  </button>
                  <button type="button" class="dd-icon-row" data-note-more="duplicate">
                    <span class="dd-row-left">${icons.copy(14)} <span>Duplicar nota</span></span>
                  </button>
                  <div class="dd-divider"></div>
                  <button type="button" class="dd-icon-row danger-link" data-note-more="delete">
                    <span class="dd-row-left">${icons.trash(14)} <span>Mover a la papelera</span></span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div class="word-toolbar" id="word-toolbar">
            <!-- History & Format Painter -->
            <div class="tb-group">
              <button class="tb-btn" data-cmd="undo" title="Deshacer (Ctrl+Z)">${icons.undo(15)}</button>
              <button class="tb-btn" data-cmd="redo" title="Rehacer (Ctrl+Y)">${icons.redo(15)}</button>
              <button class="tb-btn" id="btn-format-painter" title="Copiar formato (Ctrl+Alt+C / Ctrl+Alt+V)">${icons.formatPainter(14)}</button>
            </div>
            <span class="tb-sep"></span>

            <!-- Custom Style, Font Family, Editable Font Size -->
            <div class="tb-group tb-typo-group">
              <div class="custom-dd-wrap">
                <button class="tb-dd-trigger tb-dd-style" id="btn-dd-heading" title="Estilo de párrafo">
                  <span class="dd-trigger-label" id="dd-heading-label">Texto normal</span>
                  ${icons.chevronDown(12)}
                </button>
                <div class="custom-dd-menu hidden" id="menu-dd-heading">
                  ${HEADING_STYLES.map(
                    (s) => `
                      <button class="custom-dd-item" data-heading-val="${s.id}">
                        <span style="font-size:${s.previewSize};font-weight:${s.previewWeight}">${s.label}</span>
                        <span class="dd-check">${icons.check(13)}</span>
                      </button>`
                  ).join("")}
                </div>
              </div>

              <div class="custom-dd-wrap">
                <button class="tb-dd-trigger tb-dd-font" id="btn-dd-font" title="Tipo de fuente">
                  <span class="dd-trigger-label" id="dd-font-label">Predeterminada</span>
                  ${icons.chevronDown(12)}
                </button>
                <div class="custom-dd-menu custom-dd-scroll hidden" id="menu-dd-font">
                  ${FONT_FAMILIES.map(
                    (f) => `
                      <button class="custom-dd-item" data-font-val="${escapeHtml(f.value)}">
                        <span style="${f.value ? `font-family:${escapeHtml(f.value)}` : ""}">${escapeHtml(f.label)}</span>
                        <span class="dd-check">${icons.check(13)}</span>
                      </button>`
                  ).join("")}
                </div>
              </div>

              <div class="custom-dd-wrap">
                <div class="font-size-combo" title="Tamaño de letra (escribe cualquier valor y pulsa Enter)">
                  <button type="button" class="fsc-step" id="btn-size-dec" title="Reducir tamaño">−</button>
                  <input id="tb-font-size-input" class="fsc-input" type="text" inputmode="numeric" value="15" aria-label="Tamaño de letra" />
                  <button type="button" class="fsc-step" id="btn-size-inc" title="Aumentar tamaño">+</button>
                  <button type="button" class="fsc-chevron" id="btn-dd-size" title="Elegir tamaño">${icons.chevronDown(11)}</button>
                </div>
                <div class="custom-dd-menu custom-dd-size custom-dd-scroll hidden" id="menu-dd-size">
                  ${FONT_SIZE_PRESETS.map(
                    (sz) => `
                      <button class="custom-dd-item" data-size-val="${sz}px">
                        <span>${sz}</span>
                        <span class="dd-check">${icons.check(12)}</span>
                      </button>`
                  ).join("")}
                  <div class="dd-divider"></div>
                  <button class="custom-dd-item dd-muted-item" data-size-val="">
                    <span>Predeterminado</span>
                  </button>
                </div>
              </div>
            </div>
            <span class="tb-sep"></span>

            <!-- Primary Inline Marks -->
            <div class="tb-group">
              <button class="tb-btn" data-cmd="bold" title="Negrita (Ctrl+B)">${icons.bold(14)}</button>
              <button class="tb-btn" data-cmd="italic" title="Cursiva (Ctrl+I)">${icons.italic(14)}</button>
              <button class="tb-btn" data-cmd="underline" title="Subrayado (Ctrl+U)">${icons.underline(14)}</button>
              <button class="tb-btn" data-cmd="strike" title="Tachado">${icons.strike(14)}</button>
            </div>
            <span class="tb-sep"></span>

            <!-- Colors -->
            <div class="tb-group">
              <div class="color-picker-wrap">
                <button class="tb-btn tb-btn-color" id="btn-text-color" title="Color de texto">
                  <span class="color-letter">A</span>
                  <span class="color-bar" id="text-color-bar" style="background:var(--text-primary)"></span>
                </button>
                <div class="color-popover hidden" id="text-color-popover">
                  <div class="swatch-grid">
                    ${TEXT_COLORS.map((c) => `<button class="swatch" data-text-color="${c.value}" style="background:${c.value}" title="${c.label}" aria-label="${c.label}"></button>`).join("")}
                  </div>
                  <div class="popover-footer">
                    <input type="color" id="custom-text-color" value="#37352F" title="Color personalizado" />
                    <button class="btn-link" id="reset-text-color">Restablecer</button>
                  </div>
                </div>
              </div>

              <div class="color-picker-wrap">
                <button class="tb-btn tb-btn-color" id="btn-highlight-color" title="Resaltado">
                  ${icons.highlighter(13)}
                  <span class="color-bar" id="highlight-color-bar" style="background:#FEF08A"></span>
                </button>
                <div class="color-popover hidden" id="highlight-color-popover">
                  <div class="swatch-grid">
                    ${HIGHLIGHT_COLORS.map((c) => `<button class="swatch" data-highlight-color="${c.value}" style="background:${c.value}" title="${c.label}" aria-label="${c.label}"></button>`).join("")}
                  </div>
                  <div class="popover-footer">
                    <button class="btn-link" id="reset-highlight-color">Quitar resaltado</button>
                  </div>
                </div>
              </div>
            </div>
            <span class="tb-sep"></span>

            <!-- Alignment, Line Height & Paragraph Spacing -->
            <div class="tb-group">
              <button class="tb-btn" data-align="left" title="Alinear a la izquierda">${icons.alignLeft(14)}</button>
              <button class="tb-btn" data-align="center" title="Centrar">${icons.alignCenter(14)}</button>
              <button class="tb-btn" data-align="right" title="Alinear a la derecha">${icons.alignRight(14)}</button>
              <button class="tb-btn" data-align="justify" title="Justificar">${icons.alignJustify(14)}</button>

              <div class="custom-dd-wrap">
                <button class="tb-btn tb-btn-lh" id="btn-dd-lineheight" title="Interlineado y espaciado de párrafo">
                  ${icons.lineHeight(14)}
                  <span class="lh-mini-label" id="dd-lh-label"></span>
                </button>
                <div class="custom-dd-menu custom-dd-spacing hidden" id="menu-dd-lineheight">
                  <div class="dd-menu-title">Interlineado</div>
                  ${LINE_HEIGHT_PRESETS.map(
                    (lh) => `
                      <button class="custom-dd-item" data-lh-val="${lh.value}">
                        <span>${lh.label}</span>
                        <span class="dd-check">${icons.check(13)}</span>
                      </button>`
                  ).join("")}
                  <div class="dd-divider"></div>
                  <div class="dd-menu-title">Espaciado de párrafo (pt)</div>
                  <div class="para-spacing-grid">
                    <label class="ps-field">
                      <span>Antes</span>
                      <select id="ps-before-select" class="select-compact-xs">
                        <option value="">Auto</option>
                        ${PARA_SPACE_PRESETS.map((pt) => `<option value="${pt}">${pt} pt</option>`).join("")}
                      </select>
                    </label>
                    <label class="ps-field">
                      <span>Después</span>
                      <select id="ps-after-select" class="select-compact-xs">
                        <option value="">Auto</option>
                        ${PARA_SPACE_PRESETS.map((pt) => `<option value="${pt}">${pt} pt</option>`).join("")}
                      </select>
                    </label>
                  </div>
                  <div class="dd-divider"></div>
                  <button class="custom-dd-item dd-muted-item" data-lh-val="">
                    <span>Restablecer interlineado y espaciado</span>
                  </button>
                </div>
              </div>
            </div>
            <span class="tb-sep"></span>

            <!-- Lists & Indentation -->
            <div class="tb-group">
              <button class="tb-btn" data-cmd="bulletList" title="Lista con viñetas">${icons.bulletList(15)}</button>
              <button class="tb-btn" data-cmd="orderedList" title="Lista numerada">${icons.orderedList(15)}</button>
              <button class="tb-btn" data-cmd="taskList" title="Lista de tareas (agendables en calendario)">${icons.taskList(15)}</button>
              <button class="tb-btn" data-cmd="outdent" title="Disminuir sangría (Shift+Tab)">${icons.outdent(14)}</button>
              <button class="tb-btn" data-cmd="indent" title="Aumentar sangría (Tab)">${icons.indent(14)}</button>
            </div>
            <span class="tb-sep"></span>

            <!-- Insert & Overflow More Format -->
            <div class="tb-group">
              <button class="tb-btn" data-cmd="blockquote" title="Cita">${icons.quote(14)}</button>
              <button class="tb-btn" data-cmd="link" title="Insertar / editar enlace">${icons.link(14)}</button>

              <!-- Word-style Table Creator Popover -->
              <div class="custom-dd-wrap">
                <button class="tb-btn" id="btn-table-menu" title="Insertar / editar tabla">${icons.table(15)}</button>
                <div class="table-picker-popover hidden" id="table-popover">
                  <div class="tp-header">
                    <span class="tp-title" id="tp-dim-label">Insertar tabla · 3 × 3</span>
                    <span class="tp-hint">Arrastra o haz clic</span>
                  </div>
                  <div class="tp-grid" id="tp-grid" style="grid-template-columns: repeat(${TABLE_GRID_COLS}, 1fr)">
                    ${gridCells.join("")}
                  </div>
                  <form class="tp-custom-form" id="tp-custom-form">
                    <input id="tp-custom-input" type="text" placeholder="Ej. 4x4, 1x2, 5x3" autocomplete="off" />
                    <button type="submit" class="btn btn-sm btn-primary">Insertar</button>
                  </form>
                  <label class="tp-header-toggle">
                    <input type="checkbox" id="tp-with-header" checked />
                    <span>Incluir fila de encabezado</span>
                  </label>
                  <div class="dd-divider"></div>
                  <div class="tp-actions-grid" id="tp-actions-grid">
                    <button type="button" data-table-cmd="addRowAfter">+ Fila debajo</button>
                    <button type="button" data-table-cmd="addColAfter">+ Columna</button>
                    <button type="button" data-table-cmd="delRow">− Fila</button>
                    <button type="button" data-table-cmd="delCol">− Columna</button>
                    <button type="button" data-table-cmd="toggleHeader">Encabezado</button>
                    <button type="button" data-table-cmd="deleteTable" class="danger-link">Eliminar tabla</button>
                  </div>
                </div>
              </div>

              <button class="tb-btn" id="btn-insert-image" title="Insertar imagen (o pega con Ctrl+V)">${icons.image(15)}</button>
              <input type="file" id="note-image-file-input" accept="image/*" class="hidden" />

            </div>
            <div class="tb-group">
              <!-- Groups that don't fit in the window -->
              <div class="custom-dd-wrap">
                <button class="tb-btn hidden" id="btn-toolbar-overflow" title="Mostrar las herramientas que no caben">${icons.chevronsRight(15)}</button>
                <div class="custom-dd-menu custom-dd-right tb-overflow-panel hidden" id="toolbar-overflow"></div>
              </div>

              <!-- Secondary Format Popover (keeps toolbar clean on 1 line) -->
              <div class="custom-dd-wrap">
                <button class="tb-btn" id="btn-more-format" title="Más formato (superíndice, código, mayúsculas, divisor, limpiar)">${icons.moreHorizontal(15)}</button>
                <div class="custom-dd-menu custom-dd-right hidden" id="menu-more-format">
                  <div class="dd-menu-title">Formato avanzado</div>
                  <button type="button" class="custom-dd-item" data-more-cmd="superscript">
                    <span class="dd-row-left">${icons.superscript(14)} <span>Superíndice (x²)</span></span>
                  </button>
                  <button type="button" class="custom-dd-item" data-more-cmd="subscript">
                    <span class="dd-row-left">${icons.subscript(14)} <span>Subíndice (H₂O)</span></span>
                  </button>
                  <button type="button" class="custom-dd-item" data-more-cmd="code">
                    <span class="dd-row-left">${icons.code(14)} <span>Código en línea</span></span>
                  </button>
                  <button type="button" class="custom-dd-item" data-more-cmd="codeBlock">
                    <span class="dd-row-left">${icons.codeBlock(14)} <span>Bloque de código</span></span>
                  </button>
                  <button type="button" class="custom-dd-item" data-more-cmd="hr">
                    <span class="dd-row-left">${icons.hr(14)} <span>Línea divisoria</span></span>
                  </button>
                  <button type="button" class="custom-dd-item" data-more-cmd="callout">
                    <span class="dd-row-left">${icons.info(14)} <span>Bloque de aviso (Callout)</span></span>
                  </button>
                  <button type="button" class="custom-dd-item" data-more-cmd="toggle">
                    <span class="dd-row-left">${icons.chevronRightSm(14)} <span>Sección desplegable (Toggle)</span></span>
                  </button>
                  <button type="button" class="custom-dd-item" data-more-cmd="toc">
                    <span class="dd-row-left">${icons.outline(14)} <span>Tabla de contenidos (TOC)</span></span>
                  </button>
                  <button type="button" class="custom-dd-item" data-more-cmd="pageBreak">
                    <span class="dd-row-left">${icons.pageBreak(14)} <span>Salto de página</span></span>
                  </button>
                  <button type="button" class="custom-dd-item" data-more-cmd="symbol">
                    <span class="dd-row-left"><span style="font-weight:700;width:14px;text-align:center">Ω</span> <span>Insertar símbolo especial</span></span>
                  </button>
                  <div class="dd-divider"></div>
                  <div class="dd-menu-title">Mayúsculas y minúsculas</div>
                  <button type="button" class="custom-dd-item" data-case-mode="sentence"><span>Tipo oración</span></button>
                  <button type="button" class="custom-dd-item" data-case-mode="upper"><span>MAYÚSCULAS</span></button>
                  <button type="button" class="custom-dd-item" data-case-mode="lower"><span>minúsculas</span></button>
                  <button type="button" class="custom-dd-item" data-case-mode="title"><span>Tipo Título</span></button>
                  <div class="dd-divider"></div>
                  <div class="dd-menu-title">Líneas y bloques</div>
                  <button type="button" class="custom-dd-item" data-rich-line-op="moveUp">
                    <span class="dd-row-left">${icons.arrowUp(13)} <span>Mover bloque arriba (Alt+↑)</span></span>
                  </button>
                  <button type="button" class="custom-dd-item" data-rich-line-op="moveDown">
                    <span class="dd-row-left">${icons.arrowDown(13)} <span>Mover bloque abajo (Alt+↓)</span></span>
                  </button>
                  <button type="button" class="custom-dd-item" data-rich-line-op="duplicate">
                    <span class="dd-row-left">${icons.copy(13)} <span>Duplicar bloque (Ctrl+D)</span></span>
                  </button>
                  <button type="button" class="custom-dd-item" data-rich-line-op="sortAsc">
                    <span class="dd-row-left">${icons.sortAsc(13)} <span>Ordenar lista / selección (A → Z)</span></span>
                  </button>
                  <button type="button" class="custom-dd-item" data-rich-line-op="sortDesc">
                    <span class="dd-row-left">${icons.sortAsc(13)} <span>Ordenar lista / selección (Z → A)</span></span>
                  </button>
                  <button type="button" class="custom-dd-item" data-rich-line-op="dedupe">
                    <span class="dd-row-left">${icons.clearFormat(13)} <span>Eliminar bloques duplicados</span></span>
                  </button>
                  <button type="button" class="custom-dd-item" data-rich-line-op="cleanWs">
                    <span class="dd-row-left">${icons.pilcrow(13)} <span>Limpiar saltos vacíos sobrantes</span></span>
                  </button>
                  <div class="dd-divider"></div>
                  <button type="button" class="custom-dd-item" data-more-cmd="pastePlain">
                    <span class="dd-row-left">${icons.clipboardPlain(14)} <span>Pegar sin formato (Ctrl+Shift+V)</span></span>
                  </button>
                  <button type="button" class="custom-dd-item dd-muted-item" data-more-cmd="clearFormat">
                    <span class="dd-row-left">${icons.clearFormat(14)} <span>Limpiar formato</span></span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div class="attachments-strip hidden" id="attachments-strip">
            <span class="attachments-strip-label">${icons.paperclip(12)} Adjuntos:</span>
            <div class="attachments-list" id="attachments-list"></div>
          </div>

          <div class="link-context-bar hidden" id="link-context-bar">
            <span class="link-bar-label">${icons.link(14)}</span>
            <span class="link-bar-url" id="link-bar-url"></span>
            <div class="link-bar-actions">
              <button class="btn btn-sm btn-primary" id="btn-link-open">Abrir enlace</button>
              <button class="btn btn-sm btn-ghost" id="btn-link-edit">Editar</button>
              <button class="btn btn-sm btn-danger-ghost" id="btn-link-remove">Quitar</button>
            </div>
          </div>

          <div class="find-bar hidden" id="find-bar">
            <input id="find-input" type="text" placeholder="Buscar en esta nota..." />
            <div class="find-options-group" role="group" aria-label="Opciones de búsqueda">
              <button type="button" class="find-opt-btn" id="btn-find-case" title="Distinguir mayúsculas y minúsculas (Aa)">Aa</button>
              <button type="button" class="find-opt-btn" id="btn-find-word" title="Coincidir palabra completa">\b</button>
              <button type="button" class="find-opt-btn" id="btn-find-regex" title="Usar expresión regular (Regex)">.*</button>
            </div>
            <div class="find-nav-group">
              <button type="button" class="icon-btn-xs" id="btn-find-prev" title="Coincidencia anterior (Shift+Enter)">${icons.chevronUp(15)}</button>
              <button type="button" class="icon-btn-xs" id="btn-find-next" title="Siguiente coincidencia (Enter)">${icons.chevronDown(15)}</button>
            </div>
            <span class="find-count" id="find-count">0 coincidencias</span>
            <input id="replace-input" type="text" placeholder="Reemplazar por..." />
            <button type="button" class="btn btn-sm btn-ghost" id="btn-replace-one">Reemplazar</button>
            <button type="button" class="btn btn-sm btn-ghost" id="btn-replace-all">Todos</button>
            <button type="button" class="icon-btn-xs" id="btn-close-find" title="Cerrar (Esc)" aria-label="Cerrar">${icons.close(16)}</button>
          </div>

          <!-- Goes into the page of a rich note; stays here for plain and locked ones -->
          <div class="page-head" id="page-head">
            <input id="note-title-input" class="note-title-input" type="text" placeholder="Sin título" aria-label="Título de la nota" lang="es" />
          </div>

          <div class="editor-body-row" id="editor-body-row">
            <aside class="outline-panel hidden" id="outline-panel">
              <div class="outline-header">
                <span>Esquema</span>
                <button type="button" class="icon-btn-xs" id="btn-close-outline" title="Cerrar esquema">${icons.close(15)}</button>
              </div>
              <div class="outline-list" id="outline-list"></div>
            </aside>

            <div class="editor-scroll-wrap" id="editor-scroll-wrap">
              <div class="editor-paper" id="editor-paper">
                <div id="tiptap-editor-mount"></div>
              </div>
              <div class="backlinks-section hidden" id="backlinks-section">
                <div class="backlinks-head">${icons.link(14)} <span id="backlinks-heading">Enlazado desde</span></div>
                <div class="backlinks-list" id="backlinks-list"></div>
              </div>
            </div>

            <div class="plain-editor-host hidden" id="plain-editor-host"></div>

            <div class="encrypted-gate hidden" id="encrypted-gate">
              <div class="encrypted-gate-card">
                <div class="empty-icon-ring">${icons.shieldLock(28)}</div>
                <h3>Nota protegida con contraseña</h3>
                <p>Esta nota está cifrada localmente con <strong>Argon2id + AES-256-GCM</strong>. Introduce tu contraseña para verla o editarla.</p>
                <form class="encrypted-gate-form" id="encrypted-gate-form">
                  <input id="encrypted-gate-input" type="password" required placeholder="Introduce la contraseña..." autocomplete="current-password" />
                  <button type="submit" class="btn btn-primary">Desbloquear</button>
                </form>
                <div class="inline-form-error hidden" id="encrypted-gate-error"></div>
              </div>
            </div>

            <div class="pane-resizer hidden" id="split-pane-resizer" role="separator" aria-orientation="vertical" title="Arrastra para redimensionar la vista dividida (doble clic para 50/50)"></div>

            <aside class="split-pane hidden" id="split-pane" aria-label="Vista dividida">
              <div class="split-pane-head">
                <select id="split-note-select" class="select-compact split-note-select" title="Elegir nota de referencia"></select>
                <button type="button" class="icon-btn-xs" id="btn-split-swap" title="Abrir esta nota en el editor principal">${icons.switchMode(15)}</button>
                <button type="button" class="icon-btn-xs" id="btn-split-close" title="Cerrar vista dividida">${icons.close(16)}</button>
              </div>
              <div class="split-pane-body" id="split-pane-body"></div>
            </aside>

            <aside class="comments-panel hidden" id="comments-panel" aria-label="Comentarios marginales">
              <div class="comments-header">
                <span>Comentarios</span>
                <div class="comments-header-actions">
                  <button type="button" class="btn-link" id="btn-add-comment-panel">+ Nuevo</button>
                  <button type="button" class="icon-btn-xs" id="btn-close-comments" title="Cerrar comentarios">${icons.close(15)}</button>
                </div>
              </div>
              <div class="comments-filter-bar">
                <button type="button" class="cmt-filter-btn active" data-cmt-filter="open">Pendientes</button>
                <button type="button" class="cmt-filter-btn" data-cmt-filter="all">Todos</button>
              </div>
              <div class="comments-list" id="comments-list"></div>
            </aside>
          </div>

          <div class="editor-statusbar">
            <div class="statusbar-left">
              <span id="save-status" class="save-status">Guardado</span>
              <button type="button" id="btn-save-retry" class="save-retry-btn hidden">Reintentar</button>
              <span id="format-painter-pill" class="format-painter-pill hidden">
                ${icons.formatPainter(14)} <span>Brocha activa · selecciona texto</span>
                <button type="button" id="btn-cancel-fp" class="fp-cancel-btn" title="Cancelar (Esc)">${icons.close(13)}</button>
              </span>
              <div class="stats-popover-wrap">
                <button type="button" id="btn-checklist-progress" class="status-pill-btn checklist-pill hidden" title="Progreso y acciones de checklist">0/0 tareas</button>
                <div class="stats-popover checklist-popover hidden" id="checklist-popover">
                  <div class="dd-menu-title">Lista de tareas</div>
                  <button type="button" class="custom-dd-item" data-chk-act="moveBottom"><span>Mover completadas al final</span></button>
                  <button type="button" class="custom-dd-item dd-muted-item" data-chk-act="removeCompleted"><span>Eliminar tareas completadas</span></button>
                </div>
              </div>
            </div>
            <div class="statusbar-right">
              <span id="plain-cursor-pos" class="status-pill-static hidden">Ln 1, Col 1</span>
              <span id="rich-page-indicator" class="status-pill-static hidden" title="Página actual del documento (formato A4)">Pág. 1 / 1</span>
              <button type="button" class="status-pill-btn" id="btn-page-width" title="Alternar vista paginada A4 / sin páginas">
                ${icons.pageWidth(13)} <span>Paginado A4</span>
              </button>
              <div class="zoom-control" title="Zoom del documento (Ctrl + / − / 0)">
                <button type="button" class="zoom-step" id="btn-zoom-out" title="Alejar">−</button>
                <button type="button" class="zoom-label" id="btn-zoom-reset" title="Restablecer a 100%">100%</button>
                <button type="button" class="zoom-step" id="btn-zoom-in" title="Acercar">+</button>
              </div>
              <div class="stats-popover-wrap">
                <button type="button" id="word-count" class="status-pill-btn word-count-btn" title="Ver estadísticas detalladas">
                  0 palabras · 0 caracteres
                </button>
                <div class="stats-popover hidden" id="stats-popover"></div>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  `;
}
