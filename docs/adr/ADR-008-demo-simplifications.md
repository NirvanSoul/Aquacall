# ADR-008 · Simplificaciones de la demo del 14–15/12/2026

- **Fecha:** 12/12/2026
- **Estado:** aceptado para la demo; revisar antes del MVP completo.

## Contexto

Hay que tener una demo funcional en dos días. La biblia (§03, §08) propone un stack y unos componentes; algunos piden más tiempo del disponible o no aportan nada visible en la demo.

## Decisiones

| # | Biblia | Demo | Motivo | Para volver a la biblia |
|---|---|---|---|---|
| a | crates `application` e `infrastructure` separados | integrados en `crates/api` (módulos `recordings`, `audits`, `diarization`, `db`) | menos ceremonia; el dominio sigue siendo puro (`crates/domain`) | extraer ports cuando haya un segundo adaptador (Graph, Postgres) |
| b | SQLx (SQLite/Postgres) | `rusqlite` con SQLite integrado; documentos JSON con columnas indexadas | síncrono, sin comprobación de consultas en compilación ni BD en el build | migrar a SQLx al preparar el piloto con Postgres (con tests de paridad) |
| c | PDF con Typst | vista A4 en HTML + «Imprimir → Guardar como PDF» del navegador | la biblia lo permite como alternativa en la demo (§05) | plantilla Typst sobre el mismo snapshot JSON |
| d | Silero VAD | actividad acústica por energía (RMS en ventanas de 10 ms, umbral adaptativo, supresión de fugas entre canales) | sin dependencias ONNX; etiquetado como «actividad acústica, no habla validada» | adaptador `SpeechActivityDetector` con Silero |
| e | WaveSurfer v7 | WaveSurfer 8.1.2 (BSD-3) | versión estable actual; misma API para `media`, `peaks`, `splitChannels` y Regions | — |
| f | Canonicalización RFC 8785 | JSON con claves ordenadas (`serde_json::Value`) y compacto | determinista para nuestros tipos (sin flotantes ambiguos salvo `score`, que es de presentación) | implementar RFC 8785 si se intercambian JSON con terceros |
| g | Entra ID + RBAC | actor simulado (`X-Demo-Actor`) con reglas por objeto en el servidor | demuestra el modelo de permisos; rotulado como simulado en la UI | Entra ID OIDC en el piloto (§06) |
| h | ASR del saludo (whisper.cpp) | propuesta de rol por orden de intervención, siempre con confianza **baja** y confirmación obligatoria | el saludo por ASR aún no está implementado | worker de ASR del saludo y evidencia temporal `greeting` |
| i | PCM 16 kHz para modelos | mezcla y remuestreo en Rust (FIR con ventana Blackman + interpolación lineal) a WAV temporal; se borra al terminar o cancelar y en el barrido de arranque | evita depender de ffmpeg/torchcodec | medir el impacto en DER frente a un remuestreador de referencia |

## Consecuencias

- La demo cubre el flujo de punta a punta, pero **no es el MVP completo**: el MVP exige diarización mono operativa con benchmark (§07) y VAD validada.
- Las cifras de tiempo de habla son de actividad acústica atribuida y se rotulan así.
- Ninguna propuesta automática de rol se presenta como cierta: sin confirmación, el rol aparece como «Por identificar».

## Validación

`./scripts/test.sh`: tests unitarios del dominio (intervalos, puntuación, publicación) y de audio-core (estéreo independiente, dual-mono, canal vacío, mono), más E2E de Playwright (flujo estéreo completo y fallback mono).
