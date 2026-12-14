# ADR-010 · Recordar dónde está el audio en el equipo del supervisor

- **Fecha:** 13/12/2026
- **Estado:** aceptado (petición de Alan, 13/12/2026).

## Contexto

AquaCall no guarda el audio (biblia §03 y §06). Hasta ahora el archivo elegido solo se recordaba en la memoria de la pestaña. Si el supervisor cerraba la pestaña con una auditoría sin publicar y volvía, tenía que buscar otra vez el mismo archivo.

Un navegador no puede abrir un archivo a partir de una ruta escrita. Chrome y Edge, la plataforma objetivo, ofrecen la API de acceso a archivos (File System Access): el supervisor elige el archivo una vez y el navegador entrega una referencia (`FileSystemFileHandle`) que se puede guardar y volver a leer más tarde, con permiso.

## Alternativas

1. Seguir pidiendo el archivo cada vez (comportamiento anterior).
2. Guardar el audio en el navegador (IndexedDB / OPFS). Rechazada: sería una copia permanente del MP3, prohibida por la biblia.
3. Guardar la ruta en el servidor. Rechazada: el navegador no la conoce y la biblia prohíbe rutas locales en snapshots y exportaciones.
4. **Guardar solo la referencia al archivo en IndexedDB del navegador, por huella SHA-256.**

## Decisión

Alternativa 4.

- **Qué se guarda:** en IndexedDB (base `aquacall`, almacén `audioHandles`) se guarda la huella SHA-256 de la grabación y la referencia al archivo. No se guardan los bytes del audio. El servidor no recibe nada nuevo, y la ruta no aparece en el PDF, el JSON ni los registros.
- **Cuándo se guarda:** al abrir grabaciones en Inicio con el selector del sistema o arrastrándolas, y al seleccionar el archivo en la auditoría.
- **Al volver a abrir una auditoría:**
  - Si el navegador conserva el permiso, el audio se lee y se carga solo.
  - Si no lo conserva, un botón «Abrir «nombre»» pide el permiso con un clic, sin el selector de archivos.
- **Comprobación:** siempre se recalcula la huella, y un archivo distinto nunca se reproduce (T16). Si el archivo cambió, o se movió, renombró o borró, se olvida la referencia y se vuelve a pedir el archivo.
- **Borrado:** «Borrar datos locales» olvida todas las referencias y lo dice en la confirmación (biblia §06: advertir dónde se guardan y ofrecer borrado).

## Consecuencias

- **Navegadores:** funciona en Chrome y Edge. Brave desactiva esta API por defecto: se activa en `brave://flags/#file-system-access-api` (o arrancándolo con `--enable-features=FileSystemAccessAPI`, como hace el lanzador de `make-app.sh`). Safari y Firefox no la tienen. En esos navegadores todo funciona como antes, con el selector clásico y el recuerdo solo mientras la pestaña está abierta.
- **Permiso:** Chrome puede volver a pedirlo al día siguiente, salvo que el supervisor elija «Permitir en cada visita».
- **Retención:** la referencia se conserva también después de publicar, para abrir correcciones. Se borra con «Borrar datos locales».
- **E2E:** el selector del sistema no se puede automatizar. La prueba (`remember-file.spec.ts`) usa una referencia a un archivo del almacenamiento privado del navegador, que equivale a una referencia con permiso concedido.
