---
name: minerva-verificar
description: Compilar, probar, ejecutar y empaquetar Minerva. Usar antes de dar por terminado cualquier cambio, para abrir la app o verla en el navegador, ante errores de compilación, y al preparar un commit, una versión o el instalador.
---

# Verificar, ejecutar y publicar

## Comprobación obligatoria

Son independientes; lánzalas en paralelo:

```bash
npm run build                                        # tsc + vite
npm test                                             # Vitest
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml      # pruebas Rust
```

En un clon limpio, antes `npm ci` y `npm run build`, en el orden del CI. El aviso de Vite por un bloque mayor de 500 kB es conocido.

Las pruebas de frontend cubren el guardado, las notas cifradas, el calendario y las fechas, pero no el aspecto. No hay linter de TypeScript. Un cambio visual o del editor hay que verlo funcionando. Si no puedes, dilo y enumera qué falta por comprobar.

## Ver la interfaz

**En el navegador (rápido, sin tocar datos reales):** `npm run dev` y abre `http://localhost:1420`. `api.ts` usa un almacén en memoria que se pierde al recargar. Sirve para diseño, editor y calendario, pero ahí no son reales la búsqueda y el filtro por carpeta, el cifrado, los adjuntos, la exportación, la importación ni las notificaciones.

**App nativa:** necesaria para todo lo anterior.

> `npm run tauri -- dev` usa el mismo identificador que la app instalada: abre **la base de datos real del usuario** (`%APPDATA%\com.minerva.desktop`) y le aplica las migraciones en curso. Además, si Minerva ya está abierta, la instancia única solo enfoca la existente y parecerá que tus cambios no surten efecto.

Para aislarla, crea un JSON temporal fuera del repositorio con `{"identifier": "com.minerva.dev"}` y pásalo:

```bash
npm run tauri -- dev --config "<ruta>/minerva-dev.json"
```

Antes de crear o borrar nada, confirma en **Preferencias → Datos locales** que la ruta de la base contiene `com.minerva.dev`. La exportación rápida sigue escribiendo en `Documentos\Minerva`.

No cierres por tu cuenta una Minerva que ya estuviera abierta; pide al usuario que salga desde la bandeja. Cerrar la ventana solo la minimiza.

## Qué probar a mano

- **Editor:** nota Completa y Básica, solo lectura, papelera y cifrada (bloqueada y desbloqueada); cambiar de nota justo después de escribir; deshacer.
- **Visual:** temas claro y oscuro, 900×600, zoom 75 % y 200 %, vista paginada y sin páginas.
- **CSP:** solo se aplica en la app compilada. Tras tocar imágenes, estilos o exportación, busca avisos `Content Security Policy` en su consola.
- **Exportación:** la misma nota abierta y en lote; siguen caminos distintos.
- **Base de datos:** abrir una base creada con la versión anterior, usando una copia.

## Errores frecuentes

| Síntoma | Causa |
| :--- | :--- |
| `ERR_CONNECTION_REFUSED` en el ejecutable | Se compiló sin `--features custom-protocol` |
| `LNK1104` | `minerva.exe` sigue en ejecución |
| Falta `link.exe` o `cl.exe` | Ejecutar antes `vcvars64.bat` |
| Puerto 1420 ocupado | Hay otro `npm run dev`; el puerto es fijo |
| `Command X not found` | Falta en `generate_handler![]` |
| La app se congela al llamar a un comando | Doble bloqueo del mutex (skill `minerva-backend`) |

## Commit

Solo si el usuario lo pide. Conventional Commits en español con ámbito, como `fix(calendar): corregir ...`. Mira `git status` antes: puede haber trabajo del usuario sin confirmar que no debe mezclarse. El checklist está en `CONTRIBUTING.md`.

## Publicar una versión

1. Actualiza el número en `package.json`, `src-tauri/Cargo.toml` y `src-tauri/tauri.conf.json`. Regenera los *locks* con `npm install --package-lock-only` y `cargo test`.
2. Revisa las menciones en `README.md`, `AGENTS.md` y `SECURITY.md`, y añade `docs/RELEASE_vX.Y.md`.
3. Comprueba el instalador: `npm run tauri -- build --bundles nsis`.
4. Subir una etiqueta `v*` hace que el CI **publique** la versión en GitHub. Pide confirmación explícita antes de subirla.
