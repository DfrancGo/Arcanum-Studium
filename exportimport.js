// Lógica pura de exportación e importación de copias de seguridad (RF-1 a RF-4).
// Sin DOM. La lectura del archivo y las descargas viven en app.js.
// Se reutiliza parseDateKey de heatmap.js para validar fechas locales.

const BACKUP_FORMAT = 'diario-estudio-backup';
const BACKUP_VERSION = 1;
const MAX_BYTES = 10485760; // 10 MB
const NOTE_MAX = 50;
const DEFAULT_WEEKLY_GOAL = 180;

// Claves estables de localStorage (no se renombran: los datos del usuario son sagrados).
const SESSIONS_STORAGE_KEY = 'diario-estudio-sesiones';
const SUBJECTS_STORAGE_KEY = 'diario-estudio-subjects';

// Campos permitidos por el contrato. Cualquier otro se rechaza al importar.
const KNOWN_ROOT_KEYS = new Set(['format', 'formatVersion', 'exportedAt', 'sessions', 'subjects']);
const KNOWN_SESSION_KEYS = new Set(['date', 'topic', 'minutes']);
const KNOWN_SUBJECT_KEYS = new Set(['name', 'weeklyGoal', 'note']);

// En el navegador parseDateKey es global (heatmap.js se carga antes); en Node se importa.
const parseDate = (typeof module !== 'undefined' && module.exports)
  ? require('./heatmap.js').parseDateKey
  : function (dateKey) {
      return globalThis.parseDateKey(dateKey);
    };

// ── Utilidades comunes ─────────────────────────────────────────────

// Caracteres de control U+0000–U+001F y U+007F. No se admiten en textos visibles.
function hasControlChars(text) {
  return typeof text === 'string' && /[\u0000-\u001F\u007F]/.test(text);
}

function trimText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function isSafePositiveInt(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function byteLengthUtf8(text) {
  return new TextEncoder().encode(text).length;
}

// ── RF-1: normalización y exportación ─────────────────────────────

// Devuelve una sesión limpia o null si no cumple el contrato.
function normaliseSession(session) {
  if (!session || typeof session !== 'object' || Array.isArray(session)) return null;
  if (!parseDate(session.date)) return null;

  if (typeof session.topic !== 'string') return null;
  const topic = session.topic.trim();
  if (!topic || hasControlChars(topic)) return null;

  if (!isSafePositiveInt(session.minutes)) return null;

  return { date: session.date, topic, minutes: session.minutes };
}

// Devuelve una asignatura limpia o null. Acepta el formato antiguo (string).
function normaliseSubject(subject) {
  let value = subject;

  if (typeof value === 'string') {
    value = { name: value, weeklyGoal: DEFAULT_WEEKLY_GOAL };
  } else if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }

  if (typeof value.name !== 'string') return null;
  const name = value.name.trim();
  if (!name || hasControlChars(name)) return null;

  let weeklyGoal = DEFAULT_WEEKLY_GOAL;
  if (Object.prototype.hasOwnProperty.call(value, 'weeklyGoal')) {
    if (!isSafePositiveInt(value.weeklyGoal)) return null;
    weeklyGoal = value.weeklyGoal;
  }

  const normalised = { name, weeklyGoal };

  if (Object.prototype.hasOwnProperty.call(value, 'note')) {
    if (typeof value.note !== 'string') return null;
    const note = value.note.trim();
    if (note.length > NOTE_MAX || hasControlChars(note)) return null;
    if (note) normalised.note = note;
  }

  return normalised;
}

// Valida lo que hay guardado antes de exportar: nunca se genera una copia
// que la propia aplicación no pueda volver a importar.
function validateExportData(sessions, subjects) {
  if (!Array.isArray(sessions)) {
    return { ok: false, message: 'El campo «sessions» no es una lista' };
  }

  for (let index = 0; index < sessions.length; index++) {
    if (!normaliseSession(sessions[index])) {
      return { ok: false, message: `Sesión ${index + 1}: los datos no son válidos` };
    }
  }

  if (!Array.isArray(subjects)) {
    return { ok: false, message: 'El campo «subjects» no es una lista' };
  }

  const seenNames = new Set();
  for (let index = 0; index < subjects.length; index++) {
    const normalised = normaliseSubject(subjects[index]);
    if (!normalised) {
      return { ok: false, message: `Asignatura ${index + 1}: los datos no son válidos` };
    }
    if (seenNames.has(normalised.name)) {
      return { ok: false, message: `Asignatura ${index + 1}: nombre duplicado` };
    }
    seenNames.add(normalised.name);
  }

  return { ok: true };
}

// Devuelve sesiones y asignaturas ya normalizadas, o null si algo no se puede limpiar.
function normaliseAll(sessions, subjects) {
  if (!Array.isArray(sessions) || !Array.isArray(subjects)) return null;

  const cleanSessions = [];
  for (const session of sessions) {
    const normalised = normaliseSession(session);
    if (!normalised) return null;
    cleanSessions.push(normalised);
  }

  const cleanSubjects = [];
  for (const subject of subjects) {
    const normalised = normaliseSubject(subject);
    if (!normalised) return null;
    cleanSubjects.push(normalised);
  }

  return { sessions: cleanSessions, subjects: cleanSubjects };
}

// Serializa la copia con el envoltorio del contrato. Null si supera el límite.
function buildBackup(sessions, subjects) {
  const backup = {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    sessions,
    subjects,
  };

  const text = JSON.stringify(backup, null, 2) + '\n';
  return byteLengthUtf8(text) > MAX_BYTES ? null : text;
}

// El nombre usa una fecha local recibida como parámetro: esta función no lee el reloj.
function getBackupFilename(todayKey) {
  return `diario-estudio-${todayKey}.json`;
}

// ── RF-2: validación del archivo ──────────────────────────────────

function fail(message) {
  return { ok: false, message };
}

// Valida el texto completo antes de escribir nada. Se detiene en el primer error.
function validateFileText(text) {
  if (typeof text !== 'string' || text.length === 0) {
    return fail('El archivo está vacío');
  }

  if (byteLengthUtf8(text) > MAX_BYTES) {
    return fail('El archivo supera el límite de 10 MB');
  }

  // BOM UTF-8 opcional al inicio.
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
  }

  let root;
  try {
    root = JSON.parse(text);
  } catch (error) {
    return fail('El archivo no contiene JSON válido');
  }

  if (!root || typeof root !== 'object' || Array.isArray(root)) {
    return fail('El contenido del archivo no es el esperado');
  }

  if (root.format !== BACKUP_FORMAT) {
    return fail('El archivo no es una copia del Diario de Estudio');
  }

  if (root.formatVersion !== BACKUP_VERSION) {
    if (Number.isSafeInteger(root.formatVersion) && root.formatVersion > BACKUP_VERSION) {
      return fail('La copia es de una versión más reciente');
    }
    return fail('Versión de copia no reconocida');
  }

  const unknownRootKey = Object.keys(root).find((key) => !KNOWN_ROOT_KEYS.has(key));
  if (unknownRootKey) {
    return fail(`Campo desconocido en la raíz: ${unknownRootKey}`);
  }

  if (!Array.isArray(root.sessions)) {
    return fail('El campo «sessions» no es una lista');
  }

  const sessions = [];
  for (let index = 0; index < root.sessions.length; index++) {
    const session = root.sessions[index];
    const label = `Sesión ${index + 1}`;

    if (!session || typeof session !== 'object' || Array.isArray(session)) {
      return fail(`${label}: debe ser un bloque de datos`);
    }

    const unknownKey = Object.keys(session).find((key) => !KNOWN_SESSION_KEYS.has(key));
    if (unknownKey) {
      return fail(`${label}: campo desconocido «${unknownKey}»`);
    }

    if (!parseDate(session.date)) {
      return fail(`${label}: la fecha no es válida`);
    }

    if (typeof session.topic !== 'string') {
      return fail(`${label}: la asignatura no es válida`);
    }
    const topic = session.topic.trim();
    if (!topic || hasControlChars(topic)) {
      return fail(`${label}: la asignatura no es válida`);
    }

    if (!isSafePositiveInt(session.minutes)) {
      return fail(`${label}: los minutos deben ser un número entero mayor que 0`);
    }

    sessions.push({ date: session.date, topic, minutes: session.minutes });
  }

  if (!Array.isArray(root.subjects)) {
    return fail('El campo «subjects» no es una lista');
  }

  const subjects = [];
  for (let index = 0; index < root.subjects.length; index++) {
    const rawSubject = root.subjects[index];
    const label = `Asignatura ${index + 1}`;
    let subject = rawSubject;

    // Formato antiguo: array de strings.
    if (typeof subject === 'string') {
      subject = { name: subject, weeklyGoal: DEFAULT_WEEKLY_GOAL };
    } else if (!subject || typeof subject !== 'object' || Array.isArray(subject)) {
      return fail(`${label}: debe ser un nombre o un bloque de datos`);
    }

    const unknownKey = Object.keys(subject).find((key) => !KNOWN_SUBJECT_KEYS.has(key));
    if (unknownKey) {
      return fail(`${label}: campo desconocido «${unknownKey}»`);
    }

    if (typeof subject.name !== 'string') {
      return fail(`${label}: el nombre no es válido`);
    }
    const name = subject.name.trim();
    if (!name || hasControlChars(name)) {
      return fail(`${label}: el nombre no es válido`);
    }

    let weeklyGoal = DEFAULT_WEEKLY_GOAL;
    if (Object.prototype.hasOwnProperty.call(subject, 'weeklyGoal')) {
      if (!isSafePositiveInt(subject.weeklyGoal)) {
        return fail(`${label}: «weeklyGoal» debe ser un entero mayor que 0`);
      }
      weeklyGoal = subject.weeklyGoal;
    }

    const normalised = { name, weeklyGoal };

    if (Object.prototype.hasOwnProperty.call(subject, 'note')) {
      if (typeof subject.note !== 'string') {
        return fail(`${label}: la nota debe ser texto`);
      }
      const note = subject.note.trim();
      if (note.length > NOTE_MAX) {
        return fail(`${label}: la nota supera los 50 caracteres`);
      }
      if (hasControlChars(note)) {
        return fail(`${label}: la nota contiene caracteres no válidos`);
      }
      if (note) normalised.note = note;
    }

    subjects.push(normalised);
  }

  // Los nombres deben ser únicos tras recortar; la comparación distingue mayúsculas.
  const seenNames = new Set();
  for (let index = 0; index < subjects.length; index++) {
    const name = subjects[index].name;
    if (seenNames.has(name)) {
      return fail(`Asignatura ${index + 1}: nombre duplicado`);
    }
    seenNames.add(name);
  }

  return { ok: true, data: { sessions, subjects } };
}

// ── RF-3 y RF-4: estado actual, confirmación y transacción ─────────

function getDefaultStorage() {
  try {
    return globalThis.localStorage || null;
  } catch (error) {
    return null;
  }
}

function readStateKey(store, key, field, state) {
  let raw;
  try {
    raw = store.getItem(key);
  } catch (error) {
    state.readable = false;
    state.errors.push(`No se pudo leer ${key}`);
    return;
  }

  if (raw === null) return;

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    state.readable = false;
    state.errors.push(`El contenido de ${key} no es JSON válido`);
    return;
  }

  if (!Array.isArray(parsed)) {
    state.readable = false;
    state.errors.push(`El contenido de ${key} no es una lista`);
    return;
  }

  state[field] = parsed;
}

// Lee ambas claves sin modificarlas. readable=false si algo no se puede interpretar.
function readCurrentState(storage) {
  const store = storage === undefined ? getDefaultStorage() : storage;
  const state = { readable: true, sessions: [], subjects: [], errors: [] };

  if (!store) {
    state.readable = false;
    state.errors.push('El almacenamiento del navegador no está disponible');
    return state;
  }

  readStateKey(store, SESSIONS_STORAGE_KEY, 'sessions', state);
  readStateKey(store, SUBJECTS_STORAGE_KEY, 'subjects', state);
  return state;
}

// Solo se evita la confirmación si las dos claves están vacías o no existen.
function shouldAskConfirmation(state) {
  if (!state || state.readable === false) return true;

  const sessions = Array.isArray(state.sessions) ? state.sessions : [];
  const subjects = Array.isArray(state.subjects) ? state.subjects : [];
  return sessions.length > 0 || subjects.length > 0;
}

function formatCount(count, singular, plural) {
  return `${count} ${count === 1 ? singular : plural}`;
}

function buildConfirmationMessage(state, counts) {
  const imported = counts || { sessions: 0, subjects: 0 };
  const importedText = `(${formatCount(imported.sessions, 'sesión', 'sesiones')}, ` +
    `${formatCount(imported.subjects, 'asignatura', 'asignaturas')})`;

  if (!state || state.readable === false) {
    return 'Tus datos actuales no se pueden leer y se reemplazarán por los del archivo ' +
      `${importedText}. ¿Continuar?`;
  }

  const currentText = `(${formatCount(state.sessions.length, 'sesión', 'sesiones')}, ` +
    `${formatCount(state.subjects.length, 'asignatura', 'asignaturas')})`;

  return `Se reemplazarán tus datos actuales ${currentText} por los del archivo ` +
    `${importedText}. ¿Continuar?`;
}

function buildStatusMessage(action, sessionCount, subjectCount) {
  if (action === 'export') {
    return 'Copia exportada: ' +
      `${formatCount(sessionCount || 0, 'sesión', 'sesiones')} y ` +
      `${formatCount(subjectCount || 0, 'asignatura', 'asignaturas')}`;
  }

  if (action === 'import') {
    return 'Datos importados: ' +
      `${formatCount(sessionCount || 0, 'sesión', 'sesiones')} y ` +
      `${formatCount(subjectCount || 0, 'asignatura', 'asignaturas')}`;
  }

  if (action === 'cancelled') {
    return 'Importación cancelada. Tus datos no se han modificado';
  }

  // Cualquier otro texto se devuelve tal cual: es el mensaje de error ya redactado.
  return typeof action === 'string' ? action : '';
}

function restoreRawValue(store, key, rawValue) {
  try {
    if (rawValue == null) {
      store.removeItem(key);
    } else {
      store.setItem(key, rawValue);
    }
    return true;
  } catch (error) {
    return false;
  }
}

function writeDetail(error) {
  return error && error.name ? error.name : 'la escritura falló';
}

// Escribe las dos claves como una transacción: si la segunda falla, restaura ambas.
function tryWriteTransaction(sessions, subjects, storage) {
  const store = storage === undefined ? getDefaultStorage() : storage;

  if (!store) {
    return {
      ok: false,
      critical: false,
      message: 'No se pudo importar: el almacenamiento del navegador no está disponible. ' +
        'Tus datos no se han modificado',
    };
  }

  let previousSessions;
  let previousSubjects;
  try {
    previousSessions = store.getItem(SESSIONS_STORAGE_KEY);
    previousSubjects = store.getItem(SUBJECTS_STORAGE_KEY);
  } catch (error) {
    return {
      ok: false,
      critical: false,
      message: 'No se pudo importar: no se pudo leer el almacenamiento. ' +
        'Tus datos no se han modificado',
    };
  }

  try {
    store.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(sessions));
  } catch (error) {
    return {
      ok: false,
      critical: false,
      message: `No se pudo importar: ${writeDetail(error)}. Tus datos no se han modificado`,
    };
  }

  try {
    store.setItem(SUBJECTS_STORAGE_KEY, JSON.stringify(subjects));
  } catch (error) {
    // Se intentan las dos restauraciones aunque la primera falle.
    const sessionsRestored = restoreRawValue(store, SESSIONS_STORAGE_KEY, previousSessions);
    const subjectsRestored = restoreRawValue(store, SUBJECTS_STORAGE_KEY, previousSubjects);

    if (!sessionsRestored || !subjectsRestored) {
      return {
        ok: false,
        critical: true,
        message: 'No se pudo importar y la restauración falló: los datos pueden haber ' +
          'quedado incompletos. Vuelve a importar el archivo recién validado para recuperarlos.',
      };
    }

    return {
      ok: false,
      critical: false,
      message: `No se pudo importar: ${writeDetail(error)}. Tus datos no se han modificado`,
    };
  }

  return { ok: true };
}

// En el navegador (script clásico) las funciones quedan como globales.
// En Node, este guard permite requerir el archivo desde los tests.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    BACKUP_FORMAT,
    BACKUP_VERSION,
    MAX_BYTES,
    NOTE_MAX,
    DEFAULT_WEEKLY_GOAL,
    SESSIONS_STORAGE_KEY,
    SUBJECTS_STORAGE_KEY,
    hasControlChars,
    trimText,
    isSafePositiveInt,
    byteLengthUtf8,
    normaliseSession,
    normaliseSubject,
    normaliseAll,
    validateExportData,
    buildBackup,
    getBackupFilename,
    validateFileText,
    readCurrentState,
    shouldAskConfirmation,
    buildConfirmationMessage,
    buildStatusMessage,
    tryWriteTransaction,
  };
}
