# ADR-012 · Prueba privada en Netlify

**Fecha** 13/12/2026, revisada 14/12/2026. **Estado** Aceptada para una prueba corta con supervisores. El apartado «Acceso» queda sustituido por [ADR-014](ADR-014-open-link-netlify.md) (14/12/2026): sin contraseña, entra cualquiera con el enlace.

## Contexto

Algunos supervisores quieren abrir AquaCall mediante un enlace y hacer pruebas pequeñas: subir un archivo, auditar, compartir y ver el informe. La demo de §03 usa Axum en bucle local, SQLite y un selector de identidad simulada. En esta prueba solo se usan nombres ficticios y audio de `fixtures/synthetic/`.

## Decisión

Todo corre en Netlify, sin servidor propio:

- **Web**: Netlify publica `apps/web/dist`, compilado en modo `hosted-demo`. Este modo oculta «Borrar datos locales», limita los archivos a 4,25 MiB y cambia los mensajes de error.
- **API**: la Function `apps/web/netlify/functions/aquacall.mjs` atiende `/api/v1/*`. Para cada petición, ejecuta el mismo binario Axum (`api --oneshot`, compilado para Linux musl) sobre una copia temporal de SQLite. La base de datos completa vive en Netlify Blobs (`aquacall-demo/trial.sqlite3`). La escritura es condicional a la ETag, y si dos peticiones chocan, una recibe 409. El análisis es el mismo que en local, y el audio se borra con la carpeta temporal.
- **Acceso** *(sustituido por ADR-014)*: la Edge Function `trial-gate.js` pide una contraseña compartida (HTTP Basic, cualquier usuario) antes de servir la web y la API. La contraseña está en la variable `AQUACALL_TRIAL_PASSWORD` del sitio. Si la variable falta, el sitio responde 503 y no muestra nada. Las cabeceras incluyen `noindex`.
- La API rechaza las escrituras de otro origen y `DELETE /local-data`.

## Límites aceptados (solo para esta prueba)

- **La identidad sigue simulada.** La contraseña controla quién entra, pero dentro de la app todos son iguales. «Ver como» permite actuar como cualquier gestor y todos los supervisores ven y pueden borrar las auditorías de todos. Esto no es un modelo de permisos real.
- **Diarización mono no disponible** (no hay worker Python). Las llamadas mono pasan a marcado manual.
- **Tamaño máximo**: 4,25 MiB por archivo, por el límite de cuerpo de las Functions síncronas. Con el WAV sintético más grande (4,19 MB), subida, análisis, auditoría y publicación tardan ~0,7 s en local (build debug), muy por debajo del tiempo máximo de una Function.
- **Una sola base de datos compartida**: cada petición descarga y sube el SQLite entero. Sirve para pocos usuarios y pocas decenas de auditorías, no para carga real.
- La contraseña compartida no identifica a cada persona. Para retirar el acceso, hay que cambiarla.

## Alternativas descartadas

Publicar solo los ficheros de Vite dejaría sin servicio la subida, los formularios y los informes. Usar un proxy a una pasarela con un Axum persistente (versión anterior de este ADR) requiere alojar y asegurar otro servidor, algo desproporcionado para una prueba pequeña. Llevar la persistencia a una base de datos gestionada cambiaría el formato de las versiones ya probado.

## Validación en el sitio desplegado (antes de dar el enlace)

1. *(ADR-014)* Sin contraseña, `/` y `/api/v1/health` responden 200.
2. Crear el formulario, subir `stereo_agent_left.wav`, auditar, compartir, abrir el informe y confirmarlo como gestor desde «Ver como».
3. Recargar al día siguiente o tras un nuevo despliegue: la auditoría sigue ahí.
4. Revisar en el registro de la Function que no hay errores `aquacall function failed`.
