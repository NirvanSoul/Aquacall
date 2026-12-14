# CallReview — Biblia del proyecto / instrucciones para agentes

**Versión:** 0.1.0 · 12 de diciembre de 2026  
**Estado:** especificación inicial, no software implementado ni homologado.  
**Propietario de la iniciativa:** Alan · propuesta interna para AquaService.  
**Nombre:** CallReview es provisional; no implica aprobación de AquaService ni afiliación con Talkdesk.  
**Objetivo inmediato:** demo funcional para el 14–15/12/2026, seguida de piloto autorizado.  
**Idioma:** producto y documentación de usuario en español (España); código, identificadores y contratos en inglés.

## 1. Misión

Construir una aplicación web propia de auditoría de llamadas, adaptada a los procedimientos de AquaService. Transformar la escucha lineal de MP3 en un espacio de trabajo que permite identificar interlocutores, navegar por el audio, seleccionar intervalos, documentar evidencias, evaluar criterios y entregar feedback al gestor. Conservar un informe PDF legible offline y un JSON portable. No sustituir automáticamente al supervisor ni crear otra biblioteca permanente de grabaciones.

El flujo descrito por Alan es Talkdesk → archivos MP3 en Google Drive → escucha manual; se prevé migración a OneDrive/Microsoft 365. Son observaciones del usuario, no una descripción verificada del sistema corporativo. Tampoco se conoce la composición real de los MP3. Validar estos puntos antes de integrar.

## 2. Lectura obligatoria y mapa documental

| Documento | Responsabilidad |
|---|---|
| [01_PRODUCT_SCOPE.md](#doc-01_product_scope) | Valor, alcance, requisitos, usuarios, criterios y roadmap |
| [02_AUDIO_ENGINE.md](#doc-02_audio_engine) | Identificación gestor/cliente, canales, diarización, ASR, tiempos, métricas |
| [03_ARCHITECTURE.md](#doc-03_architecture) | Stack Rust/React, interfaces, repositorio, API, almacenamiento, despliegue |
| [04_UX_DESIGN.md](#doc-04_ux_design) | Diseño, diagramación, pantallas, estados, atajos y accesibilidad |
| [05_AUDIT_AND_EXPORT.md](#doc-05_audit_and_export) | Anotaciones, plantillas, estados, versiones, PDF y JSON |
| [06_SECURITY_AND_INTEGRATION.md](#doc-06_security_and_integration) | Privacidad, seguridad, roles, Microsoft Graph y cumplimiento |
| [07_TESTS_AND_DELIVERY.md](#doc-07_tests_and_delivery) | QA, benchmark, secuencia de trabajo, demo y piloto |
| [08_DEPENDENCIES_AND_SOURCES.md](#doc-08_dependencies_and_sources) | Repositorios, decisiones, licencias y referencias oficiales |

## 3. Reglas no negociables

1. Identificar gestor/cliente en toda grabación mediante una propuesta automática **o** confirmación manual. Nunca asignar identidades con certeza ficticia. Si faltan evidencias, mostrar «Por identificar». Una auditoría finalizada requiere resolver los roles relevantes o documentar una excepción expresa (por ejemplo IVR sin conversación). Diferenciar canal, hablante y rol.
2. En mono, la diarización distingue turnos, no separa físicamente las voces. Prohibido duplicar una onda y presentarla como dos fuentes independientes. Mostrar segmentos atribuidos y advertir de solapamiento. Solo ofrecer aislamiento real si la fuente lo permite.
3. El saludo habitual «AquaService, buenos días» es una pista de rol, no una condición obligatoria. El 98 % es una observación de Alan sin validación estadística. No usarlo como precisión del sistema.
4. No usar audio real, nombres de clientes, credenciales ni datos corporativos en repositorios, servicios externos, prompts, CI, fixtures o demos sin permiso expreso. Haber recibido una grabación propia no autoriza su reutilización en un proyecto personal.
5. Una sola línea temporal en milisegundos del audio de referencia; ningún cambio de velocidad, zoom, silencio omitido o selección modifica sus timestamps. No editar el MP3 original.
6. No inventar criterios, pesos, reglas de nómina o procedimientos de AquaService. La plantilla demo es ficticia, identificada como tal. La puntuación definitiva la valida una persona autorizada.
7. Los PDF y JSON publicados deben corresponder a una instantánea versionada. No sobrescribir informes publicados ni ocultar rectificaciones.
8. Reutilizar código abierto maduro; no reinventar decodificadores, modelos, autenticación ni motores PDF. Separar interfaces propias de adaptadores externos. No incorporar una dependencia sin revisar licencia, mantenimiento, seguridad y coste.
9. Chrome y Edge corporativos (Windows) son la plataforma objetivo; Mac para desarrollo. Sin plugins del navegador, CDN de terceros, telemetría ni cuentas de IA externas para procesar llamadas.
10. Rust es preferente en dominio, backend, análisis acústico y exportación. React/TypeScript en UI. Python aislado solo si es necesario para modelos maduros. No sacrificar robustez para maximizar porcentaje de Rust.
11. No desarrollar microservicios, dashboards ejecutivos, IA generativa, nómina, reconocimiento de emociones o integraciones reales antes de las fases correspondientes.
12. La demo no es producción: no afirmar que se probó lo que no se probó ni que se cumple una norma sin revisión formal.

## 4. Cómo trabajar con agentes

Antes de escribir código, inspeccionar el repositorio y las versiones actuales; reutilizar estructura existente. Si está vacío, seguir el árbol en 03. Leer este archivo y el documento del módulo. Identificar dependencias, contratos afectados, pruebas, incertidumbres y posibles regresiones. Trabajar en vertical slices pequeñas y ejecutables; preservar contratos existentes. No eliminar funcionalidad para hacer pasar pruebas.

Cuando una decisión contradiga un requisito, registrar ADR en `docs/adr/` (contexto, alternativas, decisión, consecuencias, validación, fecha). Mantener `docs/STATUS.md` con tarea, responsable, estado, prueba ejecutada y limitaciones. Los nombres de endpoints y tipos de estos documentos son contratos propuestos; versionar cualquier cambio deliberado. No reportar una tarea como terminada sin evidencia de prueba. Los agentes no deben buscar ni subir datos reales.

### Definición de terminado de cada tarea

- Código legible, tipado, sin secretos, con errores accionables y sin datos personales en logs.
- Tests unitarios/integración pertinentes + E2E cuando afecta la UI.
- Compatibilidad con los contratos y control de permisos apropiado.
- Estados de carga, vacío, error y cancelación previstos.
- Documentación actualizada; registro de dependencias/decisiones al día.
- Resultado verificable (comando, test, captura local o medición). No falsificar pruebas.

## 5. Prioridad inmediata

Primero: probar con fixtures sintéticas si el pipeline realmente distingue dos canales, detecta audio mono y permite corregir roles. Segundo: reproducir y anotar el intervalo 01:29–01:34 con persistencia y vista del gestor. Tercero: generar PDF/JSON versionados. En paralelo, hacer un spike de diarización local y asignación del saludo; no ocultar si la automatización mono no llega a la demo. La entrega de un MVP completo exige cubrir mono con diarización operativa y corrección manual; una demo estéreo no equivale a ese MVP.

## 6. Preguntas abiertas que requieren validación humana

Formato y procedencia de grabaciones; configuración de doble canal; flujo exacto de QA y bonificaciones; pesos y criterios; identidad y acceso de gestores; volumen de auditorías y duración de llamadas; equipos y políticas corporativas; retención; departamento propietario; licencias Talkdesk existentes; permiso y presupuesto para piloto. No bloquear la demo ficticia por estas preguntas, pero sí cualquier despliegue real.


---

<a id="doc-01_product_scope"></a>

# 01 · Producto, alcance y criterio de inversión

## Hipótesis de negocio

Una auditoría se vuelve más rápida y útil si el supervisor puede navegar visualmente, escuchar un tramo, asociar una evidencia al criterio, publicar y entregar el feedback sin cambiar de herramienta. El gestor puede revisar el error concreto en lugar de escuchar toda la llamada. La diferenciación no es inventar la diarización: es adaptar el flujo a AquaService con su infraestructura, criterios, permisos y formatos de feedback. Talkdesk ya ofrece QM/analytics; averiguar si existe una licencia y por qué no se usa antes de comprometer un desarrollo corporativo.

## Roles y recorrido

- Supervisor: importar/abrir llamada autorizada → verificar roles → escuchar → anotar → evaluar → revisar → publicar → entregar informe.
- Gestor: consultar solo auditorías propias publicadas y grabaciones que tenga autorizadas → seleccionar comentario → escuchar tramo → confirmar recepción, sin que ello suponga conformidad.
- Administrador de calidad (piloto): gestionar plantilla versionada, asignaciones y políticas.
- TI/seguridad: controlar identidad, infraestructura, accesos, retención y auditoría técnica. Un rol técnico no implica derecho automático a escuchar llamadas.

## Scope por fase

| ID | Requisito | Demo 14–15/12 | MVP completo | Posterior |
|---|---|---|---|---|
| AUD-01 | Abrir MP3 local, diagnóstico de canales y duración | Sí | Sí | |
| AUD-02 | Dos pistas físicas cuando existan; mapa y corrección de roles | Sí | Sí | |
| AUD-03 | Mono/dual-mono: turnos automáticos, asignación por saludo, confirmación | Spike + fallback honesto | Sí | |
| AUD-04 | Playback, seek, zoom, velocidad, loop, mute/solo cuando legítimo | Sí | Sí | |
| AUD-05 | Marcadores, intervalos y comentarios con precisión temporal | Sí | Sí | |
| AUD-06 | Métricas acústicas objetivas; VAD validada | Básicas | Sí | |
| QA-01 | Formulario, pesos configurables, N/A, evidencias | Plantilla ficticia | Sí | |
| QA-02 | Guardado borrador, publicación, historial de versiones | Local | Sí | |
| QA-03 | Vista gestor, recepción y acceso a fragmentos | Vista local de demo | Sí | |
| EXP-01 | PDF independiente + JSON con datos/versiones | Sí | Sí | |
| INT-01 | SharePoint/OneDrive, Entra ID y permisos reales | No | Piloto posterior | Sí |
| AI-01 | ASR limitado al saludo para identificar rol en mono | Spike | Sí | |
| AI-02 | Transcripción íntegra, búsqueda, localización de evidencias | No | No | Sí, tras revisión |
| OPS-01 | Paneles, colas, estadísticas, escalado multiusuario | No | No | Según resultados |

El MVP aquí es funcional/local; su uso empresarial multiusuario exige los controles de 06. La vista gestor local no representa autenticación real. No ofrecer publicación corporativa mientras falten esos controles.

## Criterios de producto

- El tiempo de crear una nota se reduce a seleccionar intervalo, escribir y guardar. Atajo opcional toma los últimos 5 s; se puede ajustar.
- Pulsar comentario lleva al inicio del intervalo; botón explícito reproduce solo ese tramo. Mantener el audio original como fuente de verdad.
- Conservar también aciertos, recomendaciones y observaciones neutrales; no solo errores.
- No se puede publicar una evaluación con campos obligatorios incompletos; las excepciones requieren razón.
- Reproducción disponible aunque el análisis esté pendiente o falle, si el audio es válido. No impedir la revisión por falta de IA; ofrecer modo manual con limitaciones explícitas.
- En llamadas sin atribución fiable, permitir corregir hablantes o intervalos, no fingir certeza. Documentar excepción si no hay conversación identificable.

## Exclusiones

Reconocimiento de emociones, detección de mentiras, identificación biométrica persistente de trabajadores, puntuación automática con efecto salarial, clonación de voz, monitoreo en tiempo real, transcripción total obligatoria, chatbot, nómina, edición destructiva, redistribución de MP3, exportaciones a servicios públicos. No asumir que una pausa o solapamiento constituye un fallo de calidad.

## Indicadores para piloto

Medir tiempo total por auditoría (abrir, evaluar, documentar, entregar); tiempo de búsqueda del fragmento; correcciones de roles; fallos de reproducción; tasa de retrabajo; facilidad de uso y concordancia entre evaluadores. Comparar mismo tipo y duración de llamadas con proceso actual, idealmente diseño cruzado y orden contrabalanceado. Registrar mediana, p90 y tamaño muestral. Hipótesis inicial: reducir mediana ≥25 % sin degradar calidad; no es una promesa. Valor del tiempo = auditorías/mes × minutos liberados / 60 × coste/hora. No confundir capacidad liberada con ahorro de caja ni omitir costes.

## Roadmap y puertas

1. Demo local con datos ficticios. Gate: flujo completo reproducible y limitaciones visibles.
2. MVP de audio y QA: dual + mono, PDF, pruebas y fallback. Gate: benchmark del documento 07.
3. Piloto corporativo: aprobación TI/DPO/Calidad, integración read-only, roles, entorno corporativo, pocos supervisores. Gate: seguridad y ahorro medido.
4. IA asistencial y búsqueda: evaluación jurídica/técnica previa, humano responsable, evidencia trazable.
5. Escalado: colas acotadas y observabilidad; solo separar servicios cuando los datos de carga lo justifiquen.


---

<a id="doc-02_audio_engine"></a>

# 02 · AudioEngine y resolución de interlocutores

## Objetivo e invariantes

Todas las grabaciones deben tener un mecanismo para distinguir roles `agent` (gestor), `customer`, `other` y `unknown`. Una identificación automática es propuesta hasta su confirmación. No confundir canales físicos L/R, agrupaciones de voz S0/S1 y roles comerciales. No inferir identidad de la persona mediante biometría persistente. El audio original es inmutable; timestamps en ms, intervalo semiabierto [start_ms,end_ms). Mantener misma línea temporal para todas las pistas, regiones y métricas. El reloj del reproductor manda; jamás usar un contador JS independiente.

## Pipeline

```mermaid
flowchart TD
  A[MP3 autorizado] --> B[Validar formato y decodificar]
  B --> C[Duración, canales, peaks y diagnóstico]
  C --> D{Canales independientes?}
  D -->|Sí| E[VAD por canal + mapa de roles provisional]
  D -->|No o incierto| F[Diarización local sobre mezcla]
  F --> G[ASR de saludo + alineación con turnos]
  E --> H[Verificar saludo y escuchar muestras]
  G --> H
  H --> I{Roles confirmados?}
  I -->|No| J[Corrección manual de roles y segmentos]
  J --> I
  I -->|Sí| K[Publicar análisis versionado]
  B -->|Error| L[Error accionable, sin métricas inventadas]
```

### 1. Ingesta y diagnóstico

- Validar magic/header y decodificación real, no confiar en extensión/MIME. MVP MP3 mono/estéreo, CBR y VBR; WAV PCM como formato de fixture y export interno temporal. Otros formatos quedan fuera hasta pruebas.
- Extraer tamaño, frecuencia original, duración, canales, layout si existe y hash SHA-256 del archivo cuando sea permitido. No registrar nombre del archivo en logs. Versionar análisis por hash/referencia y parámetros.
- Web Audio `decodeAudioData` requiere archivo completo y puede remuestrear a frecuencia del contexto; no tratarla como frecuencia original. Usar Symphonia nativo para diagnóstico y peaks de referencia, no asumir API WASM lista. Decodificar incrementalmente por paquetes, controlar padding/delay MP3 y errores recuperables; comparar timeline con playback real.
- Clasificar: `mono`, `dual_channel_candidate`, `dual_mono_or_mixed`, `ambiguous`, `unsupported`. Dos canales no equivalen a dos voces. Calcular energía RMS por ventanas, correlación/ similitud en zonas con actividad (ignorar silencios), diferencia L-R, solapamiento VAD, dominancia y leakage. Correlación alta sugiere mezcla duplicada pero no es prueba. Umbrales iniciales experimentales: correlación >0.98 en ventanas activas como señal de dual-mono, nunca regla exclusiva; calibrarlos con fixtures y datos autorizados. Detectar canal vacío, desbalance fuerte, clipping, música/IVR y transferencias. No confundir canal invertido de fase con independencia.
- En Talkdesk la documentación describe canal A contacto y B agente. Validar correspondencia A/B→L/R y export real de AquaService en varias muestras, especialmente transcodificaciones. Solo una vez confirmado el perfil de origen, usarlo como prior, no como identidad universal. El usuario siempre puede intercambiar y confirmar.

### 2. Estéreo realmente independiente

Un único `<audio>` como fuente, `MediaElementAudioSourceNode` → `ChannelSplitterNode(2)` → dos `GainNode` → `ChannelMergerNode`/mezcla controlada → destino. Normal: ambos audibles; solo gestor/cliente: enrutar canal seleccionado a ambos oídos (sin aumento inesperado de volumen). Aplicar ganancia con rampas cortas para evitar clicks, prevenir clipping, preservar preferencias. Crear una fuente por elemento y contexto; reanudar contexto en interacción humana; gestionar desconexión/cierre. Un solo player sincronizado, no dos elementos independientes. Probar soporte `preservesPitch` al cambiar velocidad. Si falla Web Audio, reproducir mezcla y deshabilitar solo con explicación.

Peaks independientes por canal, colores por rol confirmado, etiquetas explícitas. VAD por canal; en este modo es legítimo silenciar al otro canal, salvo fuga residual que debe advertirse. Si se detectan varias personas en un canal, mostrar que el canal representa lado de conversación, no una identidad individual.

### 3. Mono o mezcla: diarización obligatoria en MVP completo

- Ejecutar localmente/infraestructura corporativa autorizada `pyannote/speaker-diarization-community-1` mediante worker Python aislado. Modelo y código revisados, versiones/checksum fijados. Descargar pesos una vez con permisos; inferencia sin red, sin credenciales en navegador. No fijar `num_speakers=2` globalmente: sugerir dos solo si perfil validado; permitir más/menos. Conservar intervalos solapados (diarización regular) y usar representación exclusiva solo para alineación cuando proceda.
- Transcribir primeros 30 s de habla útil, ampliable a 60–90 s según detección, con `whisper.cpp` y modelo multilingüe `base` o `small` como candidatos a medir; español por defecto configurable. ASR por segmento o alineación de timestamps con turnos. No forzar que todas las llamadas comiencen en 0. No transcribir más de lo necesario para asignar el rol en esta fase. Si audio estéreo con mapa fiable, ASR no es requisito para cada llamada.
- Normalizar Unicode, minúsculas, puntuación, espacios y variantes de marca (aqua service/aquaservice); buscar saludo con tolerancia calibrada y palabra de marca + fórmula de apertura. Ejemplos: «AquaService, buenos días», «buenas tardes, le atiende…», «gracias por llamar a AquaService». Una mención aislada de la marca no identifica al gestor. Distinguir saludo de IVR y de cliente repitiendo el nombre. No utilizar género, acento, tono emocional o volumen como identificador de rol.
- Atribuir saludo al cluster cuyo turno cubre mayor proporción del intervalo; descartar si hay overlap, fragmento demasiado breve o evidencia incompatible. Contrastar con contexto de apertura, pregunta de servicio y continuidad. Proponer gestor y cliente solo si dos hablantes humanos coherentes; terceros quedan `other`/`unknown`. Si hay transferencias, permitir múltiples clusters con rol gestor en distintos intervalos. No forzar al segundo hablante a ser cliente cuando hay IVR u otro gestor.
- Confianza UX `high/medium/low` basada en evidencia y reglas versionadas; no mostrar porcentaje probabilístico sin calibración. Guardar evidencia temporal y razón, no transcripción innecesaria. Umbrales de similitud y solapamiento se calibran, no se venden como precisión. Sin saludo o conflicto → revisión manual. El modelo no sabe quién es gestor por sí solo.
- Si el worker no está disponible, estado `analysis_unavailable`, reproducción y etiquetas manuales por intervalos; no generar métricas automáticas atribuidas. La demo puede usar resultados de análisis precomputados de fixtures, marcados como tales, pero no sustituye la puerta de MVP real.

### 4. UX en mono

Una onda original y dos carriles de turnos coloreados; opcional peaks enmascarados según intervalos, rotulados «actividad atribuida, audio mezclado». No mostrar dos pistas falsamente aisladas. Pulsar carril salta a turno; reproducir turnos puede saltar entre intervalos, sin borrar voz del otro en solapamiento. Deshabilitar solo físico. Permitir asignar roles por cluster y corregir intervalos individuales; deshacer edición antes de publicar; registrar autor y versión. La separación de fuentes (SepFormer u otros) queda fuera: artefactos, costes y riesgo de evidencia alterada. Nunca usar audio generado/reconstruido como evidencia original.

## Contrato de dominio propuesto

```ts
type Role = 'agent' | 'customer' | 'other' | 'unknown';
type AudioMode = 'mono' | 'dual_channel_candidate' | 'dual_mono_or_mixed' | 'ambiguous';
type TimeRange = { startMs: number; endMs: number };
type Speaker = { id: string; physicalChannel?: 0|1; proposedRole: Role; confirmedRole?: Role; confidence: 'high'|'medium'|'low'; evidence: { kind: 'source_profile'|'greeting'|'manual'|'context'; range?: TimeRange; reason: string }[] };
type Turn = TimeRange & { speakerId: string; source: 'vad'|'diarization'|'manual'; roleOverride?: Role };
type Analysis = { schemaVersion: 1; id: string; recordingId: string; recordingFingerprint: string; durationMs: number; originalSampleRateHz: number; channelCount: number; mode: AudioMode; status: 'pending'|'processing'|'needs_review'|'confirmed'|'failed'; speakers: Speaker[]; turns: Turn[]; modelVersions: Record<string,string>; configVersion: string };
```

Rust serde + JSON schema / contrato OpenAPI; números enteros no negativos, rango dentro de duración, `start<end` salvo marcadores puntuales explícitos. Diferenciar revisión de roles de revisión de auditoría. Cambios del análisis no alteran informes ya publicados; versionarlos. Evitar textos sensibles en razones y evidencias.

## Métricas (no juicios)

Silero VAD (8/16 kHz, ONNX) candidato preferente, remuestreo con filtro antialias, parámetros de min speech/silence y padding versionados. RMS inicial puede dar «actividad acústica», no «habla». Música, espera y IVR pueden ser señal no vocal o voz no atribuida; no llamar silencio a cualquier zona no atribuida. En una partición por tiempo: `agent_only`, `customer_only`, `overlap`, `other_or_unknown`, `no_detected_speech` deben ser disjuntas y sumar duración; priorizar other/unknown cuando interactúa con roles conocidos y documentar esta convención. Para llamadas con solo dos roles, reportar A = unión de habla gestor, C = unión cliente, O = intersección, silencio = duración − |A∪C|. A+C+silencio puede superar duración por overlap. Mostrar denominador en ratios y porcentajes; si no hay voz válida, N/D. Mostrar solapamiento, no «interrupción culpable». Pausa sin voz ≠ silencio acústico; distinguir ambos. Duración de silencio largo y primer turno solo si detección válida. Velocidad de habla (fase ASR completa) = palabras / minutos de habla del rol; no inventar palabras.

## Playback y rendimiento

WaveSurfer v7 con peaks predecodificados y regiones; un adaptador `AudioEngine` controla reproducción, seek, tasa, canales, loop, lifecycle. No asumir precisión de seek VBR: medir diferencias entre ondas y eventos audibles; usar timestamps nativos y verificar delay/padding. Si no alcanza tolerancia, documentar, generar PCM temporal solo autorizado y alinear con original o bloquear precisión de evidencia. Zoom por niveles de peaks min/max, no enviar PCM íntegro por JSON. Panning/scroll virtualizado; no reconstruir waveform por cada frame React. RAF para indicador visual, limpiar on unmount, revocar Object URL, abortar peticiones, liberar workers/AudioContext. Loop [start,end), al llegar al límite pausar y posicionar según preferencia; usar reloj media y verificar overshoot. No usar `setTimeout` como único mecanismo. Velocidades 0.75/1/1.25/1.5/1.75/2x; salto ±5/10 s. Omitir silencio opcional y desactivado; jamás cambia referencia temporal. Limitaciones de background tabs visibles.

Presupuesto provisional: 60 min/100 MiB como límite de entrada local configurable, no aceptar archivo arbitrario. PCM float32 48 kHz estéreo de 60 min ≈1.38 GB decimal antes de copias; usar streaming/peaks nativos para largas llamadas. Browser decode solo para archivos cortos bajo presupuesto medido (por ejemplo ≤10 min y memoria estimada ≤128 MiB). Para otros usar media element + peaks backend. Nunca fijar límites definitivos sin equipo de referencia. Progreso/cancelación de análisis; reproducción funciona independientemente del worker. Medir RSS, latencia, RTF y seek con documento 07.


---

<a id="doc-03_architecture"></a>

# 03 · Arquitectura y contratos técnicos

## Decisión

Monolito modular Rust + frontend React/TypeScript. Un proceso separado de inferencia local solo si la diarización lo requiere. Evitar microservicios, Kubernetes, WASM obligatorio y dependencia de GPU. Rust reduce errores de memoria/concurrencia pero no elimina errores de negocio, dependencias, autenticación ni diferencias de navegador.

```mermaid
flowchart LR
  U[Chrome / Edge] -->|HTTP mismo origen| A[Axum API + frontend estático]
  U --> W[WaveSurfer / Web Audio]
  A --> D[Dominio Rust]
  D --> E[Symphonia / peaks / métricas]
  D --> P[Export Typst]
  D --> R[(SQLite local / PostgreSQL piloto)]
  E --> M[Worker local diarización / ASR]
  A -. fase corporativa .-> G[Graph / SharePoint]
  A -. fase corporativa .-> I[Entra ID]
```

### Demo/MVP local

Una web servida desde `127.0.0.1`, no una app instalable para usuarios finales. Vite dev con proxy mismo origen hacia Axum; build estático servido por Axum en demo. SQLite con SQLx y migraciones para auditorías locales; fixtures ficticias y actor simulado claramente rotulado. Importar archivo via selector local; reproductor usa Object URL cuando sea posible; solo enviar copia temporal al backend loopback para análisis/hash si necesario y autorizado. No persistir MP3 como comportamiento por defecto. Limitar tamaño, tiempo y espacio, limpiar archivos temporales al finalizar/cancelar/fallo y startup; sin datos reales en demo. Si se elige guardar metadatos de sesión, advertir dónde se guardan y ofrecer borrado. Modo local no es entorno corporativo seguro por sí solo.

### Piloto corporativo

Frontend estático y API en infraestructura aprobada, TLS, Entra ID, RBAC y controles por objeto. PostgreSQL para persistencia, Graph read-only para grabaciones. Procesamiento temporal en memoria o spool cifrado con TTL; nunca guardar MP3 permanentemente en DB, blobs o backups propios. PDF/JSON en almacenamiento corporativo aprobado; gestionar retención y permisos. Workers aislados, cola persistente con concurrencia acotada y backpressure; inicialmente tabla jobs y leases con recuperación, no Redis obligatorio. Cache de peaks/metadata versionada con retención propia; son datos potencialmente personales. No replicar audio para mejorar latencia sin decisión formal.

## Estructura propuesta

```text
callreview/
├── AGENTS.md
├── README.md
├── docs/                 # esta biblia, ADR, STATUS, runbooks
├── Cargo.toml            # workspace
├── Cargo.lock
├── crates/
│   ├── domain/           # tipos, reglas, estados, scoring, intervalos
│   ├── audio-core/       # decoding, peaks, VAD adapter, métricas
│   ├── application/      # casos de uso + ports
│   ├── infrastructure/   # SQLx, Graph, workers, Typst
│   └── api/              # Axum, rutas, middleware, errores
├── apps/web/
│   ├── src/app/
│   ├── src/features/{recordings,player,annotations,audit,review}/
│   ├── src/components/ui/
│   ├── src/lib/{api,audio,contracts}/
│   ├── src/styles/
│   └── tests/
├── workers/speaker-analysis/  # entorno Python fijado, protocolo JSON
├── contracts/            # OpenAPI + schemas, fixtures contractuales
├── templates/            # Typst + assets de marca autorizados
├── migrations/           # dialecto por entorno; probar ambos
├── fixtures/synthetic/   # scripts de generación, hashes, ground truth
├── scripts/              # dev/demo/test/benchmark, no credenciales
└── .github/workflows/    # CI sin datos reales
```

Si repositorio ya existe, adaptar sin reorganización masiva. Gestor de paquetes único, lockfile JS y Rust versionados, Python lock si existe. Node LTS y Rust toolchain estable fijados al iniciar. Verificar versiones y APIs antes de generar comandos de instalación. Vite, React, TypeScript strict, Tailwind opcional, Radix/shadcn como componentes accesibles reutilizables, TanStack Query solo si la complejidad lo requiere. Zod o JSON Schema para validar límites; no duplicar reglas críticas solo en frontend.

## Ports y adaptadores

`RecordingSource` (local/Graph), `AudioDecoder` (Symphonia), `PeakGenerator`, `SpeechActivityDetector` (RMS demo/Silero), `SpeakerDiarizer` (Pyannote), `GreetingRecognizer` (Whisper), `AuditRepository`, `ExportRenderer` (Typst), `Clock`, `AuthorizationPolicy`. Dominio no importa Axum, React ni modelos. Mock adapters explícitos solo en tests/demo; no devolver resultados ficticios como reales. Tipos TS generados de OpenAPI o esquema versionado, tests de compatibilidad. Separar estado persistido del player (efímero) y del formulario (draft). No meter PCM ni eventos a 60Hz en store global.

## API inicial (propuesta /api/v1)

| Método y ruta | Responsabilidad |
|---|---|
| POST /recordings | Crear referencia y metadata local autorizada; multipart temporal si hace falta análisis |
| GET /recordings/{id} | Metadatos, permisos y estado |
| GET /recordings/{id}/audio | Fase corporativa: stream autorizado, Range, sin cache persistente |
| POST /recordings/{id}/analyses | Crear job idempotente por fingerprint+config |
| GET /analyses/{id} | Progreso/resultado/errores, no incluir PCM |
| POST /analyses/{id}/cancel | Cancelar si pendiente/ejecutándose |
| PUT /analyses/{id}/roles | Confirmar mapa/ediciones con revisión esperada |
| GET /recordings/{id}/peaks?level=... | Peaks por canal y resolución acotada |
| POST /audits | Crear borrador con plantilla/versiones |
| GET /audits/{id} | Borrador autorizado o snapshot publicado según rol |
| PATCH /audits/{id} | Guardar draft con `If-Match`/expected revision |
| POST /audits/{id}/annotations | Crear intervalo, comentario, criterio |
| PATCH/DELETE /audits/{id}/annotations/{annotationId} | Modificar/eliminar solo borrador |
| POST /audits/{id}/publish | Validar y congelar snapshot, idempotency key |
| POST /audits/{id}/revisions | Abrir nueva revisión sin alterar versión previa |
| POST /audits/{id}/versions/{v}/acknowledge | Confirmar recepción propia |
| GET /audits/{id}/versions/{v}/report.pdf | PDF publicado y autorizado |
| GET /audits/{id}/versions/{v}/report.json | JSON publicado y autorizado |
| GET /jobs/{id} | Progreso y resultado de exportación si async |

Paginar listados, limitar inputs, usar IDs opacos, validar ownership siempre. Respuestas de error con `code`, `message` segura, `requestId`, `retryable`; 400 validación, 401 sesión, 403 autorización, 404 recurso según política de no enumeración, 409 conflicto de revisión, 413 tamaño, 415 formato, 429 saturación, 503 proveedor. No stacktrace ni texto de audio. Reintentos acotados solo en operaciones seguras/idempotentes. SSE opcional; polling simple inicialmente. Publicación transaccional: snapshot y evento, export estado pendiente/listo/error; reintentar export sin cambiar snapshot. No anunciar PDF listo hasta generado.

## Modelo de datos

`recordings(id, source_kind, source_locator, source_version, fingerprint, duration_ms, ...)`; `analyses(id, recording_id, config_version, result_json, status, ...)`; `role_assignments(analysis_id, revision, actor, ...)`; `templates(id, version, schema_json)`; `audits(id, recording_id, assigned_agent_id, supervisor_id, status, draft_revision)`; `annotations(id, audit_id, start_ms, end_ms, type, criterion_id, role, comment, ...)`; `audit_versions(audit_id, version, snapshot_json, snapshot_hash, created_by, created_at)`; `exports(audit_id, version, format, checksum, storage_ref, status)`; `acknowledgements`; `audit_events`; `jobs`. Claves foráneas, checks de intervalos en servicio y DB cuando factible, índices por agente/supervisor/fecha y estado. UUID, timestamps UTC ISO-8601, zona Europe/Madrid solo en presentación. Borrado/retención política aprobada. No asumir que migrar SQLite→Postgres es transparente: tests de paridad, migraciones separadas y export/import explícito. Para demo no real multiusuario.

## Jobs y modelos

Rust `tokio` para I/O; CPU pesada en `spawn_blocking` acotado o proceso externo, no bloquear reactor. Worker ejecutable sin red con protocolo JSON stdin/stdout o IPC local, input temporal restringido, timeout y kill de proceso/hijos, cancelación, output schema validado. No interpolar nombres de archivos en comandos shell. Mantener logs sin contenidos, distinguir exit code, retries y OOM. Idempotencia por versión/fingerprint y locking; no duplicar análisis al abrir misma llamada concurrentemente. Modelos y artefactos fijados en manifiesto SHA-256; no descargarlos automáticamente al abrir una llamada.

## Despliegue

Demo: script de arranque local y healthcheck, instrucciones en README; sin Docker obligatorio ni necesidad de internet tras instalar dependencias/modelos. Piloto: contenedor no-root o VM corporativa, secretos en vault, TLS, DB backups cifrados, migraciones controladas y rollback, `/healthz` y `/readyz` sin datos. Separar dev/staging/prod. Métricas técnicas de colas, duración, fallos y memoria agregadas; sin datos de conversaciones. Usar OpenTelemetry/tracing local según aprobación. No publicar URL abierta ni túneles a sistemas de la empresa.


---

<a id="doc-04_ux_design"></a>

# 04 · UX/UI y sistema visual

## Principios

Herramienta profesional de trabajo diario, no dashboard decorativo. Densidad informativa controlada; una pantalla permite escuchar, marcar y evaluar. El tiempo es la unidad visual común. Español claro: «Gestor», «Cliente», «Por identificar», «Auditoría», «Observaciones». Diseño desktop-first para Windows Chrome/Edge (objetivo 1440×900, mínimo operativo 1024×768). No depender de hover, color o ratón. Tema claro primero; oscuro posterior si no afecta plazo. Marca CallReview provisional, no usar logo corporativo sin autorización.

## Pantalla principal (wireframe)

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ CallReview   Auditorías / AUD-0042      Borrador · Guardado     Publicar │
├──────────────────────────────────────────────────────────────────────────┤
│ Llamada CALL-0042 · 05:24    [Roles verificados]   [Cambiar roles]       │
│ Habla gestor 52% | Cliente 36% | Solap. 2% | Sin voz 10% (demo)           │
│   00:00         01:00          02:00         03:00          05:24        │
│ Gestor [solo]  ▂▅▆▃▁▁▂▅▆▃▁▁▂▅▆▃▁▁▂▅▆▃▁▁▂▅▆▃  │                    │
│ Cliente[solo]  ▁▁▂▅▆▃▁▁▂▅▆▃▁▁▂▅▆▃▁▁▂▅▆▃▁▁▂▅  │                    │
│ Anotaciones    ◆        [! 01:29–01:34]       ◆           △             │
│ 01:29 / 05:24   -5s  [▶]  +5s   [1.5×]  [Loop] [− Zoom +] [+ Nota]    │
├───────────────────────────────────────────────┬──────────────────────────┤
│ Observaciones [Todas ▾] [Buscar]              │ Formulario de calidad    │
│ 00:04–00:10  ✓ Saludo correcto               │ Protocolo de apertura    │
│ 01:29–01:34  ! Comunicación                  │ [Cumple][No][N/A]        │
│ ┌ Selección: 01:29 – 01:34 ────────────────┐   │ Evidencia: ANN-001       │
│ │ Comentario y propuesta de mejora         │   │ ...                      │
│ │ [Escuchar tramo] [Editar]                │   │ Progreso: 3/5            │
│ └─────────────────────────────────────────┘   │ [Guardar borrador]       │
│                                               │ Resultado provisional    │
└───────────────────────────────────────────────┴──────────────────────────┘
```

La waveform ocupa el ancho disponible y permanece visible mientras se revisa el formulario. Cabecera y player sticky con altura controlada. Parte inferior ~60/40, separador ajustable y paneles con scroll propio; a 1024 px usar pestañas Observaciones/Evaluación si no caben. Evitar doble scroll horizontal. La vista del gestor reutiliza player y comentarios, formulario read-only, botón descargar PDF, confirmar recepción y solicitar revisión si se habilita. No mostrar controles de edición desactivados innecesarios.

## Pantallas y estados

1. Inicio local: «Abrir grabación», zona drag/drop con alternativa teclado, descripción formatos/límites, demo ficticia separada, historial de borradores si autorizado. En corporativo: lista paginada, filtros fecha/estado/agente según permisos.
2. Diagnóstico: duración, canales, estado de análisis, dos muestras audibles para confirmar. Si mono, carriles de turnos sobre onda mezclada y etiqueta permanente. Mostrar roles propuestos y razón, permitir intercambiar o asignar cada cluster, marcar IVR/otros y editar intervalos. Si falla, fallback manual visible; evitar modal bloqueante durante escucha.
3. Workspace: player, timeline, notas, formulario. Clic comentario selecciona y mueve cursor a inicio sin autoplay inesperado. Botón «Escuchar tramo» reproduce intervalo una vez, «Repetir» opcional. Selección por drag con asas, campos inicio/fin editables por teclado. Punto sin duración permitido. Mostrar timestamps `mm:ss` o `hh:mm:ss`, precisión ms en edición/tooltip. Zoom mantiene ancla del playhead o selección. Marcadores agrupados si colisionan; lista de notas siempre accesible.
4. Publicación: vista previa con roles/criterios/evidencias pendientes, resultado y confirmación; tras publicar, snapshot readonly y export. Fallo de PDF no pierde auditoría; mostrar «Reintentar exportación».
5. Revisión: informe y cronología, filtro aciertos/errores/mejoras, confirmación de recepción por versión. Si MP3 no disponible, conservar comentarios y PDF; no reproducir archivo diferente sin verificar identidad.

## Sistema visual (tokens propuestos)

| Token | Valor claro | Uso |
|---|---|---|
| `--surface` | #F6F8FB | Fondo |
| `--panel` | #FFFFFF | Tarjetas y paneles |
| `--text` | #172536 | Texto principal |
| `--muted` | #526277 | Texto secundario |
| `--border` | #D9E1E9 | Separadores |
| `--primary` | #155CA4 | Acción principal / gestor |
| `--customer` | #08786B | Cliente |
| `--danger` | #B42335 | Error |
| `--warning` | #986000 | Mejora/pendiente |
| `--success` | #08764D | Acierto |
| `--unknown` | #697586 | Otro/desconocido |

Colores no únicos: iconos, etiqueta y patrón/forma. Usar tipografía system-ui (Segoe UI en Windows), tamaños 13–14 px body, 16–18 títulos de panel, 22–26 cabecera; números tabulares en tiempos. Espaciado 4/8/12/16/24/32 px; radios 6–10 px; sombras suaves solo para overlays. Evitar gradientes, glassmorphism, tarjetas KPI enormes y animaciones que distraigan. Contraste WCAG 2.2 AA a verificar, foco visible, botones de 32–40 px con zona clic amplia. No cargar fuentes externas. Iconos Lucide (candidato). Respetar reduced motion, zoom navegador 200% y lectores de pantalla. ARIA labels, navegación Tab y roles semánticos; notificar guardado/error con live region sin anunciar cada tick.

## Atajos sugeridos

| Atajo | Acción |
|---|---|
| Espacio | Play/pause fuera de campos editables |
| ← / → | ±5 s cuando player enfocado |
| Shift+← / → | ±10 s |
| M | Nueva nota últimos 5 s (clamp a cero) |
| L | Loop de selección |
| Esc | Cancelar selección/cerrar overlay |

Evitar interferir con navegador, screen readers o inputs; mostrar ayuda y permitir desactivar. No iniciar audio antes de interacción. Guardado automático con debounce y estado «Guardando / Guardado / Error», reintentar sin duplicar; advertir antes de salir si hay cambios sin persistir. Ninguna nota depende del color o de la posición de waveform para ser accesible.

## Componentes reutilizables

`RecordingHeader`, `RoleResolutionPanel`, `AudioTransport`, `WaveformTimeline`, `SpeakerLane`, `AnnotationLane`, `TimeRangeEditor`, `AnnotationComposer`, `AnnotationList`, `CriteriaPanel`, `AuditScore`, `PublishDialog`, `ReportPreview`, `AgentReview`, `AnalysisStatus`, `ErrorBoundary`. Radix o componentes nativos accesibles; WaveSurfer Regions para intervalos, CSS Shadow DOM parts donde aplique. Mantener notas en estado de dominio, no como única verdad dentro del plugin. No recrear player al modificar notas o formulario.


---

<a id="doc-05_audit_and_export"></a>

# 05 · Auditoría, evidencias, trazabilidad y exportación

## Formato

Cada auditoría referencia una grabación (ID, proveedor, versión/ETag, fingerprint si permitido, duración), gestor asignado, supervisor, plantilla y versión, análisis y versión de roles. El formulario es configurable por criterios (id estable, sección, texto, peso, opciones, evidencia requerida, obligatorio, aplicabilidad). No usar criterios demo como política de AquaService. Ejemplo: apertura, verificación, comunicación, resolución y cierre, ficticios.

Anotación = evidencia temporal, independiente del MP3. Tipos `positive`, `error`, `improvement`, `neutral`. Asociar cero o un criterio en MVP (varios si lo pide negocio), autor, fechas y rol opcional. Intervalo o punto, comentario de texto plano, propuesta de mejora opcional. No insertar datos de clientes salvo necesidad autorizada. Identificadores estables; renderizar con escape, nunca HTML arbitrario. Varios comentarios pueden solaparse, no fusionar automáticamente. Guardar borrador y permitir deshacer. Publicación inmoviliza anotaciones; cambios posteriores requieren revisión.

```json
{
  "schemaVersion": 1,
  "annotationId": "ANN-003",
  "auditId": "AUD-2026-0042",
  "kind": "range",
  "startMs": 89000,
  "endMs": 94000,
  "role": "agent",
  "type": "error",
  "criterionId": "communication",
  "comment": "Revisar la expresión utilizada.",
  "recommendation": "Explicar las alternativas disponibles.",
  "createdBy": "demo-supervisor",
  "createdAt": "2026-12-12T10:00:00Z"
}
```

Validaciones: enteros, 0 ≤ start ≤ end ≤ duración; para `range` end > start, para `point` end = start; no IDs de criterio ajenos a la plantilla; límites propuestos comentario 2000 caracteres/recomendación 1000, configurables. Autor y fecha de servidor en corporativo, no confiar en cliente. Revisar roles corregidos antes de publicar, detectar anotación asociada a rol ya incompatible. No recalcular timestamps según playbackRate.

## Scoring

Opciones de demo `pass=1`, `partial=0.5` si plantilla admite, `fail=0`, `na` excluido del denominador. `unanswered` distinto de `na`, nunca se convierte en cero por silencio. Puntuación = 100 × Σ(peso × factor) / Σ(peso aplicable). Si no hay peso aplicable, resultado N/D y bloqueo o excepción autorizada. Redondear solo presentación (p.ej. 1 decimal), almacenar valores exactos (enteros escalados o decimal) y regla de cálculo versionada. Peso >0, factores [0,1]. N/A requiere motivo si plantilla lo exige. Criterios críticos con penalización especial fuera de demo hasta validación. Publicación requiere resolver obligatorios y evidencia requerida; no inferir incumplimiento de una nota o de una métrica automática. Sin integración salarial.

## Estados y eventos

```mermaid
stateDiagram-v2
  [*] --> Draft
  Draft --> Published: validar y congelar v1
  Published --> Acknowledged: gestor confirma recepción v1
  Published --> ReviewRequested: discrepancia
  Acknowledged --> ReviewRequested: discrepancia si se permite
  Published --> RevisionDraft: supervisor abre revisión
  ReviewRequested --> RevisionDraft: revisión autorizada
  Acknowledged --> RevisionDraft: revisión autorizada
  RevisionDraft --> Published: publicar nueva versión
```

Implementación: publicación/versiones y confirmaciones/solicitudes son entidades separadas; no perder recepción de v1 cuando v2 se publica. Un único borrador activo por auditoría (regla propuesta), concurrencia optimista mediante revisión/ETag. Transacción crea snapshot canónico, versión y evento; idempotencia evita doble publicación. PDF/JSON se derivan de snapshot, no del estado mutable. Un borrador descartado no borra el historial publicado. Rectificación con motivo, autor, relación `supersedes`. Eventos append-only bajo controles de escritura; no prometer inmutabilidad criptográfica absoluta. Registro `actor, action, entity, version, utc_time, correlation_id` y cambios mínimos, no duplicar comentarios sensibles en logs. Confirmar recepción ≠ aceptar evaluación. Definir circuito de discrepancias con Calidad/RRHH antes de habilitarlo.

## PDF profesional y conservación

A4 vertical, márgenes ~17 mm, español, texto seleccionable, tipografía embebida de licencia aprobada, paginación y cabecera/pie. No incrustar MP3 ni URL temporal preautenticada. Generar con Typst CLI fijado desde Rust, plantilla y datos separados (JSON, escape, no interpolar texto como código), entorno sin red, fonts/plantillas locales, timeout y límite de páginas/tamaño. No permitir rutas externas o código de plantilla enviado por usuario. Probar PDF/A-2b o estándar de archivo que TI requiera y verificar con veraPDF antes de afirmar conformidad. PDF normal para demo si PDF/A no está validado.

Contenido mínimo:
- Portada compacta: título, ID auditoría y versión, estado, fechas y zona horaria, gestor/supervisor, plantilla versión, ID grabación, duración, fuente/versión y huella si aprobada. Leyenda demo si corresponde.
- Puntuación y desglose de criterios: resultado, peso, motivo N/A y evidencias enlazadas por ID.
- Cronología gráfica vectorial con marcadores numerados y rangos, agrupación si se superponen; no usar forma de onda inventada (timeline simple si no se dispone de peaks).
- Tabla de observaciones por tiempo: ID, intervalo, rol, tipo, criterio, comentario y recomendación completos. Ejemplo 01:29–01:34, comunicación. Mantener lectura incluso en blanco y negro. Repetir cabecera de tabla y evitar cortar comentario sin indicación.
- Resumen de recomendaciones y aciertos; métricas con definición y análisis confirmado/provisional si se incluyen.
- Historial de revisión y referencia a versión anterior. Estado de recepción en documento separado o nueva exportación explícitamente identificada, sin alterar snapshot original.
- Pie confidencial, páginas X/Y, identificador estable, política de acceso. Link corporativo estable solo si autorizado; nunca incluir token o ruta local sensible.

PDF sirve offline para leer evidencias, no para escuchar sin MP3 autorizado. Offline no equivale a conservación eterna: política de retención, controles de acceso, revocación y eliminación. No afirmar firma digital si no existe; hash SHA-256 verifica igualdad respecto a referencia confiable, no autoría. Guardar checksum externo y versión de renderer/plantilla/fuentes. Exportación publicada se conserva byte a byte; no regenerar y reemplazar silenciosamente. Para demo opción de imprimir a PDF desde HTML si falla Typst, etiquetar limitación, validar saltos de página.

## JSON portable

`schemaVersion`, `auditId`, `version`, `publishedAt`, `recordingRef`, `recordingFingerprint`, `analysisRef`, `roleAssignments`, `templateSnapshot`, `criteriaResults`, `score`, `annotations`, `revisionReason`, `supersedes`, `exportMeta`. Snapshot completo legible por máquina, sin tokens, rutas locales, MP3 ni transcript íntegro. JSON schema documentado y tests de roundtrip. Canonicalización determinista (p.ej. RFC 8785 si se elige) antes de hash, no incluir el propio hash en el payload hasheado. Referenciar checksum PDF aparte para evitar circularidad. Versionado de schema y migración explícita. Si se permite importar auditoría local, validar archivo y fingerprint del MP3, no otorgar privilegios a partir del JSON; manejar archivos maliciosos. Exportar PDF y JSON con `AUD-0042_v1.pdf/json`, evitar nombres de clientes.


---

<a id="doc-06_security_and_integration"></a>

# 06 · Seguridad, privacidad e integración Microsoft

## Límites de autorización

Alan dispone de grabaciones de sus llamadas auditadas según indica; no implica autorización para analizarlas en infraestructura propia ni compartirlas con agentes de código/IA. Demo con actores ficticios consentidos o audio sintético no clonación. Antes de probar material real: autorización documentada de AquaService, entorno, finalidad, responsables, conservación y acceso aprobados. No usar la cuenta corporativa para registrar una app sin TI. No asumir política interna, licencia ni disponibilidad de Microsoft 365. No conectar Drive o Talkdesk reales en demo.

## Modelo de amenazas y controles

| Riesgo | Control |
|---|---|
| Acceso a grabaciones de otros gestores | Entra ID, RBAC + autorización por objeto en cada API, no confiar en IDs/UI |
| Token o URL Graph filtrada | BFF/server, cookie HttpOnly/Secure/SameSite, redacción de logs, URL temporal nunca en PDF ni almacenamiento |
| XSS desde nota/archivo/transcripción | Render texto, CSP restrictiva, validación de datos, no HTML sin sanitización |
| CSRF y sesión | SameSite + CSRF en mutaciones, validación Origin, rotación y expiración |
| Ataque a servicio local | Bind loopback, Host/Origin allowlist, token de sesión, no CORS abierto, no escuchar 0.0.0.0 |
| MP3 malformado, OOM, proceso colgado | Límites bytes/duración/RSS/tiempo, sandbox no-root, decoder actualizado, cancelación |
| Exfiltración por dependencias/modelos | Sin telemetría ni CDN, egress deny-by-default para workers, SBOM, versiones y hashes |
| Fuga por logs, cache y backups | Minimización, cifrado, no audio en logs/backups, no service-worker cache de audios, Cache-Control no-store para sensibles |
| SSRF por URLs | No aceptar URL arbitraria; Graph IDs autorizados, redirects validados con allowlist aprobada, egress control |
| Manipulación de auditoría | Snapshots versionados, control de concurrencia, logs de auditoría, backups y separación de roles |
| Retención excesiva | TTL temporal, purge jobs, políticas de backups, control de descargas/exportaciones |

No se puede garantizar «no descarga» a nivel físico: escuchar exige transferir bytes al navegador o dispositivo, pueden existir buffers, memoria, caché y copias temporales. Promesa correcta: no duplicación permanente de MP3 por diseño; descargas y temporales minimizados. No garantizar impedir grabación de pantalla ni copia de audio por usuario autorizado. Controlar equipo corporativo, acceso y políticas DLP según TI. Borrar temporales incluso tras crash mediante startup sweeper; borrado seguro físico no garantizado en SSD. Mantener las rutas de archivos dentro de directorio controlado y evitar traversal/symlinks.

## Roles y derechos (piloto)

| Acción | Supervisor | Gestor | Admin Calidad | TI |
|---|---|---|---|---|
| Abrir audio | Solo asignados | Solo propios autorizados y publicados | Según asignación | No por defecto |
| Crear/editar draft | Sí, asignados | No | Según función | No |
| Publicar/corregir | Sí, asignados | No | Según política | No |
| Ver PDF/JSON | Asignados | Propios autorizados | Según política | No por defecto |
| Confirmar recepción | No en nombre del gestor | Propio | No | No |
| Configurar plantilla | No por defecto | No | Sí | No |
| Operar infraestructura | No | No | No | Sí |

Aplicar principio mínimo privilegio y separación de funciones. Validar `tenant_id`, identidad estable del usuario, grupos/asignaciones server-side, cambios de rol y revocación. Acceso a audio Graph no significa permiso de la app para cualquier auditoría ni viceversa. Probar IDOR y permisos en cada endpoint/stream/descarga. No asumir que un nombre de archivo identifica al agente.

## Microsoft 365 / Graph (fase piloto)

Preferir biblioteca SharePoint departamental con gobierno corporativo sobre OneDrive personal. Validar flujo de migración, si ya existe un identificador Talkdesk y cómo se relaciona con gestor/fecha. `RecordingSource` debe aceptar driveId/itemId/version estables, no rutas ni links compartidos como IDs únicos. Usar Microsoft Entra ID OIDC Authorization Code + PKCE, librerías mantenidas y revisión TI; no escribir criptografía/auth manual. BFF guarda tokens server-side cifrados o en sesión apropiada, no localStorage; validación issuer, audience, tenant, expiración, state/nonce. Evaluar acceso delegado (respeta permisos del usuario, con límites adicionales de app) versus acceso aplicación con permisos Selected y concesión explícita a recurso; no pedir Files.Read.All/Sites.Read.All por comodidad. La elección depende de políticas y recursos reales, no de esta biblia. Si app-only, control por objeto propio imprescindible. Usar Graph v1.0, paginación y backoff para 429/Retry-After; no consultar cada fila innecesariamente.

```mermaid
sequenceDiagram
  participant U as Usuario
  participant A as API corporativa
  participant E as Entra ID
  participant G as Graph/SharePoint
  U->>A: Iniciar sesión
  A->>E: OIDC autorizado
  E-->>A: Identidad y tokens
  U->>A: Abrir recordingId
  A->>A: Validar asignación y rol
  A->>G: Obtener driveItem / contenido
  G-->>A: URL temporal preautenticada o contenido
  A->>G: Solicitar Range en destino autorizado
  G-->>A: Bytes de audio
  A-->>U: Stream autorizado 206 / 200
  U->>A: Publicar auditoría
  A->>A: Snapshot + export, sin copiar MP3 permanente
```

Graph `/content` puede devolver 302 hacia `@microsoft.graph.downloadUrl`. Para rangos solicitar `Range` a URL de destino, no a `/content`. Preferencia corporativa: proxy/BFF que valide permisos en cada request, reenvíe Range correctamente, `206`, `Content-Range`, `Accept-Ranges`, `Content-Length` cuando válido, maneje `416`, proveedor que devuelve 200 y expiración con renovación autorizada. No enviar token Graph al host de descarga si no procede. No almacenar URLs temporales ni incluirlas en logs, HTML o PDF. Usar timeouts, streaming acotado y cancelar al desconectar. Si se opta por URL temporal directa al navegador, requiere ADR, CORS y análisis del riesgo bearer; no default. Procesamiento de peaks/diarización solo con permiso de servicio y retención definida. ETag/version cambia: invalidar cache, no asociar anotaciones previas automáticamente a audio alterado; pedir nueva revisión y conservar trazabilidad.

## Marco normativo y gobernanza

RGPD (finalidad, minimización, base jurídica, transparencia, seguridad, encargados y derechos), LOPDGDD y normativa laboral española. Responsable del tratamiento debe determinar base jurídica, información a clientes/trabajadores, necesidad de EIPD/DPIA, plazos, registro de actividades y posibles consultas a representantes. No asumir consentimiento como solución automática en empleo. Reglamento UE 2024/1689: prohibición de inferir emociones laborales con IA salvo excepciones limitadas, y potencial clasificación de alto riesgo de evaluación/seguimiento laboral. Diarización/ASR no implican por sí solas aprobación: evaluar finalidad real, alcance y riesgo; no decidir automáticamente incentivos. Prohibido crear voiceprints permanentes. El proyecto no emite dictamen jurídico ni certificación; DPO, TI, RRHH/Calidad y asesoría deben aprobar antes de datos reales. Revisar normativa vigente y calendario en el momento del piloto.

## Propiedad y operación

Antes de compartir código o desplegar, aclarar titularidad del proyecto, derechos de autor del empleado, condiciones de licencia, mantenimiento, soporte y responsabilidades. No usar secretos, marca ni recursos de empresa sin permiso. Documentar SBOM, avisos de licencia, modelos, proveedores, versiones, costes y plan de retirada/exportación de datos. Propuesta de piloto limitada, no entregar un sistema productivo sin responsables designados.


---

<a id="doc-07_tests_and_delivery"></a>

# 07 · Pruebas, entregas y criterios de aceptación

## Fixtures y benchmark

Generar datos sintéticos reproducibles con dos actores adultos ficticios o TTS local autorizado, sin clonar voces ni introducir datos reales. Guardar script, semilla, licencia, timestamps de ground truth y SHA-256. Crear fuentes separadas, mezclas mono, estéreo invertido, dual-mono, canal vacío, ruido, clipping, solapamiento, IVR simulado, saludo alternativo/ausente, cliente mencionando marca, transferencia a otro gestor, 8/16/44.1/48 kHz, MP3 CBR/VBR, archivo truncado, extensión falsa, silencio completo, llamadas largas. Test de temporalidad: tonos o señales de referencia y speech fixtures con inicio/fin conocidos. Datos reales únicamente bajo autorización en entorno corporativo, separados de repo/CI. No entrenar/evaluar sobre las mismas grabaciones al ajustar parámetros; separar conjunto de calibración y prueba por llamada, y por agente si es posible.

## Matriz mínima de aceptación

| ID | Prueba | Criterio |
|---|---|---|
| T01 | Estéreo independiente, canal invertido | Detectar dos candidatos, confirmar/intercambiar, playback solo correcto |
| T02 | Mono/dual-mono/mezcla | No presentar falso estéreo; diarización o fallback visible |
| T03 | Saludo habitual y variantes | Proponer rol con evidencia temporal; no usar 98% como precisión |
| T04 | Saludo ausente/IVR/transferencia/más de dos | No forzar roles; edición manual por cluster/intervalo |
| T05 | Seek 89 s, región hasta 94 s | Coincide audio con waveform; anotación persistida exactamente 89000/94000 |
| T06 | Pausa/seek/velocidad/loop/zoom | Un reloj; región y cursor no se desplazan respecto al audio |
| T07 | Canal solo, cambio rápido, reinicio | Sin reproducción doble ni pérdida de sincronía; fallback si no soportado |
| T08 | Crear/editar/borrar notas y teclado | Borrador persistido; accesible; sin XSS |
| T09 | Puntuación/N-A/pendiente | Fórmula y validación correctas, v1 inalterada tras v2 |
| T10 | Gestor revisa versión | Solo lectura, click nota busca intervalo; recepción independiente |
| T11 | PDF y JSON | Coinciden con snapshot, texto completo, cronología, Unicode, multi-página, offline |
| T12 | Archivo erróneo, memoria, cancelación | Mensaje claro, sin bloqueo permanente, temporales liberados |
| T13 | Chrome y Edge Windows | E2E real en canales `chrome` y `msedge`, registrar versiones y políticas |
| T14 | Sin red después de cargar dependencias | Demo local funciona; modelos no envían llamadas; verificar requests |
| T15 | Seguridad piloto | IDOR, CSRF, XSS, CORS, token expirado, Range, retención, permisos y recuperación |
| T16 | Archivo sustituido | Fingerprint/versión detecta cambio; bloquear asociación silenciosa |
| T17 | Conflicto de edición/publicación | 409 recuperable, idempotencia, una revisión publicada por acción |
| T18 | Audio no disponible | Informe accesible si autorizado, reproducción desactivada con razón |

## Metas cuantitativas propuestas (no resultados medidos)

- 100% de fixtures válidas del alcance se abren o explican error real; 100% de las llamadas permiten revisión de roles; 0 etiquetas silenciosamente forzadas en casos ambiguos. En demo, los fixtures estéreo/mono manual deben pasar. Para MVP, diarización mono automática más corrección es obligatoria.
- Medir DER (missed speech, false alarm, confusion) con solapamientos, convención de collar declarada, sin confundir DER con precisión de rol; JER opcional. Medir exactitud por tiempo de rol, tasa de inversión completa gestor/cliente, cobertura automática vs abstención, precisión de las propuestas de confianza alta y tiempo de corrección. Propuesta de gate piloto: precisión alta ≥98% en muestra validada, con intervalo de confianza y n; si no se alcanza, elevar abstención y mantener revisión obligatoria. No reclamar 98% con muestra pequeña. Etiquetar resultados por mono/estéreo, ruido, transferencia y duración. Objetivo de DER provisional ≤20% en mono telefónico de dos hablantes, sujeto a benchmark; si no, no promover automatización sin revisión. No excluir casos difíciles para mejorar cifras.
- Anotación almacena ms exactos; precisión audible objetivo ±200 ms en seeks de fixtures CBR/VBR y loop hasta ±200 ms en primer plano, medir p95 y máximo; si no, mostrar limitación y resolver antes de usar evidencias sensibles. Test no depende solo de valor de `currentTime`; usar señales audibles/observación automatizada si viable. Background tabs no garantizan la misma precisión; no usar como caso de auditoría activo.
- Objetivo UX local: reproducir 5 min ≤2 s tras selección en equipo de referencia, peaks ≤3 s, interacción <100 ms p95; para 60 min mostrar progreso y no bloquear interfaz. Medir en Windows real, CPU/RAM/red declaradas; ajustar límites en función del resultado. Presupuesto provisional memoria del decoder/browser, no cargar 60 min PCM en frontend. Ejecutar 20 ciclos abrir/cerrar y revisar crecimiento de memoria y Object URLs. RTF = segundos de procesamiento / duración; registrar por modelo, CPU y tamaño, objetivo <1 en equipo servidor candidato para pipeline mono si viable; no bloquear escucha mientras analiza.
- 0 requests externos en demo offline (salvo instalación deliberada); 0 audio/PII en logs/CI; 0 accesos cruzados en pruebas negativas; 100% de PDF con texto extraíble y anotaciones completas. Verificar PDF/A con validador si se ofrece.

## Automatización y herramientas

Rust: `cargo fmt --all -- --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace`, cargo-audit y cargo-deny configurados. Unit/property tests de intervalos, union/intersection, score, invariantes de versiones y autorización. Fuzzing de parsing con límites cuando proceda. JS: scripts `lint`, `typecheck`, `test`, `build`, `test:e2e`; Vitest y Testing Library candidatos, Playwright para E2E y screenshots de regresión. CI ejecuta versiones fijadas, Windows + Linux según recursos; Chrome/Edge instalados explícitamente, no solo Chromium bundled. Política empresarial puede impedir automatización: prueba manual documentada en equipo aprobado. Python worker: pytest, fixtures, versión/checksum modelos, prueba sin red, cancelación y salida JSON. No afirmar que se ejecutaron estos comandos antes de implementar. Generar SBOM y revisión de CVEs por release; no usar `npm audit fix --force` sin revisar cambios.

## Orden de trabajo para agentes

1. A0 bootstrap: workspace, contratos, fixture generator, script dev, CI base. Documentar dependencias y ADR.
2. A1 audio: diagnóstico MP3, peaks, playback, canal solo y rol manual, pruebas CBR/VBR. Gate T01/T02/T05/T06/T07/T12.
3. A2 mono (paralelo tras contratos): spike de pyannote + ASR saludo, alinear turnos, medir RTF/DER, integración con panel de roles. Si no llega a demo, mostrar manual/precomputado ficticio con etiqueta; no declarar MVP completo.
4. A3 auditoría: anotaciones, regiones, criterios, guardado, revisión y versiones. Gate T08–T10/T17.
5. A4 export: Typst template y PDF/JSON, checksum y pruebas de contenido/overflow. Gate T11/T18.
6. A5 polish: UI, accesibilidad, Chrome/Edge, flujo end-to-end, docs y seguridad local. Gate T13/T14/T16.
7. A6 piloto: solo con autorización, Graph y RBAC, migraciones y T15, DPIA/revisión, medición comparativa.

No introducir cambios de contrato sin coordinar agentes. Cada tarea contiene alcance, archivos, acceptance IDs, tests y reporte. Evitar agentes paralelos modificando mismos módulos sin integración. Mantener branch por tarea y merges pequeños. En caso de bloqueo, registrar fallback honesto y seguir con partes independientes.

## Guion demo 10 minutos (14–15 diciembre 2026)

1 min: problema y flujo actual según observación; no desprestigiar software existente. 1 min: propuesta de interfaz y valor. 4 min: abrir llamada ficticia, distinguir roles, mostrar modo estéreo/mono (solo lo que funcione), velocidad y selección 01:29–01:34, comentario, evaluación y publicación. 2 min: vista gestor y PDF/JSON offline. 1 min: integración futura con SharePoint/OneDrive y privacidad. 1 min: solicitar piloto limitado con Calidad/TI, medir tiempo y tasa de errores. Si IA mono no está operativa, declarar qué es manual y qué es roadmap. Tener fixture local, PDF exportado de respaldo y captura local sin datos reales. No vender licencias ni prometer ahorro sin medición.

## Entregables de release

README con prerequisites y comandos comprobados, `.env.example` sin secretos, lockfiles, scripts reproducibles, fixtures y ground truth, resultados QA con hardware/navegador/versiones, demo, export PDF/JSON de ejemplo, ADR, SBOM, limitaciones, instrucciones de borrado y plan de rollback. Piloto añade runbook de operaciones, responsable soporte, control de accesos y retención, aprobación formal y criterios de salida.


---

<a id="doc-08_dependencies_and_sources"></a>

# 08 · Dependencias, reutilización y referencias

**Fecha de revisión documental:** 12/12/2026. No se han instalado ni ejecutado librerías para esta especificación. No se fijan versiones concretas de paquetes antes de inspeccionar repo y ejecutar un spike; usar releases estables, lockfiles, hashes y matriz de compatibilidad. Verificar licencia del commit/tag y de los pesos de modelo por separado. Código abierto no significa sin obligaciones, soporte garantizado ni coste cero.

## Selección técnica

| Componente | Repositorio/documentación | Decisión y licencia orientativa |
|---|---|---|
| Axum | https://github.com/tokio-rs/axum | Elegido para HTTP Rust; MIT |
| Tokio | https://github.com/tokio-rs/tokio | Runtime async; verificar release/licencia |
| SQLx | https://github.com/launchbadge/sqlx | Candidato SQLite/Postgres; comprobar features/migraciones |
| Serde | https://github.com/serde-rs/serde | Contratos Rust/JSON; verificar release |
| Symphonia | https://github.com/pdeljanov/Symphonia | Elegido decoder nativo MP3/peaks; MPL-2.0 según historial, confirmar tag y obligaciones de archivos modificados/distribución |
| WaveSurfer.js v7 | https://github.com/katspaugh/wavesurfer.js | Elegido visualización/Regions; BSD-3-Clause |
| Peaks.js | https://github.com/bbc/peaks.js | Reserva si escalado/zoom de WaveSurfer no cumple, no instalar ambos |
| Web Audio API | https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API | Playback routing con APIs nativas; probar Chromium real |
| Silero VAD | https://github.com/snakers4/silero-vad | Candidato VAD local; MIT declarado; 8/16 kHz, ONNX |
| ONNX Runtime / ort | https://github.com/microsoft/onnxruntime ; https://github.com/pykeio/ort | Spike de inferencia Rust; dependencias nativas/modelo y compatibilidad a verificar |
| Pyannote audio | https://github.com/pyannote/pyannote-audio | Candidato preferido para mono; aislar Python y revisar licencia/telemetría de tag |
| Community-1 | https://huggingface.co/pyannote/speaker-diarization-community-1 | Modelo CC-BY-4.0 indicado en model card; requisitos de acceso, atribución, pesos y uso offline |
| Whisper.cpp | https://github.com/ggml-org/whisper.cpp | Candidato ASR de saludo local; revisar MIT de repo y licencias/pesos, CPU benchmark |
| FFmpeg | https://ffmpeg.org/legal.html | Solo fixtures/transcodificación excepcional; LGPL/GPL según build, no dependencia obligatoria del runtime |
| Typst | https://github.com/typst/typst | Elegido CLI de PDF, Rust; comprobar Apache-2.0 del tag y fuentes, PDF/A según versión |
| veraPDF | https://verapdf.org/ | Candidato validador PDF/A |
| React/Vite/TypeScript | https://react.dev/ ; https://vite.dev/ ; https://www.typescriptlang.org/ | Elegidos UI/build/types; verificar Node LTS y releases compatibles |
| Tailwind / Radix / Lucide | https://tailwindcss.com/ ; https://www.radix-ui.com/primitives ; https://lucide.dev/ | Candidatos UI; no añadir si HTML/CSS nativo basta |
| Playwright | https://playwright.dev/docs/browsers | Elegido E2E Chrome/Edge; usar canales reales |
| Vitest / Testing Library | https://vitest.dev/ ; https://testing-library.com/ | Candidatos unit/UI |
| cargo-audit / cargo-deny | https://github.com/RustSec/rustsec ; https://github.com/EmbarkStudios/cargo-deny | Auditoría advisories y licencias |

No incorporar Leptos/WASM por preferencia lingüística, solo si benchmark/ADR justifica. No asumir Symphonia expone una API WASM lista para producción. No reimplementar diarización en Rust ni portar Pyannote como tarea de demo; un worker local cumple objetivo de producto propio. No usar servicios SaaS de transcripción ni modelos generativos en MVP. Los repos candidatos no son dependencias aprobadas: revisar actividad, issues críticos, versiones, SBOM, dependencias transitivas y licencias antes de incorporar.

## Fuentes verificadas para decisiones principales

- Talkdesk, [Dual Channel Recordings](https://support.talkdesk.com/hc/en-us/articles/115002325846--Preferences-Dual-Channel-Recordings): formato A contacto/B agente; cuentas nuevas con opción habilitada por defecto. No demuestra el formato de los archivos de AquaService. [Call Recording](https://support.talkdesk.com/hc/en-us/articles/210267373--Preferences-Call-Recording): configuración y oferta de analítica; [Recordings API](https://docs.talkdesk.com/docs/recordingsapi): alternativa futura de integración, pendiente de licencia/permisos.
- WaveSurfer: [guía v7](https://wavesurfer.pages.dev/docs/guide/), [Regions](https://wavesurfer.pages.dev/docs/plugins/regions/), [pre-decoded peaks](https://wavesurfer.pages.dev/docs/peaks/), [rendimiento](https://wavesurfer.pages.dev/docs/performance/), [licencia](https://github.com/katspaugh/wavesurfer.js/blob/main/LICENSE). El README advierte de desajustes con VBR; probarlos. La memoria PCM aumenta con duración, canales y sample rate.
- Symphonia: [repositorio](https://github.com/pdeljanov/Symphonia), [guía de inicio](https://github.com/pdeljanov/Symphonia/blob/main/GETTING_STARTED.md). Decoder/demuxer Rust con MP3, no sustituye un player web.
- Silero: [repositorio](https://github.com/snakers4/silero-vad). VAD 8/16 kHz y soporte ONNX, licencia MIT declarada. Pyannote: [model card Community-1](https://huggingface.co/pyannote/speaker-diarization-community-1) documenta modo offline y licencia; medir con telefonía española en vez de trasladar cifras de benchmarks publicados. Whisper.cpp: [repositorio](https://github.com/ggml-org/whisper.cpp) y [código](https://github.com/ggml-org/whisper.cpp/blob/master/src/whisper.cpp), modelo multilingüe y timestamps disponibles según configuración.
- Microsoft: [DriveItem content](https://learn.microsoft.com/en-us/graph/api/driveitem-get-content?view=graph-rest-1.0) explica redirección y rangos; [Selected permissions](https://learn.microsoft.com/graph/permissions-selected-overview) explica scopes y concesiones; [DriveItem resource](https://learn.microsoft.com/en-us/graph/api/resources/driveitem) versiones/metadatos. Confirmar configuración Entra y políticas del tenant antes de diseño final.
- Typst: [PDF reference](https://typst.app/docs/reference/pdf) para export y estándares. Playwright: [Browsers](https://playwright.dev/docs/browsers) canales Chrome/Edge y posibles restricciones empresariales. Axum: [repo](https://github.com/tokio-rs/axum) y [licencia MIT](https://github.com/tokio-rs/axum/blob/main/LICENSE).
- Normativa: [Reglamento UE 2024/1689](https://eur-lex.europa.eu/eli/reg/2024/1689) art. 5 y anexo III; [RGPD](https://eur-lex.europa.eu/eli/reg/2016/679/oj); [LOPDGDD](https://www.boe.es/buscar/act.php?id=BOE-A-2018-16673). Consultar texto vigente y DPO/asesoría antes de piloto; estas referencias no constituyen aprobación legal.

## Registro de decisiones (ADR iniciales)

- ADR-001: React + Rust modular frente a full Rust (madurez UI y foco en audio).
- ADR-002: un player y clock, WaveSurfer adapter, native audio routing frente a dos players.
- ADR-003: separar roles de canales; automático asistido y revisión obligatoria frente a identidad forzada.
- ADR-004: Python worker aislado para diarización frente a port propio prematuro.
- ADR-005: snapshots + PDF/JSON, no modificar MP3 ni almacenar segunda biblioteca.
- ADR-006: demo local SQLite, piloto Postgres y Microsoft Graph, sin integrar sin aprobación.
- ADR-007: exclusión de análisis emocional y scoring laboral automático.

Todos son propuestos; crear ADR detallados al implementar, registrar alternativa, prueba, riesgos y consecuencias. Revisar si una dependencia falla en tests, no cambiar arbitrariamente stack. Mantener lista de licencias exactas y atribuciones antes de distribuir.
