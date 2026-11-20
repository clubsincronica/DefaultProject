# Plugin Briefing (V2 de OpenCode)

## Qué hace

Plugin de OpenCode Desktop que, al abrir la app:

1. Espera ~3 segundos (deja que el arranque termine).
2. Corre `node scripts/briefing.js` en modo por defecto (genera el HTML del
   briefing, envía el email y muestra el toast) con `cwd` = raíz del repo.
3. Parsea **solo el JSON de stdout** (`{fecha, htmlPath, lines, generatedAt,
   emailSent, toastShown}`) con `try/catch`; el stderr se descarta.
4. Tras el `close` del proceso hijo, previsualiza `data.htmlPath` abriendo el
   HTML con `electron.shell.openPath` (proceso main de Electron).
5. Watchdog de 30s: si el CLI no termina a tiempo, mata al hijo en silencio.

Todo va envuelto en `try/catch` silencioso: el plugin jamás debe tumbar el
arranque de OpenCode.

## Fuente canónica

Los archivos viven en la config global de OpenCode (fuente canónica):

```
~/.config/opencode/plugins/briefing/index.js            (server part)
~/.config/opencode/plugins/briefing/gui-experimental.cjs (GUI part, main)
```

OpenCode descubre automáticamente los directorios bajo
`~/.config/opencode/plugins/` (igual que el plugin `dictado`); no requiere
entradas en `opencode.json(c)`.

Este directorio del repo (`plugins/briefing/`) es solo documentación: el
README es lo único versionado aquí. Para sincronizar el código del plugin
desde la fuente canónica hacia el repo (PowerShell, desde la raíz del repo):

```powershell
Copy-Item "$env:USERPROFILE\.config\opencode\plugins\briefing\*" ".\plugins\briefing\" -Force
```

## Cómo desactivarlo

- **Total (plugin):** definir la variable de entorno `BRIEFING_DISABLED=1`
  antes de lanzar OpenCode. El plugin no hace nada (ni spawn ni preview).
  En PowerShell para una sola sesión:

  ```powershell
  $env:BRIEFING_DISABLED = "1"
  opencode
  ```

  Para quitarlo: `Remove-Item Env:BRIEFING_DISABLED` o cerrar la ventana.
  Para permanentemente, crear la variable de entorno del usuario con ese
  valor en *Sistema → Variables de entorno*.

- **CLI manual:** `node scripts/briefing.js` sigue siendo independiente del
  plugin; el flag `--no-browser` del CLI se ignora (el CLI nunca abre
  navegador), y la previsualización la decide solo el plugin.

## Nota de implementación

La previsualización usa `electron.shell.openPath` desde el `main` del proceso
GUI. No existe API pública de plugin para invocar la tool de agente
`browser.preview` (la previsualización del panel Review); el plugin patrón
`dictado` tampoco llama tools — su interacción externa es el spawn de un
proceso, y `briefing` sigue exactamente ese patrón.
