/**
 * FASE 5 — Puntuación en código.
 * Gemini solo extrae datos; aquí se decide la nota con reglas fijas y pesos de la pestaña Config.
 * La misma oferta siempre saca la misma nota.
 */

const STACK_PATTERNS = {
  sql: /\b(sql|t-sql|pl\/sql|mysql|postgres(ql)?|bigquery|snowflake|redshift|sql server)\b/i,
  pythonR: /\b(python|pandas|numpy|r|rstudio|tidyverse)\b/i,
  biCloud: /(power ?bi|tableau|looker|qlik|dbt|excel avanzado|advanced excel|aws|azure|gcp|google cloud|databricks|fabric|dax|power query)/i
};

/**
 * @param {Object} d   Datos extraídos por Gemini (EXTRACTION_SCHEMA)
 * @param {Object} cfg Config de la pestaña Config
 * @param {boolean} textoCompleto Si se pudo leer la oferta entera
 * @return {{score:number, estado:string, desglose:string, ko:string, motivos:string[]}}
 */
function scoreOffer_(d, cfg, textoCompleto) {
  const motivos = [];
  const anos = Number(d.anos_experiencia_min) || 0;

  // ---- Knockouts ----
  let ko = '';
  if (d.es_oferta_concreta === false) ko = 'No es una oferta concreta';
  else if (d.tipo_rol === 'No analítico') ko = 'Rol no analítico';
  else if (d.seniority === 'Senior') ko = 'Puesto senior';
  else if (anos > cfg.KO_ANOS_MAX) ko = 'Exige ' + anos + ' años de experiencia';
  else if (d.idioma_bloqueante) ko = 'Exige idioma: ' + (d.idioma_requerido || 'otro');
  else if (d.zona === 'Otra provincia de España' || d.zona === 'Extranjero') ko = 'Fuera de Barcelona: ' + (d.ubicacion || d.zona);
  else if (d.zona === 'Remoto internacional') ko = 'Remoto fuera de ' + cfg.REMOTO_ACEPTADO;

  // ---- Stack (máx. 30) ----
  const stackText = (d.stack || []).join(' · ');
  let stack = 0;
  if (STACK_PATTERNS.sql.test(stackText)) stack += cfg.STACK_SQL;
  if (STACK_PATTERNS.pythonR.test(stackText)) stack += cfg.STACK_PYTHON_R;
  if (STACK_PATTERNS.biCloud.test(stackText)) stack += cfg.STACK_BI_CLOUD;
  // Sin la oferta completa, "no pide herramientas" no se puede saber: se da una puntuación neutra
  const stackDesconocido = !textoCompleto && stack === 0;
  if (stackDesconocido) stack = cfg.STACK_DESCONOCIDO;

  // ---- Rol (máx. 30) ----
  const rolMap = {
    'Data o BI puro': cfg.ROL_DATA_PURO,
    'Business, Product o Revenue Analyst con datos': cfg.ROL_BUSINESS_ANALYST,
    'Data Engineer o Data Scientist': cfg.ROL_DATA_ENG_SCIENCE,
    'Híbrido con poca analítica': cfg.ROL_HIBRIDO
  };
  const rol = rolMap[d.tipo_rol] || 0;

  // ---- Nivel (máx. 20) ----
  let nivel = 0;
  if (d.seniority === 'Prácticas, beca o graduate') nivel = cfg.NIVEL_PRACTICAS;
  else if (d.seniority === 'Junior') nivel = anos > 2 ? 0 : anos >= 2 ? cfg.NIVEL_1_2_ANOS : cfg.NIVEL_JUNIOR;
  else if (d.seniority === 'Sin especificar') nivel = anos <= 1 ? cfg.NIVEL_SIN_ESPECIFICAR : anos <= 2 ? cfg.NIVEL_1_2_ANOS : 0;
  else if (d.seniority === 'Mid') nivel = anos <= 2 ? cfg.NIVEL_1_2_ANOS : 0;

  // ---- Ubicación y modalidad (máx. 20) ----
  let ubic = 0;
  const flexible = d.modalidad === 'Híbrido' || d.modalidad === 'Remoto';
  if (d.zona === 'Barcelona ciudad' || d.zona === 'Área metropolitana o Vallès') {
    ubic = flexible ? cfg.UBIC_BCN_HIBRIDO_REMOTO : cfg.UBIC_BCN_PRESENCIAL;
  } else if (d.zona === 'Remoto desde España') ubic = cfg.UBIC_BCN_HIBRIDO_REMOTO;
  else if (d.zona === 'Periferia provincia Barcelona') ubic = flexible ? cfg.UBIC_BCN_PRESENCIAL : cfg.UBIC_PERIFERIA;
  else if (d.zona === 'No consta') ubic = cfg.UBIC_DESCONOCIDA;

  // ---- Ajustes ----
  let ajustes = 0;
  if (anos > 2 && anos <= cfg.KO_ANOS_MAX) { ajustes += cfg.PENAL_ANOS_2_3; motivos.push(cfg.PENAL_ANOS_2_3 + ' por ' + anos + ' años'); }
  if (d.sector === 'Logística o Supply Chain') { ajustes += cfg.PENAL_LOGISTICA; motivos.push(cfg.PENAL_LOGISTICA + ' logística'); }
  if (d.convenio_practicas === 'Sí') { ajustes += cfg.BONUS_CONVENIO; motivos.push('+' + cfg.BONUS_CONVENIO + ' convenio'); }

  // Un knockout deja la nota en 0 para que no se mezcle con las ofertas válidas al ordenar o promediar
  const score = ko ? 0 : Math.max(0, Math.min(100, stack + rol + nivel + ubic + ajustes));

  // ---- Estado ----
  let estado = 'Descartada';
  if (!ko) {
    if (score >= cfg.UMBRAL_APLICAR) estado = textoCompleto ? 'Aplicar' : 'Revisar';
    else if (score >= cfg.UMBRAL_REVISAR) estado = 'Revisar';
  }
  if (!ko && score >= cfg.UMBRAL_APLICAR && !textoCompleto) motivos.push('texto incompleto: máximo Revisar');
  if (stackDesconocido) motivos.push('stack desconocido (' + cfg.STACK_DESCONOCIDO + ' pts neutros)');

  let desglose = (ko ? 'KO | ' : '') + 'Stack: ' + stack + '/30 | Rol: ' + rol + '/30 | Nivel: ' + nivel + '/20 | Ubic: ' + ubic + '/20';
  if (motivos.length) desglose += ' | ' + motivos.join(', ');

  return { score: score, estado: estado, desglose: desglose, ko: ko, motivos: motivos };
}
