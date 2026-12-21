/**
 * Funciones para ejecutar a mano desde el editor (desplegable de funciones → Ejecutar).
 */

/** Deja un único activador diario a las 8:00 para runDailyJobAgent. Ejecutar una vez. */
function setupTriggers() {
  deleteTriggersFor_('runDailyJobAgent');
  deleteTriggersFor_('continueJobAgent');
  ScriptApp.newTrigger('runDailyJobAgent').timeBased().atHour(8).everyDays(1).inTimezone(CONFIG.TIMEZONE).create();
  Logger.log('Activador diario creado: runDailyJobAgent a las 8:00.');
}

/** Prueba rápida sin tocar la Sheet: lee una oferta de LinkedIn y la pasa por Gemini y el scoring. */
function testOneOffer() {
  const url = 'https://www.linkedin.com/jobs/view/4493784406';   // Cambia el ID por cualquier oferta
  const textoAlerta = 'Junior Data Analyst – Automation & Reporting\nInPost España\nBarcelona';   // Lo que trae la alerta de Gmail
  const ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
  const cfg = getConfig_(ss);
  const page = fetchOfferText_(url, getSecret_('SERPER_API_KEY', false), cfg, { puesto: 'Junior Data Analyst – Automation & Reporting', empresa: 'InPost España' });
  Logger.log('Texto leído: ' + page.len + ' caracteres · completo: ' + page.completo + ' · fuente: ' + page.fuente);
  Logger.log(truncate_(page.text, 1500));

  const text = [textoAlerta, page.text].filter(Boolean).join('\n\n--- OFERTA ---\n');
  const ext = extractOfferData_({ portal: 'LinkedIn', url: url, text: text }, getSecret_('GEMINI_API_KEY', true));
  if (!ext.ok) { Logger.log('Gemini falló: ' + ext.error); return; }
  if (!page.len) ext.data.es_oferta_concreta = true;
  Logger.log(JSON.stringify(ext.data, null, 2));
  Logger.log(JSON.stringify(scoreOffer_(ext.data, cfg, page.completo), null, 2));
}

/** Diagnóstico de Serper Scrape: qué devuelve exactamente para una oferta de LinkedIn. */
function testScrape() {
  const url = 'https://www.linkedin.com/jobs/view/4493784406';
  const res = UrlFetchApp.fetch('https://scrape.serper.dev', {
    method: 'post', contentType: 'application/json', headers: { 'X-API-KEY': getSecret_('SERPER_API_KEY', true) },
    payload: JSON.stringify({ url: url, includeMarkdown: true }), muteHttpExceptions: true
  });
  Logger.log('HTTP ' + res.getResponseCode());
  const data = JSON.parse(res.getContentText());
  Logger.log('Campos: ' + Object.keys(data).join(', ') + ' · créditos: ' + data.credits);
  Logger.log('Texto: ' + String(data.text || '').length + ' · Markdown: ' + String(data.markdown || '').length);
  const jp = findJobPosting_(data.jsonld);
  Logger.log('JSON-LD JobPosting: ' + (jp ? 'SÍ' : 'NO') + (data.jsonld ? ' · tipos: ' + JSON.stringify(data.jsonld).match(/"@type":"[^"]+"/g) : ''));
  if (jp) Logger.log(truncate_(jobPostingToText_(jp), 1500));
  else Logger.log(truncate_(String(data.markdown || data.text || ''), 3000));
}

/** Prueba de la ingesta sin escribir nada: muestra qué ofertas saldrían de Gmail. */
function testGmailParsing() {
  const threads = GmailApp.search('label:' + CONFIG.GMAIL_LABEL, 0, 3);
  for (const t of threads) {
    const msg = t.getMessages().pop();
    const offers = parseLinkedInAlert_(msg.getPlainBody());
    Logger.log(msg.getSubject() + ' → ' + offers.length + ' ofertas');
    offers.forEach(o => Logger.log('  ' + o.puesto + ' | ' + o.empresa + ' | ' + o.ubicacion + ' | ' + buildJobKey_(o.url)
      + (filterByTitle_(o.puesto) || filterByLocation_(o.ubicacion) ? '  ✗ ' + (filterByTitle_(o.puesto) || filterByLocation_(o.ubicacion)) : '')));
  }
}

/** Rellena la columna Job Key de las filas antiguas del pipeline que no la tengan. */
function backfillJobKeys() {
  const sheet = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID).getSheetByName(CONFIG.SHEETS.PIPELINE);
  const map = getHeaderMap_(sheet, CONFIG.PIPELINE_HEADER_ROW);
  const n = sheet.getLastRow() - CONFIG.PIPELINE_HEADER_ROW;
  if (n <= 0) return;
  const urls = sheet.getRange(CONFIG.PIPELINE_HEADER_ROW + 1, map['URL Oferta'], n, 1).getValues();
  const keysRange = sheet.getRange(CONFIG.PIPELINE_HEADER_ROW + 1, map['Job Key'], n, 1);
  const keys = keysRange.getValues();
  let filled = 0;
  for (let i = 0; i < n; i++) {
    if (!keys[i][0] && urls[i][0]) { keys[i][0] = buildJobKey_(urls[i][0]); filled++; }
  }
  keysRange.setValues(keys);
  Logger.log('Job Keys rellenadas: ' + filled);
}

/** Vuelve a poner en "pendiente" las ofertas de la Cola que acabaron en error. */
function retryQueueErrors() {
  const sheet = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID).getSheetByName(CONFIG.SHEETS.COLA);
  const map = getHeaderMap_(sheet, 1);
  const rows = readObjects_(sheet, 1).filter(r => r['Estado'] === 'error');
  rows.forEach(r => {
    sheet.getRange(r._row, map['Estado']).setValue('pendiente');
    sheet.getRange(r._row, map['Intentos']).setValue(0);
  });
  Logger.log('Ofertas devueltas a pendiente: ' + rows.length);
}
