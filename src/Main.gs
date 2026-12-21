/**
 * DATA ANALYTICS JOB AGENT v2 — Marc Acebedo Boix
 *
 * Flujo diario:
 *   runDailyJobAgent (trigger 8:00)
 *     1. ingestToQueue_   → Gmail + Serper → filtros sin coste → pestaña Cola
 *     2. processQueue_    → texto completo → Gemini extrae → scoreOffer_ puntúa → Ofertas_Pipeline
 *     3. si queda cola    → programa continueJobAgent en 2 min (hasta MAX_CONTINUACIONES)
 *     4. al terminar      → fila en Salud + correo resumen (siempre)
 *
 * Archivos: Config · Utils · Filtros · Ingesta · Gemini · Scoring · Procesamiento · Docs · Reporting · Mantenimiento
 */

const DAY_STATS_KEY = 'DAY_STATS';

/** Ejecución diaria principal (la que lanza el activador de las 8:00). */
function runDailyJobAgent() {
  runAgent_(true);
}

/** Continuación automática cuando la cola no se terminó en la primera ejecución. */
function continueJobAgent() {
  deleteTriggersFor_('continueJobAgent');
  runAgent_(false);
}

function runAgent_(isFirstRunOfDay) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) { Logger.log('Ya hay una ejecución en marcha.'); return; }

  const startTime = Date.now();
  try {
    const geminiKey = getSecret_('GEMINI_API_KEY', true);
    const serperKey = getSecret_('SERPER_API_KEY', false);
    const ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
    const cfg = getConfig_(ss);

    const day = isFirstRunOfDay ? newDayStats_() : loadDayStats_();

    let ingest = {};
    if (isFirstRunOfDay) {
      ingest = ingestToQueue_(ss, cfg, serperKey);
      mergeStats_(day, ingest);
    }

    const processed = processQueue_(ss, cfg, geminiKey, serperKey, startTime);
    mergeStats_(day, processed);

    const pendientes = pendingCount_(ss);
    const runStats = newDayStats_();
    mergeStats_(runStats, ingest);
    mergeStats_(runStats, processed);
    const canContinue = pendientes > 0 && day.continuaciones < cfg.MAX_CONTINUACIONES;

    if (canContinue) {
      day.continuaciones++;
      saveDayStats_(day);
      writeHealthRow_(ss, runStats, Math.round((Date.now() - startTime) / 1000), pendientes, ['Continúa en 2 min (' + day.continuaciones + '/' + cfg.MAX_CONTINUACIONES + ')']);
      ScriptApp.newTrigger('continueJobAgent').timeBased().after(2 * 60 * 1000).create();
      Logger.log('Quedan ' + pendientes + ' en cola. Continuación programada.');
      return;
    }

    const avisos = buildWarnings_(ss, cfg, day, pendientes);
    writeHealthRow_(ss, runStats, Math.round((Date.now() - startTime) / 1000), pendientes, avisos);
    sendDailySummaryEmail_(cfg, day, avisos, pendientes);
    PropertiesService.getScriptProperties().deleteProperty(DAY_STATS_KEY);
    Logger.log('Ejecución completada en ' + Math.round((Date.now() - startTime) / 1000) + ' s.');
  } catch (e) {
    Logger.log('ERROR: ' + e.stack);
    GmailApp.sendEmail(CONFIG.USER_EMAIL, '❌ Job Agent: la ejecución ha fallado', 'Error: ' + e.message + '\n\n' + e.stack);
    throw e;
  } finally {
    lock.releaseLock();
  }
}

// ---------- Estadísticas acumuladas del día (entre continuaciones) ----------

function newDayStats_() {
  return { gmail: 0, serper: 0, ats: 0, nuevas: 0, duplicadas: 0, descartadasFiltros: 0, evaluadas: 0,
    aplicar: 0, revisar: 0, descartadas: 0, errores: 0, topPrepared: [], toReview: [], continuaciones: 0 };
}

function loadDayStats_() {
  const raw = PropertiesService.getScriptProperties().getProperty(DAY_STATS_KEY);
  return raw ? JSON.parse(raw) : newDayStats_();
}

function saveDayStats_(day) {
  PropertiesService.getScriptProperties().setProperty(DAY_STATS_KEY, JSON.stringify(day));
}

function mergeStats_(day, s) {
  for (const [k, v] of Object.entries(s || {})) {
    if (typeof v === 'number') day[k] = (day[k] || 0) + v;
    else if (Array.isArray(v)) day[k] = (day[k] || []).concat(v);
  }
}

function deleteTriggersFor_(handler) {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === handler)
    .forEach(t => ScriptApp.deleteTrigger(t));
}
