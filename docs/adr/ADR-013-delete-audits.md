# ADR-013 · Borrar auditorías desde la lista de Inicio

- **Fecha:** 14/12/2026
- **Estado:** aceptado (petición de Alan, 14/12/2026).

## Contexto

La lista «Auditorías» de Inicio acumula pruebas y llamadas que el supervisor ya no quiere. Hasta ahora, la única forma de quitarlas era «Borrar datos locales», que lo borra todo.

La biblia pide dos cosas que chocan con un borrado individual. Por un lado, «un borrador descartado no borra el historial publicado». Por otro, el «borrado/retención» debe seguir una «política aprobada» (§ modelo de datos). En modo local, además, exige ofrecer borrado de los metadatos guardados.

## Decisión

- **Quién y qué:** el supervisor puede borrar una o varias auditorías desde la lista, sean borradores o ya compartidas.
- **Cómo se confirma:**
  1. La primera pulsación de la papelera marca la fila y muestra casillas para marcar más.
  2. Una segunda pulsación en la papelera de una fila marcada borra todas las marcadas.
  3. «Cancelar» o Esc deshacen la marca.
- **API:** `DELETE /api/v1/audits/{id}`, solo para el supervisor (403 para el gestor, 404 si no existe). En una transacción borra:
  - la auditoría;
  - sus versiones compartidas;
  - las confirmaciones de lectura;
  - los eventos.
- **Registro:** el borrado queda en el log del servidor (`audit deleted`). No queda en la base de datos, porque los eventos de esa auditoría se borran con ella.
- **Grabaciones:** la grabación y su análisis se conservan. Otras auditorías pueden reutilizarlos por huella, y no contienen audio. «Borrar datos locales» sigue borrándolo todo.
- **Demo por enlace (Netlify):** el borrado por auditoría está permitido, igual que en local. El borrado general sigue desactivado.

## Consecuencias

- Una auditoría compartida que se borra desaparece también de la vista del gestor, con su historial de versiones. Es aceptable en la demo, que solo usa datos ficticios.
- En un piloto o en producción, esto debe sustituirse por una política de retención aprobada. Lo esperable sería un archivado, o un borrado lógico con motivo y autor que conserve las versiones compartidas.
