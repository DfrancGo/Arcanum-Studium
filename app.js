const STORAGE_KEY = 'diario-estudio-sesiones';
const SUBJECTS_KEY = 'diario-estudio-subjects';

// Cronómetro: la medición vive en sessionStorage de esta pestaña. La copia de
// traspaso solo se escribe al cerrar la pestaña, en localStorage.
const TIMER_KEY = 'diario-estudio-timer';
const TIMER_TAB_KEY = 'diario-estudio-timer-tab';
const TIMER_SNAPSHOT_PREFIX = 'diario-estudio-timer:';
const TIMER_STATUS_CLASSES = [
  'timer-status--ok',
  'timer-status--warn',
  'timer-status--error',
  'timer-status--info',
];

let timerState = null;
let timerInterval = null;
let timerTabId = null;

function loadSubjects() {
  const json = localStorage.getItem(SUBJECTS_KEY);
  if (!json) return [];
  let subjects = JSON.parse(json);
  // Migración: si está en formato antiguo (strings), convertir a objetos
  if (subjects.length > 0 && typeof subjects[0] === 'string') {
    subjects = subjects.map(name => ({ name, weeklyGoal: 180 }));
    saveSubjects(subjects);
  }
  return subjects;
}

function saveSubjects(subjects) {
  localStorage.setItem(SUBJECTS_KEY, JSON.stringify(subjects));
}

function populateTopicSelect(subjects) {
  const sel = document.getElementById('topic');
  sel.innerHTML = '';
  const list = subjects || loadSubjects();
  list.forEach(sub => {
    const opt = document.createElement('option');
    opt.value = sub.name;
    opt.textContent = sub.name;
    sel.appendChild(opt);
  });
}

function addSubject() {
  const input = document.getElementById('subjects');
  if (!input) return;
  const raw = input.value.split(',');
  const newNames = raw.map(s => s.trim()).filter(s => s.length > 0);
  if (newNames.length === 0) return;

  const existing = loadSubjects();
  const existingNames = existing.map(s => s.name);
  const toAdd = newNames.filter(n => !existingNames.includes(n)).map(n => ({ name: n, weeklyGoal: 180 }));
  if (toAdd.length > 0) {
    saveSubjects([...existing, ...toAdd]);
    populateTopicSelect();
    refreshTimerSubjects();
  }
  input.value = '';
}

function deleteSubject(subjectName) {
  if (!confirm(`¿Eliminar "${subjectName}"?`)) return;
  const subjects = loadSubjects().filter(s => s.name !== subjectName);
  saveSubjects(subjects);
  populateTopicSelect();
  refreshTimerSubjects();
  renderSubjectSidebar();
}

function setNote(subjectName, newNote) {
  const note = newNote ? newNote.trim() : '';
  const subjects = loadSubjects();
  const subject = subjects.find(s => s.name === subjectName);
  if (!subject) return;
  if (note === '') {
    delete subject.note;
  } else {
    subject.note = note;
  }
  saveSubjects(subjects);
  renderSubjectSidebar();
}

function setWeeklyGoal(subjectName, newGoal) {
  const goal = Math.max(1, parseInt(newGoal, 10));
  if (isNaN(goal)) return;
  const subjects = loadSubjects();
  const subject = subjects.find(s => s.name === subjectName);
  if (subject) {
    subject.weeklyGoal = goal;
    saveSubjects(subjects);
    renderSubjectSidebar();
  }
}

function loadSessions() {
  const json = localStorage.getItem(STORAGE_KEY);
  if (!json) return [];
  try {
    const sessions = JSON.parse(json);
    return Array.isArray(sessions) ? sessions : [];
  } catch (error) {
    // Datos corruptos: se devuelve una lista vacía y NO se toca la clave guardada.
    return [];
  }
}

function saveSessions(sessions) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions));
}


function formatDate(date) {
  const d = new Date(date);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2,'0');
  const dd = String(d.getDate()).padStart(2,'0');
  return `${yyyy}-${mm}-${dd}`;
}

// Convierte "AAAA-MM-DD" en un Date local. Evita la interpretación UTC de
// new Date("AAAA-MM-DD"), que desplaza el día en zonas al oeste de UTC.
function localDateFromKey(dateKey) {
  const parts = parseDateKey(dateKey);
  if (!parts) return null;
  return new Date(parts.year, parts.month - 1, parts.day);
}

function todayDate() {
  const now = new Date();
  now.setHours(0,0,0,0);
  return formatDate(now);
}

function yesterdayDate() {
  const y = new Date();
  y.setHours(0,0,0,0);
  y.setDate(y.getDate() - 1);
  return formatDate(y);
}

function getWeekStart() {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const day = today.getDay();
  const diff = day === 0 ? 6 : day - 1;
  today.setDate(today.getDate() - diff);
  return formatDate(today);
}

function computeWeeklyMinutes(sessions) {
  const weekStart = getWeekStart();
  let total = 0;
  for (const s of sessions) {
    if (s.date >= weekStart) {
      total += s.minutes;
    }
  }
  return total;
}

function computeWeeklyMinutesBySubject(sessions) {
  const weekStart = getWeekStart();
  const bySubject = {};
  for (const s of sessions) {
    if (s.date >= weekStart) {
      bySubject[s.topic] = (bySubject[s.topic] || 0) + s.minutes;
    }
  }
  return bySubject;
}

function renderSubjectSidebar() {
  const subjects = loadSubjects();
  const sessions = loadSessions();
  const weeklyBySubject = computeWeeklyMinutesBySubject(sessions);
  const ul = document.getElementById('subjects-sidebar-list');
  ul.innerHTML = '';

  const sorted = [...subjects].sort((a, b) => a.name.localeCompare(b.name));

  sorted.forEach(sub => {
    const mins = weeklyBySubject[sub.name] || 0;
    const meetsGoal = mins >= sub.weeklyGoal;

    // Contenedor para posicionar 📝 fuera del cuadro de color
    const wrapper = document.createElement('div');
    wrapper.className = 'subject-card';

    const li = document.createElement('li');
    li.className = meetsGoal ? 'subject-ok' : 'subject-warning';

    // Fila superior: nombre de la asignatura
    const nameSpan = document.createElement('span');
    nameSpan.textContent = sub.name;
    nameSpan.className = 'subject-name';
    li.appendChild(nameSpan);

    // Fila inferior: objetivo, minutos y botón eliminar
    const infoRow = document.createElement('span');
    infoRow.className = 'subject-info-row';

    // Info del objetivo (clicable para editar)
    const goalBtn = document.createElement('button');
    goalBtn.className = 'subject-goal-info';
    goalBtn.textContent = `🏁${sub.weeklyGoal} min`;
    goalBtn.setAttribute('aria-label', 'Cambiar objetivo semanal');
    goalBtn.title = 'Click para cambiar el objetivo';
    goalBtn.addEventListener('click', function () {
      const input = document.createElement('input');
      input.type = 'number';
      input.min = '1';
      input.value = sub.weeklyGoal;
      input.className = 'goal-edit-input';
      input.setAttribute('aria-label', 'Nuevo objetivo en minutos');
      input.addEventListener('blur', function () {
        setWeeklyGoal(sub.name, input.value);
      });
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          setWeeklyGoal(sub.name, input.value);
          input.blur();
        }
        if (e.key === 'Escape') {
          input.value = sub.weeklyGoal;
          input.blur();
        }
      });
      goalBtn.replaceWith(input);
      input.focus();
      input.select();
    });
    infoRow.appendChild(goalBtn);

    // Minutos de esta semana
    const minsSpan = document.createElement('span');
    minsSpan.textContent = mins + ' min';
    minsSpan.className = 'subject-mins';
    infoRow.appendChild(minsSpan);

    // Botón eliminar
    const delBtn = document.createElement('button');
    delBtn.className = 'subject-delete-btn';
    delBtn.textContent = '\u00d7';
    delBtn.setAttribute('aria-label', 'Eliminar asignatura');
    delBtn.title = 'Eliminar asignatura';
    delBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      deleteSubject(sub.name);
    });
    infoRow.appendChild(delBtn);

    li.appendChild(infoRow);

    wrapper.appendChild(li);

    // Botón de nota — emoji 📝 fuera del cuadro, arriba a la derecha
    const noteBtn = document.createElement('button');
    noteBtn.className = 'subject-note-btn';
    noteBtn.textContent = '📝';
    noteBtn.setAttribute('aria-label', 'Editar nota de temas a reforzar');
    noteBtn.title = sub.note || 'Añadir nota de temas a reforzar';
    noteBtn.addEventListener('click', function () {
      const currentNote = sub.note || '';
      const input = document.createElement('input');
      input.type = 'text';
      input.maxLength = '50';
      input.value = currentNote;
      input.placeholder = 'Temas a reforzar…';
      input.className = 'note-edit-input';
      input.setAttribute('aria-label', 'Nota de ' + sub.name);
      input.addEventListener('blur', function () {
        setNote(sub.name, input.value);
      });
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          setNote(sub.name, input.value);
          input.blur();
        }
        if (e.key === 'Escape') {
          input.value = currentNote;
          input.blur();
        }
      });
      noteBtn.replaceWith(input);
      input.focus();
      input.select();
    });
    wrapper.appendChild(noteBtn);

    ul.appendChild(wrapper);
  });
}

function computeMonthlyDays(sessions) {
  const now = new Date();
  const prefix = String(now.getFullYear()) + '-' + String(now.getMonth() + 1).padStart(2, '0');

  const todayParts = { y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() };
  const uniqueDays = new Set();

  for (const s of sessions) {
    const [year, month, day] = s.date.split('-').map(Number);
    if (year > todayParts.y || (year === todayParts.y && month > todayParts.m) ||
        (year === todayParts.y && month === todayParts.m && day > todayParts.d)) {
      continue;
    }
    if (s.date.startsWith(prefix)) {
      uniqueDays.add(s.date);
    }
  }
  return uniqueDays.size;
}

function computeStreak(sessions) {
  const dates = new Set(sessions.map(s => s.date));
  let last = todayDate();
  if (!dates.has(last)) {
    last = yesterdayDate();
    if (!dates.has(last)) {
      return 0;
    }
  }
  let streak = 0;
  // Fecha local, nunca new Date("AAAA-MM-DD") que se interpreta en UTC.
  let d = localDateFromKey(last);
  if (!d) return 0;
  while (dates.has(formatDate(d))) {
    streak++;
    d.setDate(d.getDate() - 1);
  }
  return streak;
}

function computeBestStreak(sessions) {
  const today = localDateFromKey(todayDate());
  if (!today) return 0;
  const datesSet = new Set();
  for (const s of sessions) {
    const d = localDateFromKey(s.date);
    if (d && d <= today) {
      datesSet.add(s.date);
    }
  }
  if (datesSet.size === 0) return 0;
  const sortedDates = Array.from(datesSet).sort();
  let best = 0;
  let current = 0;
  let prev = null;
  for (const dStr of sortedDates) {
    if (prev) {
      // addDays respeta meses, años bisiestos y cambios de hora sin usar UTC.
      if (addDays(prev, 1) === dStr) {
        current += 1;
      } else {
        best = Math.max(best, current);
        current = 1;
      }
    } else {
      current = 1;
    }
    prev = dStr;
  }
  best = Math.max(best, current);
  return best;
}


function renderWeeklyMinutes() {
  const sessions = loadSessions();
  const total = computeWeeklyMinutes(sessions);
  const el = document.getElementById('weekly-minutes');
  el.textContent = `Esta semana: ${total} min`;
}

function renderMonthlyDays() {
  const sessions = loadSessions();
  const count = computeMonthlyDays(sessions);
  const el = document.getElementById('monthly-days');
  el.textContent = `Este mes: ${count} días`;
}

// ── Mapa de calor ────────────────────────────────────────────────
// El cálculo vive en heatmap.js; aquí solo se pinta el resultado.

let activeDateKey = null;
let activeCell = null;

// Construye la cuadrícula de 13 columnas × 7 filas (la última cortada en hoy).
function renderHeatmap() {
  closeDayDetail();

  const grid = document.getElementById('heatmap-grid');
  const dayLabels = document.querySelector('.heatmap-day-labels');
  if (!grid) return;

  const todayKey = todayDate();
  const columns = buildHeatmapWeeks(loadSessions(), todayKey);
  const fragment = document.createDocumentFragment();

  if (dayLabels) {
    dayLabels.innerHTML = '';
    // Hueco inicial para alinear las etiquetas con la fila de días.
    const spacer = document.createElement('span');
    spacer.className = 'heatmap-day-label-spacer';
    dayLabels.appendChild(spacer);
  }

  columns.forEach((column) => {
    // La etiqueta de columna es el día del mes del lunes de esa semana.
    const columnLabel = document.createElement('span');
    columnLabel.className = 'heatmap-col-label';
    columnLabel.setAttribute('aria-hidden', 'true');
    columnLabel.textContent = String(parseDateKey(column.weekStartKey).day);
    fragment.appendChild(columnLabel);

    column.cells.forEach((cell) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'heatmap-cell level-' + cell.level + (cell.isToday ? ' is-today' : '');
      button.dataset.date = cell.dateKey;

      const display = toDisplayDate(cell.dateKey);
      const description = cell.isActive
        ? display + ' · ' + cell.minutes + ' min'
        : display + ' · Sin sesiones';
      button.title = description;
      button.setAttribute('aria-label', description);

      fragment.appendChild(button);
    });
  });

  // Una sola inserción en el DOM para evitar parpadeo.
  grid.innerHTML = '';
  grid.appendChild(fragment);

  if (dayLabels) {
    DAY_LABELS.forEach((label) => {
      const span = document.createElement('span');
      span.className = 'heatmap-day-label';
      span.textContent = label;
      dayLabels.appendChild(span);
    });
  }
}

function openDayDetail(cell) {
  const dateKey = cell.dataset.date;

  // Clic en la misma celda: se cierra.
  if (activeDateKey === dateKey) {
    closeDayDetail();
    return;
  }

  const box = document.getElementById('heatmap-detail');
  if (!box) return;

  // «Hoy» se recalcula en cada clic para no mentir si la página cruza medianoche.
  const todayKey = todayDate();
  const byDay = aggregateSessionsByDay(loadSessions(), todayKey);
  const detail = buildDayDetail(byDay, dateKey, todayKey);
  if (!detail) return;

  box.innerHTML = '';

  const heading = document.createElement('h3');
  heading.textContent = detail.date;
  box.appendChild(heading);

  if (detail.kind === 'sessions') {
    const list = document.createElement('ul');
    detail.subjects.forEach((subject) => {
      const item = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = subject.name;
      const minutes = document.createElement('span');
      minutes.textContent = subject.minutes + ' min';
      item.appendChild(name);
      item.appendChild(minutes);
      list.appendChild(item);
    });
    box.appendChild(list);
  } else {
    const message = document.createElement('p');
    message.textContent = detail.kind === 'future' ? 'Día futuro' : 'Sin sesiones ese día';
    box.appendChild(message);
  }

  box.hidden = false;
  positionDetail(cell);

  activeDateKey = dateKey;
  activeCell = cell;
}

// Coloca el cuadro junto a la celda sin salirse de la pantalla.
function positionDetail(cell) {
  const box = document.getElementById('heatmap-detail');
  if (!box) return;

  const margin = 8;
  const cellRect = cell.getBoundingClientRect();
  const boxRect = box.getBoundingClientRect();

  let left = cellRect.left + cellRect.width / 2 - boxRect.width / 2;
  left = Math.max(margin, Math.min(left, window.innerWidth - boxRect.width - margin));

  let top = cellRect.bottom + 6;
  if (top + boxRect.height > window.innerHeight - margin) {
    top = cellRect.top - boxRect.height - 6;
  }
  top = Math.max(margin, top);

  box.style.left = left + 'px';
  box.style.top = top + 'px';
}

function closeDayDetail() {
  const box = document.getElementById('heatmap-detail');
  if (!box || box.hidden) return;

  box.hidden = true;
  box.innerHTML = '';
  activeDateKey = null;
  activeCell = null;
}

// Eventos del mapa: un listener por contenedor, nunca uno por celda.
function initHeatmapEvents() {
  const grid = document.getElementById('heatmap-grid');
  if (grid) {
    grid.addEventListener('click', function (event) {
      const cell = event.target.closest('.heatmap-cell');
      if (cell) openDayDetail(cell);
    });
  }

  document.addEventListener('click', function (event) {
    if (activeDateKey === null) return;
    const box = document.getElementById('heatmap-detail');
    if (box && box.contains(event.target)) return;
    // Los clics en celdas ya los gestiona el listener de la cuadrícula.
    if (event.target.closest && event.target.closest('.heatmap-cell')) return;
    closeDayDetail();
  });

  document.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape' || activeDateKey === null) return;
    const cell = activeCell;
    closeDayDetail();
    if (cell) cell.focus();
  });

  // El cuadro es fixed: si la página se mueve, se cierra para no quedar desanclado.
  window.addEventListener('scroll', function () {
    if (activeDateKey !== null) closeDayDetail();
  }, { passive: true, capture: true });

  window.addEventListener('resize', function () {
    if (activeDateKey !== null) closeDayDetail();
  });
}

function renderBestStreak(sessions) {
  const best = computeBestStreak(sessions);
  const h2 = document.getElementById('best-streak');
  h2.textContent = `Récord: ${best}${best === 1 ? ' día' : ' días'}`;
}

function renderStreak() {
  const sessions = loadSessions();
  const streak = computeStreak(sessions);
  const el = document.getElementById('streak');
  el.textContent = streak;
  const label = document.getElementById('streak-label');
  if (label) {
    label.textContent = streak === 1 ? 'día seguido' : 'días seguidos';
  }
}

function renderList() {
  const today = todayDate();
  const sessions = getRecentSessions(loadSessions(), today, 10);
  const ul = document.getElementById('session-list');
  ul.replaceChildren();

  if (sessions.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'session-empty';
    empty.textContent = 'Aún no hay sesiones, ¿te animas a aprender?';
    ul.appendChild(empty);
    return;
  }

  sessions.forEach(s => {
    const li = document.createElement('li');
    const topic = document.createElement('strong');
    topic.className = 'session-topic';
    topic.textContent = s.topic;
    const relative = document.createElement('span');
    relative.className = 'session-relative';
    relative.textContent = formatRelativeDay(s.date, today);
    relative.title = toDisplayDate(s.date) || s.date;
    const minutes = document.createElement('span');
    minutes.className = 'session-minutes';
    minutes.textContent = s.minutes + ' min';
    li.appendChild(topic);
    li.appendChild(relative);
    li.appendChild(minutes);
    ul.appendChild(li);
  });
}

const FUTURE_DATE_MESSAGE = 'No puedes registrar sesiones en fechas futuras.';

// Mantiene el límite del selector y el mensaje de error en la fecha local de hoy.
function syncDateLimit() {
  const input = document.getElementById('date');
  if (!input) return;
  const today = todayDate();
  input.max = today;
  if (isFutureDateKey(input.value, today)) {
    input.setCustomValidity(FUTURE_DATE_MESSAGE);
  } else {
    input.setCustomValidity('');
  }
}

function initDefaultDate() {
  const input = document.getElementById('date');
  input.value = todayDate();
  syncDateLimit();
  input.addEventListener('input', syncDateLimit);
  input.addEventListener('change', syncDateLimit);
  input.addEventListener('focus', syncDateLimit);
  input.addEventListener('pointerdown', syncDateLimit);
  input.addEventListener('invalid', function () {
    if (isFutureDateKey(input.value, todayDate())) {
      input.setCustomValidity(FUTURE_DATE_MESSAGE);
    }
  });
}

function handleSubmit(e) {
  e.preventDefault();
  const dateInput = document.getElementById('date');
  syncDateLimit();
  const date = dateInput.value;
  if (isFutureDateKey(date, todayDate())) {
    dateInput.reportValidity();
    return;
  }
  const topic = document.getElementById('topic').value.trim();
  const minutes = parseInt(document.getElementById('minutes').value,10);
  // Handle subjects input
  const subjectsInput = document.getElementById('subjects');
  if (subjectsInput) {
    const subjText = subjectsInput.value.trim();
    if (subjText) {
      const newNames = subjText.split(',').map(s=>s.trim()).filter(Boolean);
      const existing = loadSubjects();
      const existingNames = existing.map(s => s.name);
      const toAdd = newNames.filter(n => !existingNames.includes(n)).map(n => ({ name: n, weeklyGoal: 180 }));
      if (toAdd.length) {
        saveSubjects([...existing, ...toAdd]);
        populateTopicSelect();
        refreshTimerSubjects();
      }
    }
  }
  if (!date || !topic || isNaN(minutes) || minutes <=0) return;
  const sessions = loadSessions();
  sessions.push({date, topic, minutes});
  saveSessions(sessions);
  renderStreak();
  const heroNum = document.getElementById('streak');
  heroNum.classList.remove('pulse');
  void heroNum.offsetWidth;
  heroNum.classList.add('pulse');
  renderList();
  
  populateTopicSelect();
  refreshTimerSubjects();
  renderBestStreak(loadSessions());
  renderWeeklyMinutes();
  renderMonthlyDays();
  renderSubjectSidebar();
  renderHeatmap();
  document.getElementById('topic').value = '';
  document.getElementById('minutes').value = '';
}

// ── Cronómetro ───────────────────────────────────────────────────
// La lógica pura vive en timer.js; aquí solo se orquesta el DOM, el intervalo
// de un segundo y la persistencia por pestaña.

function sortedSubjects() {
  return loadSubjects().slice().sort((a, b) => a.name.localeCompare(b.name));
}

function refreshTimerSubjects() {
  const select = document.getElementById('timer-subject');
  if (!select) return;
  // Con una medición activa el selector queda bloqueado y no se reconstruye.
  if (timerState) return;

  const previous = select.value;
  const names = sortedSubjects().map((subject) => subject.name);
  select.replaceChildren();

  if (names.length > 0) {
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = 'Elige una asignatura';
    select.appendChild(placeholder);
  }

  names.forEach((name) => {
    const option = document.createElement('option');
    option.value = name;
    option.textContent = name;
    select.appendChild(option);
  });

  select.value = names.includes(previous) ? previous : '';

  // Repinta la card: sin esto, tras añadir la primera asignatura el selector
  // seguiría deshabilitado y el aviso visible hasta el siguiente cambio.
  renderTimer();
}

// Si la asignatura de una medición restaurada ya no existe, se muestra como
// opción temporal no seleccionable para no perder el nombre capturado.
function ensureTimerTopicOption(topic) {
  const select = document.getElementById('timer-subject');
  if (!select || !topic) return;

  const exists = Array.from(select.options).some((option) => option.value === topic);
  if (!exists) {
    const option = document.createElement('option');
    option.value = topic;
    option.textContent = topic;
    option.disabled = true;
    select.appendChild(option);
  }
  select.value = topic;
}

function selectedTimerTopic() {
  const select = document.getElementById('timer-subject');
  return select ? select.value.trim() : '';
}

function setTimerStatus(message, kind) {
  const status = document.getElementById('timer-status');
  if (!status) return;

  status.classList.remove(...TIMER_STATUS_CLASSES);
  status.textContent = message || '';
  if (kind) status.classList.add('timer-status--' + kind);
}

function updateTimerClock(nowMs) {
  const clock = document.getElementById('timer-clock');
  if (!clock) return;
  clock.textContent = formatClock(getElapsedMs(timerState, nowMs));
}

function renderTimer() {
  const clock = document.getElementById('timer-clock');
  if (!clock) return;

  updateTimerClock(Date.now());

  const select = document.getElementById('timer-subject');
  const hasSubjects = loadSubjects().length > 0;
  const hasTopic = selectedTimerTopic() !== '';
  const controls = getTimerControls(timerState, hasTopic, hasSubjects);

  const start = document.getElementById('timer-start');
  if (start) {
    start.disabled = !controls.start;
    start.setAttribute('aria-label', controls.startLabel);
    start.title = controls.startLabel;
  }

  const pause = document.getElementById('timer-pause');
  if (pause) pause.disabled = !controls.pause;

  const finish = document.getElementById('timer-finish');
  if (finish) finish.disabled = !controls.finish;

  if (select) select.disabled = controls.selectDisabled;

  const saveLimit = document.getElementById('timer-save-limit');
  if (saveLimit) saveLimit.disabled = !controls.saveLimit;

  const discardLimit = document.getElementById('timer-discard-limit');
  if (discardLimit) discardLimit.disabled = !controls.discardLimit;

  const hint = document.getElementById('timer-empty-hint');
  if (hint) hint.hidden = !(!hasSubjects && timerState === null);

  const limitPanel = document.getElementById('timer-limit');
  if (limitPanel) limitPanel.hidden = !(timerState && timerState.status === 'limit');
}

// Mueve el foco solo a controles que existen y están habilitados.
function focusTimerElement(id) {
  const element = document.getElementById(id);
  if (element && !element.disabled) element.focus();
}

// Al volver a inactivo, el foco va a empezar si se puede; si no, al selector.
function focusTimerStart() {
  const start = document.getElementById('timer-start');
  if (start && !start.disabled) {
    start.focus();
    return;
  }
  focusTimerElement('timer-subject');
}

function startTimerInterval() {
  if (timerInterval !== null) return;
  timerInterval = setInterval(tickTimer, 1000);
}

function stopTimerInterval() {
  if (timerInterval === null) return;
  clearInterval(timerInterval);
  timerInterval = null;
}

function handleLimitReached(state) {
  timerState = state;
  persistTimerState();
  stopTimerInterval();
  renderTimer();
  setTimerStatus(TIMER_MESSAGES.limit, 'warn');
  focusTimerElement('timer-save-limit');
}

function tickTimer() {
  if (!timerState || timerState.status !== 'running') return;

  const now = Date.now();
  const settled = settleTimer(timerState, now);
  if (settled.status === 'limit') {
    handleLimitReached(settled);
    return;
  }

  // El tick solo actualiza el reloj: no reescribe botones ni mensajes.
  updateTimerClock(now);
}

function handleTimerStart() {
  if (timerState === null) {
    const topic = selectedTimerTopic();
    if (!topic) return;

    const state = createTimerState(topic, Date.now());
    if (!state) return;

    timerState = state;
    persistTimerState();
    startTimerInterval();
    renderTimer();
    setTimerStatus(TIMER_MESSAGES.started, 'ok');
    focusTimerElement('timer-pause');
    return;
  }

  if (timerState.status === 'paused') {
    const resumed = resumeTimer(timerState, Date.now());
    if (resumed === timerState) return;

    timerState = resumed;
    persistTimerState();
    startTimerInterval();
    renderTimer();
    setTimerStatus(TIMER_MESSAGES.resumed, 'ok');
    focusTimerElement('timer-pause');
  }
}

function handleTimerPause() {
  if (!timerState || timerState.status !== 'running') return;

  const now = Date.now();
  const settled = settleTimer(timerState, now);
  if (settled.status === 'limit') {
    handleLimitReached(settled);
    return;
  }

  timerState = pauseTimer(settled, now);
  persistTimerState();
  stopTimerInterval();
  renderTimer();
  setTimerStatus(TIMER_MESSAGES.paused, 'info');
  focusTimerElement('timer-start');
}

function restoreTimerSubjectSelection(topic) {
  const select = document.getElementById('timer-subject');
  if (!select) return;

  const exists = Array.from(select.options).some((option) => option.value === topic);
  select.value = exists ? topic : '';
}

function appendSessionsAtomically(newSessions) {
  let raw = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch (error) {
    return { ok: false };
  }

  let base = [];
  if (raw !== null) {
    try {
      base = JSON.parse(raw);
    } catch (error) {
      // No se pisa un dato corrupto con una sesión nueva.
      return { ok: false };
    }
    if (!Array.isArray(base)) return { ok: false };
  }

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...base, ...newSessions]));
  } catch (error) {
    return { ok: false };
  }

  return { ok: true };
}

function saveTimerSessions(state, sessions) {
  const result = appendSessionsAtomically(sessions);

  if (!result.ok) {
    // El tiempo medido se conserva congelado para poder reintentar.
    timerState = state;
    persistTimerState();
    stopTimerInterval();
    renderTimer();
    setTimerStatus(TIMER_MESSAGES.saveError, 'error');
    return false;
  }

  const lastTopic = state.topic;
  clearTimerState();
  refreshTimerSubjects();
  restoreTimerSubjectSelection(lastTopic);
  renderTimer();
  refreshDashboard();
  setTimerStatus(buildSaveMessage(sessions), 'ok');
  focusTimerStart();
  return true;
}

function handleTimerFinish() {
  if (!timerState || timerState.status === 'limit') return;

  const now = Date.now();
  const settled = settleTimer(timerState, now);
  if (settled.status === 'limit') {
    handleLimitReached(settled);
    return;
  }

  const stopped = stopTimer(settled, now);
  const sessions = buildSessionsFromTimer(stopped, now);

  if (sessions.length === 0) {
    const lastTopic = stopped.topic;
    clearTimerState();
    refreshTimerSubjects();
    restoreTimerSubjectSelection(lastTopic);
    renderTimer();
    setTimerStatus(buildTooShortMessage(), 'warn');
    focusTimerStart();
    return;
  }

  saveTimerSessions(stopped, sessions);
}

function handleTimerSaveLimit() {
  if (!timerState || timerState.status !== 'limit') return;

  const sessions = buildSessionsFromTimer(timerState, Date.now());
  if (sessions.length === 0) {
    const lastTopic = timerState.topic;
    clearTimerState();
    refreshTimerSubjects();
    restoreTimerSubjectSelection(lastTopic);
    renderTimer();
    setTimerStatus(buildTooShortMessage(), 'warn');
    focusTimerStart();
    return;
  }

  saveTimerSessions(timerState, sessions);
}

function handleTimerDiscardLimit() {
  if (!timerState || timerState.status !== 'limit') return;

  const lastTopic = timerState.topic;
  clearTimerState();
  refreshTimerSubjects();
  restoreTimerSubjectSelection(lastTopic);
  renderTimer();
  setTimerStatus(TIMER_MESSAGES.discarded, 'warn');
  focusTimerStart();
}

function getTimerTabId() {
  if (timerTabId) return timerTabId;

  try {
    const stored = sessionStorage.getItem(TIMER_TAB_KEY);
    if (stored) {
      timerTabId = stored;
      return timerTabId;
    }

    const generated = 'tab-' + Date.now().toString(36) + '-' +
      Math.random().toString(36).slice(2, 10);
    sessionStorage.setItem(TIMER_TAB_KEY, generated);
    timerTabId = generated;
  } catch (error) {
    timerTabId = 'tab-memory-' + Date.now().toString(36);
  }

  return timerTabId;
}

function removeTimerSnapshot(tabId) {
  try {
    localStorage.removeItem(TIMER_SNAPSHOT_PREFIX + tabId);
  } catch (error) {
    // Sin localStorage no hay copia que borrar.
  }
}

function clearTimerStorage() {
  try {
    sessionStorage.removeItem(TIMER_KEY);
  } catch (error) {
    // El almacenamiento puede no estar disponible.
  }
  removeTimerSnapshot(getTimerTabId());
}

function persistTimerState() {
  if (!timerState) return;

  const text = serialiseTimerState(timerState);
  if (!text) return;

  try {
    sessionStorage.setItem(TIMER_KEY, text);
  } catch (error) {
    setTimerStatus('No se pudo guardar el estado del cronómetro en este navegador', 'error');
  }
}

function restoreTimerState() {
  let invalid = false;
  let liveRaw = null;

  try {
    liveRaw = sessionStorage.getItem(TIMER_KEY);
  } catch (error) {
    return { state: null, invalid: false };
  }

  if (liveRaw !== null) {
    const live = parseTimerState(liveRaw);
    if (live) {
      removeTimerSnapshot(getTimerTabId());
      return { state: live, invalid: false };
    }

    invalid = true;
    try {
      sessionStorage.removeItem(TIMER_KEY);
    } catch (error) {
      // Se ignora: la clave ya no es utilizable.
    }
  }

  const snapshotKeys = [];
  try {
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (typeof key === 'string' && key.startsWith(TIMER_SNAPSHOT_PREFIX)) {
        snapshotKeys.push(key);
      }
    }
  } catch (error) {
    return { state: null, invalid };
  }

  let newest = null;
  for (const key of snapshotKeys) {
    let raw = null;
    try {
      raw = localStorage.getItem(key);
    } catch (error) {
      continue;
    }

    const snapshot = parseTimerSnapshot(raw);
    if (!snapshot) {
      invalid = true;
      try {
        localStorage.removeItem(key);
      } catch (error) {
        // Se ignora: la copia no es utilizable.
      }
      continue;
    }

    if (!newest || snapshot.savedAt > newest.savedAt) {
      newest = { key, savedAt: snapshot.savedAt, state: snapshot.state };
    }
  }

  if (newest) {
    timerTabId = newest.key.slice(TIMER_SNAPSHOT_PREFIX.length);
    try {
      sessionStorage.setItem(TIMER_TAB_KEY, timerTabId);
    } catch (error) {
      // La pestaña puede seguir funcionando solo en memoria.
    }
    try {
      localStorage.removeItem(newest.key);
    } catch (error) {
      // La copia ya se ha leído; no es crítico si no se puede borrar.
    }
    return { state: newest.state, invalid: false };
  }

  return { state: null, invalid };
}

function handleTimerPageHide() {
  if (!timerState) return;

  const text = serialiseTimerSnapshot(timerState, Date.now());
  if (!text) return;

  try {
    localStorage.setItem(TIMER_SNAPSHOT_PREFIX + getTimerTabId(), text);
  } catch (error) {
    // La copia es best-effort; sessionStorage sigue cubriendo la recarga.
  }
}

function handleTimerPageShow(event) {
  if (!event || !event.persisted) return;

  removeTimerSnapshot(getTimerTabId());
  tickTimer();
}

function clearTimerState() {
  timerState = null;
  stopTimerInterval();
  clearTimerStorage();
}

function initTimer() {
  refreshTimerSubjects();

  const restored = restoreTimerState();
  if (restored.state) {
    timerState = settleTimer(restored.state, Date.now());
    persistTimerState();
    ensureTimerTopicOption(timerState.topic);

    if (timerState.status === 'limit') {
      stopTimerInterval();
      renderTimer();
      setTimerStatus(TIMER_MESSAGES.limit, 'warn');
      return;
    }

    renderTimer();
    setTimerStatus(buildRestoreMessage(timerState.topic), 'info');

    if (timerState.status === 'running') startTimerInterval();
    else stopTimerInterval();
    return;
  }

  timerState = null;
  renderTimer();
  setTimerStatus(
    restored.invalid ? TIMER_MESSAGES.restoreError : TIMER_MESSAGES.idle,
    restored.invalid ? 'error' : 'info'
  );
}

function initTimerEvents() {
  const start = document.getElementById('timer-start');
  if (start) start.addEventListener('click', handleTimerStart);

  const pause = document.getElementById('timer-pause');
  if (pause) pause.addEventListener('click', handleTimerPause);

  const finish = document.getElementById('timer-finish');
  if (finish) finish.addEventListener('click', handleTimerFinish);

  const saveLimit = document.getElementById('timer-save-limit');
  if (saveLimit) saveLimit.addEventListener('click', handleTimerSaveLimit);

  const discardLimit = document.getElementById('timer-discard-limit');
  if (discardLimit) discardLimit.addEventListener('click', handleTimerDiscardLimit);

  const subject = document.getElementById('timer-subject');
  if (subject) subject.addEventListener('change', renderTimer);

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) tickTimer();
  });
  window.addEventListener('focus', tickTimer);
  window.addEventListener('pagehide', handleTimerPageHide);
  window.addEventListener('pageshow', handleTimerPageShow);
}

// ── Datos y copia de seguridad ───────────────────────────────────
// La lógica pura vive en exportimport.js; aquí solo se orquesta el DOM.

const BACKUP_STATUS_CLASSES = [
  'backup-status--ok',
  'backup-status--warn',
  'backup-status--error',
];

function setBackupStatus(message, kind) {
  const status = document.getElementById('backup-status');
  if (!status) return;

  status.classList.remove(...BACKUP_STATUS_CLASSES);
  status.textContent = message || '';
  if (kind) status.classList.add('backup-status--' + kind);
  status.hidden = !message;
}

function clearBackupStatus() {
  setBackupStatus('', null);
}

// Comprueba que localStorage acepta escrituras antes de importar. La clave de
// prueba se borra de inmediato y no forma parte de los datos de la aplicación.
function isStorageAvailable() {
  const probeKey = '__diario-estudio-probe__';
  try {
    localStorage.setItem(probeKey, '1');
    localStorage.removeItem(probeKey);
    return true;
  } catch (error) {
    return false;
  }
}

// Lee el archivo como texto UTF-8 estricto: un UTF-16 o bytes inválidos fallan.
function readFileAsText(file) {
  return file.arrayBuffer().then(function (buffer) {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  });
}

function handleExport() {
  clearBackupStatus();

  let sessions;
  let subjects;
  try {
    const sessionsRaw = localStorage.getItem(STORAGE_KEY);
    const subjectsRaw = localStorage.getItem(SUBJECTS_KEY);
    sessions = sessionsRaw === null ? [] : JSON.parse(sessionsRaw);
    subjects = subjectsRaw === null ? [] : JSON.parse(subjectsRaw);
  } catch (error) {
    setBackupStatus('No se pudieron leer los datos guardados', 'error');
    return;
  }

  if (!Array.isArray(sessions) || !Array.isArray(subjects)) {
    setBackupStatus('No se pudieron leer los datos guardados', 'error');
    return;
  }

  if (sessions.length === 0 && subjects.length === 0) {
    setBackupStatus('No hay datos para exportar', 'warn');
    return;
  }

  const validation = validateExportData(sessions, subjects);
  if (!validation.ok) {
    setBackupStatus('No se pudo exportar. ' + validation.message, 'error');
    return;
  }

  const data = normaliseAll(sessions, subjects);
  if (!data) {
    setBackupStatus('No se pudo exportar: los datos guardados no son válidos', 'error');
    return;
  }

  const contents = buildBackup(data.sessions, data.subjects);
  if (!contents) {
    setBackupStatus('La copia supera el límite de 10 MB', 'error');
    return;
  }

  try {
    const blob = new Blob([contents], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = getBackupFilename(todayDate());
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  } catch (error) {
    setBackupStatus('No se pudo iniciar la descarga', 'error');
    return;
  }

  setBackupStatus(
    buildStatusMessage('export', data.sessions.length, data.subjects.length),
    'ok'
  );
}

async function handleImportFileChange(event) {
  const input = event.target;
  const file = input.files && input.files[0];
  // Se reinicia antes de validar para poder elegir el mismo archivo otra vez.
  input.value = '';

  if (!file) return;

  clearBackupStatus();

  if (file.size > MAX_BYTES) {
    setBackupStatus('El archivo supera el límite de 10 MB', 'error');
    return;
  }

  let text;
  try {
    text = await readFileAsText(file);
  } catch (error) {
    setBackupStatus('El archivo no está codificado en UTF-8 válido', 'error');
    return;
  }

  const validation = validateFileText(text);
  if (!validation.ok) {
    setBackupStatus(validation.message, 'error');
    return;
  }

  if (!isStorageAvailable()) {
    setBackupStatus(
      'No se pudo importar: el almacenamiento del navegador no está disponible. ' +
        'Tus datos no se han modificado',
      'error'
    );
    return;
  }

  const data = validation.data;
  const currentState = readCurrentState();
  const importButton = document.getElementById('import-btn');

  if (shouldAskConfirmation(currentState)) {
    const message = buildConfirmationMessage(currentState, {
      sessions: data.sessions.length,
      subjects: data.subjects.length,
    });
    const accepted = confirm(message);

    // El confirm nativo devuelve el foco al botón que abrió la importación.
    if (importButton) importButton.focus();

    if (!accepted) {
      setBackupStatus(buildStatusMessage('cancelled'), 'warn');
      return;
    }
  }

  const result = tryWriteTransaction(data.sessions, data.subjects);
  if (!result.ok) {
    setBackupStatus(result.message, 'error');
    return;
  }

  refreshAll();
  setBackupStatus(
    buildStatusMessage('import', data.sessions.length, data.subjects.length),
    'ok'
  );
}

// Repinta las vistas derivadas de las sesiones. No toca el formulario manual ni
// el selector del cronómetro: así guardar desde el cronómetro no pisa lo escrito.
function refreshDashboard() {
  renderStreak();
  renderList();
  renderBestStreak(loadSessions());
  renderWeeklyMinutes();
  renderMonthlyDays();
  renderSubjectSidebar();
  renderHeatmap();
  closeDayDetail();
}

// Repinta toda la interfaz con los datos recién importados, sin recargar.
function refreshAll() {
  const select = document.getElementById('topic');
  const selected = select ? select.value : '';

  refreshDashboard();
  populateTopicSelect();
  refreshTimerSubjects();

  if (!select) return;

  const names = Array.from(select.options).map(function (option) {
    return option.value;
  });

  if (names.includes(selected)) {
    select.value = selected;
  } else if (names.length > 0) {
    select.value = names[0];
  } else {
    select.value = '';
  }
}

function initBackupEvents() {
  const exportButton = document.getElementById('export-btn');
  const importButton = document.getElementById('import-btn');
  const fileInput = document.getElementById('import-file');

  if (exportButton) exportButton.addEventListener('click', handleExport);

  if (importButton && fileInput) {
    importButton.addEventListener('click', function () {
      fileInput.click();
    });
  }

  if (fileInput) fileInput.addEventListener('change', handleImportFileChange);
}

document.addEventListener('DOMContentLoaded',()=>{
  initDefaultDate();
  renderStreak();
  renderList();
  
  populateTopicSelect();
  renderBestStreak(loadSessions());
  renderWeeklyMinutes();
  renderMonthlyDays();
  renderSubjectSidebar();
  renderHeatmap();
  initHeatmapEvents();
  initBackupEvents();
  initTimer();
  initTimerEvents();
  document.getElementById('session-form').addEventListener('submit',handleSubmit);
});