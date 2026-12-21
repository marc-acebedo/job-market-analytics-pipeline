/**
 * FASE 6 — Procesamiento de la Cola por lotes.
 * Lee la oferta completa, extrae datos con Gemini, puntúa en código y escribe en el pipeline.
 * Si algo falla, la oferta se queda en la Cola y se reintenta (hasta MAX_INTENTOS).
 */

function processQueue_(ss, cfg, geminiKey, serperKey, startTime) {
  const stats = { evaluadas: 0, aplicar: 0, revisar: 0, descartadas: 0, errores: 0, duplicadas: 0, topPrepared: [], toReview: [] };

  const colaSheet = ss.getSheetByName(CONFIG.SHEETS.COLA);
  const colaMap = getHeaderMap_(colaSheet, 1);
  const pending = readObjects_(colaSheet, 1).filter(r => r['Estado'] === 'pendiente');
  if (!pending.length) return stats;

  const pipeSheet = ss.getSheetByName(CONFIG.SHEETS.PIPELINE);
  const pipeMap = getHeaderMap_(pipeSheet, CONFIG.PIPELINE_HEADER_ROW);
  requireHeaders_(pipeMap, ['ID Oferta', 'Fecha Detección', 'Portal', 'Empresa', 'Puesto', 'Score Total', 'Estado', 'URL Oferta', 'Job Key'], CONFIG.SHEETS.PIPELINE);
  const pipeWidth = pipeSheet.getLastColumn();
  const contentKeys = loadContentKeys_(pipeSheet, pipeMap);
  const descartesSheet = ss.getSheetByName(CONFIG.SHEETS.DESCARTES);
  const today = todayStr_();

  const updateCola = (rowNum, values) => {
    for (const [name, value] of Object.entries(values)) {
      if (colaMap[name]) colaSheet.getRange(rowNum, colaMap[name]).setValue(value);
    }
  };

  let processed = 0;
  for (const item of pending) {
    if (processed >= cfg.MAX_OFERTAS_LOTE) break;
    if (Date.now() - startTime > CONFIG.MAX_RUNTIME_MS) { Logger.log('Freno de tiempo: el resto queda en la Cola.'); break; }
    processed++;

    const intentos = (Number(item['Intentos']) || 0) + 1;
    const url = item['URL'];
    const prelim = String(item['Puesto (preliminar)'] || '').split(' · ');
    const page = fetchOfferText_(url, serperKey, cfg, { puesto: prelim[0] || '', empresa: prelim[1] || '' });
    // Si la oferta venía de un enlace cifrado de Google y se encontró en otra web, se guarda esa URL
    let urlOferta = isGoogleRedirect_(url) && page.url ? page.url : url;
    const offer = {
      portal: item['Portal'],
      url: url,
      text: [item['Texto Bruto'], page.text].filter(Boolean).join('\n\n--- OFERTA ---\n')
    };

    const extraction = extractOfferData_(offer, geminiKey);
    if (!extraction.ok) {
      const finalError = intentos >= cfg.MAX_INTENTOS;
      updateCola(item._row, { 'Intentos': intentos, 'Último Error': extraction.error, 'Estado': finalError ? 'error' : 'pendiente' });
      if (finalError) stats.errores++;
      continue;
    }
    let d = extraction.data;

    // La web encontrada en el plan B era un listado y no la oferta: se evalúa solo con lo que trae la alerta
    if (d.es_oferta_concreta === false && /^Otra web/.test(page.fuente)) {
      const retry = extractOfferData_({ portal: offer.portal, url: url, text: item['Texto Bruto'] || '' }, geminiKey);
      if (retry.ok) {
        d = retry.data;
        page.completo = false;
        page.fuente += ' (era un listado; evaluada con el resumen)';
        page.url = '';
        urlOferta = url;
      }
    }
    // Si no se pudo leer la página, el poco texto no basta para decir que "no es una oferta":
    // la URL viene de una alerta o tiene ID de portal, así que se da por buena.
    if ((!page.completo || isGoogleRedirect_(url)) && String(item['Job Key']).indexOf('url:') !== 0) d.es_oferta_concreta = true;
    // Si Gemini no sacó empresa o puesto (texto muy pobre), se usan los de la alerta o de Google
    if (!d.empresa && prelim[1]) d.empresa = prelim[1];
    if (!d.puesto && prelim[0]) d.puesto = prelim[0];

    // Segunda deduplicación: misma empresa y mismo puesto ya en el pipeline
    const cKey = contentKey_(d.empresa, d.puesto);
    if (cKey && contentKeys.has(cKey)) {
      stats.duplicadas++;
      updateCola(item._row, { 'Intentos': intentos, 'Estado': 'procesada', 'Último Error': 'Duplicado: ' + d.empresa + ' · ' + d.puesto, 'Fecha Procesada': nowStr_() });
      continue;
    }

    const result = scoreOffer_(d, cfg, page.completo);
    stats.evaluadas++;

    const notas = (result.ko ? '[KO: ' + result.ko + '] ' : '') + (d.resumen || '') + ' [Texto: ' + page.fuente + ']';
    const rowNum = Math.max(pipeSheet.getLastRow(), CONFIG.PIPELINE_HEADER_ROW) + 1;
    const row = rowFromObject_(pipeMap, {
      'ID Oferta': 'OFE-' + today.replace(/-/g, '') + '-' + String(rowNum - CONFIG.PIPELINE_HEADER_ROW).padStart(3, '0'),
      'Fecha Detección': today,
      'Portal': item['Portal'],
      'Empresa': d.empresa,
      'Puesto': d.puesto,
      'Ubicación': d.ubicacion || d.zona,
      'Modalidad': d.modalidad,
      'Score Total': result.score,
      'Desglose Score': result.desglose,
      'Estado': result.estado,
      'URL Oferta': urlOferta,
      'Notas IA': notas,
      'Job Key': item['Job Key'],
      'Longitud Texto': page.len,
      'Texto Completo': page.completo ? 'Sí' : 'No',
      'Stack': (d.stack || []).join(' · '),
      'Sector': d.sector,
      'Seniority': d.seniority,
      'Años Mín.': Number(d.anos_experiencia_min) || 0,
      'Convenio Prácticas': d.convenio_practicas,
      'Salario': d.salario,
      'Idioma': d.idioma_requerido,
      'Mi Decisión': result.estado === 'Descartada' ? '' : 'Pendiente'
    }, pipeWidth);
    pipeSheet.getRange(rowNum, 1, 1, pipeWidth).setValues([row]);
    if (cKey) contentKeys.add(cKey);

    if (result.estado === 'Descartada') {
      stats.descartadas++;
      appendObjects_(descartesSheet, 1, [{
        'Fecha': today, 'Job Key': item['Job Key'], 'Portal': item['Portal'], 'Empresa': d.empresa, 'Puesto': d.puesto,
        'Ubicación': d.ubicacion || d.zona, 'URL': urlOferta,
        'Capa': result.ko ? 'Knockout' : 'Score',
        'Motivo': result.ko || ('Score ' + result.score + ' (' + result.desglose + ')')
      }]);
    } else if (result.estado === 'Aplicar') {
      stats.aplicar++;
      stats.topPrepared.push({ empresa: d.empresa, puesto: d.puesto, score: result.score, modalidad: d.modalidad, url: urlOferta });
    } else {
      stats.revisar++;
      stats.toReview.push({ empresa: d.empresa, puesto: d.puesto, score: result.score, url: urlOferta, motivo: result.motivos.join(', ') });
    }

    updateCola(item._row, { 'Intentos': intentos, 'Estado': 'procesada', 'Último Error': '', 'Fecha Procesada': nowStr_() });
    Utilities.sleep(2000);   // Pausa entre ofertas para no provocar el límite de LinkedIn
  }
  return stats;
}

function loadContentKeys_(pipeSheet, pipeMap) {
  const keys = new Set();
  const lastRow = pipeSheet.getLastRow();
  if (lastRow <= CONFIG.PIPELINE_HEADER_ROW) return keys;
  const n = lastRow - CONFIG.PIPELINE_HEADER_ROW;
  const empresas = pipeSheet.getRange(CONFIG.PIPELINE_HEADER_ROW + 1, pipeMap['Empresa'], n, 1).getValues();
  const puestos = pipeSheet.getRange(CONFIG.PIPELINE_HEADER_ROW + 1, pipeMap['Puesto'], n, 1).getValues();
  for (let i = 0; i < n; i++) {
    const k = contentKey_(empresas[i][0], puestos[i][0]);
    if (k) keys.add(k);
  }
  return keys;
}

function pendingCount_(ss) {
  const sheet = ss.getSheetByName(CONFIG.SHEETS.COLA);
  return readObjects_(sheet, 1).filter(r => r['Estado'] === 'pendiente').length;
}

// ---------------- Lectura de la oferta completa ----------------

/**
 * Devuelve { text, len, completo, fuente }.
 *
 * LinkedIn no entrega la descripción a servidores sin sesión (el endpoint de invitado da 429 y
 * Serper Scrape solo trae la cabecera y "empleos similares"). Por eso, para LinkedIn:
 *   1. Endpoint de invitado (gratis; a veces funciona)
 *   2. Buscar la MISMA oferta en otra web (web de la empresa, ATS, portales) con Serper y leerla allí
 *   3. Snippet de Google (solo un resumen: la oferta se queda como mucho en Revisar)
 * Resto de webs: descarga directa → (Serper Scrape si USAR_SERPER_SCRAPE = Sí) → snippet.
 */
function fetchOfferText_(url, serperKey, cfg, hint) {
  const li = String(url).match(/linkedin\.com\/jobs\/view\/(\d+)/i);
  const done = (text, fuente) => ({ text: text, len: text.length, completo: text.length >= cfg.TEXTO_MIN_CARACTERES, fuente: fuente });

  // 1. Descarga directa (no con los enlaces cifrados de Google, que no llevan a la oferta)
  if (!isGoogleRedirect_(url)) {
    const direct = fetchPageText_(li ? 'https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/' + li[1] : url);
    if (direct.text) return done(direct.text, (li ? 'LinkedIn invitado' : 'Directa') + direct.via);
  }

  if (!serperKey) return done('', 'Ninguna');

  // 2a. LinkedIn (o cualquier web sin texto): la misma oferta publicada en otra web
  let snippets = '';
  if (hint && hint.puesto) {
    const elsewhere = findOfferElsewhere_(hint.puesto, hint.empresa, serperKey);
    if (elsewhere.match) {
      const found = done(elsewhere.match.text, 'Otra web: ' + elsewhere.match.host);
      found.url = elsewhere.match.url;
      return found;
    }
    snippets = elsewhere.snippets;
  }

  // 2b. Otras webs: Serper Scrape (6 créditos por llamada, desactivado por defecto)
  if (!li && String(cfg.USAR_SERPER_SCRAPE).toLowerCase() === 'sí') {
    const scraped = serperScrape_(url, serperKey);
    if (scraped) return done(scraped.text, 'Serper Scrape' + scraped.via);
  }

  // 3. Snippets de Google (de la búsqueda anterior, o buscando la propia oferta)
  if (!snippets) {
    const q = li ? 'site:linkedin.com/jobs/view ' + li[1] : '"' + url + '"';
    snippets = serperSearch_(q, serperKey, 3).map(o => (o.title || '') + ' — ' + (o.snippet || '')).join('\n');
  }
  return { text: snippets, len: snippets.length, completo: false, fuente: snippets ? 'Snippet Google' : 'Ninguna' };
}

/** Descarga una página y devuelve { text, via } con la oferta (JSON-LD si existe; si no, el texto limpio). */
function fetchPageText_(url) {
  try {
    const options = {
      muteHttpExceptions: true,
      followRedirects: true,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8'
      }
    };
    let response = UrlFetchApp.fetch(url, options);
    // LinkedIn limita por ráfagas (429): un segundo intento tras unos segundos suele funcionar
    if (response.getResponseCode() === 429) {
      Utilities.sleep(5000);
      response = UrlFetchApp.fetch(url, options);
    }
    const code = response.getResponseCode();
    if (code < 200 || code >= 300) { Logger.log('Descarga ' + code + ' en ' + url); return { text: '' }; }
    const html = response.getContentText();
    const fromJsonLd = jobPostingToText_(findJobPosting_(extractJsonLdFromHtml_(html)));
    if (fromJsonLd.length >= 400) return { text: truncate_(fromJsonLd, 9000), via: ' (JSON-LD)' };
    const clean = stripPageNoise_(htmlToText_(html));
    const lower = clean.toLowerCase();
    const loginWall = lower.includes('sign in to view more') || lower.includes('inicia sesión para ver');
    if (!loginWall && clean.length >= 400) return { text: truncate_(clean, 9000), via: '' };
  } catch (e) {
    Logger.log('No se pudo descargar ' + url + ': ' + e.message);
  }
  return { text: '' };
}

/**
 * Busca la misma oferta fuera de LinkedIn (1 búsqueda de Serper) y la lee directamente.
 * Solo la acepta si la página contiene el puesto y la empresa.
 */
function findOfferElsewhere_(puesto, empresa, serperKey) {
  // Empresa sin comillas y solo sus primeras palabras: "Volkswagen Group España Distribución" → Volkswagen Group
  const empresaCorta = String(empresa || '').split(/[|·,(]/)[0].trim().split(/\s+/).slice(0, 2).join(' ');
  const q = '"' + puesto + '" ' + empresaCorta + ' -site:linkedin.com';
  const all = serperSearch_(q, serperKey, 6);
  const snippets = all.slice(0, 3).map(o => (o.title || '') + ' — ' + (o.snippet || '')).join('\n');
  const results = all
    .filter(r => r.link && !/linkedin\.com|glassdoor\.|facebook\.com|instagram\.com|twitter\.com|x\.com\/|google\.[a-z.]+\/(goto|url)/i.test(r.link) && !isJunkUrl_(r.link));

  const titleWords = normText_(puesto).split(' ').filter(w => w.length > 2);
  const companyWord = normText_(empresa).split(' ')[0] || '';
  let tries = 0;
  for (const r of results) {
    if (tries++ >= 3) break;
    const page = fetchPageText_(r.link);
    if (!page.text || page.text.length < 600) continue;
    const norm = normText_(page.text);
    const hits = titleWords.filter(w => norm.includes(w)).length;
    if (titleWords.length && hits / titleWords.length >= 0.7 && (!companyWord || norm.includes(companyWord))) {
      return { match: { text: page.text, url: r.link, host: r.link.replace(/^https?:\/\/(www\.)?/, '').split('/')[0] }, snippets: snippets };
    }
  }
  return { match: null, snippets: snippets };
}

function serperSearch_(q, serperKey, num) {
  try {
    const res = UrlFetchApp.fetch('https://google.serper.dev/search', {
      method: 'post', contentType: 'application/json', headers: { 'X-API-KEY': serperKey },
      payload: JSON.stringify({ q: q, gl: 'es', hl: 'es', num: num || 5 }), muteHttpExceptions: true
    });
    if (res.getResponseCode() !== 200) return [];
    return JSON.parse(res.getContentText()).organic || [];
  } catch (e) {
    Logger.log('Búsqueda Serper falló: ' + e.message);
    return [];
  }
}

function serperScrape_(url, serperKey) {
  try {
    const res = UrlFetchApp.fetch('https://scrape.serper.dev', {
      method: 'post', contentType: 'application/json', headers: { 'X-API-KEY': serperKey },
      payload: JSON.stringify({ url: url }), muteHttpExceptions: true
    });
    if (res.getResponseCode() !== 200) return null;
    const data = JSON.parse(res.getContentText());
    const fromJsonLd = jobPostingToText_(findJobPosting_(data.jsonld));
    if (fromJsonLd.length >= 400) return { text: truncate_(fromJsonLd, 9000), via: ' (JSON-LD)' };
    const text = stripPageNoise_(String(data.text || '').trim());
    return text.length >= 400 ? { text: truncate_(text, 9000), via: '' } : null;
  } catch (e) {
    return null;
  }
}

// ---------------- JSON-LD (schema.org JobPosting) ----------------

/** Saca los bloques <script type="application/ld+json"> de un HTML. */
function extractJsonLdFromHtml_(html) {
  const blocks = [];
  const re = /<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(String(html || '')))) {
    try { blocks.push(JSON.parse(m[1].trim())); } catch (e) { /* bloque mal formado: se ignora */ }
  }
  return blocks;
}

/** Busca un objeto JobPosting dentro de lo que venga (objeto, lista o @graph). */
function findJobPosting_(node, depth) {
  depth = depth || 0;
  if (!node || depth > 5) return null;
  if (typeof node === 'string') { try { return findJobPosting_(JSON.parse(node), depth + 1); } catch (e) { return null; } }
  if (Array.isArray(node)) {
    for (const n of node) { const f = findJobPosting_(n, depth + 1); if (f) return f; }
    return null;
  }
  if (typeof node === 'object') {
    const type = [].concat(node['@type'] || []).join(',');
    if (/JobPosting/i.test(type)) return node;
    for (const key of ['@graph', 'mainEntity', 'itemListElement']) {
      const f = findJobPosting_(node[key], depth + 1);
      if (f) return f;
    }
  }
  return null;
}

/** Convierte un JobPosting en texto legible para Gemini. */
function jobPostingToText_(jp) {
  if (!jp) return '';
  const org = jp.hiringOrganization && (jp.hiringOrganization.name || jp.hiringOrganization);
  const locs = [].concat(jp.jobLocation || []).map(l => {
    const a = (l && l.address) || {};
    return [a.addressLocality, a.addressRegion, a.addressCountry && (a.addressCountry.name || a.addressCountry)].filter(Boolean).join(', ');
  }).filter(Boolean).join(' / ');
  const exp = jp.experienceRequirements && (jp.experienceRequirements.monthsOfExperience
    ? jp.experienceRequirements.monthsOfExperience + ' meses de experiencia' : jp.experienceRequirements);
  const salary = jp.baseSalary && jp.baseSalary.value
    ? [jp.baseSalary.value.minValue, jp.baseSalary.value.maxValue].filter(Boolean).join(' - ') + ' ' + (jp.baseSalary.currency || '') : '';
  const lines = [
    jp.title && 'Puesto: ' + jp.title,
    org && typeof org === 'string' && 'Empresa: ' + org,
    locs && 'Ubicación: ' + locs,
    jp.jobLocationType && 'Tipo de ubicación: ' + jp.jobLocationType,
    jp.employmentType && 'Jornada: ' + [].concat(jp.employmentType).join(', '),
    exp && typeof exp !== 'object' && 'Experiencia: ' + exp,
    salary && 'Salario: ' + salary,
    jp.datePosted && 'Publicada: ' + jp.datePosted,
    // Doble pasada: algunas webs guardan la descripción con el HTML escapado (&lt;p&gt;)
    'Descripción:\n' + htmlToText_(htmlToText_(jp.description || ''))
  ].filter(Boolean);
  return jp.description ? lines.join('\n') : '';
}

/** Quita lo que no es la oferta: "empleos similares", "la gente también vio", pies de página... */
function stripPageNoise_(text) {
  const cut = String(text || '').search(/\n\s*(\* )?(similar jobs|people also viewed|empleos similares|otros usuarios también|explore collaborative articles|more searches|referrals increase your chances|sign in to create job alert|get notified about new)/i);
  return (cut > 0 ? text.substring(0, cut) : text).trim();
}

function htmlToText_(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<(br|\/p|\/li|\/h\d|\/div)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}
