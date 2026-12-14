# ADR-011 · «Compartir» sustituye a «Publicar»: la auditoría siempre es editable

- **Fecha:** 13/12/2026
- **Estado:** aceptado (decisión de Alan, 13/12/2026).

## Contexto

Hasta ahora una auditoría pasaba de «Borrador» a «Publicada». Una vez publicada quedaba bloqueada, y para cambiarla había que pulsar «Corregir…», escribir un motivo y volver a publicar. El supervisor envía el informe por correo, pegándolo desde el portapapeles (ver STATUS). Para ese uso, el estado «publicada» y el flujo de corrección sobran.

La biblia §3.7 exige que los informes que se comparten correspondan a una instantánea versionada, y que no se sobrescriban ni se oculten las rectificaciones.

## Decisión

- **Un solo botón:** desaparece el estado «publicada» de la interfaz. Hay un único botón, «Compartir».
- **Qué hace «Compartir»:**
  1. Guarda en segundo plano una instantánea versionada e inmutable (v1, v2…), con el mismo mecanismo de antes: tabla `audit_versions`, SHA-256 y `supersedes` apuntando a la versión anterior.
  2. Copia esa instantánea al portapapeles como informe con formato, con la gráfica en PNG.
- **Si no hay cambios:** volver a compartir sin haber cambiado nada no crea otra versión; copia la última.
- **Siempre editable:** la auditoría sigue editable después de compartir. No hay «Corregir…» ni motivo de corrección.
- **Lo que no se puede deshacer:** cada versión compartida queda guardada y no se modifica. Las versiones siguientes encadenan con `supersedes`. Así se cumple la biblia §3.7 sin bloquear la edición.
- **Bloqueo:** no se puede compartir mientras falte algo: criterios sin responder, roles sin resolver, etc. Se muestra qué falta y se ofrece «Volver a comprobar».
- **Vista de gestor:** se mantiene. El gestor ve sus auditorías a partir de la primera vez que se comparten, y siempre la última versión compartida, y puede confirmar que la ha leído.
- **Cola de llamadas:** son las auditorías que no se han compartido nunca.
- **Cambio de gestor:** el nombre del gestor no se puede cambiar una vez compartida, porque ese gestor ya puede verla.
- **Formulario:** la regla de ADR-009 no cambia. Una auditoría que nunca se ha compartido sigue el formulario actual; una ya compartida conserva el suyo.
- **Datos anteriores:** las auditorías guardadas como `published` o `revision_draft` se tratan como editables al cargarlas. El valor de estado se conserva en el modelo por compatibilidad.

## Consecuencias

- Ya no se pide el motivo de una rectificación. El historial de versiones y las fechas siguen mostrando qué se compartió y cuándo, pero no por qué cambió.
- Si el supervisor edita después de compartir, lo que ve en pantalla puede diferir de lo que recibió el gestor hasta que vuelva a compartir. La cabecera lo indica («Cambios sin compartir»).
- El endpoint `POST /audits/{id}/revisions` deja de usarse desde la interfaz.
- Ya no se abre Outlook: compartir solo copia, y el supervisor pega donde quiera.
