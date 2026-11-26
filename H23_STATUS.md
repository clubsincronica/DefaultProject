# H23 Harmonic Meditation — Status Report

**Estado: RENDER OK 2026-11-26** (audio reconstruido + render canónico + gates).

## Datos reales del bloque

| Campo | Valor |
|---|---|
| Bloque | H23 (kins **89-92**) |
| Fechas | 2026-11-23 → 2026-11-26 (central 11-24) |
| Kins | 89 Roja Espectral Luna · 90 Blanco Cristal Perro · 91 Azul Cósmico Mono · 92 Amarillo Magnético Humano |
| Intro | reciclada de **H14** (rotación H17→H14, H18→H12, H19→H13, H20→H14, H21→H12, H22→H13, **H23→H14**), 62 s a 0.9x |
| Duración | **279 s (4:39)** — la fija la voz, no un reloj de 330 s |
| Actos | Respiración 69 · Purificar 46 · Amar 41 · Jugar 39 · Influenciar 50 · Cierre 34 |
| Voz | 175 s (63 % de la pieza), `atempo 0.9`, seca |

## Gates pasados

- **Clips (Whisper por clip):** 12/12 OK — `pipeline-viral/content/meditation-output/_reuso-H23/verificacion-clips.txt`
  (`GATE OK: ninguna palabra cortada`; exige primera y última palabra del plan y rechaza arranque `...`).
- **Duración:** `ffprobe` video **8370 frames / 279.17 s**, audio **278.999 s**, 1080x1920, 30 fps; gate Δ0.17 s PASS.
- **Frames muestreados:** intro RESPIRACIÓN/Exhala, actos PURIFICAR (kin 89, 2026-11-23) e INFLUENCIAR (kin 92, 2026-11-26), cierre con logo — sin mojibake.

## Archivos

| Archivo | Ruta |
|---|---|
| Video final | `remotion-poc/out/meditacion-h23.mp4` (125 MB) |
| Audio con voz | `pipeline-viral/content/meditation-output/_reuso-H23/mix-H23-A.wav` (−22.0 LUFS) |
| Solo voz | `.../_reuso-H23/voz-A.wav` |
| Timing | `.../_reuso-H23/timing-H23.json` |
| Plan / reporte | `.../_reuso-H23/plan.json` · `reuso-H23.md` |
| Clips + gate | `.../_reuso-H23/tmp-A/` · `verificacion-clips.txt` |
| Data render | `remotion-poc/src/data/meditacion-H23.json` (kins 89-92, acts suman 279 s) |

## Qué se corrigió respecto del build anterior (rechazado)

1. **Bloque 23 no existía** en `kin-data.js` → el script canónico abortaba y caía al pipeline legado `meditar.js`, que producía 720 s con la carpeta equivocada (`2026-11-16`, que es H21). Ahora el bloque está definido (fechas/actNames/modos) y el build arranca en kin 89.
2. **`render-harmonic.ps1` H23** tenía `Fecha 2026-11-16`, `Total 9900` y sin `Audio` (fallback a `2026-11-16/audio-mezcla.wav` = bed de H21). Ahora `Fecha 2026-11-23`, `Total 8370`, `Audio = _reuso-H23\mix-H23-A.wav`.
3. **`Root.tsx`** hardcodeaba 9900 frames para H17-H23. Ahora `framesFromCtx()` deriva el total de `journey.acts`, así que cada bloque renderiza su duración real.
4. **Corte de ataque de palabras** (bug H22 actos 4/5): `locate()` tomaba `max(prev.e + 0.03, word.s - 0.20)` y los timestamps de Groq vienen encadenados → comía 30-50 ms de la primera palabra. Ahora toma el más temprano de los dos, `refineEdges()` nunca empieza dentro de la palabra declarada (clamp a `s - 0.06`) y el pre-roll llega a 0.55 s.
5. **Gate de clips obligatorio** (`_verify-reuso-clips.mjs`): transcribe cada clip y aborta si falta la primera/última palabra o si Whisper devuelve elipsis inicial.
6. **Cache de chunks:** al cambiar la duración hay que borrar `out/.chunks-MeditationH23/`; si no, `build-medi-chunks.mjs` reusa los chunks viejos (el gate lo detectó: 330 s vs 279 s).

## Pendiente

- Escucha humana del mix y del video.
- Publicación (miniaturas 4-glyphos, `publicacion.md` con timestamps reales 0:00/1:09/1:55/2:36/3:15/4:05, Cloudinary, YouTube, Buffer) — **no** reusar `club-sincronica/content/output/2026-11-16/publicacion.md` ni su miniatura: pertenecen al short del kin 82.
- Preparar H24/H25: los bloques 24 y 25 todavía **no están** en `kin-data.js`.

## Do not repeat

Ver `PIPELINE-STATE.md` DNR 66-70.
