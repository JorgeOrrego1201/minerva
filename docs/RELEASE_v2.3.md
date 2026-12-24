# Notas de lanzamiento — Minerva v2.3.0

Esta versión renueva por completo la interfaz y el logo. También mejora el uso con teclado, el contraste, las ventanas pequeñas, el rendimiento con muchas notas y la seguridad.

## Antes de actualizar

- Las notas, los recordatorios y los ajustes se conservan. La base de datos no cambia respecto a la 2.2.
- Si vienes de la 2.1, lee antes las [notas de la 2.2](https://github.com/JorgeOrrego1201/minerva/blob/main/docs/RELEASE_v2.2.md): esa actualización de la base no permite volver atrás.
- La paleta rápida (`Ctrl + K`) busca ahora en el texto completo de las notas, pero por el comienzo de cada palabra. Ya no encuentra fragmentos del interior.

## Novedades

### Interfaz
- **Nuevo diseño** en tonos neutros, con menos bordes y colores, en claro y oscuro.
- **Una sola barra lateral** para navegar, buscar y organizar, compartida por Notas y Agenda. Las carpetas se muestran en árbol y las secciones se pliegan.
- **Título dentro de la página**, con la ruta de carpetas encima. Con `Intro` o `↓` se pasa del título al texto.
- **Calendario más despejado**, con el día de hoy en rojo.
- **Modo enfoque** (`Ctrl + Shift + \`): oculta también las pestañas y las barras de formato.
- **Preferencias por secciones** y tema **Según el sistema**.
- **Nuevo logo**.

### Accesibilidad y ventanas pequeñas
- Los diálogos, la paleta rápida, las pestañas y los eventos de Semana y Día se manejan con el teclado.
- Mejor contraste y nombres descriptivos para lectores de pantalla.
- En ventanas pequeñas, los botones que no caben pasan a un menú.

### Rendimiento
- Las listas ya no cargan el contenido de todas las notas.
- Los respaldos, la importación, la exportación y el cifrado ya no bloquean la ventana.

### Seguridad
- Una política de seguridad de contenido impide que se ejecuten scripts incluidos en una nota.
- Minerva solo abre archivos que ha exportado o respaldado, y pide confirmación antes de abrir un adjunto que pueda ejecutar programas.

## Correcciones

- La barra de tablas podía quedarse visible sobre el calendario.
- El texto resaltado se leía mal en el tema oscuro.
- La barra lateral oculta seguía recibiendo el foco del teclado.

## Limitaciones conocidas

- No se ha probado con el Narrador de Windows.
- El título, las imágenes y los archivos adjuntos de una nota cifrada no se cifran.
- El instalador no está firmado, así que Windows puede mostrar un aviso de SmartScreen.
