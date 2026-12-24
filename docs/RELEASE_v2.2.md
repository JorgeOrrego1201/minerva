# Notas de lanzamiento — Minerva v2.2.0

Esta versión añade el modo Básico, el cifrado de notas, los comentarios y las pestañas. También corrige fallos que podían perder texto o recordatorios, y permite restaurar una copia de seguridad.

## Antes de actualizar

- Al abrirse por primera vez, Minerva adapta la base de datos y guarda antes una copia en la carpeta `backups`.
- **No se puede volver a la 2.1 con la base ya actualizada.** Para volver, hay que recuperar esa copia.
- Si un recordatorio mensual del día 29, 30 o 31 ya había pasado a un día anterior (por ejemplo, del 31 al 28), el día original no se puede recuperar. Corrígelo editando su fecha.

## Novedades

### Notas
- **Modo Básico** de texto plano, con números de línea y resaltado según el lenguaje.
- **Cifrado por nota con contraseña**, de al menos 10 caracteres. Protege el contenido y los comentarios, y no deja restos legibles en la base de datos. Sus límites están en [SECURITY.md](../SECURITY.md).
- **Comentarios** sobre fragmentos del texto.
- **Pestañas** de notas abiertas y **vista dividida**.
- **Subcarpetas** de hasta 3 niveles.
- **Archivos adjuntos** de hasta 25 MB y búsqueda en todas las notas (`Ctrl + Shift + F`).
- **Paginación A4**, saltos de página, desplegables, avisos destacados e índice.

### Copias de seguridad
- **Restaurar respaldo** desde Preferencias, a partir de un archivo `.zip` o `.db`. Minerva comprueba el archivo antes de cambiar nada y conserva los datos anteriores.
- **Copia automática diaria** con imágenes y adjuntos. Se conservan las 7 últimas.
- Si la base de datos no se puede abrir, Minerva lo explica y ofrece restaurar una copia.

### Calendario
- **Eventos de varios días** y eventos que cruzan la medianoche.
- Próximos y Agenda muestran la repetición que toca de cada serie.

## Correcciones

- Cambiar de nota mientras se guardaba podía escribir el texto de una sobre otra.
- Si un guardado falla, Minerva avisa y no deja perder el texto al cambiar de nota ni al salir.
- `Ctrl + Z` después de cambiar de nota podía dejarla en blanco o con el texto de la anterior.
- Los recordatorios repetidos avisaban una sola vez si no se completaban. Ahora avisan en cada repetición.
- Los recordatorios mensuales del día 31 se quedaban en el 28 después de febrero.
- Las series diarias desaparecían del calendario tras unos 200 días.
- Un aviso pendiente podía perderse al abrir la aplicación.
- Mover un evento podía cambiar su duración.
- Si se borraban todas las carpetas, la guía de bienvenida volvía a aparecer en cada arranque.

## Limitaciones conocidas

- El título, las imágenes y los archivos adjuntos de una nota cifrada no se cifran.
- Las copias `antes-de-restaurar-…` y `minerva-pre-migracion-…` de la carpeta `backups` no se borran solas.
- La mejora de accesibilidad (teclado, contraste y lector de pantalla) está prevista para la versión 2.3.
