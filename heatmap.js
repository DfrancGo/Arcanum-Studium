// Lógica pura del mapa de calor (sin DOM, sin localStorage, sin leer el reloj).
// Todas las fechas se construyen y manipulan en hora local: nunca UTC.

const WEEKS = 13;
const COMPLETE_WEEKS = 12;
const DAY_LABELS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

// Convierte "AAAA-MM-DD" en sus componentes. Devuelve null si no es una fecha real.
function parseDateKey(dateKey) {
  if (typeof dateKey !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12) return null;

  // El día 0 del mes siguiente es el último día de este mes (año bisiesto incluido).
  const daysInMonth = new Date(year, month, 0).getDate();
  if (day < 1 || day > daysInMonth) return null;

  return { year, month, day };
}

// Convierte un objeto Date en "AAAA-MM-DD" usando sus componentes locales.
function toDateKey(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// Suma (o resta) días a una clave de fecha. Usa setDate, así que respeta
// meses de distinta duración, años bisiestos y cambios de horario de verano.
function addDays(dateKey, amount) {
  const parts = parseDateKey(dateKey);
  if (!parts) return null;
  if (!Number.isInteger(amount)) return null;

  const date = new Date(parts.year, parts.month - 1, parts.day);
  date.setDate(date.getDate() + amount);
  return toDateKey(date);
}

// Lunes de la semana a la que pertenece la fecha (el domingo es el último día).
function getWeekStartKey(dateKey) {
  const parts = parseDateKey(dateKey);
  if (!parts) return null;

  const date = new Date(parts.year, parts.month - 1, parts.day);
  const weekday = date.getDay();
  const offset = weekday === 0 ? 6 : weekday - 1;
  date.setDate(date.getDate() - offset);
  return toDateKey(date);
}

// Formato de interfaz del detalle: DD/MM/AAAA.
function toDisplayDate(dateKey) {
  const parts = parseDateKey(dateKey);
  if (!parts) return null;
  const day = String(parts.day).padStart(2, '0');
  const month = String(parts.month).padStart(2, '0');
  return `${day}/${month}/${parts.year}`;
}

// Una fecha es futura si supera la referencia (comparación lexicográfica segura sobre AAAA-MM-DD).
function isFutureDateKey(dateKey, todayKey) {
  if (!parseDateKey(dateKey) || !parseDateKey(todayKey)) return false;
  return dateKey > todayKey;
}

// Días de calendario entre dos claves locales. Usa Date.UTC solo como cuenta
// de días sobre componentes locales, sin interpretar "AAAA-MM-DD" como UTC.
function daysBetweenDateKeys(fromKey, toKey) {
  const from = parseDateKey(fromKey);
  const to = parseDateKey(toKey);
  if (!from || !to) return null;

  const fromMs = Date.UTC(from.year, from.month - 1, from.day);
  const toMs = Date.UTC(to.year, to.month - 1, to.day);
  return Math.round((toMs - fromMs) / 86400000);
}

// Texto relativo para la lista de sesiones. Las fechas futuras no se muestran.
function formatRelativeDay(dateKey, todayKey) {
  const days = daysBetweenDateKeys(dateKey, todayKey);
  if (days === null || days < 0) return null;
  if (days === 0) return 'hoy';
  if (days === 1) return 'ayer';
  return `hace ${days} días`;
}

// Últimas sesiones no futuras, de la más reciente a la más antigua. Si dos
// comparten fecha, primero la añadida después (mayor índice en el array).
function getRecentSessions(sessions, todayKey, limit) {
  if (!Array.isArray(sessions) || !parseDateKey(todayKey)) return [];
  if (!Number.isInteger(limit) || limit < 0) return [];

  const entries = [];
  sessions.forEach((session, index) => {
    if (!session || typeof session !== 'object') return;
    if (!parseDateKey(session.date)) return;
    if (isFutureDateKey(session.date, todayKey)) return;
    entries.push({ session, index });
  });

  entries.sort((a, b) => {
    if (a.session.date !== b.session.date) {
      return a.session.date < b.session.date ? 1 : -1;
    }
    return b.index - a.index;
  });

  return entries.slice(0, limit).map((entry) => entry.session);
}

// Una sesión es válida si tiene fecha real, no es futura y suma minutos > 0 (RF-2).
function isValidSession(session, todayKey) {
  if (!session || typeof session !== 'object') return false;
  if (!parseDateKey(session.date)) return false;
  if (!parseDateKey(todayKey)) return false;
  if (isFutureDateKey(session.date, todayKey)) return false;

  const minutes = Number(session.minutes);
  return Number.isFinite(minutes) && minutes > 0;
}

// Suma minutos por día y por asignatura. Las sesiones futuras no cuentan (RF-2).
function aggregateSessionsByDay(sessions, todayKey) {
  const byDay = {};
  if (!Array.isArray(sessions) || !parseDateKey(todayKey)) return byDay;

  for (const session of sessions) {
    if (!isValidSession(session, todayKey)) continue;

    const minutes = Number(session.minutes);
    const day = byDay[session.date] || (byDay[session.date] = { minutes: 0, bySubject: {} });

    day.minutes += minutes;
    const topic = session.topic;
    const alreadyCounted = Object.prototype.hasOwnProperty.call(day.bySubject, topic);
    day.bySubject[topic] = (alreadyCounted ? day.bySubject[topic] : 0) + minutes;
  }

  return byDay;
}

// Intensidad del color: 0 = inactivo, 1..4 con umbrales fijos de minutos.
function getIntensityLevel(minutes) {
  const value = Number(minutes);
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value < 30) return 1;
  if (value < 60) return 2;
  if (value < 120) return 3;
  return 4;
}

// Ventana del mapa: 13 columnas (12 semanas completas + la semana en curso),
// cortada en hoy para no pintar días futuros (RF-1, RF-4).
function buildHeatmapWeeks(sessions, todayKey) {
  const byDay = aggregateSessionsByDay(sessions, todayKey);
  const currentMonday = getWeekStartKey(todayKey);
  if (!currentMonday) return [];

  const firstMonday = addDays(currentMonday, -7 * COMPLETE_WEEKS);
  const columns = [];

  for (let columnIndex = 0; columnIndex < WEEKS; columnIndex++) {
    const weekStartKey = addDays(firstMonday, columnIndex * 7);
    const cells = [];

    for (let row = 0; row < 7; row++) {
      const dateKey = addDays(weekStartKey, row);
      if (columnIndex === WEEKS - 1 && dateKey > todayKey) break;

      const day = byDay[dateKey];
      const minutes = day ? day.minutes : 0;
      cells.push({
        dateKey,
        dayOfMonth: Number(dateKey.slice(8, 10)),
        minutes,
        level: getIntensityLevel(minutes),
        isActive: minutes > 0,
        isToday: dateKey === todayKey,
      });
    }

    columns.push({ weekStartKey, cells });
  }

  return columns;
}

// Contenido del cuadro de detalle de un día (RF-3).
function buildDayDetail(byDay, dateKey, todayKey) {
  if (!parseDateKey(dateKey) || !parseDateKey(todayKey)) return null;

  const date = toDisplayDate(dateKey);
  if (dateKey > todayKey) return { kind: 'future', date };

  const day = byDay && byDay[dateKey];
  if (!day || !day.bySubject) return { kind: 'empty', date };

  const subjects = Object.keys(day.bySubject)
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({ name, minutes: day.bySubject[name] }));

  return { kind: 'sessions', date, subjects };
}

// En el navegador (script clásico) las funciones quedan como globales.
// En Node, este guard permite requerir el archivo desde los tests.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    WEEKS,
    COMPLETE_WEEKS,
    DAY_LABELS,
    parseDateKey,
    toDateKey,
    addDays,
    getWeekStartKey,
    toDisplayDate,
    isFutureDateKey,
    isValidSession,
    aggregateSessionsByDay,
    getIntensityLevel,
    buildHeatmapWeeks,
    buildDayDetail,
    daysBetweenDateKeys,
    formatRelativeDay,
    getRecentSessions,
  };
}
