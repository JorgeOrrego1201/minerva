---
name: minerva-interfaz
description: Interfaz de Minerva sin frameworks, con estilos, temas, modales, toasts, iconos, atajos y paleta rápida. Usar al tocar styles.css, main.ts o src/utils, al añadir botones, diálogos, menús o atajos, o al corregir problemas de tema claro/oscuro, contraste, impresión o accesibilidad.
---

# Interfaz

TypeScript puro: cada vista es una clase que escribe `innerHTML` y luego conecta eventos. No introduzcas React, Vue ni bibliotecas de componentes o CSS.

`main.ts` crea las vistas y las conecta con *callbacks*. `NotesView` y `CalendarView` no se importan entre sí. Cada vista tiene su barra lateral (`app-sidebar`), y `mountNav` lleva a la que está en pantalla la navegación y el pie comunes (`data-nav-slot`).

## Patrón de vista

```ts
el.innerHTML = `<button type="button" class="btn btn-ghost" data-item="${escapeHtml(id)}">${icons.plus(14)} <span>${escapeHtml(texto)}</span></button>`;
el.querySelectorAll<HTMLButtonElement>("[data-item]").forEach((b) => b.addEventListener("click", ...));
```

- **`escapeHtml` en todo dato** de usuario, base de datos o error. La CSP impide ejecutar scripts insertados, pero no HTML ni enlaces falsos.
- Al reescribir `innerHTML` se pierden listeners y foco: vuelve a conectarlos.
- En botones que actúan sobre el texto seleccionado, `mousedown` con `preventDefault()` para no perder la selección.
- Muestra y oculta con la clase `hidden`.

## Piezas ya hechas

- **Diálogos** (`utils/dialogs.ts`): `confirmDialog`, `folderDialog`, `linkDialog`... Nunca `window.alert`, `confirm` ni `prompt`. Para uno nuevo usa `createModal`, `openModal` y `closeModal` de `utils/modal.ts`, que resuelven foco, `Escape`, clic fuera, diálogos anidados y avisos por encima.
- **Avisos:** `showStatusToast(msg, "info" | "success" | "error", { actionLabel, onAction })`. Los errores pasan por `friendlyErrorMessage`. Tras una acción reversible, ofrece **Deshacer** en vez de pedir confirmación; lo irreversible lleva `confirmDialog` con `danger: true`.
- **Iconos** (`utils/icons.ts`): SVG de 24×24 en trazo, `icons.nombre(tamaño)`. Sin emojis ni fuentes de iconos.

`dialogs.ts` y `plainEditor.ts` se importan mutuamente. Funciona porque solo se usan dentro de funciones; no los uses en código de nivel superior de esos módulos.

## Estilos

`src/styles.css` solo importa los archivos de `src/styles/`, uno por área. **El orden importa**: hay reglas que dependen de ir después. Añade cada regla en el archivo de su área. Los rótulos "v2.2", "v2.3" y "v2.4" son etapas de desarrollo, no versiones publicadas.

- Colores, sombras y radios con variables (`--bg-surface`, `--text-primary`, `--border`, `--accent`, `--danger`, `--radius-sm`). El tema se cambia con `data-theme` en `<html>`; define las variables nuevas en `:root` y en `[data-theme="dark"]`. Sobre un fondo `--accent-fill` o `--danger-fill`, el texto va en `--on-accent`; `--accent` y `--danger` son para texto y líneas.
- La paleta es de neutros cálidos: el color se reserva para enlaces, acciones principales y estados. La selección en listas y menús es gris (`--bg-hover`, `--bg-selected`), y los avisos usan los pares `--blue`, `--green`, `--yellow` y `--danger` con su `-soft`. Lo que flota sobre la página va en la lista de `base.css` que le da el fondo `--bg-elevated`.
- Sin mayúsculas forzadas, degradados ni sombras en lo que no flota. Las filas de la barra lateral usan `side-row`.
- Tamaños de letra con `--fs-xs` a `--fs-xl` (12 a 18 px).
- Una barra que puede no caber usa `OverflowBar` (`editor/overflowBar.ts`), que pasa los botones sobrantes a un menú.
- CSP en `tauri.conf.json`: un origen nuevo de imágenes, fuentes o conexiones hay que añadirlo ahí. Solo se nota en la app compilada, no en el navegador.
- Comprueba el contraste en **ambos** temas. El papel también se oscurece.
- Los modales son `<dialog>` y quedan siempre encima. `z-index` en uso: menús flotantes 150-160, menú contextual 220, avisos 200-300.
- Un selector puede repetirse más abajo: hay ajustes de `.editor-paper` por ancho de ventana (1680, 2200 y 2800 px). Busca todas las apariciones antes de cambiarlo.
- La ventana mínima es de 900×600.
- Transiciones con `--ease-fluid`. `prefers-reduced-motion` ya está cubierto de forma global.
- Lo que no deba imprimirse va en la lista de `@media print`.

## Añadir una acción o un atajo

Revisa antes si está ocupado en `main.ts` (globales), `handleKeyDown` de `notesView.ts`, `plainEditor.ts` y `tabsSplitController.ts` (`Ctrl+Tab`). Después actualiza todo lo que lo anuncia:

1. El manejador. En `main.ts` el orden importa: `Ctrl+N` y `Ctrl+S` no miran `shiftKey`, así que también capturan sus variantes con Shift.
2. `openShortcutsHelpModal` (F1), que es la referencia para el usuario.
3. El `title` del botón y `CommandPalette` (`CommandPaletteSources`, `buildItems` y la conexión en `main.ts`).
4. La tabla del `README.md`.

## Texto y accesibilidad

Español neutro con tuteo ("Selecciona una nota"), mayúscula solo inicial y nombres ya usados: Notas, Agenda, Recordatorio, Papelera, Estilo Completo, Estilo Básico. Botones de solo icono con `title` y `aria-label`; modales con un título o `label` en `openModal`. Los controles miden al menos 24×24 px.

Al terminar, sigue la skill `minerva-verificar`.
