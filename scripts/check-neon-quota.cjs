#!/usr/bin/env node
/**
 * Chequeo de cuota de Neon (plan Free: 5 GB de transferencia + 100 CU-hours
 * por proyecto al mes). Corre en la automation diaria de OpenCode.
 *
 * Fuente: Management API de Neon
 *   GET https://console.neon.tech/api/v2/projects/{project_id}
 *   -> project.data_transfer_bytes  (acumulado del ciclo de facturación)
 *   -> project.cpu_used_sec         (segundos de compute del ciclo)
 *
 * Credenciales (FUERA de git):  credentials/neon.json
 *   { "api_key": "napi_...", "project_id": "dark-cell-70503519" }
 *
 * Sin credenciales sale en 0 con un aviso (la automation no se rompe
 * mientras no haya key). Si algún umbral se supera, manda un email a Mati
 * con scripts/enviar-email.py (la firma Ozzy la agrega el script).
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const CREDS = path.join(ROOT, 'credentials', 'neon.json');
const PROJECT_ID_DEFAULT = 'dark-cell-70503519';
const API_BASE = 'https://console.neon.tech/api/v2';

// Umbrales de alerta (60% de la cuota Free).
const THRESH_TRANSFER_BYTES = 3_000_000_000; // 3 GB de 5 GB
const THRESH_COMPUTE_SEC = 216_000; // 60% de 100 CU-hours (360.000 s)
const FREE_TRANSFER_BYTES = 5_000_000_000;
const FREE_COMPUTE_SEC = 360_000;

const fmtGB = (b) => (b / 1e9).toFixed(2).replace('.', ',');
const fmtCUH = (s) => (s / 3600).toFixed(1).replace('.', ',');
const pct = (n, d) => `${Math.round((n / d) * 100)}%`;

function avisar(cuerpo) {
  const py = path.join(ROOT, 'scripts', 'enviar-email.py');
  const res = spawnSync(
    'python',
    [py, '--para', 'matias.cazeaux@gmail.com', '--asunto', 'Neon: cuota al 60% — riesgo de caída de la app'],
    {
      input: Buffer.from(cuerpo, 'utf8'),
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      encoding: 'utf8',
    }
  );
  if (res.error) {
    console.error('[neon-quota] no se pudo lanzar enviar-email.py:', res.error.message);
    return false;
  }
  console.log((res.stdout || '') + (res.stderr || ''));
  return res.status === 0;
}

async function main() {
  if (!fs.existsSync(CREDS)) {
    console.log('[neon-quota] todavia no hay credentials/neon.json (falta la API key) — nada que chequee.');
    return;
  }
  const cfg = JSON.parse(fs.readFileSync(CREDS, 'utf8'));
  const apiKey = cfg.api_key;
  const projectId = cfg.project_id || PROJECT_ID_DEFAULT;
  if (!apiKey) {
    console.log('[neon-quota] credentials/neon.json sin api_key — nada que chequee.');
    return;
  }

  const url = `${API_BASE}/projects/${encodeURIComponent(projectId)}`;
  const r = await fetch(url, {
    headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
  });
  if (!r.ok) {
    const body = await r.text();
    console.error(`[neon-quota] API ${r.status}: ${body.slice(0, 300)}`);
    process.exitCode = 1;
    return;
  }
  const j = await r.json();
  const p = j.project || {};
  const bytes = Number(p.data_transfer_bytes || 0);
  const cpuSec = Number(p.cpu_used_sec || 0);

  console.log(
    `[neon-quota] transfer=${fmtGB(bytes)} GB / 5 GB (${pct(bytes, FREE_TRANSFER_BYTES)}) · ` +
      `compute=${fmtCUH(cpuSec)} CU-h / 100 (${pct(cpuSec, FREE_COMPUTE_SEC)}) · ` +
      `project=${p.id || projectId}`
  );

  const overTransfer = bytes >= THRESH_TRANSFER_BYTES;
  const overCompute = cpuSec >= THRESH_COMPUTE_SEC;
  if (!overTransfer && !overCompute) return;

  const cuerpo = [
    'Alerta de cuota Neon (plan Free, proyecto ' + (p.id || projectId) + '):',
    '',
    '- Transferencia saliente: ' + fmtGB(bytes) + ' GB de 5 GB (' + pct(bytes, FREE_TRANSFER_BYTES) + ')' + (overTransfer ? '  <-- UMBRAL PASADO' : ''),
    '- Compute: ' + fmtCUH(cpuSec) + ' CU-hours de 100 (' + pct(cpuSec, FREE_COMPUTE_SEC) + ')' + (overCompute ? '  <-- UMBRAL PASADO' : ''),
    '',
    'Si llega a 5 GB o 100 CU-hours, Neon suspende el compute hasta el',
    'proximo ciclo y la app vuelve a caer con SQLSTATE 53000.',
    '',
    'Para mirar a mano: consola Neon -> Projects page (panel de usage).',
    'Si hace falta margen: upgrade temporal a Launch (sin minima mensual;',
    'facturas de menos de USD 0,50 no se cobran) y al volver a Free se',
    'resetean las allowances.',
  ].join('\n');

  const ok = avisar(cuerpo);
  console.log('[neon-quota] umbral superado, aviso ' + (ok ? 'enviado' : 'FALLO'));
}

main().catch((e) => {
  console.error('[neon-quota] ERROR:', e.message);
  process.exitCode = 1;
});
