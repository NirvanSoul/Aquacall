# ADR-014 · Demo de Netlify abierta: entra cualquiera con el enlace

- **Fecha:** 14/12/2026
- **Estado:** aceptado (decisión de Alan, 14/12/2026). Sustituye el apartado «Acceso» de ADR-012.

## Contexto

ADR-012 protegía la demo de Netlify con una contraseña compartida (Edge Function `trial-gate.js`). Si la variable `AQUACALL_TRIAL_PASSWORD` no estaba configurada, el sitio respondía 503.

Alan quiere que entre cualquiera con el enlace, sin clave ni pantalla de acceso.

## Decisión

- Se elimina la Edge Function `trial-gate.js` y su prueba. La web y la API se sirven sin autenticación, y ya no hay que configurar `AQUACALL_TRIAL_PASSWORD`.
- **Se mantiene:**
  - `noindex, nofollow` (`X-Robots-Tag`) para que los buscadores no la indexen;
  - la CSP;
  - el rechazo de escrituras de otro origen;
  - `DELETE /local-data` desactivado;
  - el límite de 4,25 MiB.

## Consecuencias

- **Acceso total con el enlace:** quien tenga el enlace puede ver, crear, editar, compartir y borrar (ADR-013) todas las auditorías, y actuar como cualquier gestor con «Ver como». Retirar el acceso exige quitar el sitio o cambiar su URL.
- **Solo datos ficticios:** es aún más importante usar solo nombres ficticios y audio de `fixtures/synthetic/`. No se debe subir audio real.
- **Sin protección ante abusos:** nada limita a quien encuentre el enlace. Cualquiera puede llenar la base de datos compartida o borrar el trabajo de otros. Para la prueba corta se acepta. Antes de un piloto, el acceso debe volver a estar controlado.
