import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { generateBriefing, sendEmail, showToast } from './briefing.js';

// Ruta al CLI (para los tests que lo corren como subproceso)
const BRIEFING_CLI = fileURLToPath(new URL('./briefing.js', import.meta.url));
// Mismo path que usa briefing.js en modo default (os.tmpdir()/opencode/briefing.html)
const HTML_PATH = path.join(os.tmpdir(), 'opencode', 'briefing.html');

// ---------------------------------------------------------------------------
// Tests del brief (Task 1)
// ---------------------------------------------------------------------------

test('generateBriefing returns html and lines', () => {
  const result = generateBriefing();
  assert.ok(result.html.includes('Briefing Ozzy'));
  assert.ok(Array.isArray(result.lines));
  assert.ok(result.lines.length > 0);
});

test('briefing handles missing publicado.json gracefully', () => {
  const result = generateBriefing('2026-01-01');
  assert.ok(result.html.includes('sin datos'));
});

// ---------------------------------------------------------------------------
// Tests extra (cobertura de los requisitos del brief)
// ---------------------------------------------------------------------------

test('html includes the three pipeline sections', () => {
  const { html } = generateBriefing('2026-11-19');
  assert.ok(html.includes('club-sincronica'));
  assert.ok(html.includes('pipeline-viral'));
  assert.ok(html.includes('cancionero-rojo'));
});

test('html excludes the DO-NOT-REPEAT section', () => {
  const { html } = generateBriefing('2026-11-19');
  // Texto que SOLO existe dentro de la seccion DO-NOT-REPEAT del root
  // PIPELINE-STATE.md. Si aparece, la extraccion se colo la seccion entera.
  assert.ok(
    !html.includes('NO usar `storyboard-audio.js` solo y descartar'),
    'el briefing no debe incluir bullets de DO-NOT-REPEAT'
  );
});

test('lines is capped at 5 items', () => {
  const { lines } = generateBriefing('2026-11-19');
  assert.ok(lines.length <= 5, `lines tiene ${lines.length} items (max 5)`);
  for (const l of lines) {
    assert.strictEqual(typeof l, 'string');
    assert.ok(l.length > 0);
  }
});

test('kin is rendered when contexto.json exists', () => {
  const { html } = generateBriefing('2026-11-19');
  assert.ok(html.includes('Kin 85'), 'debe mostrar el kin del 2026-11-19');
  assert.ok(html.includes('Serpiente'));
});

test('missing contexto.json renders "kin no disponible"', () => {
  const { html } = generateBriefing('2026-01-01');
  assert.ok(html.toLowerCase().includes('kin no disponible'));
});

test('works with a synthetic fixture root (no real repo data)', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'briefing-test-'));
  try {
    fs.writeFileSync(
      path.join(root, 'PIPELINE-STATE.md'),
      [
        '# estado',
        '',
        '## club-sincronica (shorts diarios)',
        '',
        '- **Etapa actual:** produccion diaria.',
        '- **Ultimo hito:** video generado.',
        '- **Pendiente:** grabar el audio del jueves.',
        '',
        '### DO-NOT-REPEAT (reglas duras)',
        '',
        '1. **NO usar frames.js** - canonico es render.js.',
        '',
        '---',
        '',
        '## pipeline-viral (Kin Harmonic 10min+)',
        '',
        '- **Etapa actual:** H22 publicado.',
        '- **Ultimo publicado:** Harmonic 22.',
        '',
        '## cancionero-rojo (karaoke backing tracks Ableton)',
        '',
        '- **Etapa actual:** Phase 1 completada.',
        '- **Pendiente:** escucha humana de disritmia.',
        '',
      ].join('\n'),
      'utf8'
    );

    const dayDir = path.join(root, 'club-sincronica', 'content', 'output', '2026-02-02');
    fs.mkdirSync(dayDir, { recursive: true });
    fs.writeFileSync(
      path.join(dayDir, 'contexto.json'),
      JSON.stringify({
        fecha: '2026-02-02',
        tzolkin: {
          kin: 1,
          seal: 'Dragón',
          tone: 'Magnético',
          kinName: 'Dragón Magnético',
          signature: 'Roja Magnética Dragón',
          lema: 'Yo uno con el fin de Nacer.',
        },
        astro: { faseLunar: { name: 'Luna Nueva' } },
      }),
      'utf8'
    );
    fs.writeFileSync(
      path.join(dayDir, 'publicado.json'),
      JSON.stringify({
        procesadoEn: '2026-02-01T10:00:00.000Z',
        plataformas: {
          linkedin: { status: 'ok', postId: 'abc', scheduledAt: '2026-02-02T11:00:00Z' },
          instagram: { status: 'error' },
        },
      }),
      'utf8'
    );

    const { html, lines } = generateBriefing('2026-02-02', { root });

    assert.ok(html.includes('Kin 1'));
    assert.ok(html.includes('Dragón Magnético'));
    assert.ok(html.includes('Luna Nueva'));
    // 1 plataforma OK de 2 -> debe reflejarse en el resumen
    assert.ok(html.includes('1/2'));
    // El DO-NOT-REPEAT del fixture NO debe colarse
    assert.ok(!html.includes('NO usar frames.js'));
    // La tarea pendiente del fixture debe aparecer
    assert.ok(/grabar el audio del jueves/i.test(html));
    assert.ok(lines.length > 0 && lines.length <= 5);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('output html is dark-themed and self-contained', () => {
  const { html } = generateBriefing('2026-11-19');
  assert.ok(html.startsWith('<!DOCTYPE html>'));
  assert.ok(html.includes('<style>'));
  assert.ok(!/<script\s+src=/i.test(html), 'sin dependencias externas');
  assert.ok(!/<link\s+[^>]*href=["']https?:/i.test(html), 'sin CSS externo');
});

// ---------------------------------------------------------------------------
// Tests de regresion — fix cycle 1 (review M-1 y M-2)
// ---------------------------------------------------------------------------

test('task extraction prefers the pending marker over lote headers (M-1)', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'briefing-test-'));
  try {
    fs.writeFileSync(
      path.join(root, 'PIPELINE-STATE.md'),
      [
        '# estado',
        '',
        '## club-sincronica (shorts diarios)',
        '',
        // El marcador "Pendiente:" cae mas alla del corte de 120 chars: sin el
        // fix, la tarea mostrada es el header del lote y no la accion real.
        '- **LOTE GUIONES H11-H13 ESCRITO** (2026-10-05): 3 guiones voz-real continua en `pipeline-viral/content/scripts/H11..H13-*.md` — Pendiente: grabar 1 WAV por kin',
        '',
      ].join('\n'),
      'utf8'
    );

    const { html, lines } = generateBriefing('2026-03-03', { root });

    // La seccion "Tu tarea de hoy" termina en el primer </div> (sin divs anidados)
    const taskBlock = (html.split('<h2>Tu tarea de hoy')[1] || '').split('</div>')[0];
    assert.ok(taskBlock.includes('grabar 1 WAV'), 'la tarea debe mostrar la accion pendiente');
    assert.ok(!taskBlock.includes('LOTE GUIONES'), 'la tarea no debe arrancar con el header del lote');

    // El texto corregido debe fluir a las lineas del toast (consumidores T2/T3)
    const taskLines = lines.filter((l) => l.startsWith('[club-sincronica]'));
    assert.ok(taskLines.length > 0, 'las lines deben incluir la tarea');
    for (const l of taskLines) {
      assert.ok(l.includes('grabar 1 WAV'), `line sin la accion pendiente: ${l}`);
      assert.ok(!l.includes('LOTE GUIONES'), `line con ruido del lote: ${l}`);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('pub-chip status is escaped inside the class attribute (M-2)', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'briefing-test-'));
  try {
    const payload = '" onmouseover="alert(1)';
    const dayDir = path.join(root, 'club-sincronica', 'content', 'output', '2026-03-04');
    fs.mkdirSync(dayDir, { recursive: true });
    fs.writeFileSync(
      path.join(dayDir, 'publicado.json'),
      JSON.stringify({
        procesadoEn: '2026-03-04T10:00:00.000Z',
        plataformas: { tiktok: { status: payload } },
      }),
      'utf8'
    );

    const { html } = generateBriefing('2026-03-04', { root });

    // El payload crudo (con comillas literales) no debe aparecer en el HTML
    assert.ok(!html.includes(payload), 'el status crudo no debe aparecer sin escapar');
    // El atributo class debe llevar el status ya escapado con entidades
    assert.ok(html.includes('class="pub-chip &quot;'), 'el status debe ir escapado en el atributo class');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Tests Task 2 — sendEmail (NUNCA envia un email real)
// ---------------------------------------------------------------------------

test('sendEmail returns false when Python script not found', () => {
  const result = sendEmail('<html><body>test</body></html>', '2026-11-19', {
    scriptPath: path.join(os.tmpdir(), 'no-existe-enviar-email.py'),
  });
  assert.strictEqual(typeof result, 'boolean');
  assert.strictEqual(result, false);
});

test('sendEmail returns false when the script exists but fails (nonzero exit)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'briefing-email-'));
  try {
    const failScript = path.join(dir, 'fail.py');
    fs.writeFileSync(failScript, 'import sys\nsys.exit(3)\n', 'utf8');
    const result = sendEmail('<html><body>test</body></html>', '2026-11-19', {
      scriptPath: failScript,
    });
    assert.strictEqual(typeof result, 'boolean');
    assert.strictEqual(result, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('sendEmail never throws on bad input', () => {
  const result = sendEmail(null, null, {
    scriptPath: path.join(os.tmpdir(), 'no-existe-enviar-email.py'),
  });
  assert.strictEqual(result, false);
});

// ---------------------------------------------------------------------------
// Tests Task 3 — showToast (NUNCA muestra notificaciones reales en tests:
// todos usan dryRun o un powershell inexistente, asi no hay spawn)
// ---------------------------------------------------------------------------

test('showToast does not throw when called', () => {
  assert.doesNotThrow(() => showToast(['Test line 1', 'Test line 2'], { dryRun: true }));
});

test('showToast dryRun returns true without spawning powershell', () => {
  // dryRun debe ser instantaneo: si hiciera spawn (powershell + sleep ~5s),
  // el test tardaria varios segundos. El corte de 1s detecta ese spawn.
  const t0 = Date.now();
  const ok = showToast(['Linea 1', 'Linea 2'], { dryRun: true });
  const elapsed = Date.now() - t0;
  assert.strictEqual(ok, true);
  assert.ok(elapsed < 1000, `dryRun debe ser instantaneo (tardo ${elapsed}ms): no debe hacer spawn`);
});

test('showToast returns false silently when PowerShell is missing (no spawn)', () => {
  const ok = showToast(['Linea 1'], {
    psScript: path.join(os.tmpdir(), 'powershell-inexistente-xyz.exe'),
  });
  assert.strictEqual(typeof ok, 'boolean');
  assert.strictEqual(ok, false);
});

test('showToast never throws on bad input', () => {
  assert.doesNotThrow(() => showToast(null, { dryRun: true }));
  assert.doesNotThrow(() => showToast('no-es-un-array', { dryRun: true }));
  assert.strictEqual(showToast(null, { dryRun: true }), true);
});

test('sendEmail passes args correctly and cleans up the temp html (no real email)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'briefing-email-'));
  try {
    // "Script" fake ejecutado con node en vez de python: verifica los args
    // y devuelve exit 0 sin enviar nada.
    const fakeScript = path.join(dir, 'fake-email.js');
    const argLog = path.join(dir, 'args.json');
    fs.writeFileSync(
      fakeScript,
      [
        "const fs = require('fs');",
        'const args = process.argv.slice(2);',
        'const i = args.indexOf("--cuerpo-html-archivo");',
        'if (i === -1) process.exit(2);',
        'const tmpPath = args[i + 1];',
        'const html = fs.readFileSync(tmpPath, "utf8");',
        'if (!html.includes("Briefing Ozzy")) process.exit(3);',
        'if (!args.includes("Briefing Ozzy — 2026-11-19")) process.exit(4);',
        'if (!args.includes("--para")) process.exit(5);',
        'fs.writeFileSync(' + JSON.stringify(argLog) + ', JSON.stringify({ tmpPath, args }));',
        'process.exit(0);',
      ].join('\n'),
      'utf8'
    );

    const result = sendEmail('<html><body>Briefing Ozzy</body></html>', '2026-11-19', {
      scriptPath: fakeScript,
      python: 'node',
      pythonArgs: [],
    });

    assert.strictEqual(result, true);
    // El HTML temporal debe haberse borrado tras la llamada
    const log = JSON.parse(fs.readFileSync(argLog, 'utf8'));
    assert.strictEqual(fs.existsSync(log.tmpPath), false, 'el temporal debe limpiarse');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Tests Task 4 — Browser preview: el CLI escribe el HTML y reporta htmlPath
// (el llamado a browser.preview lo hace el plugin de OpenCode — Task 5)
// ---------------------------------------------------------------------------

test('default mode writes html to temp file and reports htmlPath (M-4)', () => {
  // Borramos cualquier HTML previo: si el archivo vuelve a existir tras la
  // corrida, lo escribio ESTA corrida (prueba de frescura, no un leftover).
  fs.rmSync(HTML_PATH, { force: true });

  const t0 = Date.now();
  const res = spawnSync(process.execPath, [BRIEFING_CLI, '--no-email', '--no-toast'], {
    encoding: 'utf8',
    windowsHide: true,
  });

  assert.strictEqual(res.status, 0, `exit != 0. stderr: ${res.stderr}`);

  // stdout debe ser JSON parseable tal cual (el plugin hace JSON.parse(output))
  let data;
  assert.doesNotThrow(() => {
    data = JSON.parse(res.stdout);
  }, `stdout no es JSON valido: ${res.stdout}`);

  assert.ok(data.htmlPath, 'el JSON de stdout debe incluir htmlPath');
  assert.ok(
    data.htmlPath.endsWith('briefing.html'),
    `htmlPath inesperado: ${data.htmlPath}`
  );
  assert.ok(fs.existsSync(data.htmlPath), `el HTML no existe: ${data.htmlPath}`);

  // Frescura: el archivo fue escrito por esta corrida (borrado arriba + mtime reciente)
  const mtime = fs.statSync(data.htmlPath).mtimeMs;
  assert.ok(
    mtime >= t0 - 5000,
    `el HTML no es fresco: mtime=${new Date(mtime).toISOString()} vs inicio=${new Date(t0).toISOString()}`
  );

  const content = fs.readFileSync(data.htmlPath, 'utf8');
  assert.ok(content.includes('Briefing Ozzy'), 'el HTML debe contener Briefing Ozzy');

  // Con --no-email --no-toast no debe haber enviado nada
  assert.strictEqual(data.emailSent, false);
  assert.strictEqual(data.toastShown, false);
});

test('--no-browser is accepted and does not change stdout output (M-4)', () => {
  // El flag es un no-op en el CLI: el preview lo hace el plugin (Task 5).
  // Debe salir 0, el stdout debe seguir siendo JSON parseable con htmlPath.
  const res = spawnSync(
    process.execPath,
    [BRIEFING_CLI, '--no-email', '--no-toast', '--no-browser'],
    { encoding: 'utf8', windowsHide: true }
  );

  assert.strictEqual(res.status, 0, `exit != 0. stderr: ${res.stderr}`);
  let data;
  assert.doesNotThrow(() => {
    data = JSON.parse(res.stdout);
  }, `stdout no es JSON valido: ${res.stdout}`);
  assert.ok(data.htmlPath && data.htmlPath.endsWith('briefing.html'));
  assert.strictEqual(fs.existsSync(data.htmlPath), true);

  // El aviso del flag (si va) debe ir por stderr, nunca mezclado en stdout
  assert.strictEqual(res.stdout.trim().startsWith('{'), true, 'stdout debe ser JSON puro');
});

test('--json mode is pure output: no htmlPath and no html file written (M-4)', () => {
  // Borramos el HTML previo: --json NO debe (re)escribirlo (salida pura)
  fs.rmSync(HTML_PATH, { force: true });

  const res = spawnSync(process.execPath, [BRIEFING_CLI, '--json'], {
    encoding: 'utf8',
    windowsHide: true,
  });

  assert.strictEqual(res.status, 0, `exit != 0. stderr: ${res.stderr}`);
  let data;
  assert.doesNotThrow(() => {
    data = JSON.parse(res.stdout);
  }, `stdout no es JSON valido: ${res.stdout}`);
  assert.ok(!('htmlPath' in data), 'modo --json no debe reportar htmlPath');
  assert.strictEqual(fs.existsSync(HTML_PATH), false, 'modo --json no debe escribir el HTML');
});