# Rediseño Minimalista y Mejoras del Editor — Minerva v2.0

Este documento resume la evolución de la aplicación de **NotaCal v1.2** a **Minerva v2.0**, integrando controles tipográficos estilo Microsoft Word, creador interactivo de tablas y una nueva identidad visual minimalista.

---

## 1. Mejoras de calidad del editor de texto
1. **Escala ampliada de tamaños + tamaño personalizado estilo Word:**
   - Menú desplegable con 18 tamaños predefinidos (`8, 9, 10, 11, 12, 14, 15, 16, 18, 20, 22, 24, 26, 28, 32, 36, 48, 72`).
   - Combobox editable (`−` / campo numérico / `+` / desplegable `▾`) que permite escribir cualquier tamaño entre `6` y `200 px` y aplicarlo con `Enter`.
2. **Creador interactivo de tablas estilo Word:**
   - **Selector visual de recuadros (`8 × 8`):** soporta tanto *hover + clic* como **arrastre (drag & drop)** con el ratón mostrando las dimensiones en tiempo real (`Insertar tabla · F × C`).
   - **Entrada manual de dimensiones:** permite escribir expresiones como `4x4`, `1x2` o `5x6` (hasta 50 filas × 20 columnas), con interruptor opcional de fila de encabezado y acciones contextuales de edición de tabla.
3. **Opciones de interlineado (`LineHeight`):**
   - Nueva extensión TipTap `src/editor/lineHeightExtension.ts` aplicada a párrafos y encabezados.
   - Menú dedicado en la barra con presets (`1,0`, `1,15`, `1,5`, `1,75`, `2,0`, `2,5` y restablecer) sincronizado en vivo con el cursor.
4. **Menús tipográficos personalizados:**
   - Sustitución de `<select>` nativos por menús desplegables minimalistas animados:
     - **Estilo de párrafo** con vista previa real de tamaño y peso (`Texto normal`, `Título 1`–`Título 3`).
     - **Tipo de fuente** ampliado (11 familias: `Segoe UI`, `Calibri`, `Arial`, `Verdana`, `Trebuchet MS`, `Georgia`, `Times New Roman`, `Garamond`, `Consolas`, `Courier New`) previsualizado en su propia tipografía.

## 2. Identidad Minerva, diseño minimalista y animaciones fluidas
- **Renombrado integral a Minerva (`com.minerva.desktop`, `minerva.exe`, `minerva.db`):**
  - Nuevos iconos geométricos minimalistas (monograma **M** en índigo profundo con acento dorado).
  - **Migración automática sin pérdida de datos:** al abrir Minerva por primera vez, si detecta una base de datos previa en `%APPDATA%\com.notacal.desktop\notacal.db`, la migra automáticamente a `%APPDATA%\com.minerva.desktop\minerva.db`.
- **Interfaz minimalista y limpia:**
  - Paleta serena en modo claro (alabastro `#F7F7FA` + superficies blancas + acento índigo `#4F46E5`) y modo oscuro obsidiana (`#0C0E14`).
  - Barra lateral armonizada con el tema e iconografía uniforme en **SVG vectorial** (`src/utils/icons.ts`) en toda la aplicación.
- **Animaciones y transiciones fluidas:**
  - Transiciones suaves (`cubic-bezier(0.22, 1, 0.36, 1)`) al cambiar entre **Notas** y **Agenda**, al cambiar de nota o vista de calendario, y al abrir popovers, modales y paleta rápida (`Ctrl+K`), respetando `prefers-reduced-motion`.
- **Paneles laterales colapsables y Modo enfoque:**
  - Botón dedicado en la barra superior de **Notas** y en la cabecera de **Agenda** (`Ctrl+\`) para ocultar/mostrar el panel lateral con animación fluida y persistencia en `localStorage`, ampliando automáticamente el ancho útil del papel (`960 px`) y la cuadrícula del calendario.
  - **Modo enfoque (`Ctrl+Shift+\` o botón en la barra de navegación):** oculta simultáneamente la barra de navegación y los paneles laterales dejando un botón flotante discreto (*Mostrar menús*) para volver en un clic.
