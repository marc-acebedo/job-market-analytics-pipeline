/**
 * DATA ANALYTICS JOB AGENT v2 — Configuración fija
 *
 * Los parámetros de negocio (umbrales, pesos, límites) viven en la pestaña
 * "Config" de la Sheet y se leen con getConfig_(). Aquí solo quedan los IDs,
 * los nombres de pestañas y las búsquedas.
 */

const CONFIG = {
  SPREADSHEET_ID: 'YOUR_SPREADSHEET_ID',
  USER_EMAIL: 'you@example.com',   // where the daily summary is sent
  GMAIL_LABEL: 'Ofertas_Data',
  GEMINI_MODEL: 'gemini-3.8-flash',
  TIMEZONE: 'Europe/Madrid',

  SHEETS: {
    PIPELINE: 'Ofertas_Pipeline',
    COLA: 'Cola',
    DESCARTES: 'Descartes',
    SALUD: 'Salud',
    CONFIG: 'Config'
  },
  PIPELINE_HEADER_ROW: 2,   // Fila 1 = título, fila 2 = cabeceras, datos desde la 3

  MAX_RUNTIME_MS: 260000,   // Freno de seguridad: 4 min 20 s (límite de Google: 6 min)
  GMAIL_MAX_THREADS: 30,

  SERPER_QUERIES: [
    'site:linkedin.com/jobs/view ("Data Analyst" OR "Business Intelligence" OR "Analytics Engineer" OR "Analista de datos") ("Intern" OR "Internship" OR "Prácticas" OR "Beca" OR "Junior") "Barcelona"',
    'site:welcometothejungle.com/es/companies ("Data Analyst" OR "Business Intelligence" OR "Analytics Engineer") ("Barcelona" OR "Remoto")',
    '("Data Analyst" OR "Business Intelligence" OR "Analytics Engineer" OR "Power BI") ("Junior" OR "Intern" OR "Internship" OR "Prácticas" OR "Beca" OR "Graduate") "Barcelona" (site:greenhouse.io OR site:lever.co OR site:myworkdayjobs.com OR site:smartrecruiters.com OR site:teamtailor.com OR site:breezy.hr OR site:ashbyhq.com)',
    '("Junior Data Analyst" OR "Data Analyst Intern" OR "Analista de datos junior" OR "Analytics Engineer" OR "Junior BI") "Barcelona" ("apply" OR "inscribirme" OR "solicitar") -inurl:blog -inurl:curso -inurl:master'
  ]
};

// Valores por defecto si falta una clave en la pestaña Config
const CONFIG_DEFAULTS = {
  UMBRAL_APLICAR: 70, UMBRAL_REVISAR: 60,
  KO_ANOS_MAX: 3, PENAL_ANOS_2_3: -10, PENAL_LOGISTICA: -10, BONUS_CONVENIO: 10,
  STACK_SQL: 10, STACK_PYTHON_R: 10, STACK_BI_CLOUD: 10, STACK_DESCONOCIDO: 10,
  ROL_DATA_PURO: 30, ROL_BUSINESS_ANALYST: 20, ROL_DATA_ENG_SCIENCE: 20, ROL_HIBRIDO: 5,
  NIVEL_PRACTICAS: 20, NIVEL_JUNIOR: 15, NIVEL_SIN_ESPECIFICAR: 12, NIVEL_1_2_ANOS: 8,
  UBIC_BCN_HIBRIDO_REMOTO: 20, UBIC_BCN_PRESENCIAL: 15, UBIC_PERIFERIA: 5, UBIC_DESCONOCIDA: 10,
  REMOTO_ACEPTADO: 'España',
  TEXTO_MIN_CARACTERES: 1500,
  MAX_OFERTAS_LOTE: 15, MAX_INTENTOS: 3, MAX_CONTINUACIONES: 4,
  SERPER_VENTANA: 'qdr:w', USAR_SERPER_SCRAPE: 'No',
  DIAS_CANAL_SIN_OFERTAS: 3
};

/** Lee la pestaña Config (Clave | Valor) y la mezcla con los valores por defecto. */
function getConfig_(ss) {
  const cfg = Object.assign({}, CONFIG_DEFAULTS);
  const sheet = ss.getSheetByName(CONFIG.SHEETS.CONFIG);
  if (!sheet || sheet.getLastRow() < 2) return cfg;
  const rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getValues();
  for (const [key, value] of rows) {
    const k = String(key || '').trim();
    if (!k || value === '' || value === null) continue;
    cfg[k] = typeof CONFIG_DEFAULTS[k] === 'number' ? Number(value) : String(value).trim();
  }
  return cfg;
}

function getSecret_(name, required) {
  const value = PropertiesService.getScriptProperties().getProperty(name);
  if (required && !value) throw new Error('Falta ' + name + ' en Propiedades del script.');
  return value;
}
