/**
 * FASE 7 — Salud del agente y resumen diario.
 * Cada ejecución deja una fila en "Salud". El correo se envía SIEMPRE al acabar la cola
 * del día, aunque no haya ofertas, con recuentos por canal y avisos.
 */

function writeHealthRow_(ss, s, durationSec, pendientes, avisos) {
  appendObjects_(ss.getSheetByName(CONFIG.SHEETS.SALUD), 1, [{
    'Fecha Ejecución': nowStr_(),
    'Duración (s)': durationSec,
    'Gmail': s.gmail || 0, 'Serper': s.serper || 0, 'ATS': s.ats || 0,
    'Nuevas en Cola': s.nuevas || 0, 'Duplicadas': s.duplicadas || 0,
    'Descartadas Filtros': s.descartadasFiltros || 0, 'Evaluadas': s.evaluadas || 0,
    'Aplicar': s.aplicar || 0, 'Revisar': s.revisar || 0, 'Descartadas': s.descartadas || 0,
    'Errores': s.errores || 0, 'Cola Pendiente': pendientes,
    'Avisos': avisos.join(' | ')
  }]);
}

/** Avisos de salud: canales sin ofertas varios días seguidos, errores, cola atascada. */
function buildWarnings_(ss, cfg, dayStats, pendientes) {
  const avisos = [];
  const days = cfg.DIAS_CANAL_SIN_OFERTAS;

  const rows = readObjects_(ss.getSheetByName(CONFIG.SHEETS.SALUD), 1);
  const byDay = {};
  for (const r of rows) {
    const day = String(r['Fecha Ejecución']).substring(0, 10);
    byDay[day] = byDay[day] || { gmail: 0, serper: 0 };
    byDay[day].gmail += Number(r['Gmail']) || 0;
    byDay[day].serper += Number(r['Serper']) || 0;
  }
  const today = todayStr_();
  byDay[today] = byDay[today] || { gmail: 0, serper: 0 };
  byDay[today].gmail += dayStats.gmail || 0;
  byDay[today].serper += dayStats.serper || 0;

  const lastDays = Object.keys(byDay).sort().slice(-days);
  if (lastDays.length >= days) {
    if (lastDays.every(d => byDay[d].gmail === 0)) avisos.push('Gmail lleva ' + days + ' días sin ofertas: revisa las alertas y la etiqueta ' + CONFIG.GMAIL_LABEL);
    if (lastDays.every(d => byDay[d].serper === 0)) avisos.push('Serper lleva ' + days + ' días sin resultados: revisa la API key o el saldo');
  }
  if (dayStats.errores) avisos.push(dayStats.errores + ' ofertas en error tras ' + cfg.MAX_INTENTOS + ' intentos (pestaña Cola)');
  if (pendientes > 0) avisos.push(pendientes + ' ofertas siguen en la Cola; se procesarán en la próxima ejecución');
  return avisos;
}

function sendDailySummaryEmail_(cfg, s, avisos, pendientes) {
  const sheetUrl = 'https://docs.google.com/spreadsheets/d/' + CONFIG.SPREADSHEET_ID + '/edit';
  const esc = t => String(t || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  let html = '<div style="font-family:Arial,sans-serif;font-size:14px;color:#1a1b20">';
  html += '<h2 style="margin:0 0 8px">Job Agent · ' + todayStr_() + '</h2>';

  const dashUrl = PropertiesService.getScriptProperties().getProperty('DASHBOARD_URL');
  if (dashUrl) {
    html += '<p style="margin:14px 0"><a href="' + esc(dashUrl) + '" style="background:#1f6f5c;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:bold;display:inline-block">Abrir dashboard</a></p>';
  }

  if (avisos.length) {
    html += '<div style="background:#FFF4E5;border:1px solid #F59E0B;padding:10px 12px;border-radius:6px;margin:12px 0">';
    html += '<b>Avisos</b><ul style="margin:6px 0 0 18px;padding:0">' + avisos.map(a => '<li>' + esc(a) + '</li>').join('') + '</ul></div>';
  }

  html += '<table style="border-collapse:collapse;margin:12px 0">';
  const line = (k, v) => '<tr><td style="padding:3px 16px 3px 0;color:#555">' + k + '</td><td style="padding:3px 0"><b>' + v + '</b></td></tr>';
  html += line('Recogidas', 'Gmail ' + (s.gmail || 0) + ' · Serper ' + (s.serper || 0));
  html += line('Nuevas en cola', s.nuevas || 0);
  html += line('Duplicadas', s.duplicadas || 0);
  html += line('Descartadas por filtros', s.descartadasFiltros || 0);
  html += line('Evaluadas con IA', s.evaluadas || 0);
  html += line('Aplicar / Revisar / Descartadas', (s.aplicar || 0) + ' / ' + (s.revisar || 0) + ' / ' + (s.descartadas || 0));
  html += line('Errores', s.errores || 0);
  html += line('Pendientes en cola', pendientes);
  html += '</table>';

  if ((s.topPrepared || []).length) {
    html += '<h3>Para aplicar (≥ ' + cfg.UMBRAL_APLICAR + ')</h3><ul>';
    for (const it of s.topPrepared) {
      html += '<li><b>' + esc(it.empresa) + '</b> · ' + esc(it.puesto) + ' (<b>' + it.score + '</b> · ' + esc(it.modalidad) + ')<br>';
      html += '<a href="' + esc(it.url) + '">Oferta</a>' + '</li>';
    }
    html += '</ul>';
  }
  if ((s.toReview || []).length) {
    html += '<h3>Para revisar</h3><ul>';
    for (const it of s.toReview) {
      html += '<li><b>' + esc(it.empresa) + '</b> · ' + esc(it.puesto) + ' (<b>' + it.score + '</b>)' + (it.motivo ? ' · ' + esc(it.motivo) : '') + ' · <a href="' + esc(it.url) + '">Oferta</a></li>';
    }
    html += '</ul>';
  }
  if (!(s.topPrepared || []).length && !(s.toReview || []).length) html += '<p>Hoy no hay ofertas nuevas para aplicar o revisar.</p>';

  html += '<p>' + (dashUrl ? '<a href="' + esc(dashUrl) + '">Abrir dashboard</a> · ' : '') + '<a href="' + sheetUrl + '">Abrir el tracker</a></p></div>';

  const subject = (avisos.length ? '⚠️ ' : '') + 'Job Agent: ' + (s.aplicar || 0) + ' Aplicar · ' + (s.revisar || 0) + ' Revisar · ' + (s.evaluadas || 0) + ' evaluadas';
  GmailApp.sendEmail(CONFIG.USER_EMAIL, subject, '', { htmlBody: html });
}
