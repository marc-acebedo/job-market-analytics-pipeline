/**
 * FASE 2 — Ingesta fiable.
 * Gmail y Serper solo recogen candidatas. Todo pasa por la pestaña Cola antes de
 * procesarse, y los correos se marcan como leídos DESPUÉS de guardar sus ofertas.
 */

/**
 * Recoge ofertas nuevas, las filtra y las mete en la Cola.
 * Devuelve estadísticas para el informe de salud.
 */
function ingestToQueue_(ss, cfg, serperKey) {
  const stats = { gmail: 0, serper: 0, ats: 0, nuevas: 0, duplicadas: 0, descartadasFiltros: 0 };

  const gmail = fetchOffersFromGmail_();
  stats.gmail = gmail.offers.length;

  let serper = [];
  if (serperKey) {
    serper = fetchOffersFromSerper_(serperKey, cfg.SERPER_VENTANA);
    stats.serper = serper.length;
  }

  const known = loadKnownKeys_(ss);
  const colaRows = [];
  const descartes = [];
  const seen = new Set();

  for (const offer of gmail.offers.concat(serper)) {
    // Serper a veces devuelve enlaces cifrados de Google (google.com/goto?url=...): se resuelven a la URL real
    let googleJobs = false;
    if (isGoogleRedirect_(offer.url)) {
      const real = resolveRedirect_(offer.url);
      if (real) offer.url = real;
      else googleJobs = true;
    }
    const url = googleJobs ? offer.url : normalizeUrl_(offer.url);
    let key = googleJobs ? '' : (buildJobKey_(url) || ('raw:' + offer.url));

    // Enlace cifrado de Google Empleos que no se puede resolver: la oferta se identifica por
    // empresa + puesto, y al procesarla se busca en otra web (de ahí sale también la URL real)
    if (googleJobs && filterByTitle_(offer.puesto)) {
      descartes.push({ 'Fecha': todayStr_(), 'Job Key': '', 'Portal': offer.portal, 'Empresa': offer.empresa || '',
        'Puesto': offer.puesto || '', 'Ubicación': offer.ubicacion || '', 'URL': offer.url,
        'Capa': 'Título', 'Motivo': filterByTitle_(offer.puesto) });
      continue;
    }
    if (googleJobs) {
      const ck = contentKey_(offer.empresa, offer.puesto);
      if (!ck) {
        descartes.push({ 'Fecha': todayStr_(), 'Job Key': '', 'Portal': offer.portal, 'Empresa': offer.empresa || '',
          'Puesto': offer.puesto || '', 'Ubicación': offer.ubicacion || '', 'URL': offer.url,
          'Capa': 'URL', 'Motivo': 'Enlace de Google sin empresa: no se puede identificar' });
        continue;
      }
      key = 'ct:' + ck;
    }

    if (seen.has(key) || known.has(key)) { stats.duplicadas++; continue; }
    seen.add(key);

    const base = {
      'Fecha': todayStr_(), 'Job Key': key, 'Portal': offer.portal, 'Empresa': offer.empresa || '',
      'Puesto': offer.puesto || '', 'Ubicación': offer.ubicacion || '', 'URL': url || offer.url
    };

    const junk = googleJobs ? '' : isJunkUrl_(url);
    if (junk) { descartes.push(Object.assign(base, { 'Capa': 'URL', 'Motivo': junk })); continue; }

    const byTitle = filterByTitle_(offer.puesto);
    if (byTitle) { descartes.push(Object.assign(base, { 'Capa': 'Título', 'Motivo': byTitle })); continue; }

    const byLocation = filterByLocation_(offer.ubicacion);
    if (byLocation) { descartes.push(Object.assign(base, { 'Capa': 'Ubicación', 'Motivo': byLocation })); continue; }

    colaRows.push({
      'Job Key': key,
      'URL': url,
      'Portal': offer.portal,
      'Fuente': googleJobs ? 'Serper (Google Empleos)' : offer.fuente,
      'Puesto (preliminar)': [offer.puesto, offer.empresa, offer.ubicacion].filter(Boolean).join(' · '),
      'Texto Bruto': truncate_(offer.rawText, 4000),
      'Fecha Ingesta': nowStr_(),
      'Estado': 'pendiente',
      'Intentos': 0
    });
  }

  appendObjects_(ss.getSheetByName(CONFIG.SHEETS.COLA), 1, colaRows);
  appendObjects_(ss.getSheetByName(CONFIG.SHEETS.DESCARTES), 1, descartes);

  // Solo ahora, con todo guardado, se marcan los correos como leídos
  for (const thread of gmail.threads) thread.markRead();

  stats.nuevas = colaRows.length;
  stats.descartadasFiltros = descartes.length;
  return stats;
}

/** Claves ya vistas en el pipeline, la cola y los descartes (para no reprocesar). */
function loadKnownKeys_(ss) {
  const keys = new Set();
  const add = (sheetName, headerRow, colName) => {
    const sheet = ss.getSheetByName(sheetName);
    if (!sheet || sheet.getLastRow() <= headerRow) return;
    const map = getHeaderMap_(sheet, headerRow);
    if (!map[colName]) return;
    sheet.getRange(headerRow + 1, map[colName], sheet.getLastRow() - headerRow, 1)
      .getValues().forEach(r => { if (r[0]) keys.add(String(r[0])); });
  };
  add(CONFIG.SHEETS.PIPELINE, CONFIG.PIPELINE_HEADER_ROW, 'Job Key');
  add(CONFIG.SHEETS.COLA, 1, 'Job Key');
  add(CONFIG.SHEETS.DESCARTES, 1, 'Job Key');

  // Claves calculadas desde el pipeline: por URL (filas antiguas sin Job Key) y por empresa + puesto
  const pipe = ss.getSheetByName(CONFIG.SHEETS.PIPELINE);
  const map = getHeaderMap_(pipe, CONFIG.PIPELINE_HEADER_ROW);
  const n = pipe.getLastRow() - CONFIG.PIPELINE_HEADER_ROW;
  if (n > 0) {
    const rows = pipe.getRange(CONFIG.PIPELINE_HEADER_ROW + 1, 1, n, pipe.getLastColumn()).getValues();
    for (const r of rows) {
      const k = buildJobKey_(r[map['URL Oferta'] - 1]);
      if (k) keys.add(k);
      const ck = contentKey_(r[map['Empresa'] - 1], r[map['Puesto'] - 1]);
      if (ck) keys.add('ct:' + ck);
    }
  }
  return keys;
}

// ---------------- Canal 1: alertas de Gmail ----------------

/**
 * Lee los hilos NO leídos de la etiqueta. No los marca como leídos: lo hace
 * ingestToQueue_ cuando las ofertas ya están guardadas.
 */
function fetchOffersFromGmail_() {
  const result = { offers: [], threads: [] };
  const threads = GmailApp.search('label:' + CONFIG.GMAIL_LABEL + ' is:unread', 0, CONFIG.GMAIL_MAX_THREADS);

  for (const thread of threads) {
    for (const msg of thread.getMessages()) {
      if (!msg.isUnread()) continue;
      const sender = (msg.getFrom() || '').toLowerCase();
      const body = msg.getPlainBody() || '';
      const subject = msg.getSubject() || '';

      let offers;
      if (sender.includes('linkedin')) offers = parseLinkedInAlert_(body);
      else offers = parseGenericAlert_(body, subject, sender);

      offers.forEach(o => { o.fuente = 'Gmail'; });
      result.offers = result.offers.concat(offers);
    }
    result.threads.push(thread);
  }
  return result;
}

/**
 * Las alertas de LinkedIn traen bloques "Puesto / Empresa / Ubicación / Ver anuncio de empleo: URL".
 * Se extraen TODAS las ofertas del correo (antes solo se cogían 5).
 */
function parseLinkedInAlert_(body) {
  const offers = [];
  const noise = /^(hola|te lo enviamos|esta empresa|solicitar|\d+ contactos?|ver todos|empleos similares|nuevos empleos|busca otros|destaca e informa|este email|averigua|recibes|darse de baja|gestionar|ayuda|©|linkedin y el logotipo|-{5,}|\d+ antiguos? alumnos?|se ha (unido|publicado)|promocionado|f[aá]cil de solicitar)/i;
  let buffer = [];

  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^-{5,}$/.test(line)) { buffer = []; continue; }

    const urlMatch = line.match(/https?:\/\/\S*linkedin\.com\/(?:comm\/)?jobs\/view\/\d+\S*/i);
    if (urlMatch) {
      if (/^ver anuncio/i.test(line)) {
        const info = buffer.slice(-3);
        offers.push({
          portal: 'LinkedIn',
          puesto: info[0] || '',
          empresa: info[1] || '',
          ubicacion: info[2] || '',
          url: urlMatch[0],
          rawText: info.join('\n')
        });
      }
      // Una URL en línea de cabecera ("Empleos similares a X https://...") es la oferta que ya viste: se ignora
      buffer = [];
      continue;
    }
    if (!noise.test(line) && !/https?:\/\//i.test(line)) buffer.push(line);
  }
  return offers;
}

/** Otras alertas (InfoJobs, Indeed, JobTeaser...): enlaces a ofertas sin estructura conocida. */
function parseGenericAlert_(body, subject, sender) {
  const urls = body.match(/https?:\/\/[^\s"'<>)\]]+/g) || [];
  const jobLike = /(\/jobs\/view\/|infojobs\.net\/.*\/of-i|indeed\.[a-z.]+\/(rc\/clk|viewjob|pagead)|jobteaser\.com\/.*\/job-offers\/|welcometothejungle\.com\/.*\/jobs\/)/i;
  const portal = sender.includes('infojobs') ? 'InfoJobs' : sender.includes('indeed') ? 'Indeed'
    : sender.includes('jobteaser') ? 'JobTeaser' : 'Gmail';
  const unique = Array.from(new Set(urls.filter(u => jobLike.test(u))));
  return unique.map(u => ({
    portal: portalFromUrl_(u, portal), puesto: '', empresa: '', ubicacion: '',
    url: u, rawText: 'Asunto: ' + subject
  }));
}

// ---------------- Canal 2: Serper ----------------

function fetchOffersFromSerper_(serperKey, window) {
  const results = [];
  for (const query of CONFIG.SERPER_QUERIES) {
    try {
      const response = UrlFetchApp.fetch('https://google.serper.dev/search', {
        method: 'post',
        contentType: 'application/json',
        headers: { 'X-API-KEY': serperKey },
        payload: JSON.stringify({ q: query, gl: 'es', hl: 'es', num: 10, tbs: window || 'qdr:w' }),
        muteHttpExceptions: true
      });
      if (response.getResponseCode() !== 200) {
        Logger.log('Serper respondió ' + response.getResponseCode() + ': ' + truncate_(response.getContentText(), 200));
        continue;
      }
      const data = JSON.parse(response.getContentText());
      for (const item of (data.organic || [])) {
        const parsed = parseSerperTitle_(item.title);
        results.push({
          portal: portalFromUrl_(item.link, 'Web'),
          fuente: 'Serper',
          puesto: parsed.puesto,
          empresa: parsed.empresa,
          ubicacion: parsed.ubicacion,
          url: item.link,
          rawText: (item.title || '') + '\n' + (item.snippet || '')
        });
      }
    } catch (e) {
      Logger.log('Error en Serper: ' + e.message);
    }
  }
  return results;
}

/**
 * Saca puesto, empresa y ciudad de los títulos de Google:
 *   "Data Analyst Junior en Prenomics — Barcelona"   (formato de Google Empleos)
 *   "Criteo hiring Data Analyst Intern in Barcelona, Catalonia, Spain | LinkedIn"
 *   "Data Analyst Intern - Criteo - LinkedIn"
 */
function parseSerperTitle_(title) {
  const t = String(title || '').replace(/\s*\|\s*LinkedIn\s*$/i, '').trim();
  let m;
  if ((m = t.match(/^(.+?) en (.+?)(?:\s+[—–-]\s+(.+))?$/))) return { puesto: m[1].trim(), empresa: m[2].trim(), ubicacion: (m[3] || '').trim() };
  if ((m = t.match(/^(.+?) hiring (.+?) in (.+)$/i))) return { puesto: m[2].trim(), empresa: m[1].trim(), ubicacion: m[3].trim() };
  if ((m = t.match(/^(.+?) at (.+?)(?:\s+[—–-]\s+(.+))?$/))) return { puesto: m[1].trim(), empresa: m[2].replace(/\.\.\.$/, '').trim(), ubicacion: (m[3] || '').trim() };
  const parts = t.split(/\s[-|–—]\s/);
  return { puesto: parts[0].replace(/\s*\(.*?\)\s*$/, '').trim(), empresa: parts.length > 2 ? parts[1].trim() : '', ubicacion: '' };
}

function isGoogleRedirect_(url) {
  return /google\.[a-z.]+\/(goto|url)\b/i.test(String(url || ''));
}

/** Sigue una redirección sin descargar el destino. Devuelve la URL final o '' si no se puede. */
function resolveRedirect_(url) {
  try {
    const res = UrlFetchApp.fetch(url, { followRedirects: false, muteHttpExceptions: true });
    const headers = res.getHeaders();
    const location = headers.Location || headers.location;
    if (location && !/google\.[a-z.]+\//i.test(location)) return location;
    const body = res.getContentText();
    const m = body.match(/(?:url=|href=["']|location(?:\.href)?\s*=\s*["'])(https?:\/\/(?![a-z.]*google\.)[^"'<>\s]+)/i);
    if (m) return decodeURIComponentSafe_(m[1].replace(/&amp;/g, '&'));
  } catch (e) {
    Logger.log('No se pudo resolver la redirección: ' + e.message);
  }
  return '';
}
