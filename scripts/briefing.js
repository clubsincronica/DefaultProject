#!/usr/bin/env node
'use strict';

/**
 * briefing.js — Briefing Matutino de Ozzy
 *
 * Lee el estado de los pipelines (PIPELINE-STATE.md), el kin del dia
 * (contexto.json) y el estado de publicacion (publicado.json), y produce
 * un HTML autocontenido (tema oscuro) + un array de lineas de resumen.
 *
 * Uso (CLI):
 *   node scripts/briefing.js [--json] [--force] [--no-email] [--no-toast]
 *                            [--no-browser] [--test-email] [YYYY-MM-DD]
 *
 * Flags:
 *   --json         Devuelve el resumen JSON por stdout en vez de escribir HTML
 *                  (modo salida pura: NO envia email, IGNORA el cache)
 *   --force        Ignora el cache diario y regenera el briefing (Task 7)
 *   --no-email     No enviar el email del briefing
 *   --test-email   Fuerza un envio de email real (para verificacion manual);
 *                  IGNORA el cache (no lo lee ni lo escribe)
 *   --no-toast     No mostrar el toast de Windows del briefing
 *   --no-browser   (aceptado; el preview lo hace el plugin — Task 5)
 *
 * Por defecto escribe el HTML en %TEMP%\opencode\briefing.html
 * (C:\Users\<user>\AppData\Local\Temp\opencode\briefing.html en Windows)
 * e imprime un resumen JSON por stdout (incluye emailSent y toastShown).
 *
 * Cache diario (Task 7): en modo default, si ~/.briefing-cache.json tiene la
 * MISMA fecha que el run, no regenera (sin HTML, sin email, sin toast) e
 * imprime {fecha, cached:true} con exit 0. Tras un run exitoso se escribe
 * {fecha, generatedAt} (aunque emailSent sea false: 1 briefing/dia; para
 * reintentar email, usar --force). Cache corrupto/ausente = sin cache
 * (regenera, nunca lanza). Path del cache: opts.cachePath o la env var
 * BRIEFING_CACHE_PATH (aislamiento en tests) o ~/.briefing-cache.json.
 *
 * API:
 *   generateBriefing(fecha?, opts?) -> { html, lines }
 *     fecha  : 'YYYY-MM-DD' (default: hoy)
 *     opts   : { root }  (default: raiz del repo, dos niveles arriba de scripts/)
 *   runDefault(flags?, opts?) -> object (Task 7)
 *     Modo default del CLI (HTML + email + toast + cache). Devuelve el resumen
 *     para stdout, o {fecha, cached:true} si el cache de hoy ya existe.
 *     flags  : { fecha, force, noEmail, noToast, testEmail }
 *     opts   : { root, cachePath, htmlPath, email }
 *       cachePath : default ~/.briefing-cache.json (o env BRIEFING_CACHE_PATH)
 *       htmlPath  : default %TEMP%\opencode\briefing.html
 *       email     : opts para sendEmail (tests: scriptPath inexistente)
 *   sendEmail(html, fecha, opts?) -> boolean
 *     Llama a scripts/enviar-email.py via spawnSync. Devuelve false en
 *     cualquier fallo (Python ausente, script inexistente, exit != 0).
 *     Nunca lanza excepciones.
 *     opts   : { scriptPath, to, asunto, python, timeout }
 *   showToast(lines, opts?) -> boolean
 *     Muestra un balloon tip de Windows (powershell.exe -EncodedCommand,
 *     mismo mecanismo que health-check-fallbacks.mjs). Titulo "Briefing
 *     Ozzy", mensaje = primeras 2 lines (truncate ~200 chars). Devuelve
 *     false en cualquier fallo. Nunca lanza excepciones.
 *     opts   : { dryRun, psScript, timeout, sleep }
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// ---------------------------------------------------------------------------
// Constantes
// ---------------------------------------------------------------------------

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

const PIPELINE_SECTIONS = ['club-sincronica', 'pipeline-viral', 'cancionero-rojo'];
const MAX_BULLETS = 5; // ultimos N bullets por seccion
const MAX_LINES = 5; // maximo de lineas de resumen (toast)

// Brief: HTML por defecto en C:\Users\<user>\AppData\Local\Temp\opencode\briefing.html
const OUTPUT_DIR = path.join(os.tmpdir(), 'opencode');
const DEFAULT_HTML_PATH = path.join(OUTPUT_DIR, 'briefing.html');

// Cache diario (Task 7): evita re-ejecutar el briefing en la misma fecha.
// Path por defecto: ~/.briefing-cache.json. Los tests lo aislarian con
// opts.cachePath o la env var BRIEFING_CACHE_PATH (nunca el real).
const DEFAULT_CACHE_PATH = path.join(os.homedir(), '.briefing-cache.json');

// Email: script Python y destinatario por defecto (el propio Alquimista)
const EMAIL_SCRIPT = path.join(__dirname, 'enviar-email.py');
const EMAIL_TO = 'matias.cazeaux@gmail.com';
const EMAIL_TIMEOUT_MS = 20000; // cap total del spawn (SMTP puede ser lento)

// Toast de Windows: script PowerShell con el mismo mecanismo probado en
// scripts/health-check-fallbacks.mjs (NotifyIcon + EncodedCommand).
// El script PS duerme 5s para mantener el balloon visible; el timeout del
// spawnSync (8s) deja margen para el arranque de PowerShell sin cortarlo.
const TOAST_TIMEOUT_MS = 8000; // cap del spawn del toast (<15s total)
const TOAST_TITULO = 'Briefing Ozzy';
const TOAST_SLEEP_S = 5; // segundos que el icono/balloon queda visible

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

function todayISO() {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function safeReadJSON(filePath) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function safeReadText(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}

/**
 * Lee el cache diario (Task 7). Devuelve el objeto {fecha, generatedAt} o
 * null si el archivo no existe, esta corrupto o no trae un campo fecha
 * valido. NUNCA lanza excepciones: cache ilegible = sin cache.
 */
function readCache(cachePath) {
  try {
    const raw = fs.readFileSync(cachePath, 'utf8');
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object' || typeof data.fecha !== 'string') return null;
    return data;
  } catch {
    return null;
  }
}

/**
 * Escribe el cache diario {fecha, generatedAt} (Task 7). Best-effort:
 * NUNCA lanza — un cache no escribible no debe tumbar el briefing.
 */
function writeCache(cachePath, fecha, generatedAt) {
  try {
    fs.mkdirSync(path.dirname(cachePath), { recursive: true });
    fs.writeFileSync(cachePath, JSON.stringify({ fecha, generatedAt }, null, 2), 'utf8');
  } catch {
    /* best-effort */
  }
}

/** Escapa texto para insertarlo en HTML de forma segura. */
function esc(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Convierte **negrita** markdown a <strong>. */
function mdBold(str) {
  return esc(str).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
}

/**
 * Limpia un bullet: quita el prefijo "- ", convierte **negrita** a <strong>,
 * y recorta a ~180 chars para que entre en el briefing.
 */
function cleanBullet(raw) {
  let s = raw.replace(/^-\s+/, '').trim();
  // recorta a 200 chars
  if (s.length > 200) s = s.slice(0, 197) + '...';
  return mdBold(s);
}

// ---------------------------------------------------------------------------
// Lectura de PIPELINE-STATE.md
// ---------------------------------------------------------------------------

/**
 * Parsea PIPELINE-STATE.md y devuelve un map { sectionName: string[] (bullets) }.
 * Extrae los ultimos MAX_BULLETS bullets de cada seccion de proyecto.
 * Saltea DO-NOT-REPEAT y cualquier seccion que no este en PIPELINE_SECTIONS.
 */
function parsePipelineState(root) {
  const filePath = path.join(root, 'PIPELINE-STATE.md');
  const raw = safeReadText(filePath);
  if (!raw) return {};

  const lines = raw.split(/\r?\n/);
  const result = {};
  let current = null;
  let currentBullets = [];

  function flush() {
    if (current && PIPELINE_SECTIONS.includes(current)) {
      // ultimos N bullets (sin los vacios)
      result[current] = currentBullets.slice(-MAX_BULLETS);
    }
  }

  for (const line of lines) {
    const headerMatch = line.match(/^#{1,3}\s+(.+?)\s*$/);
    if (headerMatch) {
      flush();
      const name = headerMatch[1]
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '');
      current = PIPELINE_SECTIONS.find((s) => name.startsWith(s)) || null;
      currentBullets = [];
      continue;
    }

    if (current) {
      // solo bullets de nivel 1 (empiezan con "- " sin indentacion)
      if (/^-\s+/.test(line)) {
        currentBullets.push(line);
      }
      // ignorar sub-bullets (indentados) y lineas en blanco
    }
  }
  flush();
  return result;
}

// ---------------------------------------------------------------------------
// Lectura de contexto.json y publicado.json
// ---------------------------------------------------------------------------

function loadContexto(root, fecha) {
  const p = path.join(root, 'club-sincronica', 'content', 'output', fecha, 'contexto.json');
  return safeReadJSON(p);
}

function loadPublicado(root, fecha) {
  const p = path.join(root, 'club-sincronica', 'content', 'output', fecha, 'publicado.json');
  return safeReadJSON(p);
}

/**
 * Extrae del contexto.json los campos relevantes para el briefing.
 * Devuelve null si no hay archivo.
 */
function extractKinInfo(contexto) {
  if (!contexto || !contexto.tzolkin) return null;
  const t = contexto.tzolkin;
  return {
    kin: t.kin,
    seal: t.seal,
    tone: t.tone,
    kinName: t.kinName || `${t.seal} ${t.tone}`,
    signature: t.signature || '',
    lema: t.lema || '',
    wavespell: t.wavespell || '',
    isGap: t.isGap || false,
    faseLunar: contexto.astro?.faseLunar?.name || '',
  };
}

/**
 * Extrae del publicado.json un resumen del estado de publicacion.
 * Devuelve null si no hay archivo.
 */
function extractPublicacion(publicado) {
  if (!publicado || !publicado.plataformas) return null;
  const plats = publicado.plataformas;
  const entries = Object.entries(plats);
  const total = entries.length;
  const ok = entries.filter(([, v]) => v && v.status === 'ok').length;
  const pending = entries.filter(([, v]) => v && v.status !== 'ok' && v.status !== 'error');
  const errors = entries.filter(([, v]) => v && v.status === 'error');
  return {
    total,
    ok,
    pending,
    errors,
    plataformas: entries.map(([k, v]) => ({
      name: k,
      status: v?.status || 'desconocido',
      postId: v?.postId || '',
      scheduledAt: v?.scheduledAt || '',
    })),
  };
}

// ---------------------------------------------------------------------------
// Tareas de hoy (action items)
// ---------------------------------------------------------------------------

/**
 * Extrae "tareas de hoy" de los bullets que contienen "Pendiente:" o "TODO:".
 * Prioriza los de club-sincronica, luego pipeline-viral, luego cancionero-rojo.
 */
function extractTasks(pipelineData) {
  const tasks = [];
  for (const section of PIPELINE_SECTIONS) {
    const bullets = pipelineData[section] || [];
    for (const b of bullets) {
      const m = b.match(/pendiente:|todo:|falta/i);
      if (m) {
        // Arranca en el marcador real ("Pendiente:", "todo:", "falta") para no
        // arrastrar headers de lote/ruido previo (review M-1).
        const from = b.indexOf(m[0]);
        const clean = b.slice(from).replace(/\*\*/g, '').trim();
        // recorta a 120 chars
        tasks.push({ section, text: clean.length > 120 ? clean.slice(0, 117) + '...' : clean });
      }
    }
  }
  // maximo 5 tareas totales
  return tasks.slice(0, 5);
}

// ---------------------------------------------------------------------------
// Generacion de lineas de resumen (toast)
// ---------------------------------------------------------------------------

function buildLines(kinInfo, publicacion, tasks) {
  const lines = [];

  // 1. Kin del dia
  if (kinInfo) {
    lines.push(`Kin ${kinInfo.kin} - ${kinInfo.kinName}${kinInfo.isGap ? ' (Portal)' : ''}`);
  } else {
    lines.push('Kin no disponible');
  }

  // 2. Estado de publicacion
  if (publicacion) {
    if (publicacion.pending.length > 0) {
      lines.push(
        `${publicacion.ok}/${publicacion.total} posts OK, ${publicacion.pending.length} pendientes`
      );
    } else if (publicacion.errors.length > 0) {
      lines.push(`${publicacion.ok}/${publicacion.total} posts OK, ${publicacion.errors.length} con error`);
    } else {
      lines.push(`Publicacion: ${publicacion.ok}/${publicacion.total} OK`);
    }
  } else {
    lines.push('Publicacion: sin datos');
  }

  // 3-5. Primeras tareas pendientes (max 3 lineas mas)
  for (const t of tasks.slice(0, MAX_LINES - lines.length)) {
    lines.push(`[${t.section}] ${t.text}`);
  }

  return lines.slice(0, MAX_LINES);
}

// ---------------------------------------------------------------------------
// Generacion de HTML
// ---------------------------------------------------------------------------

const CSS = `
:root {
  --bg: #0f1117;
  --surface: #1a1d27;
  --surface2: #232733;
  --border: #333945;
  --text: #e4e7ee;
  --text-dim: #9398a8;
  --accent: #6bb6d4;
  --accent2: #f4c542;
  --green: #5dbb63;
  --red: #e05d5d;
  --orange: #d4a44b;
}
* { margin:0; padding:0; box-sizing:border-box; }
body {
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  background: var(--bg);
  color: var(--text);
  line-height: 1.5;
  padding: 24px 16px;
  max-width: 720px;
  margin: 0 auto;
}
.header {
  text-align: center;
  margin-bottom: 32px;
  padding-bottom: 24px;
  border-bottom: 1px solid var(--border);
}
.header h1 {
  font-size: 1.6rem;
  font-weight: 700;
  color: var(--text);
  letter-spacing: -0.02em;
}
.header .subtitle {
  color: var(--text-dim);
  font-size: 0.85rem;
  margin-top: 4px;
}
.header .kin-line {
  margin-top: 12px;
  font-size: 1.1rem;
  color: var(--accent);
}
.section {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 16px 18px;
  margin-bottom: 16px;
}
.section h2 {
  font-size: 0.95rem;
  font-weight: 600;
  color: var(--accent);
  margin-bottom: 12px;
  display: flex;
  align-items: center;
  gap: 8px;
}
.section h2 .badge {
  font-size: 0.7rem;
  padding: 2px 8px;
  border-radius: 4px;
  font-weight: 500;
}
.badge.ok { background: rgba(93,187,99,.15); color: var(--green); }
.badge.warn { background: rgba(212,164,75,.15); color: var(--orange); }
.badge.pending { background: rgba(224,93,93,.15); color: var(--red); }
.section ul {
  list-style: none;
  padding: 0;
}
.section li {
  padding: 6px 0;
  border-bottom: 1px solid var(--surface2);
  font-size: 0.88rem;
  color: var(--text);
}
.section li:last-child { border-bottom: none; }
.section li::before {
  content: '▸';
  color: var(--accent);
  margin-right: 8px;
}
.section li strong { color: var(--accent2); font-weight: 600; }
.task-list {
  list-style: none;
  padding: 0;
}
.task-list li {
  padding: 8px 0;
  font-size: 0.88rem;
  border-bottom: 1px solid var(--surface2);
  display: flex;
  gap: 10px;
  align-items: baseline;
}
.task-list li:last-child { border-bottom: none; }
.task-list .task-section {
  font-size: 0.72rem;
  color: var(--accent);
  text-transform: uppercase;
  letter-spacing: 0.05em;
  white-space: nowrap;
  flex-shrink: 0;
  min-width: 110px;
}
.publicacion-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}
.pub-chip {
  font-size: 0.75rem;
  padding: 2px 8px;
  border-radius: 4px;
  background: var(--surface2);
}
.pub-chip.ok { background: rgba(93,187,99,.12); color: var(--green); }
.pub-chip.error { background: rgba(224,93,93,.12); color: var(--red); }
.pub-chip.pending { background: rgba(212,164,75,.12); color: var(--orange); }
.footer {
  text-align: center;
  margin-top: 32px;
  padding-top: 20px;
  border-top: 1px solid var(--border);
  font-size: 0.8rem;
  color: var(--text-dim);
}
.footer a { color: var(--accent); text-decoration: none; }
.kin-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
}
.kin-meta span {
  font-size: 0.78rem;
  color: var(--text-dim);
  background: var(--surface2);
  padding: 2px 10px;
  border-radius: 4px;
}
`;

function buildHTML(fecha, kinInfo, pipelineData, publicacion, tasks, generatedAt) {
  const now = new Date();
  const fechaLabel = now.toLocaleDateString('es-AR', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  // Header
  const kinLine = kinInfo
    ? `Kin ${esc(String(kinInfo.kin))} · ${esc(kinInfo.kinName)}${kinInfo.isGap ? ' · Portal de Activación Galáctica' : ''}`
    : 'Kin no disponible';

  const kinMeta = kinInfo
    ? `<div class="kin-meta">
        ${kinInfo.signature ? `<span>${esc(kinInfo.signature)}</span>` : ''}
        ${kinInfo.wavespell ? `<span>${esc(kinInfo.wavespell)}</span>` : ''}
        ${kinInfo.faseLunar ? `<span>${esc(kinInfo.faseLunar)}</span>` : ''}
        ${kinInfo.isGap ? '<span>Portal de Activación Galáctica</span>' : ''}
       </div>`
    : '';

  // Secciones de pipeline
  let sectionsHTML = '';
  for (const section of PIPELINE_SECTIONS) {
    const bullets = pipelineData[section] || [];
    if (bullets.length === 0) {
      sectionsHTML += `<div class="section">
        <h2>${esc(section)}</h2>
        <p style="color:var(--text-dim);font-size:.85rem;">sin datos en PIPELINE-STATE.md</p>
      </div>`;
      continue;
    }

    let badge = '<span class="badge ok">activo</span>';
    // buscar si hay pendientes en esta seccion
    const hasPending = bullets.some((b) => /pendiente:|todo:|falta/i.test(b));
    if (hasPending) badge = '<span class="badge warn">pendiente</span>';

    const lis = bullets.map((b) => `<li>${cleanBullet(b)}</li>`).join('\n');
    sectionsHTML += `<div class="section">
      <h2>${esc(section)} ${badge}</h2>
      <ul>
        ${lis}
      </ul>
    </div>`;
  }

  // Publicacion
  let pubHTML = '';
  if (publicacion) {
    const chips = publicacion.plataformas
      .map((p) => `<span class="pub-chip ${esc(p.status)}">${esc(p.name)}: ${esc(p.status)}</span>`)
      .join('\n');
    const summary =
      publicacion.pending.length > 0
        ? `${publicacion.ok}/${publicacion.total} OK · ${publicacion.pending.length} pendientes`
        : publicacion.errors.length > 0
        ? `${publicacion.ok}/${publicacion.total} OK · ${publicacion.errors.length} con error`
        : `${publicacion.ok}/${publicacion.total} OK`;
    pubHTML = `<div class="section">
      <h2>Publicación <span class="badge ${publicacion.pending.length > 0 || publicacion.errors.length > 0 ? 'warn' : 'ok'}">${esc(summary)}</span></h2>
      <div class="publicacion-row">
        ${chips}
      </div>
    </div>`;
  } else {
    pubHTML = `<div class="section">
      <h2>Publicación <span class="badge pending">sin datos</span></h2>
      <p style="color:var(--text-dim);font-size:.85rem;">sin datos de publicación para ${esc(fecha)}</p>
    </div>`;
  }

  // Tareas de hoy
  let tasksHTML = '';
  if (tasks.length > 0) {
    const items = tasks
      .map(
        (t) =>
          `<li><span class="task-section">${esc(t.section)}</span><span>${mdBold(t.text)}</span></li>`
      )
      .join('\n');
    tasksHTML = `<div class="section">
      <h2>Tu tarea de hoy <span class="badge warn">${tasks.length}</span></h2>
      <ul class="task-list">
        ${items}
      </ul>
    </div>`;
  } else {
    tasksHTML = `<div class="section">
      <h2>Tu tarea de hoy <span class="badge ok">sin pendientes</span></h2>
      <p style="color:var(--text-dim);font-size:.85rem;">No hay tareas pendientes detectadas. Revisá PIPELINE-STATE.md para más contexto.</p>
    </div>`;
  }

  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Briefing Ozzy · ${esc(fecha)}</title>
<style>${CSS}</style>
</head>
<body>
<div class="header">
  <h1>Briefing Ozzy</h1>
  <div class="subtitle">${esc(fechaLabel)} · ${esc(fecha)}</div>
  <div class="kin-line">${kinLine}</div>
  ${kinMeta}
</div>
${sectionsHTML}
${pubHTML}
${tasksHTML}
<div class="footer">
  Generado por <strong>Ozzy</strong> · ${esc(now.toLocaleString('es-AR'))}
</div>
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// Funcion principal
// ---------------------------------------------------------------------------

/**
 * Genera el briefing matutino.
 *
 * @param {string} [fecha] - 'YYYY-MM-DD'. Default: hoy.
 * @param {object} [opts]  - { root } para sobreescribir la raiz del repo (testing).
 * @returns {{ html: string, lines: string[] }}
 */
export function generateBriefing(fecha, opts = {}) {
  const root = opts.root || REPO_ROOT;
  const targetDate = fecha || todayISO();

  // 1. Leer PIPELINE-STATE.md
  const pipelineData = parsePipelineState(root);

  // 2. Leer contexto.json (kin del dia)
  const contexto = loadContexto(root, targetDate);
  const kinInfo = extractKinInfo(contexto);

  // 3. Leer publicado.json (estado de publicacion)
  const publicado = loadPublicado(root, targetDate);
  const publicacion = extractPublicacion(publicado);

  // 4. Extraer tareas
  const tasks = extractTasks(pipelineData);

  // 5. Generar lineas de resumen
  const lines = buildLines(kinInfo, publicacion, tasks);

  // 6. Generar HTML
  const html = buildHTML(targetDate, kinInfo, pipelineData, publicacion, tasks, new Date());

  return { html, lines };
}

// ---------------------------------------------------------------------------
// Envio de email (Task 2)
// ---------------------------------------------------------------------------

/**
 * Envia el briefing por email via scripts/enviar-email.py.
 *
 * Usa spawnSync con el HTML pasado por archivo temporal
 * (--cuerpo-html-archivo) para evitar problemas de quoting/tamano.
 * La firma "Ozzy" la agrega el propio script Python.
 *
 * NUNCA lanza excepciones: cualquier fallo (Python ausente, script
 * inexistente, exit != 0, timeout) devuelve false silenciosamente, para
 * que el briefing siga con los demas canales (toast/browser).
 *
 * @param {string} html - Cuerpo HTML del briefing.
 * @param {string} [fecha] - 'YYYY-MM-DD' (para el asunto).
 * @param {object} [opts] - { scriptPath, to, asunto, python, timeout }
 * @returns {boolean} true si el email se envio OK (exit 0).
 */
export function sendEmail(html, fecha, opts = {}) {
  try {
    if (!html || typeof html !== 'string') return false;

    const scriptPath = opts.scriptPath || EMAIL_SCRIPT;
    if (!scriptPath || !fs.existsSync(scriptPath)) return false;

    const targetDate = fecha || todayISO();
    const to = opts.to || EMAIL_TO;
    const asunto = opts.asunto || `Briefing Ozzy — ${targetDate}`;
    const timeout = opts.timeout || EMAIL_TIMEOUT_MS;

    // HTML por archivo temporal (mas seguro que un arg de CLI enorme)
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
    const tmpHtml = path.join(OUTPUT_DIR, `briefing-email-${targetDate}-${process.pid}.html`);
    fs.writeFileSync(tmpHtml, html, 'utf8');

    try {
      // Candidatos de interprete: patrones del repo (recordatorio.mjs usa `py -3`)
      const interpreters = opts.python
        ? [[opts.python, opts.pythonArgs || []]]
        : [
            ['py', ['-3']],
            ['python', []],
          ];

      for (const [cmd, baseArgs] of interpreters) {
        const res = spawnSync(
          cmd,
          [
            ...baseArgs,
            scriptPath,
            '--para', to,
            '--asunto', asunto,
            '--cuerpo-html-archivo', tmpHtml,
          ],
          { encoding: 'utf8', timeout, windowsHide: true }
        );
        if (res.error && res.error.code === 'ENOENT') continue; // probamos el siguiente
        return !res.error && res.status === 0;
      }
      return false; // ningun interprete disponible
    } finally {
      try {
        fs.rmSync(tmpHtml, { force: true });
      } catch {
        /* el temporal es descartable */
      }
    }
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Toast de Windows (Task 3)
// ---------------------------------------------------------------------------

/**
 * Muestra un toast (balloon tip) de Windows con el resumen del briefing.
 *
 * Reutiliza el mecanismo ya probado en esta maquina
 * (scripts/health-check-fallbacks.mjs): powershell.exe con -EncodedCommand
 * (base64 UTF-16LE) que crea un System.Windows.Forms.NotifyIcon y llama a
 * ShowBalloonTip. Sin dependencias nuevas (no BurntToast).
 *
 * NUNCA lanza excepciones: cualquier fallo (PowerShell ausente, spawn
 * fallido, exit != 0, timeout) devuelve false silenciosamente.
 *
 * @param {string[]} lines - Lineas de resumen (se usan las primeras 2).
 * @param {object} [opts]  - { dryRun, psScript, timeout, sleep }
 *   dryRun  : no hace spawn; devuelve true (para tests).
 *   psScript: ejecutable de PowerShell (default 'powershell.exe'); si la ruta
 *             explicitada no existe, devuelve false sin hacer spawn.
 * @returns {boolean} true si el toast se disparo (exit 0).
 */
export function showToast(lines, opts = {}) {
  try {
    // Modo prueba: sin spawn, sin notificacion visible.
    if (opts.dryRun) return true;

    // Mensaje: primeras 2 lineas unidas, truncado a ~200 chars.
    const arr = Array.isArray(lines) ? lines.filter((l) => typeof l === 'string' && l.trim()) : [];
    let mensaje = arr.slice(0, 2).join(' | ').replace(/\s+/g, ' ').trim();
    if (!mensaje) mensaje = 'Resumen del briefing listo.';
    if (mensaje.length > 200) mensaje = mensaje.slice(0, 197) + '...';

    // PowerShell: si se indico una ruta explicita y no existe, no hay spawn.
    const ps = opts.psScript || 'powershell.exe';
    if (opts.psScript && !fs.existsSync(opts.psScript)) return false;

    // Script PS (mismo patron que health-check-fallbacks.toast()).
    const esc = (s) => String(s).replace(/'/g, "''");
    const sleep = Number.isFinite(opts.sleep) ? opts.sleep : TOAST_SLEEP_S;
    const psScript = [
      'Add-Type -AssemblyName System.Windows.Forms',
      '$n = New-Object System.Windows.Forms.NotifyIcon',
      '$n.Icon = [System.Drawing.SystemIcons]::Information',
      '$n.Visible = $true',
      `$n.ShowBalloonTip(10000, '${esc(TOAST_TITULO)}', '${esc(mensaje)}', 'Info')`,
      `Start-Sleep -Seconds ${Math.max(0, Math.floor(sleep))}`,
      '$n.Dispose()',
    ].join('; ');
    const encoded = Buffer.from(psScript, 'utf16le').toString('base64');

    const res = spawnSync(
      ps,
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
      { encoding: 'utf8', timeout: opts.timeout || TOAST_TIMEOUT_MS, windowsHide: true }
    );
    if (res.error) return false; // ENOENT, timeout, etc.
    return res.status === 0;
  } catch {
    return false; // best-effort: el briefing sigue sin toast
  }
}

// ---------------------------------------------------------------------------
// Modo default + cache diario (Task 7)
// ---------------------------------------------------------------------------

/**
 * Corre el modo default del CLI en memoria: escribe el HTML, envia email
 * (salvo --no-email), muestra toast (salvo --no-toast) y gestiona el cache
 * diario. Devuelve el resumen que el CLI imprime por stdout.
 *
 * Semantica del cache (Task 7):
 * - Solo el modo default real usa el cache. --force y --test-email lo
 *   ignoran (siempre regeneran); --json ni llega aca (nunca lo toca).
 * - cache.fecha === fecha del run -> NO regenera: devuelve
 *   {fecha, cached:true} sin escribir HTML, sin email y sin toast.
 * - Tras un run exitoso se escribe {fecha, generatedAt} aunque emailSent
 *   sea false (decision del brief: 1 briefing/dia; para reintentar email,
 *   usar --force).
 * - --test-email es verificacion explicita: no lee ni escribe el cache.
 * - Cache corrupto/ausente = sin cache (regenera). NUNCA lanza.
 *
 * @param {object} [flags] - { fecha, force, noEmail, noToast, testEmail }
 * @param {object} [opts]  - { root, cachePath, htmlPath, email }
 *   cachePath : default ~/.briefing-cache.json (o env BRIEFING_CACHE_PATH)
 *   htmlPath  : default %TEMP%\opencode\briefing.html
 *   email     : opts para sendEmail (tests: scriptPath inexistente)
 * @returns {object} resumen JSON, o {fecha, cached:true} si venia de cache.
 */
export function runDefault(flags = {}, opts = {}) {
  const root = opts.root || REPO_ROOT;
  const cachePath = opts.cachePath || process.env.BRIEFING_CACHE_PATH || DEFAULT_CACHE_PATH;
  const htmlPath = opts.htmlPath || DEFAULT_HTML_PATH;
  const fecha = flags.fecha || todayISO();

  // 1. Cache diario: si ya se genero esta fecha, no regenerar.
  //    --force y --test-email ignoran el cache.
  if (!flags.force && !flags.testEmail) {
    const cache = readCache(cachePath);
    if (cache && cache.fecha === fecha) {
      return { fecha, cached: true };
    }
  }

  // 2. Generar briefing (nunca lanza por datos faltantes)
  const { html, lines } = generateBriefing(flags.fecha || undefined, { root });

  // 3. Escribir HTML
  fs.mkdirSync(path.dirname(htmlPath), { recursive: true });
  fs.writeFileSync(htmlPath, html, 'utf8');

  // 4. Email: --test-email fuerza el envio aunque este --no-email.
  //    sendEmail nunca lanza: el briefing sigue aunque falle.
  let emailSent = false;
  if (!flags.noEmail || flags.testEmail) {
    emailSent = sendEmail(html, fecha, opts.email || {});
  }

  // 5. Toast de Windows: best-effort, showToast nunca lanza.
  const toastShown = flags.noToast ? false : showToast(lines);

  const generatedAt = new Date().toISOString();

  // 6. Cache diario: se escribe aunque emailSent sea false (decision del
  //    brief: 1 briefing/dia; para reintentar email, --force). --test-email
  //    no escribe: es verificacion, no el run diario.
  if (!flags.testEmail) {
    writeCache(cachePath, fecha, generatedAt);
  }

  return {
    fecha,
    htmlPath,
    lines,
    emailSent,
    toastShown,
    generatedAt,
  };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const flags = {
    json: false,
    force: false,
    noEmail: false,
    noToast: false,
    noBrowser: false,
    testEmail: false,
    fecha: null,
  };
  for (const arg of argv) {
    if (arg === '--json') flags.json = true;
    else if (arg === '--force') flags.force = true;
    else if (arg === '--no-email') flags.noEmail = true;
    else if (arg === '--no-toast') flags.noToast = true;
    else if (arg === '--no-browser') flags.noBrowser = true;
    else if (arg === '--test-email') flags.testEmail = true;
    else if (/^\d{4}-\d{2}-\d{2}$/.test(arg)) flags.fecha = arg;
  }
  return flags;
}

function main() {
  const flags = parseArgs(process.argv.slice(2));

  if (flags.json) {
    // Modo JSON: imprimir resumen por stdout (salida pura, sin email,
    // sin toast ni otros efectos secundarios). IGNORA el cache (Task 7):
    // es modo de lectura/testing, siempre genera el objeto puro.
    const fecha = flags.fecha || todayISO();
    const { lines } = generateBriefing(flags.fecha || undefined);
    const summary = {
      fecha,
      lines,
      emailSent: false,
      toastShown: false,
      generatedAt: new Date().toISOString(),
    };
    process.stdout.write(JSON.stringify(summary, null, 2) + '\n');
  } else {
    // Modo normal: cache diario + HTML + email (salvo --no-email) + toast
    // (salvo --no-toast) + resumen JSON. --force ignora el cache.
    const summary = runDefault(flags);
    process.stdout.write(JSON.stringify(summary, null, 2) + '\n');
  }

  // Flag aceptado como no-op: el CLI nunca abre el browser. El preview
  // (browser.preview) lo dispara el plugin de OpenCode con htmlPath (Task 5).
  if (flags.noBrowser) process.stderr.write('[briefing] --no-browser: el preview lo hace el plugin (Task 5)\n');
}

// Ejecutar solo si se corre directamente (no cuando se importa como modulo)
const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  main();
}