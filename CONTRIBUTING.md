# Guía de Contribución a Minerva

¡Gracias por tu interés en mejorar **Minerva**! Este proyecto es software libre bajo licencia **GNU GPL-3.0** (`GPL-3.0-only`).

Antes de empezar, revisa [`AGENTS.md`](./AGENTS.md) para conocer en detalle los principios de arquitectura, convenciones y puntos críticos del proyecto.

---

## Principios del proyecto

1. **Bajo consumo y ligereza:** Minerva utiliza **Rust + Tauri v2** (WebView2 nativo) + **SQLite embebido (`rusqlite`)** + **TypeScript puro (Vite + TipTap)**. No se aceptan PRs que introduzcan Electron, runtimes pesados o frameworks JS innecesarios.
2. **Local-first y privacidad:** Todos los datos viven localmente en SQLite y las exportaciones van al directorio elegido por el usuario (por defecto `Documentos\Minerva`). No se incluye telemetría.
3. **Idioma y diseño minimalista:** La interfaz está en español (`es`), con lunes como primer día de la semana, modo claro/oscuro, iconografía SVG limpia y modales propios (sin `window.alert` / `window.confirm` / `window.prompt`).

---

## Entorno de desarrollo (Windows)

Requisitos previos:
- **Node.js 20+** y **npm**
- **Rust (stable)** y **Cargo**
- **Visual Studio 2022 Build Tools** (carga de trabajo *Desarrollo para el escritorio con C++*)
- **Microsoft Edge WebView2 Runtime** (incluido por defecto en Windows 10/11)

```powershell
# 1. Instalar dependencias frontend
npm install

# 2. Validar compilación frontend (TypeScript + Vite)
npm run build

# 3. Ejecutar pruebas unitarias del backend Rust
cargo test --manifest-path src-tauri/Cargo.toml

# 4. Ejecutar Minerva en modo desarrollo
npm run tauri -- dev
```

Para generar el binario release standalone o el instalador NSIS:
```powershell
npm run build
cargo build --release --features custom-protocol --manifest-path src-tauri/Cargo.toml
# o con instalador NSIS:
npm run tauri -- build --bundles nsis
```

---

## Convención de commits (Conventional Commits)

Usa mensajes descriptivos siguiendo [Conventional Commits](https://www.conventionalcommits.org/es/):

- `feat(editor): ...` — nueva funcionalidad
- `fix(calendar): ...` — corrección de bug
- `docs: ...` — documentación
- `refactor(export): ...` — refactorización sin cambio funcional
- `test(db): ...` — pruebas unitarias o de integración
- `chore(ci): ...` — mantenimiento, dependencias o pipelines

---

## Lista de verificación antes de abrir un Pull Request

- [ ] `npm run build` (`tsc && vite build`) finaliza sin errores ni warnings de tipado.
- [ ] `npm test` pasa y `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` no muestra avisos.
- [ ] `cargo test --manifest-path src-tauri/Cargo.toml` pasa todas las pruebas sin errores.
- [ ] Los structs en `src-tauri/src/db/models.rs` y los tipos en `src/types.ts` mantienen paridad `camelCase`.
- [ ] Las fechas usan hora local (`toDateKey`/`toLocalIso` y `Local::now().naive_local()`).
- [ ] Los cambios visuales se ven bien tanto en **tema claro** como en **tema oscuro**.
- [ ] Tus aportes se publican bajo los términos de la licencia **GNU GPL-3.0** (ver [`LICENSE`](./LICENSE)).
