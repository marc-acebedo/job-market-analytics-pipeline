/**
 * FASE 4 — Gemini extrae datos estructurados de cada oferta (JSON con esquema fijo).
 * No puntúa: la nota se calcula en código (Scoring.gs).
 */

const EXTRACTION_SCHEMA = {
  type: 'OBJECT',
  properties: {
    es_oferta_concreta: { type: 'BOOLEAN', description: 'true si el texto describe UNA oferta de empleo concreta; false si es un listado, un buscador, un artículo o una página sin oferta' },
    empresa: { type: 'STRING' },
    puesto: { type: 'STRING' },
    ubicacion: { type: 'STRING', description: 'Ciudad tal como aparece, o cadena vacía si no consta' },
    zona: { type: 'STRING', enum: ['Barcelona ciudad', 'Área metropolitana o Vallès', 'Periferia provincia Barcelona', 'Remoto desde España', 'Remoto internacional', 'Otra provincia de España', 'Extranjero', 'No consta'] },
    modalidad: { type: 'STRING', enum: ['Híbrido', 'Remoto', 'Presencial', 'No consta'] },
    tipo_rol: { type: 'STRING', enum: ['Data o BI puro', 'Business, Product o Revenue Analyst con datos', 'Data Engineer o Data Scientist', 'Híbrido con poca analítica', 'No analítico'], description: 'Data o BI puro = Data Analyst, BI Analyst/Developer, Analytics Engineer, Reporting Analyst. No analítico = comercial, soporte, administrativo, operaciones sin análisis de datos' },
    seniority: { type: 'STRING', enum: ['Prácticas, beca o graduate', 'Junior', 'Sin especificar', 'Mid', 'Senior'] },
    anos_experiencia_min: { type: 'INTEGER', description: 'Años mínimos de experiencia que EXIGE la oferta. 0 si no exige o no lo dice' },
    stack: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Herramientas de datos que pide la oferta, tal cual (SQL, Python, Power BI, Excel avanzado, Tableau, AWS...). Lista vacía si no menciona ninguna' },
    sector: { type: 'STRING', enum: ['Logística o Supply Chain', 'Consultoría', 'Tecnología o Software', 'Banca, Seguros o Fintech', 'Retail o E-commerce', 'Industria o Energía', 'Salud o Farma', 'Telecomunicaciones', 'Turismo o Movilidad', 'Marketing o Medios', 'Sector público o Educación', 'Otro'] },
    convenio_practicas: { type: 'STRING', enum: ['Sí', 'No', 'No consta'], description: 'Sí si pide estar matriculado o firmar convenio de prácticas con la universidad' },
    salario: { type: 'STRING', description: 'Salario o rango tal como aparece, o cadena vacía' },
    idioma_requerido: { type: 'STRING', description: 'Idiomas que exige, o cadena vacía' },
    idioma_bloqueante: { type: 'BOOLEAN', description: 'true si exige un idioma distinto de español, catalán o inglés' },
    resumen: { type: 'STRING', description: 'Máximo 2 frases en español: funciones, herramientas y encaje. Sin valoraciones de la puntuación' }
  },
  required: ['es_oferta_concreta', 'empresa', 'puesto', 'ubicacion', 'zona', 'modalidad', 'tipo_rol', 'seniority',
    'anos_experiencia_min', 'stack', 'sector', 'convenio_practicas', 'salario', 'idioma_requerido', 'idioma_bloqueante', 'resumen']
};

function extractOfferData_(offer, apiKey) {
  const prompt = `Extrae los datos de esta oferta de empleo. Limítate a lo que dice el texto: no inventes ni deduzcas herramientas, años o salario que no aparezcan.
Si el texto está cortado o es solo un resumen, rellena lo que se pueda y usa "No consta", 0 o cadena vacía en el resto.
Si el texto es muy breve (por ejemplo, solo título, empresa y ciudad), deduce tipo_rol y seniority a partir del título del puesto y marca es_oferta_concreta = true: viene de una alerta de empleo.

Portal: ${offer.portal}
URL: ${offer.url}
Texto:
${truncate_(offer.text, 9000)}`;
  return callGemini_(apiKey, prompt, EXTRACTION_SCHEMA, 0.1);
}

/**
 * Llamada genérica a Gemini con salida JSON estricta y reintentos ante 429/5xx.
 * Devuelve { ok: true, data } o { ok: false, error }.
 */
function callGemini_(apiKey, prompt, schema, temperature) {
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + CONFIG.GEMINI_MODEL + ':generateContent';
  const payload = {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: { temperature: temperature, responseMimeType: 'application/json', responseSchema: schema }
  };
  const waits = [0, 3000, 8000];
  let lastError = '';

  for (const wait of waits) {
    if (wait) Utilities.sleep(wait);
    try {
      const res = UrlFetchApp.fetch(url, {
        method: 'post',
        contentType: 'application/json',
        headers: { 'x-goog-api-key': apiKey },
        payload: JSON.stringify(payload),
        muteHttpExceptions: true
      });
      const code = res.getResponseCode();
      const raw = res.getContentText();
      if (code === 429 || code >= 500) { lastError = 'Gemini HTTP ' + code; continue; }
      if (code !== 200) return { ok: false, error: 'Gemini HTTP ' + code + ': ' + truncate_(raw, 200) };

      const json = JSON.parse(raw);
      const part = json.candidates && json.candidates[0] && json.candidates[0].content && json.candidates[0].content.parts[0];
      if (!part || !part.text) return { ok: false, error: 'Gemini sin contenido: ' + truncate_(raw, 200) };
      return { ok: true, data: JSON.parse(part.text) };
    } catch (e) {
      lastError = 'Error Gemini: ' + e.message;
    }
  }
  return { ok: false, error: lastError };
}
