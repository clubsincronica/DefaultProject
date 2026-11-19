import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { generateBriefing } from './briefing.js';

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