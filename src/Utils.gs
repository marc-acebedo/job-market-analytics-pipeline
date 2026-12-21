/**
 * Utilidades: URLs, claves de oferta, texto y acceso a la Sheet por nombre de cabecera.
 */

// Parámetros de seguimiento que se eliminan de las URLs (el resto se conserva)
const TRACKING_PARAMS_REGEX = /^(utm_.*|trk|trkemail|trackingid|refid|lipi|midtoken|midsig|eid|otptoken|loid|gclid|fbclid|mc_cid|mc_eid|ref|src|source|origin|from|position|pagenum|currentjobid|alternatechannel|eblid|_hs.*|gh_src|lever-source|lever-origin)$/i;

/** Devuelve la URL canónica de una oferta (sin parámetros de seguimiento). */
function normalizeUrl_(rawUrl) {
  if (!rawUrl) return '';
  let url = String(rawUrl).trim().replace(/[)\].,;]+$/, '');
  if (!/^https?:\/\//i.test(url)) return '';
  url = url.replace(/#.*$/, '');

  // LinkedIn: siempre la misma forma, venga de alerta (/comm/) o de Google (slug-ID)
  const li = url.match(/linkedin\.com\/(?:comm\/)?jobs\/view\/(?:[^/?#]*?-)?(\d{8,})/i);
  if (li) return 'https://www.linkedin.com/jobs/view/' + li[1];

  // Indeed: el ID va en el parámetro jk, que NO se puede perder
  const jk = url.match(/indeed\.[a-z.]+\/.*[?&](?:jk|vjk)=([a-f0-9]+)/i);
  if (jk) return 'https://es.indeed.com/viewjob?jk=' + jk[1];

  const qIndex = url.indexOf('?');
  if (qIndex === -1) return url.replace(/\/+$/, '');
  const base = url.substring(0, qIndex).replace(/\/+$/, '');
  const kept = url.substring(qIndex + 1).split('&').filter(p => {
    const name = decodeURIComponentSafe_(p.split('=')[0]);
    return name && !TRACKING_PARAMS_REGEX.test(name);
  });
  return kept.length ? base + '?' + kept.join('&') : base;
}

/** Clave única de oferta: ID del portal si existe; si no, la URL normalizada. */
function buildJobKey_(url) {
  const u = normalizeUrl_(url);
  if (!u) return '';
  let m;
  if ((m = u.match(/linkedin\.com\/jobs\/view\/(\d+)/i))) return 'li:' + m[1];
  if ((m = u.match(/indeed\.[a-z.]+\/viewjob\?jk=([a-f0-9]+)/i))) return 'in:' + m[1];
  if ((m = u.match(/infojobs\.net\/.*\/of-i([a-z0-9]+)/i))) return 'ij:' + m[1].toLowerCase();
  if ((m = u.match(/greenhouse\.io\/.*\/jobs\/(\d+)/i))) return 'gh:' + m[1];
  if ((m = u.match(/[?&]gh_jid=(\d+)/i))) return 'gh:' + m[1];
  if ((m = u.match(/lever\.co\/[^/]+\/([a-f0-9-]{36})/i))) return 'lv:' + m[1];
  if ((m = u.match(/ashbyhq\.com\/[^/]+\/([a-f0-9-]{36})/i))) return 'ab:' + m[1];
  if ((m = u.match(/smartrecruiters\.com\/[^/]+\/(\d{9,})/i))) return 'sr:' + m[1];
  if ((m = u.match(/myworkdayjobs\.com\/.*_((?:JR|R|REQ)[-_]?\d+)/i))) return 'wd:' + m[1].toUpperCase();
  return 'url:' + u.replace(/^https?:\/\/(www\.)?/i, '').toLowerCase();
}

/** URLs que no son una oferta concreta (búsquedas, listados, agregadores, redirecciones). */
function isJunkUrl_(url) {
  const u = String(url || '').toLowerCase();
  if (!u) return 'URL vacía';
  const rules = [
    [/linkedin\.com\/(comm\/)?jobs\/(search|collections)/, 'Búsqueda de LinkedIn'],
    [/indeed\.[a-z.]+\/(q-|jobs\b|viewjob\/?$|m\/?$|empleos)/, 'Listado de Indeed'],
    [/infojobs\.net\/(ofertas-trabajo|jobsearch)/, 'Listado de InfoJobs'],
    [/glassdoor\.[a-z.]+\/job\/.*srch/, 'Búsqueda de Glassdoor'],
    [/(google\.[a-z.]+\/(goto|url|search)|bing\.com\/)/, 'Redirección de buscador'],
    [/github\.com\//, 'Repositorio, no es una oferta'],
    [/(substack\.com|medium\.com|\/blog\/)/, 'Artículo o newsletter'],
    [/roleford\.com\/jobs\/[a-z-]+\/?$/, 'Listado de agregador'],
    [/(teamtailor\.com|lever\.co|greenhouse\.io|smartrecruiters\.com)\/?(jobs)?\/?$/, 'Portada del portal, no una oferta'],
    [/talent\.com\/view\/?$/, 'Enlace de agregador sin ID'],
    [/linkedin\.com\/posts\//, 'Publicación de LinkedIn, no una oferta'],
    [/myworkdayjobs\.com\/.*refreshfacet/, 'Filtro de Workday, no una oferta'],
    [/\/careers\/(apply|jobs)?\/?$/, 'Portada de empleo, no una oferta'],
    [/^https?:\/\/[^/]+\/(jobs|empleos|ofertas|careers|vacantes)\/?$/, 'Portada de empleo, no una oferta'],
    [/\/(cursos?|courses?|formacion|masters?|bootcamp)\//, 'Curso o formación, no una oferta'],
    [/welcomekit\.co\/companies\/[^/]+\/?$|welcometothejungle\.com\/[a-z]{2}\/companies\/[^/]+\/?$/, 'Página de empresa, no una oferta']
  ];
  for (const [regex, reason] of rules) if (regex.test(u)) return reason;
  return '';
}

function portalFromUrl_(url, fallback) {
  const u = String(url || '').toLowerCase();
  if (u.includes('linkedin.com')) return 'LinkedIn';
  if (u.includes('infojobs.net')) return 'InfoJobs';
  if (u.includes('indeed.')) return 'Indeed';
  if (u.includes('jobteaser.com')) return 'JobTeaser';
  if (u.includes('welcometothejungle.com')) return 'Welcome to the Jungle';
  return fallback || 'Web';
}

/** Texto normalizado para comparar (minúsculas, sin tildes ni símbolos, sin "(m/f/d)"). */
function normText_(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/\((h|m|f|d|x|w)(\/(h|m|f|d|x|w))+\)/g, ' ')
    .replace(/\b(s\.?a\.?u?|s\.?l\.?u?|inc|ltd|gmbh|group|espana|spain)\b\.?/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Segunda clave de deduplicación: misma empresa + mismo puesto. */
function contentKey_(empresa, puesto) {
  const e = normText_(empresa), p = normText_(puesto);
  return e && p ? e + '|' + p : '';
}

function decodeURIComponentSafe_(s) {
  try { return decodeURIComponent(s); } catch (e) { return s; }
}

function todayStr_() {
  return Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd');
}

function nowStr_() {
  return Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd HH:mm');
}

function truncate_(s, n) {
  s = String(s || '');
  return s.length > n ? s.substring(0, n) : s;
}

// ---------- Acceso a la Sheet por nombre de cabecera ----------

/** Mapa { 'Nombre cabecera': índiceColumna (1-based) } de una pestaña. */
function getHeaderMap_(sheet, headerRow) {
  const lastCol = sheet.getLastColumn();
  const headers = sheet.getRange(headerRow, 1, 1, lastCol).getValues()[0];
  const map = {};
  headers.forEach((h, i) => { if (h !== '') map[String(h).trim()] = i + 1; });
  return map;
}

function requireHeaders_(map, names, sheetName) {
  const missing = names.filter(n => !map[n]);
  if (missing.length) throw new Error('Faltan columnas en ' + sheetName + ': ' + missing.join(', ') + '. No renombres las cabeceras.');
}

/** Convierte un objeto { cabecera: valor } en una fila con el ancho de la hoja. */
function rowFromObject_(map, obj, width) {
  const row = new Array(width).fill('');
  for (const [name, value] of Object.entries(obj)) {
    if (map[name]) row[map[name] - 1] = value === undefined || value === null ? '' : value;
  }
  return row;
}

/** Añade filas (objetos) al final de una pestaña con cabecera en la fila headerRow. */
function appendObjects_(sheet, headerRow, objects) {
  if (!objects.length) return;
  const map = getHeaderMap_(sheet, headerRow);
  const width = sheet.getLastColumn();
  const rows = objects.map(o => rowFromObject_(map, o, width));
  const start = Math.max(sheet.getLastRow(), headerRow) + 1;
  sheet.getRange(start, 1, rows.length, width).setValues(rows);
}

/** Lee una pestaña como lista de objetos { cabecera: valor, _row: nº fila }. */
function readObjects_(sheet, headerRow) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= headerRow) return [];
  const map = getHeaderMap_(sheet, headerRow);
  const width = sheet.getLastColumn();
  const values = sheet.getRange(headerRow + 1, 1, lastRow - headerRow, width).getValues();
  return values.map((r, i) => {
    const o = { _row: headerRow + 1 + i };
    for (const [name, col] of Object.entries(map)) o[name] = r[col - 1];
    return o;
  });
}
