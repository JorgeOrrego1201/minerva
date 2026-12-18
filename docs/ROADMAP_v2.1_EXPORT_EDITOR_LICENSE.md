# Propuesta de Roadmap — Minerva v2.1+ (Exportación Avanzada, Mejoras Editor y Licencia Open Source)

Este documento reúne los cambios propuestos para la siguiente evolución de **Minerva**: exportación multiformato con gestión nativa de archivos, nuevas funcionalidades inspiradas en **Google Docs** y **Microsoft Word**, y un análisis legal/técnico para elegir la licencia Open Source más adecuada.

---

## 1. Exportación Avanzada de Notas y Carpeta `Documentos\Minerva`

### 1.1 Carpeta predeterminada en `Documentos\Minerva`
- Resolver la carpeta nativa de documentos del usuario desde el backend Rust usando `app.path().document_dir()` (en Windows: `C:\Users\<Usuario>\Documents\Minerva`).
- Crear automáticamente el directorio `Documentos\Minerva` la primera vez que el usuario exporte una nota (o al abrir la configuración de exportación).
- Permitir cambiar la carpeta predeterminada de exportación en **Preferencias** y ofrecer un botón directo *"Abrir carpeta de exportaciones"*.

### 1.2 Diálogo nativo "Guardar como..." + Exportación rápida
- Integrar el plugin oficial **`tauri-plugin-dialog`** (ligero y nativo de Windows) para abrir el diálogo del sistema **Guardar como...**:
  - Preselecciona `Documentos\Minerva` como `defaultPath`.
  - Sugiere el título sanitizado de la nota como nombre de archivo (p. ej. `Acta_de_reunion.docx`).
  - Permite al usuario elegir libremente otra ubicación y extensión.
- Ofrecer además un modo **"Exportación rápida"** (1 clic) que guarda directamente en `Documentos\Minerva` sin mostrar diálogo (resolviendo colisiones automáticamente con sufijos `-2`, `-3`, etc.) y muestra un toast con botones **Abrir archivo** y **Mostrar en carpeta**.

### 1.3 Formatos soportados y estrategia técnica ligera (sin Electron)

| Formato | Extensión | Estrategia de implementación en Minerva | Fidelidad esperada |
| :--- | :--- | :--- | :--- |
| **Texto plano** | `.txt` | Serialización desde el árbol ProseMirror/TipTap preservando saltos, encabezados, viñetas (`•`), numeración (`1.`), tareas (`[x]`/`[ ]`) y tablas alineadas. | Alta (estructura legible) |
| **Markdown** *(Open Source)* | `.md` | Conversor ligero ProseMirror JSON → CommonMark/GFM (encabezados, listas, checklists, citas, enlaces y tablas). Ideal para GitHub, Obsidian y control de versiones. | Alta |
| **HTML autónomo** | `.html` | Documento HTML5 autocontenido con estilos limpios embebidos, tablas, interlineado e imágenes integradas. | Exacta |
| **Microsoft Word** | `.docx` | Generación nativa del archivo OOXML desde Rust (`docx-rs`) o frontend (`docx`), mapeando desde el JSON de TipTap: títulos, negrita, cursiva, subrayado, tachado, fuente, tamaño, color, resaltado, alineación, interlineado, listas anidadas, tablas, enlaces e imágenes. | Muy alta |
| **OpenDocument Text** *(Open Source / LibreOffice)* | `.odt` | Generación ligera en Rust (archivo ZIP con `mimetype`, `META-INF/manifest.xml`, `styles.xml` y `content.xml` usando `zip` + `quick-xml`). Estándar abierto ISO/IEC 26300, compatible con LibreOffice Writer y Microsoft Word. | Muy alta |
| **PDF directo a archivo** | `.pdf` | Aprovechar la API nativa de **Edge WebView2** (`ICoreWebView2_7::PrintToPdf`) desde Rust para guardar directamente un `.pdf` en la ruta elegida sin abrir el diálogo de impresión, respetando al 100% fuentes, colores, tablas, interlineado e imágenes (cero librerías pesadas). Mantener `window.print()` como opción de impresión física. | Exacta (100% fiel al papel) |

### 1.4 Exportación en lote (bonus)
- Opción en menú de carpeta o Preferencias: **"Exportar carpeta / todas las notas"** a un archivo `.zip` o subcarpeta dentro de `Documentos\Minerva` eligiendo el formato (`.md`, `.html`, `.docx` u `.odt`).

---

## 2. Nuevas Features y Mejoras de Calidad (inspiradas en Google Docs y Microsoft Word)

Agrupadas por impacto para mantener el diseño minimalista de Minerva sin sobrecargar la barra de herramientas:

### 2.1 Navegación y estructura del documento (estilo Google Docs)
1. **Esquema del documento (Document Outline):**
   - Panel desplegable sutil (como en Google Docs) que genera automáticamente un índice navegable a partir de los `Título 1`, `Título 2` y `Título 3` de la nota actual, resaltando la sección visible al hacer scroll.
2. **Menú rápido con `/` (Slash Commands):**
   - Al escribir `/` en una línea vacía se abre un menú flotante minimalista para insertar rápidamente encabezados, listas, checklist, tabla, cita, divisor, imagen o fecha actual sin soltar el teclado.
3. **Plantillas de notas (Templates):**
   - Galería compacta al crear nota: *En blanco*, *Minuta de reunión*, *Lista de tareas semanal*, *Apuntes de estudio (Cornell)* y *Documento técnico*, más la opción de guardar cualquier nota propia como plantilla.
4. **Etiquetas (`#tags`) y enlaces internos entre notas (`[[Nota]]`):**
   - Permite conectar notas relacionadas (wiki personal ligero) además de las carpetas actuales.

### 2.2 Herramientas de edición profesional (estilo Word / Docs)
5. **Barra flotante contextual (Bubble Menu):**
   - Al seleccionar texto aparece una mini-barra limpia cerca del cursor (negrita, cursiva, subrayado, resaltado, enlace, comentario/cita), ideal cuando se escribe en **Modo Enfoque** con la interfaz mínima.
6. **Copiar formato (Format Painter / Brocha):**
   - Botón y atajo (`Ctrl+Shift+C` / `Ctrl+Shift+V`) para copiar familia tipográfica, tamaño, color y estilos de un fragmento y aplicarlos a otro.
7. **Control avanzado de párrafos y tipografía:**
   - **Espaciado antes y después de párrafo** (como en Word/Google Docs, independiente del interlineado).
   - **Superíndice y subíndice** (`x²`, `H₂O`) y **cambio rápido de mayúsculas/minúsculas** (*Tipo oración*, *MAYÚSCULAS*, *minúsculas*, *Tipo Título*).
   - **Bloques de código con resaltado de sintaxis** (`@tiptap/extension-code-block-lowlight`).
8. **Imágenes interactivas:**
   - Redimensionar arrastrando las esquinas, alinear (izquierda, centro, derecha) y añadir pie de imagen opcional.
9. **Historial de versiones local (Snapshots):**
   - Inspirado en *Historial de versiones* de Google Docs: guardar instantáneas automáticas en SQLite cada cierto intervalo o cambio significativo, permitiendo previsualizar y restaurar versiones anteriores de una nota.
10. **Corrector ortográfico configurable y estadísticas detalladas:**
    - Aprovechar el corrector nativo de Windows/WebView2 (`spellcheck="true"` en `lang="es"`) con interruptor en Preferencias.
    - Popover al hacer clic en el contador inferior mostrando: palabras, caracteres (con y sin espacios), párrafos, **tiempo estimado de lectura** y conteo de la selección actual.
11. **Zoom del documento y ancho de página:**
    - Control discreto en la barra de estado (`75%`–`200%`) y alternancia entre *Ancho estándar (lectura/A4)* y *Ancho completo*.
12. **Importación de documentos:**
    - Importar archivos `.txt`, `.md`, `.html` y `.docx` para convertirlos directamente en notas de Minerva.

### 2.3 Sinergia única Notas ↔ Calendario
13. **Convertir tareas de una nota en recordatorios:**
    - Botón contextual junto a cada ítem de checklist (`[ ]`) para agendarlo en el calendario con un clic, enlazando automáticamente la nota de origen.
14. **Notas de reunión desde el calendario:**
    - Botón *"Crear nota de reunión"* dentro de cualquier evento del calendario, generando una nota prellenada con título, fecha, hora y sección de acuerdos/tareas vinculada al evento.

---

## 3. Evaluación de Licencias Open Source para Minerva

### 3.1 Compatibilidad con el stack actual
Se verificaron las licencias de todas las dependencias directas de Minerva:

| Componente | Licencia | Compatibilidad |
| :--- | :--- | :--- |
| **Tauri v2 + plugins (`notification`, `single-instance`, `autostart`, `dialog`)** | MIT / Apache-2.0 | Total |
| **SQLite + `rusqlite`** | Public Domain / MIT | Total |
| **Crates Rust (`serde`, `chrono`, `tokio`, `uuid`)** | MIT / Apache-2.0 | Total |
| **TipTap + ProseMirror** | MIT | Total |
| **Vite + TypeScript** | MIT / Apache-2.0 | Total |

Al ser **100% dependencias permisivas**, el proyecto no tiene restricciones heredadas y puede publicarse bajo cualquiera de las licencias Open Source estándar.

### 3.2 Comparativa de licencias recomendadas

| Licencia | Tipo | ¿Permite uso comercial cerrado (forks privados)? | Protección explícita de patentes | Complejidad legal | Ideal cuando... |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **MIT** | Permisiva | Sí | No explícita | Mínima | Quieres máxima adopción, simplicidad y portafolio abierto sin fricción. |
| **Apache-2.0** | Permisiva | Sí | **Sí** | Baja | Buscas una licencia permisiva profesional con cláusula de patentes y aviso de cambios (estándar en Rust/Tauri). |
| **MPL-2.0** | Copyleft débil *(por archivo)* | Parcial *(archivos modificados deben seguir abiertos)* | **Sí** | Media | Quieres equilibrio: cualquiera puede integrar Minerva en otros proyectos, pero las mejoras a archivos de Minerva vuelven a la comunidad. |
| **GPL-3.0** | Copyleft fuerte | **No** *(todo derivado distribuido debe ser GPL-3.0)* | **Sí** | Media | Quieres garantizar que Minerva y todos sus forks permanezcan siempre libres y abiertos. |

### 3.3 Recomendación para Minerva

1. **Opción recomendada #1 — `GPL-3.0` (si priorizas proteger el proyecto como app final de escritorio):**
   - Al ser Minerva una **aplicación de escritorio para usuarios finales** (no una librería embebible), `GPL-3.0` (la misma familia usada por LibreOffice/GTK/GIMP) garantiza que cualquiera pueda usarla, estudiarla y mejorarla gratis, pero impide que un tercero tome el código, le cambie el nombre y la venda como software cerrado sin liberar sus mejoras.
2. **Opción recomendada #2 — `Apache-2.0` o `MIT` (si priorizas máxima difusión, portafolio técnico o contribuciones corporativas):**
   - Si tu objetivo principal es que cualquier desarrollador o empresa adopte o reutilice partes del código sin barreras legales, **`Apache-2.0`** (o el estándar de Rust **`MIT OR Apache-2.0`**) ofrece la mejor combinación de claridad y protección de patentes.
3. **Punto intermedio — `MPL-2.0`:**
   - Buena alternativa si deseas copyleft moderado por archivo sin las restricciones virales de GPL.

### 3.4 Checklist para publicar Minerva como Open Source
- Añadir archivo `LICENSE` en la raíz del repositorio con la licencia elegida.
- Declarar el campo `"license"` en `package.json` y `license = "..."` en `src-tauri/Cargo.toml`.
- Añadir `CONTRIBUTING.md` (referenciando `AGENTS.md` y el estándar de Conventional Commits del repo) y `SECURITY.md`.
- Configurar un workflow de **GitHub Actions** para ejecutar `npm run build`, `cargo test` y generar releases automáticas con `minerva.exe` y `Minerva_x64-setup.exe`.

---

## 4. Orden sugerido de implementación (v2.1 → v2.2)

1. **Fase A (v2.1 — Exportación y Licencia):** `LICENSE` + `tauri-plugin-dialog` + carpeta automática `Documentos\Minerva` + exportación a `.txt`, `.md`, `.html`, `.docx`, `.odt` y `.pdf` directo.
2. **Fase B (v2.2 — Experiencia Docs/Word):** Esquema del documento (Outline), menú `/` (Slash Commands), Bubble Menu flotante, Copy Format, redimensionamiento de imágenes, corrector ortográfico y zoom del papel.
3. **Fase C (v2.3 — Productividad avanzada):** Historial de versiones en SQLite, plantillas, importación de `.md`/`.docx` y conversión directa de tareas/eventos entre Notas y Calendario.
