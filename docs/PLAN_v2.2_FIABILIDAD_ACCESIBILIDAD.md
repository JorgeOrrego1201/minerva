# Plan de implementación — Minerva v2.2 (fiabilidad, respaldo y accesibilidad)

Este plan convierte en tareas los hallazgos de la revisión del 23 de diciembre de 2026. Está escrito para quien vaya a implementarlo, sea una persona o un agente. Las reglas del repositorio están en `AGENTS.md` y en `.claude/skills/`.

**Objetivo:** que Minerva no pierda texto ni recordatorios, que un respaldo se pueda restaurar y que la interfaz cumpla WCAG 2.2 AA en los puntos detectados.

**Fuera de alcance:** sincronización, versión móvil, nuevos formatos de exportación y cambios de framework.

---

## 1. Resumen de fases

| Fase | Contenido | Depende de | Tamaño |
| :--- | :--- | :--- | :--- |
| 0 | Preparación: pruebas de frontend y migraciones versionadas | — | Pequeño |
| 1 | Guardado de notas sin pérdidas | 0 | Mediano |
| 2 | Recordatorios y calendario | 0 | Grande |
| 3 | Transacciones, respaldo y restauración | 0 | Grande |
| 4 | Cifrado sin restos legibles | 3 | Mediano |
| 5 | Modales, contraste y accesibilidad | 0 | Mediano |
| 6 | Diseño adaptable y pulido visual | 5 | Mediano |
| 7 | Rendimiento, CSP y división del código | 1 y 3 | Grande |

Las fases 1, 2 y 3 son prioritarias. La 5 puede avanzar en paralelo. **La fase 7 no debe empezar antes que la 1**: hacer asíncronos los comandos aumenta el riesgo de que una nota sobrescriba a otra.

**Entregas propuestas**

- **v2.2:** fases 0 a 4.
- **v2.3:** fases 5 y 6.
- **v2.4:** fase 7.

---

## 2. Decisiones por confirmar

El plan usa la opción propuesta si no se decide otra cosa.

| # | Decisión | Propuesta | Motivo |
| :--- | :--- | :--- | :--- |
| D1 | ¿Un recordatorio repetido avisa aunque no se complete el anterior? | Sí, una vez por ocurrencia | Es lo que espera quien programa una medicación o una clase |
| D2 | Tras días con el equipo apagado, ¿cuántos avisos se muestran? | Solo el de la última ocurrencia, si tiene menos de 24 h | Evita una avalancha y conserva el límite actual |
| D3 | ¿Se cifran los adjuntos de las notas cifradas? | En v2.2, advertirlo antes de cifrar; cifrarlos en una versión posterior | Un adjunto puede compartirse entre notas y exige rediseñar el almacén |
| D4 | ¿Copias automáticas? | Una al día y conservar las 7 últimas | Protege sin intervención y limita el espacio |
| D5 | ¿Contraseña mínima para cifrar? | 10 caracteres en cifrados nuevos | Las notas ya cifradas deben seguir abriéndose con su contraseña actual |

---

## 3. Fase 0 — Preparación

- [x] **0.1** Confirmar o apartar los cambios que ya están sin confirmar en el árbol de trabajo, para no mezclarlos con este plan.
- [x] **0.2** Añadir Vitest y jsdom como dependencias de desarrollo, el script `npm test` y su ejecución en `.github/workflows/ci.yml`. No afectan al tamaño de la app.
- [x] **0.3** Añadir `cargo clippy` al CI y resolver los 4 avisos actuales.
- [x] **0.4** Introducir `PRAGMA user_version` en `db/mod.rs`. Conservar las migraciones idempotentes actuales como versión 1 y ejecutar cada una nueva dentro de una transacción.
- [x] **0.5** Copiar la base con `VACUUM INTO` antes de aplicar una migración. Si la copia falla, no migrar.

**Aceptación:** una base de v2.1 se abre, se migra una sola vez y conserva notas, eventos y ajustes.

---

## 4. Fase 1 — Guardado de notas sin pérdidas

**Archivos:** `src/editor/notesView.ts`, `src/main.ts` y un módulo nuevo, `src/editor/noteSaveQueue.ts`.

- [x] **1.1** Capturar ID, título, contenido, modo y contraseña **antes** de la primera espera. Al recibir la respuesta, actualizar `activeNote` solo si sigue abierta la misma nota.
- [x] **1.2** Crear una cola que ejecute un guardado a la vez y conserve el último contenido pendiente. Marcar la nota como limpia solo si no se editó durante el guardado.
- [x] **1.3** Hacer que `flushPendingSave()` espere también el guardado en curso y devuelva si tuvo éxito. Hoy no hace nada si el temporizador ya se disparó.
- [x] **1.4** Si falla el guardado al cambiar de nota, permanecer en ella y ofrecer **Reintentar**, **Copiar contenido** y **Descartar**.
- [x] **1.5** Aplicar la misma regla en todas las llamadas a `flushPendingSave`: papelera, duplicar, convertir de modo, cifrar, bloquear, importar, exportar y cambiar de pestaña. El bloqueo por inactividad no debe vaciar el editor si el guardado falló.
- [x] **1.6** Al cerrar la ventana sin minimizar a la bandeja, o al pulsar *Salir*, pedir al frontend que guarde y esperar su confirmación con un límite de tiempo.
- [x] **1.7** Crear un comando `move_note_to_folder` que cambie solo la carpeta. Corrige el fallo al mover notas cifradas y evita reescribir el contenido.

**Pruebas**

- Guardado fallido seguido de cambio de nota: el texto sigue en pantalla.
- Guardado con 900 ms de retraso y cambio de nota: ninguna nota recibe título o contenido de otra.
- Escritura durante un guardado: se conserva el último texto.
- Mover una nota cifrada, bloqueada y desbloqueada.

**Aceptación:** los casos 2 y 3 de la revisión no se reproducen.

---

## 5. Fase 2 — Recordatorios y calendario

**Archivos:** `db/mod.rs`, `db/models.rs`, `scheduler.rs`, `src/types.ts`, `src/utils/date.ts` y `src/calendar/`.

### 5.1 Modelo de recurrencia

- [x] **2.1** Añadir a `events`:
  - `last_notified_occurrence`: inicio de la última ocurrencia avisada.
  - `recurrence_anchor_day`: día original de las series mensuales.
- [x] **2.2** Calcular en cada ciclo la última ocurrencia cuyo aviso ya venció y notificarla si es posterior a `last_notified_occurrence` y está dentro del límite de D2.
- [x] **2.3** Calcular cada mes a partir del día original: 31 ene → 28 feb → **31 mar**. Usar la misma regla en Rust y TypeScript.
- [x] **2.4** Hacer que posponer afecte solo a la ocurrencia avisada, sin impedir la siguiente.
- [x] **2.5** Al completar una serie atrasada, avanzar hasta la primera ocurrencia posterior a la completada. Hoy avanza un solo paso desde la fecha inicial.
- [x] **2.6** Hacer que *Deshacer* restaure también el estado de aviso y de posposición, para no repetir la notificación.
- [x] **2.7** Migrar las series existentes sin repetir avisos antiguos. Tomar el día actual como día original: si una serie ya pasó del 31 al 28, el dato previo no se puede recuperar y el usuario tendrá que corregirla.

### 5.2 Vistas y formulario

- [x] **2.8** Sustituir el límite de 200 iteraciones por un salto directo a la primera ocurrencia del rango visible.
- [x] **2.9** Mostrar la próxima ocurrencia de cada serie en *Próximos*, y las de los siguientes 30 días en *Agenda*. Completar desde ahí debe actuar sobre la ocurrencia mostrada.
- [x] **2.10** Añadir fecha de fin al formulario. Esto permite eventos de varios días y corrige el caso de las 23:00, que propondrá 23:00–00:00 del día siguiente.
- [x] **2.11** Adaptar mover, redimensionar y dibujar a eventos que cruzan la medianoche, conservando su duración.
- [x] **2.12** Corregir el aviso al editar, que hoy siempre dice "Recordatorio guardado".

**Pruebas**

- Serie diaria durante 5 días sin completar: 5 avisos.
- Reinicio de la app y equipo apagado 3 días: como máximo un aviso.
- Series del 29, 30 y 31, incluido un febrero bisiesto.
- Serie diaria visible después de 200 días y de varios años.
- Los mismos casos de fechas en Rust y TypeScript, desde un archivo JSON compartido.
- Evento de 23:00 a 01:00: crear, mover, redimensionar y deshacer.

**Aceptación:** cada ocurrencia avisa una vez y todas las vistas muestran las mismas fechas.

---

## 6. Fase 3 — Transacciones, respaldo y restauración

**Archivos:** `db/mod.rs`, `commands.rs`, `lib.rs`, `src/api.ts` y `src/main.ts`.

- [x] **3.1** Agrupar en una transacción cada operación de varias escrituras: crear, guardar, cifrar, descifrar, restaurar versión, papelera y purga.
- [x] **3.2** Añadir **Restaurar respaldo** en Preferencias para `.zip` y `.db`. Mostrar fecha, notas y eventos del archivo antes de confirmar.
- [x] **3.3** Validar el respaldo antes de tocar los datos:
  - Aceptar en el ZIP solo `minerva.db` y `attachments/<sha256>`, con límites de tamaño.
  - Comprobar que cada adjunto coincide con su hash.
  - Ejecutar `PRAGMA integrity_check` y rechazar versiones de esquema futuras.
- [x] **3.4** Preparar los datos en una carpeta temporal, reiniciar y sustituirlos **antes** de abrir la base. Conservar los anteriores y volver a ellos si algo falla. No dejar archivos `-wal` o `-shm` antiguos junto a la base restaurada.
- [x] **3.5** Al restaurar un `.db`, avisar de que no incluye adjuntos.
- [x] **3.6** Incluir `salt` y `nonce` en el JSON y presentarlo como **exportación de datos**, no como respaldo.
- [x] **3.7** Crear copias automáticas según D4. Borrar solo las creadas automáticamente, nunca las manuales.
- [x] **3.8** Si la base no abre, mostrar un mensaje nativo con la ruta y las opciones de abrir la carpeta o restaurar una copia. Hoy la app se cierra sin explicación.

**Pruebas**

- Ida y vuelta completa: notas, carpetas, eventos, comentarios, plantillas, historial, adjuntos y una nota cifrada.
- ZIP dañado, incompleto, con rutas `../` o de una versión futura: se rechaza sin alterar los datos.
- Fallo a mitad de la sustitución: se recuperan los datos anteriores.

**Aceptación:** un respaldo ZIP creado en un equipo se restaura en otro desde la interfaz.

---

## 7. Fase 4 — Cifrado sin restos legibles

- [x] **4.1** Activar `PRAGMA secure_delete = ON` y configurar el borrado seguro de FTS5 si la versión incluida lo admite.
- [x] **4.2** Tras cifrar, compactar el índice, vaciar el WAL con `wal_checkpoint(TRUNCATE)` y ejecutar `VACUUM`. Informar del progreso si tarda. Si la limpieza falla, avisar sin deshacer el cifrado.
- [x] **4.3** Guardar cita y texto de los comentarios dentro del contenido cifrado. Migrarlos al desbloquear cada nota, porque antes no se dispone de la contraseña.
- [x] **4.4** Ejecutar una limpieza única en bases que ya tengan notas cifradas.
- [x] **4.5** Advertir antes de cifrar que los respaldos anteriores conservan el texto y que título y adjuntos quedan sin cifrar.
- [x] **4.6** Aplicar D5, pedir confirmación de la contraseña y documentar los límites en `SECURITY.md`. En un SSD no se puede garantizar la eliminación física de datos antiguos.

**Aceptación:** tras cifrar y cerrar la app, un texto de prueba no aparece en `.db`, `-wal` ni `-shm`, tampoco si procedía de un comentario o del historial.

---

## 8. Fase 5 — Modales, contraste y accesibilidad

### 8.1 Componente común de modal

- [x] **5.1** Crear `src/utils/modal.ts` con `<dialog>` y `showModal()`. Debe encargarse de foco inicial, contención, devolución del foco, nombre accesible y cierre.
- [x] **5.2** Hacer que `Esc` afecte solo al modal superior. En acciones destructivas, enfocar **Cancelar**.
- [x] **5.3** Desactivar los atajos globales mientras haya un modal abierto.
- [x] **5.4** Migrar todos los modales: `dialogs.ts`, `eventModal.ts`, Preferencias, paleta, historial, plantillas, `stage2Modals.ts` y `cryptoAndAttachmentsUi.ts`. Comprobar que los avisos siguen visibles por encima de `<dialog>`.

### 8.2 Contraste y semántica

- [x] **5.5** Añadir `--on-accent` y ajustar botón principal, día actual, etiquetas, insignias verdes y eventos de otro mes hasta 4,5:1 en ambos temas.
- [x] **5.6** Poner nombre accesible a selectores, botones de cierre y casillas de tareas.
- [x] **5.7** Anunciar los avisos con `role="status"` y los errores con `role="alert"`.
- [x] **5.8** Aplicar el patrón `combobox` y `listbox` a la paleta. Ignorar tildes al buscar.
- [x] **5.9** Indicar la sección activa con `aria-current` y corregir las pestañas con botones anidados.
- [x] **5.10** Permitir abrir con teclado los eventos de Semana y Día. Mover y redimensionar ya tendrán alternativa en el formulario.
- [x] **5.11** Dar al menos 24 × 24 px, o separación equivalente, a los controles de zoom, tamaño de letra y eventos del mes.

**Aceptación:** axe no muestra infracciones críticas ni graves en Notas, modo Básico, Mes, Semana, Agenda, Recordatorio, Preferencias y paleta, en ambos temas. Además, se completa con teclado y con Narrador el flujo de crear una nota y un recordatorio.

---

## 9. Fase 6 — Diseño adaptable y pulido

- [ ] **6.1** A 900×600, dar al título al menos 200 px y llevar acciones secundarias al menú **Más**.
- [ ] **6.2** Mantener la barra de formato en una fila y mover a **Más** lo que no quepa, sin perder acceso con teclado.
- [ ] **6.3** Ajustar la hoja al ancho disponible en ventanas pequeñas, sin alterar los márgenes de impresión.
- [ ] **6.4** Dividir Preferencias en **General**, **Editor**, **Recordatorios** y **Datos**, con el botón de guardar siempre visible.
- [ ] **6.5** Añadir el tema **Según el sistema** y mantener la elección actual de cada usuario.
- [ ] **6.6** Reducir los 20 tamaños de letra a unos 6 mediante variables, con 12 px como mínimo general. Unificar también los radios.
- [ ] **6.7** Mostrar los eventos cortos en una sola línea con hora y título.
- [ ] **6.8** Cambiar el icono de búsqueda global y corregir las mayúsculas de las fechas en Agenda.

**Aceptación:** sin recortes a 900×600, 1280×820 y 1920×1080, en ambos temas y con Windows al 100 % y 150 %.

---

## 10. Fase 7 — Rendimiento, seguridad y estructura

- [ ] **7.1** Mover respaldo, importación, exportación en lote y cifrado a `spawn_blocking`. Mostrar progreso e impedir ejecuciones duplicadas.
- [ ] **7.2** Crear un resumen de nota para la lista, sin contenido completo. Debe incluir extracto, etiquetas y si contiene tareas.
- [ ] **7.3** Resolver en el backend los enlaces entrantes y la búsqueda por contenido de la paleta. Hoy ambos dependen de tener todas las notas completas en memoria.
- [ ] **7.4** Tras autoguardar, actualizar solo la nota modificada. Virtualizar la lista únicamente si las mediciones siguen siendo malas.
- [ ] **7.5** Agrupar la escritura de la posición de la ventana, que ahora se guarda en cada evento de movimiento.
- [ ] **7.6** Activar la CSP. Partir de `default-src 'self'` y permitir solo IPC, `minerva-asset`, `data:` y `blob:` donde se necesiten. Probar en la app compilada, incluidos pegado de imágenes, PDF e impresión.
- [ ] **7.7** Restringir `open_file_in_os` y `reveal_in_folder` a archivos exportados por Minerva o elegidos por el usuario. Pedir confirmación al abrir adjuntos ejecutables.
- [ ] **7.8** Dividir `notesView.ts` en lista, barra de herramientas, búsqueda, carpetas y sesión de edición. Dividir `styles.css` por áreas. Hacerlo en cambios separados, sin modificar comportamiento.

**Aceptación:** con 1000 notas, autoguardar no bloquea la interfaz más de 50 ms; la ventana responde durante un respaldo con 500 MB de adjuntos, y la app compilada funciona sin errores de CSP.

---

## 11. Riesgos

| Riesgo | Mitigación |
| :--- | :--- |
| Una migración daña datos existentes | Copia previa, transacción y prueba con una copia de una base v2.1 |
| La restauración sustituye datos válidos | Validación previa, conservación de los anteriores y vuelta atrás |
| Llegan avisos duplicados tras actualizar | Migrar el último aviso y probar con series ya notificadas |
| `VACUUM` tarda o falta espacio | Comprobar el espacio, mostrar progreso y permitir reintentar |
| La CSP rompe funciones solo en producción | Probar el ejecutable, no solo el modo de desarrollo |
| Dividir archivos introduce regresiones | Hacerlo al final y con las pruebas de las fases anteriores |

---

## 12. Definición de terminado

Cada fase se entrega en una rama con cambios pequeños y cumple lo siguiente:

- [ ] `npm run build`, `npm test` y `cargo test` pasan.
- [ ] Cada fallo corregido tiene una prueba que antes fallaba.
- [ ] Los tipos de Rust, `types.ts`, `api.ts` y el almacén de navegador coinciden.
- [ ] Los cambios visuales se revisan en temas claro y oscuro y a 900×600.
- [ ] Los cambios nativos se prueban con el identificador `com.minerva.dev`, nunca con la base real.
- [ ] `README.md`, `AGENTS.md`, `SECURITY.md` y las guías afectadas quedan actualizados.
