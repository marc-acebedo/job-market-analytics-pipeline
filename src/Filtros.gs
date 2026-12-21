/**
 * Filtros deterministas (0 tokens). Se aplican en la ingesta, antes de llamar a Gemini.
 * Cada función devuelve '' si la oferta pasa, o el motivo del descarte.
 */

const TITLE_BLACKLIST_REGEX = /\b(senior|sr\.?|staff|lead|manager|head|director|principal|architect|jefe|responsable|gerente|expert|iii|atenci[oó]n al cliente|customer service|customer support|presales|preventa|comercial|sales representative|sales development|account executive|teleoperador|administrativo|contable|controller|recruiter|rrhh|marketing manager)\b/i;

// Ubicaciones aceptadas: provincia de Barcelona, Cataluña genérica o remoto desde España
const LOCATION_OK_REGEX = /(barcelona|sant cugat|vall[eè]s|rub[ií]|terrassa|sabadell|hospitalet|badalona|cornell[aà]|esplugues|sant joan desp|el prat|granollers|matar[oó]|castelldefels|sant boi|viladecans|martorell|sant feliu|molins de rei|cerdanyola|barber[aà]|montcada|mollet|igualada|manresa|vic\b|catalu|remot|remote|teletrabajo|en remoto|españa|espana|spain)/i;

// Ubicaciones que sabemos que quedan fuera (para no descartar textos vacíos o raros)
const LOCATION_KO_REGEX = /(madrid|getafe|alcobendas|tres cantos|las rozas|pozuelo|valencia|val[eè]ncia|sevilla|m[aá]laga|bilbao|zaragoza|alicante|murcia|valladolid|vigo|coru[nñ]a|oviedo|gij[oó]n|santander|pamplona|san sebasti[aá]n|donostia|vitoria|granada|c[aá]diz|c[oó]rdoba|palma|las palmas|tenerife|tarragona|girona|lleida|lisboa|lisbon|porto|london|londres|paris|berl[ií]n|amsterdam|dublin|m[uü]nchen|munich|milano|roma|bristol|edinburgh|new york|texas|washington|united states|estados unidos|latam|m[eé]xico|argentina|colombia|chile|per[uú]|india)/i;

function filterByTitle_(title) {
  const t = String(title || '');
  const m = t.match(TITLE_BLACKLIST_REGEX);
  return m ? 'Título con «' + m[0] + '»' : '';
}

/**
 * Filtra por ubicación cuando la fuente la da (alertas de LinkedIn).
 * Si la ubicación está vacía o no se reconoce, deja pasar: Gemini decide después.
 */
function filterByLocation_(location) {
  const loc = String(location || '').trim();
  if (!loc) return '';
  // "Remoto" o "España" sin más: pasa (Gemini comprobará si el remoto es desde España)
  if (LOCATION_OK_REGEX.test(loc)) {
    // Ojo con "Barcelona" + otra ciudad, p. ej. "Madrid o Barcelona": pasa
    return '';
  }
  if (LOCATION_KO_REGEX.test(loc)) return 'Fuera de Barcelona: ' + loc;
  return '';
}
