# ADR-009 · Las auditorías sin publicar usan el formulario actual

- **Fecha:** 13/12/2026
- **Estado:** aceptado (decisión de Alan, 13/12/2026).

## Contexto

Hasta ahora cada auditoría guardaba una copia del formulario de calidad al crearse, y la conservaba aunque el supervisor editara el formulario después. Las bases de datos anteriores tenían auditorías creadas con el «Formulario base» sembrado (Apertura, Verificación, Comunicación, Resolución, Cierre). Ese formulario ya no existía, pero esas auditorías seguían mostrando sus criterios en vez de los del formulario que creó el supervisor.

## Alternativas

1. Mantener la copia por auditoría (comportamiento anterior): coherente, pero muestra criterios que el supervisor no creó y confunde.
2. Migración única: reasignar las copias antiguas una sola vez. Arregla los datos de hoy, pero vuelve a pasar en cuanto se edite el formulario.
3. **Las auditorías que nunca se han publicado siguen siempre el formulario actual.**

## Decisión

Alternativa 3. Al abrir, guardar o publicar una auditoría que nunca se ha publicado (`status = draft` y sin `latest_version`), el servidor le asigna el formulario actual (`domain::adopt_form`):

- Se conservan las respuestas de los criterios que siguen existiendo. Los ids son estables y nunca se reutilizan, así que editar el texto, el peso o el orden no borra nada.
- Las respuestas a criterios eliminados se descartan, y las observaciones dejan de apuntar a ellos.
- Sin formulario no se puede auditar: crear o abrir un borrador responde 409 `form_required`.

Las auditorías publicadas y sus correcciones conservan el formulario con el que se publicaron. La instantánea publicada es inmutable (biblia §05).

## Consecuencias

- El supervisor ve siempre sus propios criterios mientras audita.
- Si borra un criterio del formulario, se pierden las respuestas a ese criterio en los borradores. No se avisa.
- Las auditorías ya publicadas con el formulario sembrado no cambian, y su informe sigue mostrando aquellos criterios.

## Validación

- Unit `draft_adopts_the_current_form_keeping_answers_that_still_apply`.
- E2E `forms.spec.ts`: una auditoría abierta antes de editar el formulario muestra el formulario editado al volver.
