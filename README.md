# CallReview · demo local

Aplicación web de auditoría de llamadas (propuesta interna, nombre provisional).
Especificación completa: [docs/CallReview_Biblia_Completa.md](docs/CallReview_Biblia_Completa.md).
Estado y limitaciones: [docs/STATUS.md](docs/STATUS.md).

> **Demo, no producción.** Sin autenticación real (actor simulado), solo en
> `127.0.0.1`, plantilla de evaluación ficticia. Usa únicamente audio ficticio o
> expresamente autorizado.

## Requisitos (probados en macOS, Apple M1)

- Rust estable (probado con 1.97) y Node LTS (probado con 24.18).
- Chrome o Edge.
- Opcional, para diarización mono: Python 3.12 en `workers/speaker-analysis/.venv`
  con `pyannote.audio==4.2.0` y el modelo descargado (ver abajo).

## Arrancar la demo

```bash
./scripts/demo.sh          # compila el frontend y el servidor, abre en http://127.0.0.1:8787
./scripts/make-app.sh      # instala ~/Applications/AquaCall.app: doble clic arranca el servidor y abre la app
```

Desarrollo con recarga en caliente: `./scripts/dev.sh` (Vite en :5173 → API en :8787).

Los metadatos, picos de onda y auditorías se guardan en `.callreview-data/`
(SQLite). **El audio no se guarda**: el servidor analiza una copia temporal y la
borra; la escucha se hace desde el archivo local del navegador. Botón «Borrar
datos locales» en la página de inicio.

## Prueba privada en Netlify

Web y API en Netlify, sin servidor propio: la API es el mismo binario Axum
ejecutado por petición dentro de una Function, con SQLite guardado en Netlify
Blobs. Toda la web está protegida con una contraseña compartida. Decisión,
límites y comprobaciones: [ADR-012](docs/adr/ADR-012-private-netlify-trial.md).

Despliegue desde este Mac (compila el binario Linux con `cargo-zigbuild`; la
primera vez tarda varios minutos):

```bash
npx netlify-cli login
npx netlify-cli sites:create --name aquacall-prueba     # o «link» si el sitio ya existe
npx netlify-cli env:set AQUACALL_TRIAL_PASSWORD '<contraseña larga>'
npx netlify-cli deploy --build                          # borrador: URL de prueba
npx netlify-cli deploy --build --prod                   # URL definitiva
```

Sin `AQUACALL_TRIAL_PASSWORD`, el sitio no muestra nada (503). En el navegador
se pide usuario y contraseña: el usuario puede ser cualquiera.
Para retirar el acceso, cambia la contraseña y vuelve a desplegar.

Limitaciones de la prueba: archivos de hasta 4,25 MiB, sin diarización mono
(marcado manual) e identidad simulada («Ver como» permite actuar como cualquier
gestor). Solo nombres ficticios y audio sintético.

## Flujo

1. **Nueva auditoría**: gestor auditado + referencia neutra (p. ej. `CALL-0042`) + MP3/WAV.
2. **Interlocutores**: estéreo → un carril por canal físico, propuesta de rol
   (confianza baja) que hay que confirmar escuchando (muestra, «Solo gestor/cliente»,
   intercambiar). Mono → diarización local si está instalada; si no, marcado manual
   de tramos.
3. **Escuchar y anotar**: arrastra sobre la onda o pulsa `M` (últimos 5 s), ajusta
   inicio/fin con precisión de ms, comentario + propuesta, criterio y tipo.
4. **Evaluar**: Cumple/Parcial/No cumple/N/A, evidencias enlazadas, resumen.
   Guardado automático.
5. **Compartir** comprueba los roles y criterios, guarda una versión inmutable
   y copia el informe con su gráfica. «Ver informe» abre la versión lista para imprimir.
6. **Vista del gestor**. En «Ver como», selecciona el gestor de la llamada.
   Puede consultar sus auditorías compartidas, escuchar cada tramo y confirmar la recepción.
7. Si editas la auditoría y vuelves a compartirla, se conserva la versión anterior.
   Compartir de nuevo sin cambios copia la misma versión.

Atajos: `Espacio` reproducir/pausa · `←/→` ±5 s · `Shift+←/→` ±10 s · `M` nota
últimos 5 s · `L` repetir selección · `Esc` quitar selección.

## Diarización mono (spike)

```bash
# Una vez, con cuenta de Hugging Face y condiciones del modelo aceptadas:
# https://huggingface.co/pyannote/speaker-diarization-community-1
HF_TOKEN=hf_xxx ./scripts/download-diarization-model.sh
```

Después el worker funciona sin red (`HF_HUB_OFFLINE=1`) y con la telemetría de
pyannote desactivada. Sin modelo, la app pasa a «Modo manual» y lo dice.

## Pruebas

```bash
python3 fixtures/synthetic/generate.py   # audio sintético (voces TTS de macOS), ground truth y hashes
./fixtures/synthetic/make_mp3.sh          # variantes MP3 CBR/VBR 8–44,1 kHz + truncado (ffmpeg aislado en fixtures/synthetic/.venv)
cargo run -q -p audio-core --release --example diagnose -- archivo.mp3   # diagnóstico técnico sin servidor
./scripts/test.sh                         # fmt, clippy, tests Rust, typecheck, build y E2E (Chromium y, si está instalado, Brave)
```

Para ejecutar la misma suite en Chrome o Edge instalados, desde `apps/web` usa
`npx playwright test --project=chrome` o `npx playwright test --project=msedge`.
Ejecuta cada canal por separado después de compilar la web y de generar las fixtures sintéticas.

## Estructura

```text
crates/domain       contratos, intervalos, puntuación, validación de publicación
crates/audio-core   Symphonia: diagnóstico, canales, peaks, actividad acústica
crates/api          Axum + SQLite, worker de diarización, auditorías y versiones
apps/web            React + TypeScript + WaveSurfer
workers/speaker-analysis  worker Python (pyannote) por JSON stdin/stdout
fixtures/synthetic  generador de llamadas sintéticas
docs/               biblia, STATUS y ADR
```
