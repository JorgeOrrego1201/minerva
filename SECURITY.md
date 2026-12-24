# Política de Seguridad de Minerva

## Versiones soportadas

| Versión | Estado de soporte |
| :--- | :--- |
| `2.3.x` | Soportada activamente |
| `2.2.x` | Solo correcciones críticas de seguridad |
| `< 2.2` | Sin soporte |

---

## Modelo de seguridad y privacidad

- **Almacenamiento 100% local:** Minerva guarda notas, historial de versiones, plantillas y recordatorios exclusivamente en una base de datos SQLite local (`%APPDATA%\com.minerva.desktop\minerva.db`).
- **Sin telemetría ni servidores remotos:** La aplicación no envía contenido de notas ni eventos a servicios externos.
- **Apertura segura de enlaces:** `open_external_url` restringe el esquema permitido a `http://`, `https://` y `mailto:`.
- **HTML saneado:** Al importar documentos, y al mostrar notas en la vista dividida y en el historial de versiones, se eliminan scripts, estilos, marcos, manejadores de eventos (`onerror`, `onclick`, etc.) y enlaces con esquemas no permitidos (`sanitizeNoteHtml` en `src/editor/textOperations.ts`).
- **Política de seguridad de contenido (CSP):** desde la versión 2.3, la ventana solo ejecuta el código de Minerva, aunque una nota contenga scripts. Las imágenes enlazadas desde internet sí se cargan.
- **Apertura de archivos:** desde la versión 2.3, Minerva solo abre archivos que ha exportado o respaldado, y pide confirmación antes de abrir un adjunto que pueda ejecutar programas (`.exe`, `.bat`, `.lnk`, etc.).

---

## Notas cifradas

El contenido y los comentarios de una nota cifrada se protegen con Argon2id y AES-256-GCM. La contraseña no se guarda: si se olvida, la nota no se puede recuperar. Al cifrar se exigen al menos 10 caracteres; las cifradas con una contraseña más corta en compilaciones anteriores siguen abriéndose.

Al cifrar, Minerva borra el historial de la nota y su entrada en el buscador, y reescribe la base de datos para no dejar restos del texto en `minerva.db`, `-wal` ni `-shm`. Si no lo consigue, avisa y lo intenta de nuevo al abrir la aplicación.

**Lo que no protege el cifrado:**

- El título, la carpeta, las fechas y los recordatorios vinculados a la nota.
- Las imágenes y los archivos adjuntados antes de cifrar, y los archivos que se adjunten después. Se guardan sin cifrar en la carpeta `attachments`.
- Las copias de seguridad creadas antes de cifrar (carpeta `backups`), los archivos exportados y las plantillas creadas a partir de la nota.
- Los comentarios de notas cifradas con compilaciones de desarrollo anteriores a la 2.2.0, hasta que la nota se desbloquea por primera vez con la 2.2.0 o posterior.
- El contenido mientras la nota está desbloqueada, frente a otros programas que se ejecuten con el mismo usuario.
- Los datos antiguos del disco. En un SSD, el sistema no puede garantizar que un dato borrado desaparezca físicamente. Para proteger el equipo completo, usa el cifrado de disco de Windows (BitLocker).

---

## Cómo reportar una vulnerabilidad

Si encuentras una vulnerabilidad de seguridad (por ejemplo, inyección en exportación/importación, escalado en comandos IPC de Tauri o lectura arbitraria de archivos):

1. **No abras un issue público** con detalles explotables.
2. Reporta el hallazgo de forma privada utilizando la pestaña **Security → Advisories → Report a vulnerability** del repositorio en GitHub (o contactando directamente al mantenedor del proyecto).
3. Incluye:
   - Versión de Minerva y sistema operativo.
   - Pasos claros para reproducir el problema o prueba de concepto mínima.
   - Impacto estimado y, si tienes una idea, una posible mitigación.

Responderemos lo antes posible para confirmar el reporte, coordinar un parche y publicar el aviso correspondiente una vez disponible la corrección.
