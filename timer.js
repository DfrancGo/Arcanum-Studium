// Lógica pura del cronómetro de estudio.
// Sin DOM, sin localStorage y sin leer el reloj: todo instante llega como parámetro.
// Las fechas se construyen y manipulan siempre en hora local, nunca en UTC.
(function () {
  'use strict';

  // En Node se reutiliza heatmap.js con require; en el navegador ya está cargado
  // como script clásico antes que este archivo.
  const Heatmap =
    typeof module !== 'undefined' && module.exports
      ? require('./heatmap.js')
      : { toDateKey: globalThis.toDateKey, parseDateKey: globalThis.parseDateKey };

  const { toDateKey, parseDateKey } = Heatmap;

  const LIMIT_MS = 12 * 60 * 60 * 1000;
  const TIMER_VERSION = 1;
  const MS_PER_MINUTE = 60000;

  const TIMER_MESSAGES = Object.freeze({
    idle: 'Cronómetro inactivo',
    started: 'Cronómetro iniciado',
    paused: 'Cronómetro en pausa',
    resumed: 'Cronómetro reanudado',
    limit: 'Has llegado al máximo de 12 horas',
    discarded: 'Sesión descartada: no se ha guardado nada',
    // Texto literal de la especificación (RF-6).
    tooShort: 'La sesión es demasiado corta: no se ha guardado nada',
    saveError:
      'No se pudo guardar la sesión. El tiempo medido se conserva: vuelve a intentarlo',
    noSubjects: 'Añade una asignatura para usar el cronómetro',
    restoreError: 'No se pudo recuperar el cronómetro. Puedes empezar de nuevo',
  });

  function isFiniteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value);
  }

  // Reloj de la interfaz: "HH:MM:SS" a partir de milisegundos.
  function formatClock(ms) {
    if (!isFiniteNumber(ms) || ms < 0) return '00:00:00';

    const totalSeconds = Math.floor(ms / 1000);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    return [hours, minutes, seconds]
      .map((value) => String(value).padStart(2, '0'))
      .join(':');
  }

  // Clave local "AAAA-MM-DD" del instante. Nunca usa toISOString().
  function getLocalDateKey(ms) {
    if (!isFiniteNumber(ms)) return null;
    return toDateKey(new Date(ms));
  }

  // Medianoche local siguiente, construida con componentes locales.
  function getNextLocalMidnight(ms) {
    if (!isFiniteNumber(ms)) return null;
    const date = new Date(ms);
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime();
  }

  // Crea un cronómetro running con un único tramo abierto.
  function createTimerState(topic, nowMs) {
    if (typeof topic !== 'string' || !isFiniteNumber(nowMs)) return null;

    const cleanTopic = topic.trim();
    if (!cleanTopic) return null;

    return {
      version: TIMER_VERSION,
      topic: cleanTopic,
      status: 'running',
      segments: [{ start: nowMs, end: null }],
      limitAt: null,
    };
  }

  function sumSegments(segments, nowMs) {
    let total = 0;

    for (const segment of segments) {
      if (segment.end === null) {
        total += Math.max(0, nowMs - segment.start);
      } else {
        total += Math.max(0, segment.end - segment.start);
      }
    }

    return total;
  }

  // Tiempo realmente medido: suma los tramos cerrados y el abierto. Sin pausas.
  function getElapsedMs(state, nowMs) {
    if (!isValidTimerState(state) || !isFiniteNumber(nowMs)) return 0;
    return Math.min(sumSegments(state.segments, nowMs), LIMIT_MS);
  }

  // Copia ordenada y limpia de los tramos; nunca muta el estado recibido.
  function copySegments(segments) {
    return segments.map((segment) => ({ start: segment.start, end: segment.end }));
  }

  function copyTimerState(state) {
    return {
      version: TIMER_VERSION,
      topic: state.topic,
      status: state.status,
      segments: copySegments(state.segments),
      limitAt: state.limitAt,
    };
  }

  function closeOpenSegment(segments, nowMs) {
    const copy = copySegments(segments);
    const last = copy[copy.length - 1];

    if (last.end === null) {
      last.end = Math.max(nowMs, last.start);
    }

    return copy;
  }

  function pauseTimer(state, nowMs) {
    if (!isValidTimerState(state) || state.status !== 'running' || !isFiniteNumber(nowMs)) {
      return state;
    }

    return {
      ...state,
      status: 'paused',
      segments: closeOpenSegment(state.segments, nowMs),
    };
  }

  function resumeTimer(state, nowMs) {
    if (!isValidTimerState(state) || state.status !== 'paused' || !isFiniteNumber(nowMs)) {
      return state;
    }

    return {
      ...state,
      status: 'running',
      segments: [...copySegments(state.segments), { start: nowMs, end: null }],
    };
  }

  function stopTimer(state, nowMs) {
    if (!isValidTimerState(state) || state.status === 'limit') return state;
    if (state.status === 'paused') return state;
    if (!isFiniteNumber(nowMs)) return state;

    return {
      ...state,
      status: 'paused',
      segments: closeOpenSegment(state.segments, nowMs),
    };
  }

  // Si el tiempo medido llega a 12 h, recorta los tramos en el instante exacto
  // del límite y deja el estado en "limit". Idempotente.
  function applyLimit(state, nowMs) {
    if (!isValidTimerState(state) || !isFiniteNumber(nowMs)) return state;
    if (state.status === 'limit') return state;

    const segments = closeOpenSegment(state.segments, nowMs);
    const total = sumSegments(segments, nowMs);
    if (total < LIMIT_MS) return state;

    let remaining = LIMIT_MS;
    const clipped = [];

    for (const segment of segments) {
      const duration = segment.end - segment.start;

      if (duration < remaining) {
        clipped.push({ start: segment.start, end: segment.end });
        remaining -= duration;
      } else {
        clipped.push({ start: segment.start, end: segment.start + remaining });
        remaining = 0;
        break;
      }
    }

    return {
      ...state,
      status: 'limit',
      segments: clipped,
      limitAt: clipped[clipped.length - 1].end,
    };
  }

  function settleTimer(state, nowMs) {
    if (!isValidTimerState(state) || !isFiniteNumber(nowMs)) return state;
    if (state.status === 'limit') return state;
    return applyLimit(state, nowMs);
  }

  // Única fuente de verdad de los controles habilitados y de la etiqueta de empezar.
  function getTimerControls(state, hasTopic, hasSubjects) {
    const subjectsAvailable = hasSubjects !== false;
    const controls = {
      start: false,
      pause: false,
      finish: false,
      saveLimit: false,
      discardLimit: false,
      selectDisabled: true,
      startLabel: 'Empezar',
    };

    if (state === null || state === undefined) {
      controls.selectDisabled = !subjectsAvailable;
      controls.start = subjectsAvailable && Boolean(hasTopic);
      return controls;
    }

    if (state.status === 'running') {
      controls.pause = true;
      controls.finish = true;
      return controls;
    }

    if (state.status === 'paused') {
      controls.start = true;
      controls.startLabel = 'Reanudar';
      controls.finish = true;
      return controls;
    }

    if (state.status === 'limit') {
      controls.saveLimit = true;
      controls.discardLimit = true;
      return controls;
    }

    // Estado desconocido: todo deshabilitado, incluido el selector.
    return controls;
  }

  // Reparte cada tramo cerrado entre las fechas locales que toca.
  function buildDayMap(segments) {
    const map = new Map();
    if (!Array.isArray(segments)) return [];

    for (const segment of segments) {
      if (!segment || !isFiniteNumber(segment.start)) continue;
      if (!isFiniteNumber(segment.end) || segment.end <= segment.start) continue;

      let cursor = segment.start;

      while (cursor < segment.end) {
        let nextMidnight = getNextLocalMidnight(cursor);
        if (!isFiniteNumber(nextMidnight) || nextMidnight <= cursor) {
          nextMidnight = segment.end;
        }

        const cut = Math.min(segment.end, nextMidnight);
        if (cut <= cursor) break;

        const dateKey = getLocalDateKey(cursor);
        if (!dateKey) break;

        map.set(dateKey, (map.get(dateKey) || 0) + (cut - cursor));
        cursor = cut;
      }
    }

    return Array.from(map, ([dateKey, ms]) => ({ dateKey, ms }))
      .filter((entry) => entry.ms > 0)
      .sort((a, b) => a.dateKey.localeCompare(b.dateKey));
  }

  function msToMinutes(ms) {
    if (!isFiniteNumber(ms) || ms < MS_PER_MINUTE) return 0;
    return Math.max(1, Math.round(ms / MS_PER_MINUTE));
  }

  // Convierte el tiempo medido en 0, 1 o varias sesiones, una por día local.
  function buildSessionsFromTimer(state, endMs) {
    if (!isValidTimerState(state) || !isFiniteNumber(endMs)) return [];

    const stopped = stopTimer(state, endMs);
    const dayMap = buildDayMap(stopped.segments);
    const sessions = [];

    for (const entry of dayMap) {
      const minutes = msToMinutes(entry.ms);
      if (minutes > 0) {
        sessions.push({ date: entry.dateKey, topic: stopped.topic, minutes });
      }
    }

    return sessions;
  }

  function formatSessionDay(dateKey) {
    const parts = parseDateKey(dateKey);
    return parts ? String(parts.day) : null;
  }

  function buildSaveMessage(sessions) {
    if (!Array.isArray(sessions) || sessions.length === 0) return null;

    const days = [];
    for (const item of sessions) {
      if (!item || typeof item.topic !== 'string' || !isFiniteNumber(item.minutes)) return null;

      const day = formatSessionDay(item.date);
      if (day === null) return null;
      days.push(day);
    }

    const topic = sessions[0].topic;

    // Una sola sesión: sin día, tal como fija la especificación.
    if (sessions.length === 1) {
      return `Sesión guardada: ${topic}, ${sessions[0].minutes} min`;
    }

    const parts = sessions.map((item, index) => `${item.minutes} min el ${days[index]}`);
    const list = `${parts.slice(0, -1).join(', ')} y ${parts[parts.length - 1]}`;
    return `Sesiones guardadas: ${topic}, ${list}`;
  }

  function buildTooShortMessage() {
    return TIMER_MESSAGES.tooShort;
  }

  function buildRestoreMessage(topic) {
    if (typeof topic !== 'string') return null;
    return `Sesión en curso: ${topic}`;
  }

  // Validación estructural única, compartida por parse y por los tests.
  function isValidTimerState(state) {
    if (!state || typeof state !== 'object' || Array.isArray(state)) return false;
    if (state.version !== TIMER_VERSION) return false;
    if (typeof state.topic !== 'string' || state.topic.trim() === '') return false;
    if (!['running', 'paused', 'limit'].includes(state.status)) return false;
    if (!Array.isArray(state.segments) || state.segments.length === 0) return false;

    let openCount = 0;
    let previousEnd = null;

    for (let index = 0; index < state.segments.length; index++) {
      const segment = state.segments[index];

      if (!segment || typeof segment !== 'object' || Array.isArray(segment)) return false;
      if (!isFiniteNumber(segment.start)) return false;
      if (segment.end !== null && !isFiniteNumber(segment.end)) return false;
      if (segment.end !== null && segment.end < segment.start) return false;

      if (index > 0) {
        if (previousEnd === null) return false;
        if (segment.start < previousEnd) return false;
      }

      if (segment.end === null) {
        openCount += 1;
        if (index !== state.segments.length - 1) return false;
      }

      previousEnd = segment.end;
    }

    if (state.status === 'running') {
      return openCount === 1 && state.limitAt === null;
    }

    if (state.status === 'paused') {
      return openCount === 0 && state.limitAt === null;
    }

    if (openCount !== 0 || !isFiniteNumber(state.limitAt)) return false;
    return state.limitAt === state.segments[state.segments.length - 1].end;
  }

  function serialiseTimerState(state) {
    if (!isValidTimerState(state)) return null;
    return JSON.stringify(copyTimerState(state));
  }

  function parseTimerState(text) {
    if (typeof text !== 'string') return null;

    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      return null;
    }

    if (!isValidTimerState(parsed)) return null;
    return copyTimerState(parsed);
  }

  function serialiseTimerSnapshot(state, savedAt) {
    if (!isValidTimerState(state) || !isFiniteNumber(savedAt)) return null;

    return JSON.stringify({
      version: TIMER_VERSION,
      savedAt,
      state: copyTimerState(state),
    });
  }

  function parseTimerSnapshot(text) {
    if (typeof text !== 'string') return null;

    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      return null;
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    if (parsed.version !== TIMER_VERSION) return null;
    if (!isFiniteNumber(parsed.savedAt)) return null;
    if (!isValidTimerState(parsed.state)) return null;

    return { savedAt: parsed.savedAt, state: copyTimerState(parsed.state) };
  }

  const Timer = {
    LIMIT_MS,
    TIMER_VERSION,
    MS_PER_MINUTE,
    TIMER_MESSAGES,
    formatClock,
    getLocalDateKey,
    getNextLocalMidnight,
    createTimerState,
    getElapsedMs,
    settleTimer,
    pauseTimer,
    resumeTimer,
    stopTimer,
    applyLimit,
    getTimerControls,
    buildDayMap,
    msToMinutes,
    buildSessionsFromTimer,
    buildSaveMessage,
    buildTooShortMessage,
    buildRestoreMessage,
    isValidTimerState,
    serialiseTimerState,
    parseTimerState,
    serialiseTimerSnapshot,
    parseTimerSnapshot,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Timer;
  } else if (typeof globalThis !== 'undefined') {
    // En el navegador (script clásico) las funciones quedan accesibles para app.js.
    Object.assign(globalThis, Timer);
  }
})();
