const STORAGE_KEY = "study-planner.pwa.v1";
const COLORS = ["#5b8def", "#e8875a", "#59a88a", "#9a78c7", "#d0a33b", "#d76e91"];
const WEEKDAYS = ["יום ראשון", "יום שני", "יום שלישי", "יום רביעי", "יום חמישי", "יום שישי", "שבת"];
const TITLES = { today: "היום", schedule: "המערכת", homework: "שיעורי בית", settings: "הגדרות" };
const appView = document.querySelector("#app-view");
const toastElement = document.querySelector("#toast");
const picker = document.querySelector("#image-picker");
const lessonDialog = document.querySelector("#lesson-dialog");
const reviewDialog = document.querySelector("#review-dialog");
const homeworkDialog = document.querySelector("#homework-dialog");

let state = loadState();
let activeTab = "today";
let apiKey = "";
let toastTimer;
let reminderTimers = [];
let reviewChanges = [];

function blankState() {
  return {
    lessons: [],
    homework: [],
    settings: {
      provider: "gemini",
      endpoint: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
      model: "gemini-2.5-flash",
      digestTime: "20:30",
      weekAAnchor: startOfWeek(new Date()).toISOString().slice(0, 10)
    },
    demoLoaded: false
  };
}

function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    if (!saved || !Array.isArray(saved.lessons) || !Array.isArray(saved.homework)) return blankState();
    const merged = { ...blankState(), ...saved, settings: { ...blankState().settings, ...saved.settings } };
    if (
      merged.settings.endpoint === "https://api.openai.com/v1/chat/completions" &&
      merged.settings.model === "gpt-4o-mini"
    ) {
      merged.settings.provider = "gemini";
      merged.settings.endpoint = blankState().settings.endpoint;
      merged.settings.model = blankState().settings.model;
    }
    return merged;
  } catch (error) {
    console.error("Could not read the local planner data:", error);
    return blankState();
  }
}

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch (error) {
    console.error("Could not save planner data:", error);
    showToast("אין מספיק מקום לשמירת הנתונים במכשיר.");
    return false;
  }
}

function startOfWeek(date) {
  const result = new Date(date);
  result.setHours(0, 0, 0, 0);
  result.setDate(result.getDate() - result.getDay());
  return result;
}

function dateKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function dateFromKey(key) {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function cycleFor(date) {
  const anchor = startOfWeek(dateFromKey(state.settings.weekAAnchor || dateKey(new Date())));
  const target = startOfWeek(date);
  const elapsedDays = Math.round((target - anchor) / 86400000);
  return Math.floor(elapsedDays / 7) % 2 === 0 ? "weekA" : "weekB";
}

function occurrence(lesson, date) {
  if (lesson.repeatsWeekly) {
    if (Number(lesson.weekday) !== date.getDay()) return null;
  } else if (lesson.date !== dateKey(date)) {
    return null;
  }
  if (lesson.cycle !== "everyWeek" && lesson.cycle !== cycleFor(date)) return null;
  const [sh, sm] = lesson.start.split(":").map(Number);
  const [eh, em] = lesson.end.split(":").map(Number);
  const start = new Date(date);
  start.setHours(sh, sm, 0, 0);
  const end = new Date(date);
  end.setHours(eh, em, 0, 0);
  if (end <= start) end.setDate(end.getDate() + 1);
  return { ...lesson, startsAt: start, endsAt: end, occurrenceDate: dateKey(date) };
}

function lessonsOn(date) {
  return state.lessons
    .map(item => occurrence(item, date))
    .filter(Boolean)
    .sort((a, b) => a.startsAt - b.startsAt);
}

function nextOccurrence(lesson, after = new Date(), days = 70) {
  for (let offset = 0; offset <= days; offset++) {
    const day = new Date(after);
    day.setHours(0, 0, 0, 0);
    day.setDate(day.getDate() + offset);
    const result = occurrence(lesson, day);
    if (result && result.startsAt >= after && !result.cancelled) return result;
  }
  return null;
}

function formatTime(date) {
  return new Intl.DateTimeFormat("he-IL", { hour: "2-digit", minute: "2-digit", hour12: false }).format(date);
}

function formatDate(date, options = { weekday: "long", day: "numeric", month: "long" }) {
  return new Intl.DateTimeFormat("he-IL", options).format(date);
}

function countdown(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

function escapeHTML(value = "") {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

function showToast(message) {
  toastElement.textContent = message;
  toastElement.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastElement.classList.remove("show"), 2800);
}

function setHeader() {
  document.querySelector("#today-date").textContent = formatDate(new Date());
  document.querySelector("#page-title").textContent = TITLES[activeTab];
  document.querySelectorAll(".tab").forEach(button => {
    button.classList.toggle("active", button.dataset.tab === activeTab);
  });
}

function render() {
  setHeader();
  if (activeTab === "today") renderToday();
  if (activeTab === "schedule") renderSchedule();
  if (activeTab === "homework") renderHomework();
  if (activeTab === "settings") renderSettings();
}

function renderToday() {
  const now = new Date();
  const today = lessonsOn(now);
  const active = today.filter(item => !item.cancelled);
  const current = active.find(item => item.startsAt <= now && now < item.endsAt);
  const next = active.find(item => item.startsAt > now);
  const hasLessonsToday = active.length > 0;
  const finished = hasLessonsToday && !active.some(item => item.endsAt > now);
  const materials = [...new Set(active.flatMap(item => item.materials || []))].sort();
  const cycle = cycleFor(now) === "weekA" ? "שבוע א׳" : "שבוע ב׳";

  let html = `<div class="stack">`;
  html += `<section class="card"><div class="card-top"><h2>היום שלך · ${cycle}</h2><span class="muted small">${active.length} שיעורים</span></div>`;
  html += `<div class="summary">
    <div class="metric"><span>מתחילים</span><strong>${active.length ? formatTime(active[0].startsAt) : "—"}</strong></div>
    <div class="metric"><span>שיעורים</span><strong>${active.length}</strong></div>
    <div class="metric"><span>מסיימים</span><strong>${active.length ? formatTime(active[active.length - 1].endsAt) : "—"}</strong></div>
  </div></section>`;

  if (finished) {
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const tomorrowLessons = lessonsOn(tomorrow).filter(item => !item.cancelled);
    html += `<section class="card" style="background:var(--accent-soft)">
      <h2>סיימתם להיום ✨</h2><p class="muted">${escapeHTML(formatDate(tomorrow))}</p>
      ${tomorrowLessons.length
        ? `<p>${tomorrowLessons.length} שיעורים · מתחילים ב־${formatTime(tomorrowLessons[0].startsAt)}</p>${materialPills([...new Set(tomorrowLessons.flatMap(x => x.materials || []))])}`
        : `<p class="muted">אין שיעורים מתוכננים למחר.</p>`}
    </section>`;
  } else if (current) {
    const duration = Math.max(1, current.endsAt - current.startsAt);
    const progress = Math.max(0, Math.min(100, 100 * (now - current.startsAt) / duration));
    html += `<section class="card current-card" style="--lesson-color:${safeColor(current.color)}">
      <div class="card-top"><strong>השיעור עכשיו</strong><span class="clock">עוד ${countdown(current.endsAt - now)}</span></div>
      ${subjectMark(current, true)}
      <div class="progress"><i style="width:${progress}%"></i></div>
      <div class="metadata"><span>⌂ ${current.room ? `חדר ${escapeHTML(current.room)}` : "חדר לא צוין"}</span><span>${formatTime(current.startsAt)}–${formatTime(current.endsAt)}</span></div>
    </section>`;
    if (next) html += nextLessonCard(next, now);
  } else if (next) {
    html += nextLessonCard(next, now);
  }

  if (!finished && materials.length) {
    html += `<section class="card"><h2>לא לשכוח לקחת 🎒</h2>${materialPills(materials)}</section>`;
  }
  html += `<section class="card"><h2>לוח השיעורים</h2>${today.length ? `<div class="lesson-list">${today.map(lessonRow).join("")}</div>` : `<div class="empty">אין שיעורים היום.<br>אפשר לייבא צילום או לטעון מערכת הדגמה.</div>`}</section>`;
  html += `<p class="muted small">כל הנתונים נשמרים במכשיר וזמינים גם ללא חיבור.</p></div>`;
  appView.innerHTML = html;
}

function safeColor(value) {
  return /^#[\da-f]{6}$/i.test(value || "") ? value : COLORS[0];
}

function subjectMark(item, large = false) {
  return `<div class="subject-mark" style="--lesson-color:${safeColor(item.color)}">
    <span class="color-bar"></span><div><h${large ? 2 : 3}>${escapeHTML(item.subject)}</h${large ? 2 : 3}>
    ${item.teacher ? `<p class="muted small">${escapeHTML(item.teacher)}</p>` : ""}</div></div>`;
}

function nextLessonCard(item, now) {
  return `<section class="card">
    <div class="card-top"><strong>השיעור הבא</strong><span class="muted small">הפסקה בעוד ${countdown(item.startsAt - now)}</span></div>
    ${subjectMark(item)}
    <div class="metadata"><span>⌂ ${item.room ? `חדר ${escapeHTML(item.room)}` : "חדר —"}</span><span>${formatTime(item.startsAt)}</span></div>
  </section>`;
}

function lessonRow(item) {
  return `<div class="lesson-row ${item.cancelled ? "cancelled" : ""}">
    <span class="time">${formatTime(item.startsAt)}</span>
    <span class="color-bar" style="--lesson-color:${safeColor(item.color)}"></span>
    <div><strong>${escapeHTML(item.subject)}${item.cancelled ? " · בוטל" : ""}</strong>
      <p class="muted small">${[item.room && `חדר ${escapeHTML(item.room)}`, item.teacher && escapeHTML(item.teacher)].filter(Boolean).join(" · ") || "פרטים לא צוינו"}</p>
    </div><span class="muted small">${formatTime(item.endsAt)}</span>
  </div>`;
}

function materialPills(items) {
  if (!items.length) return "";
  return `<div class="pill-list">${items.map(item => `<span class="pill">✓ ${escapeHTML(item)}</span>`).join("")}</div>`;
}

function renderSchedule() {
  const today = new Date();
  let html = `<div class="stack"><div class="section-heading"><div><h2>המערכת השבועית</h2><p class="muted small">שבוע א׳/ב׳ מתחלף לפי תאריך העוגן</p></div><button class="button" data-action="add-lesson">＋ שיעור</button></div>`;
  for (let offset = 0; offset < 7; offset++) {
    const day = new Date(today);
    day.setDate(today.getDate() + offset);
    const lessons = lessonsOn(day);
    const cycle = cycleFor(day) === "weekA" ? "א׳" : "ב׳";
    html += `<section class="card"><div class="card-top"><h3>${escapeHTML(offset === 0 ? "היום · " + formatDate(day) : formatDate(day))}</h3><span class="muted small">שבוע ${cycle}</span></div>`;
    if (!lessons.length) html += `<div class="empty">אין שיעורים</div>`;
    else html += `<div class="lesson-list">${lessons.map(item => `<div class="row">
      <div style="flex:1">${lessonRow(item)}</div>
      <button class="secondary-button" data-action="edit-lesson" data-id="${escapeHTML(item.id)}" aria-label="עריכה">עריכה</button>
    </div>`).join("")}</div>`;
    html += `</section>`;
  }
  html += `</div>`;
  appView.innerHTML = html;
}

function renderHomework() {
  const items = [...state.homework].sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt));
  let html = `<div class="stack"><div class="section-heading"><div><h2>שיעורי בית</h2><p class="muted small">המשימה משויכת לשיעור הבא של המקצוע</p></div><button class="button" data-action="add-homework">＋ משימה</button></div>`;
  if (!items.length) html += `<section class="card empty">אין שיעורי בית כרגע.</section>`;
  for (const item of items) {
    html += `<section class="card homework-item ${item.done ? "done" : ""}">
      <input type="checkbox" data-action="toggle-homework" data-id="${escapeHTML(item.id)}" ${item.done ? "checked" : ""} aria-label="סיום משימה">
      <div style="flex:1"><strong>${escapeHTML(item.title)}</strong><p class="muted small">${escapeHTML(item.subject)} · להגשה ${formatDate(new Date(item.dueAt), { weekday: "short", day: "numeric", month: "short" })}</p></div>
      <button class="danger-button" data-action="delete-homework" data-id="${escapeHTML(item.id)}">מחיקה</button>
    </section>`;
  }
  html += `</div>`;
  appView.innerHTML = html;
}

function renderSettings() {
  const subjects = [...new Set(state.lessons.map(item => item.subject))].sort();
  const installed = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone;
  const apiStatus = apiKey ? "מפתח הוזן בזיכרון של הלשונית" : "המפתח לא נשמר במכשיר";
  appView.innerHTML = `<div class="stack">
    <section class="card"><h2>שפה ומראה</h2><p>עברית, פריסת ימין־לשמאל, מצב בהיר/כהה לפי iPhone.</p>
      <p class="settings-note">${installed ? "האפליקציה מותקנת במסך הבית." : "להתקנה: פתחו ב‑Safari, לחצו שיתוף ואז ״הוסף למסך הבית״."}</p>
    </section>
    <section class="card"><h2>זיהוי צילומים</h2>
      <div class="field"><label for="api-provider">ספק מודל</label>
        <select id="api-provider">
          <option value="gemini" ${state.settings.provider === "gemini" ? "selected" : ""}>Google Gemini — מכסה חינמית זמינה</option>
          <option value="openai" ${state.settings.provider === "openai" ? "selected" : ""}>OpenAI-compatible</option>
        </select>
      </div>
      <div class="field"><label for="api-endpoint">כתובת API תואמת OpenAI</label><input id="api-endpoint" type="url" value="${escapeHTML(state.settings.endpoint)}" autocomplete="url" dir="ltr"></div>
      <div class="field"><label for="api-model">מודל Vision</label><input id="api-model" value="${escapeHTML(state.settings.model)}" autocomplete="off" dir="ltr"></div>
      <div class="field"><label for="api-key">מפתח API (לא נשמר)</label><input id="api-key" type="password" value="${escapeHTML(apiKey)}" autocomplete="off" dir="ltr"></div>
      <p class="settings-note">${escapeHTML(apiStatus)}. מפתח בדפדפן נגיש לקוד האתר; מומלץ להשתמש במפתח מוגבל או בשרת proxy פרטי. העלאת הצילומים מתבצעת רק לאחר בחירתם ותחילת הייבוא.</p>
      <button class="button" data-action="save-settings">שמירת הגדרות</button>
    </section>
    <section class="card"><h2>תזכורות</h2>
      <div class="field"><label for="digest-time">סיכום ערב למחר</label><input id="digest-time" type="time" value="${escapeHTML(state.settings.digestTime)}"></div>
      <button class="secondary-button" data-action="enable-notifications">הפעלת התראות</button>
      <p class="settings-note">ב‑iPhone התראות PWA מוגבלות: תזכורות מקומיות פועלות רק כאשר האתר פתוח או חוזר לפעילות. התראות אמינות ברקע דורשות שרת Push.</p>
    </section>
    <section class="card"><h2>שבועות מתחלפים</h2>
      <div class="field"><label for="week-anchor">השבוע שמוגדר כשבוע א׳</label><input id="week-anchor" type="date" value="${escapeHTML(state.settings.weekAAnchor)}"></div>
      <p class="muted small">השבוע א׳/ב׳ מתחלף אוטומטית בכל שבוע מתאריך העוגן.</p>
    </section>
    <section class="card"><h2>ציוד לפי מקצוע</h2>
      ${subjects.length ? subjects.map(subject => {
        const tags = [...new Set(state.lessons.filter(item => item.subject === subject).flatMap(item => item.materials || []))];
        return `<div class="field"><label for="tags-${encodeURIComponent(subject)}">${escapeHTML(subject)}</label>
          <input id="tags-${encodeURIComponent(subject)}" data-subject-tags="${escapeHTML(subject)}" value="${escapeHTML(tags.join(", "))}" placeholder="מחברת, קלמר, חלוק מעבדה"></div>`;
      }).join("") : `<p class="muted">טענו דוגמה או הוסיפו שיעורים כדי להגדיר ציוד.</p>`}
      <button class="secondary-button" data-action="save-tags">שמירת תגיות ציוד</button>
    </section>
    <section class="card"><h2>נתונים במכשיר</h2><p class="muted small">המערכת, המשימות והתגיות נשמרים מקומית וזמינים ללא אינטרנט.</p>
      <button class="secondary-button" data-action="demo">טעינת מערכת לדוגמה</button>
      <button class="danger-button" data-action="clear-data">מחיקת כל הנתונים</button>
    </section>
  </div>`;
}

function showLessonDialog(lesson = null, occurrenceDate = null) {
  const editing = lesson !== null;
  const formDate = lesson?.date || occurrenceDate || dateKey(new Date());
  lessonDialog.innerHTML = `<form method="dialog" class="dialog-content" id="lesson-form">
    <div class="dialog-head"><h2>${editing ? "עריכת שיעור" : "שיעור חדש"}</h2><button class="close-button" value="cancel" aria-label="סגירה">×</button></div>
    <div class="field"><label>מקצוע</label><input name="subject" required value="${escapeHTML(lesson?.subject || "")}" maxlength="80"></div>
    <div class="form-grid">
      <div class="field"><label>מורה</label><input name="teacher" value="${escapeHTML(lesson?.teacher || "")}"></div>
      <div class="field"><label>חדר</label><input name="room" value="${escapeHTML(lesson?.room || "")}"></div>
      <div class="field"><label>יום בשבוע</label><select name="weekday">${WEEKDAYS.map((day, i) => `<option value="${i}" ${Number(lesson?.weekday ?? new Date(`${formDate}T12:00:00`).getDay()) === i ? "selected" : ""}>${day}</option>`).join("")}</select></div>
      <div class="field"><label>תאריך חד־פעמי (ריק = חוזר)</label><input name="date" type="date" value="${lesson?.repeatsWeekly ? "" : escapeHTML(lesson?.date || formDate)}"></div>
      <div class="field"><label>התחלה</label><input name="start" type="time" required value="${escapeHTML(lesson?.start || "08:30")}"></div>
      <div class="field"><label>סיום</label><input name="end" type="time" required value="${escapeHTML(lesson?.end || "09:15")}"></div>
    </div>
    <div class="form-grid">
      <div class="field"><label>שבוע</label><select name="cycle">
        <option value="everyWeek" ${lesson?.cycle === "everyWeek" ? "selected" : ""}>כל שבוע</option>
        <option value="weekA" ${lesson?.cycle === "weekA" ? "selected" : ""}>שבוע א׳</option>
        <option value="weekB" ${lesson?.cycle === "weekB" ? "selected" : ""}>שבוע ב׳</option>
      </select></div>
      <div class="field"><label>צבע</label><select name="color">${COLORS.map(color => `<option value="${color}" ${lesson?.color === color ? "selected" : ""}>● ${color}</option>`).join("")}</select></div>
    </div>
    <div class="field"><label>ציוד להביא (מופרד בפסיקים)</label><input name="materials" value="${escapeHTML((lesson?.materials || []).join(", "))}" placeholder="מחברת, קלמר"></div>
    <div class="dialog-actions"><button class="button" value="save">שמירה</button>${editing ? `<button class="danger-button" type="button" data-action="delete-lesson" data-id="${escapeHTML(lesson.id)}">מחיקה</button>` : ""}</div>
  </form>`;
  lessonDialog.showModal();
  lessonDialog.querySelector("#lesson-form").addEventListener("submit", event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const date = String(form.get("date") || "");
    const next = {
      id: lesson?.id || crypto.randomUUID(),
      subject: String(form.get("subject")).trim(),
      teacher: String(form.get("teacher") || "").trim(),
      room: String(form.get("room") || "").trim(),
      weekday: Number(form.get("weekday")),
      repeatsWeekly: !date,
      date: date || null,
      start: String(form.get("start")),
      end: String(form.get("end")),
      cycle: String(form.get("cycle")),
      color: safeColor(String(form.get("color"))),
      materials: splitTags(String(form.get("materials") || "")),
      cancelled: false
    };
    if (next.end <= next.start) return showToast("שעת הסיום חייבת להיות אחרי שעת ההתחלה.");
    const index = state.lessons.findIndex(item => item.id === next.id);
    if (index >= 0) state.lessons[index] = next;
    else state.lessons.push(next);
    persist();
    lessonDialog.close();
    refresh();
  });
}

function showHomeworkDialog() {
  const subjects = [...new Set(state.lessons.map(item => item.subject))].sort();
  if (!subjects.length) return showToast("קודם הוסיפו שיעור למערכת.");
  homeworkDialog.innerHTML = `<form method="dialog" class="dialog-content" id="homework-form">
    <div class="dialog-head"><h2>משימה חדשה</h2><button class="close-button" value="cancel" aria-label="סגירה">×</button></div>
    <div class="field"><label>משימה</label><input name="title" required maxlength="120"></div>
    <div class="field"><label>מקצוע</label><select name="subject" required>${subjects.map(subject => `<option>${escapeHTML(subject)}</option>`).join("")}</select></div>
    <div class="settings-note" id="homework-due-preview"></div>
    <div class="dialog-actions"><button class="button" value="save">הוספה</button></div>
  </form>`;
  const form = homeworkDialog.querySelector("#homework-form");
  const select = form.elements.subject;
  const updatePreview = () => {
    const next = state.lessons.filter(item => item.subject === select.value)
      .map(item => nextOccurrence(item)).filter(Boolean).sort((a, b) => a.startsAt - b.startsAt)[0];
    homeworkDialog.querySelector("#homework-due-preview").textContent = next
      ? `להגשה בשיעור הבא: ${formatDate(next.startsAt)} · ${formatTime(next.startsAt)}`
      : "לא נמצא שיעור עתידי למקצוע הזה.";
  };
  select.addEventListener("change", updatePreview);
  updatePreview();
  homeworkDialog.showModal();
  form.addEventListener("submit", event => {
    event.preventDefault();
    const next = state.lessons.filter(item => item.subject === select.value)
      .map(item => nextOccurrence(item)).filter(Boolean).sort((a, b) => a.startsAt - b.startsAt)[0];
    if (!next) return showToast("אין שיעור עתידי למקצוע הזה.");
    state.homework.push({
      id: crypto.randomUUID(),
      title: String(new FormData(form).get("title")).trim(),
      subject: select.value,
      dueAt: next.startsAt.toISOString(),
      createdAt: new Date().toISOString(),
      done: false
    });
    persist();
    homeworkDialog.close();
    renderHomework();
  });
}

function splitTags(value) {
  return [...new Set(value.split(",").map(item => item.trim()).filter(Boolean))];
}

function saveSettingsFromForm() {
  const endpoint = document.querySelector("#api-endpoint")?.value.trim();
  const model = document.querySelector("#api-model")?.value.trim();
  const provider = document.querySelector("#api-provider")?.value || "gemini";
  if (!endpoint || !model) return showToast("יש למלא כתובת API ושם מודל.");
  state.settings.provider = provider;
  state.settings.endpoint = endpoint;
  state.settings.model = model;
  apiKey = document.querySelector("#api-key")?.value.trim() || "";
  state.settings.digestTime = document.querySelector("#digest-time")?.value || "20:30";
  state.settings.weekAAnchor = document.querySelector("#week-anchor")?.value || dateKey(new Date());
  persist();
  showToast("ההגדרות נשמרו. מפתח ה‑API יישאר בזיכרון הלשונית בלבד.");
  scheduleReminders();
}

async function enableNotifications() {
  if (!("Notification" in window)) return showToast("הדפדפן הזה לא תומך בהתראות.");
  const permission = await Notification.requestPermission();
  showToast(permission === "granted" ? "ההתראות הופעלו כל עוד ה‑PWA פעיל." : "ההרשאה להתראות לא אושרה.");
  scheduleReminders();
}

function clearReminderTimers() {
  reminderTimers.forEach(timer => clearTimeout(timer));
  reminderTimers = [];
}

function scheduleReminders() {
  clearReminderTimers();
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const now = new Date();
  for (let offset = 0; offset < 14; offset++) {
    const day = new Date(now);
    day.setHours(0, 0, 0, 0);
    day.setDate(day.getDate() + offset);
    for (const item of lessonsOn(day).filter(x => !x.cancelled)) {
      const fireAt = item.startsAt.getTime() - 5 * 60 * 1000;
      if (fireAt > now.getTime()) addNotificationTimer(fireAt, "עוד חמש דקות השיעור הבא", `${item.subject}${item.room ? ` · חדר ${item.room}` : ""}`);
    }

    const [hour, minute] = state.settings.digestTime.split(":").map(Number);
    const digestAt = new Date(day);
    digestAt.setHours(hour, minute, 0, 0);
    if (digestAt <= now) continue;
    const tomorrow = new Date(day);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const items = lessonsOn(tomorrow).filter(x => !x.cancelled);
    const subjects = items.map(x => x.subject).join(" · ") || "אין שיעורים מתוכננים";
    const materials = [...new Set(items.flatMap(x => x.materials || []))].join(", ");
    addNotificationTimer(digestAt.getTime(), "מחר במערכת שלך", materials ? `${subjects}. לקחת: ${materials}` : subjects);
  }
}

function addNotificationTimer(at, title, body) {
  const delay = at - Date.now();
  if (delay <= 0 || delay > 2147480000) return;
  reminderTimers.push(setTimeout(() => {
    if (Notification.permission === "granted") new Notification(title, { body, icon: "./icon.svg", dir: "rtl", lang: "he" });
    scheduleReminders();
  }, delay));
}

async function imageAsDataURL(file) {
  if (!file.type.startsWith("image/")) throw new Error("נבחר קובץ שאינו תמונה.");
  if (file.size > 12 * 1024 * 1024) throw new Error(`התמונה "${file.name}" גדולה מ־12MB.`);
  const image = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("לא ניתן לקרוא את התמונה."));
    reader.readAsDataURL(file);
  });
  return image;
}

async function importScreenshots(files) {
  if (!files.length) return;
  if (files.length > 6) {
    picker.value = "";
    return showToast("אפשר לייבא עד 6 צילומים בכל פעם.");
  }
  const totalSize = [...files].reduce((sum, file) => sum + file.size, 0);
  if (totalSize > 30 * 1024 * 1024) {
    picker.value = "";
    return showToast("הצילומים יחד גדולים מ־30MB. בחרו פחות צילומים.");
  }
  if (!apiKey) {
    picker.value = "";
    return showToast("הכניסו קודם מפתח API בהגדרות. המפתח לא נשמר לאחר סגירת הלשונית.");
  }
  const endpoint = state.settings.endpoint;
  let url;
  try { url = new URL(endpoint); } catch { return showToast("כתובת API אינה תקינה."); }
  if (url.protocol !== "https:") return showToast("יש להשתמש בכתובת HTTPS.");
  if (!confirm(`להעלות את הצילומים אל ${url.host}? מפתח ה‑API והתמונות יישלחו לשירות שבחרתם.`)) {
    picker.value = "";
    return;
  }

  const button = document.querySelector("#quick-import");
  button.disabled = true;
  button.textContent = "…";
  try {
    const images = [];
    let encodedSize = 0;
    for (const file of files) {
      const image = await imageAsDataURL(file);
      encodedSize += image.length;
      if (encodedSize > 16 * 1024 * 1024) throw new Error("הצילומים המוכנים גדולים מדי לשליחה.");
      images.push(image);
    }
    const ocrLines = "OCR מקומי בדפדפן אינו זמין באופן אחיד ב‑iOS; פענח את הטקסט והטבלה ישירות מהתמונות.";
    const prompt = `Extract lessons from Hebrew timetable screenshots. Return ONLY JSON:
{"lessons":[{"subject":"...","teacher":null,"room":null,"date":null,"weekday":0,"start":"HH:mm","end":"HH:mm","cycle":"everyWeek|weekA|weekB","materials":null,"cancelled":false}]}
Weekly rows: date=null and weekday is 0=Sunday, 1=Monday, ..., 6=Saturday. Dated one-off update: ISO date YYYY-MM-DD and weekday=null. Use null for unreadable values; empty string only if the screenshot explicitly shows none. Never invent missing times. Read handwritten corrections and merged table cells; use the final corrected schedule. Only mark cancelled when explicitly shown. ${ocrLines}`;
    const isGemini = state.settings.provider === "gemini" || url.host === "generativelanguage.googleapis.com";
    let response;
    if (isGemini) {
      const model = encodeURIComponent(state.settings.model || "gemini-2.5-flash");
      const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
      const parts = [{ text: prompt }];
      for (const dataUrl of images) {
        const [header, base64] = dataUrl.split(",", 2);
        const mimeType = /^data:(.+);base64$/.exec(header)?.[1] || "image/jpeg";
        parts.push({ inline_data: { mime_type: mimeType, data: base64 } });
      }
      response = await fetch(geminiUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          contents: [{ role: "user", parts }],
          generationConfig: { responseMimeType: "application/json" }
        })
      });
    } else {
      response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: state.settings.model,
          messages: [{ role: "user", content: [
            { type: "text", text: prompt },
            ...images.map(url => ({ type: "image_url", image_url: { url } }))
          ] }],
          response_format: { type: "json_object" }
        })
      });
    }
    if (!response.ok) {
      if (response.status === 401) {
        throw new Error("401: מפתח ה‑API חסר או לא תקין. עבור Gemini הזינו מפתח חדש מ‑Google AI Studio.");
      }
      if (response.status === 403) {
        throw new Error("403: לספק אין הרשאה לבקשה. בדקו הרשאות מפתח, מכסה חינמית או אמצעי תשלום.");
      }
      if (response.status === 429) {
        throw new Error("429: מכסת הבקשות הסתיימה. המתינו או בדקו את המכסה בחשבון ספק ה‑API.");
      }
      throw new Error(`שירות הזיהוי החזיר שגיאה (${response.status}). אם אין קוד HTTP, ייתכן שהספק חוסם בקשות מדפדפן (CORS).`);
    }
    const envelope = await response.json();
    let content = envelope.choices?.[0]?.message?.content
      ?? envelope.candidates?.[0]?.content?.parts?.map(part => part.text || "").join("");
    if (Array.isArray(content)) content = content.map(part => part.text || "").join("");
    if (typeof content !== "string") throw new Error("תשובת השירות אינה בפורמט הצפוי.");
    content = content.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    const parsed = JSON.parse(content);
    reviewChanges = buildDiff(parsed.lessons || []);
    showReviewDialog();
  } catch (error) {
    console.error("Screenshot import failed:", error);
    showToast(error.message || "לא ניתן לזהות את הצילומים.");
  } finally {
    button.disabled = false;
    button.textContent = "＋";
    picker.value = "";
  }
}

function normalizeParsed(raw) {
  const weekday = raw.weekday === null || raw.weekday === undefined ? null : Number(raw.weekday);
  const date = typeof raw.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.date) ? raw.date : null;
  if (!date && (!Number.isInteger(weekday) || weekday < 0 || weekday > 6)) return null;
  if (!/^\d{2}:\d{2}$/.test(raw.start || "") || !/^\d{2}:\d{2}$/.test(raw.end || "")) return null;
  if (raw.end <= raw.start) return null;
  return {
    id: crypto.randomUUID(),
    subject: String(raw.subject || "").trim(),
    teacher: raw.teacher === null ? null : String(raw.teacher || "").trim(),
    room: raw.room === null ? null : String(raw.room || "").trim(),
    weekday,
    date,
    repeatsWeekly: !date,
    start: raw.start,
    end: raw.end,
    cycle: ["everyWeek", "weekA", "weekB"].includes(raw.cycle) ? raw.cycle : "everyWeek",
    materials: Array.isArray(raw.materials) ? splitTags(raw.materials.join(",")) : null,
    cancelled: Boolean(raw.cancelled),
    color: COLORS[state.lessons.length % COLORS.length]
  };
}

function buildDiff(rows) {
  const changes = [];
  const used = new Set();
  for (const raw of rows) {
    const next = normalizeParsed(raw);
    if (!next || !next.subject) continue;
    const targetDate = next.date || nextDateForWeekday(next.weekday);
    const targetDay = dateFromKey(targetDate);
    const candidates = state.lessons.filter(item => {
      if (used.has(item.id)) return false;
      const sameSubject = item.subject.toLocaleLowerCase("he") === next.subject.toLocaleLowerCase("he");
      const sameDate = item.repeatsWeekly
        ? item.weekday === targetDay.getDay()
        : item.date === targetDate;
      return sameDate && (sameSubject || Math.abs(timeMinutes(item.start) - timeMinutes(next.start)) < 1)
        || sameSubject && (item.repeatsWeekly || Math.abs(timeMinutes(item.start) - timeMinutes(next.start)) <= 7 * 24 * 60);
    });
    candidates.sort((a, b) => matchScore(a, next, targetDate) - matchScore(b, next, targetDate));
    const old = candidates[0] || null;
    if (old) used.add(old.id);
    if (old && !hasChanges(old, next, targetDate)) continue;
    changes.push({ accepted: true, kind: next.cancelled ? "cancelled" : old ? "changed" : "added", old: old ? structuredClone(old) : null, next, targetDate });
  }
  return changes;
}

function nextDateForWeekday(weekday) {
  const now = new Date();
  const delta = (weekday - now.getDay() + 7) % 7;
  now.setDate(now.getDate() + delta);
  return dateKey(now);
}

function timeMinutes(value) {
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
}

function matchScore(old, next, targetDate) {
  const sameSubject = old.subject.toLocaleLowerCase("he") === next.subject.toLocaleLowerCase("he");
  const sameDay = old.repeatsWeekly ? old.weekday === dateFromKey(targetDate).getDay() : old.date === targetDate;
  if (sameDay && sameSubject && old.start === next.start) return 0;
  if (sameDay && sameSubject) return 1;
  if (sameSubject) return 2;
  return 3;
}

function hasChanges(old, next, targetDate) {
  const targetDay = dateFromKey(targetDate);
  const oldWeekday = old.repeatsWeekly ? old.weekday : dateFromKey(old.date).getDay();
  return old.subject !== next.subject ||
    (next.room !== null && old.room !== next.room) ||
    (next.teacher !== null && old.teacher !== next.teacher) ||
    (next.materials !== null && JSON.stringify(old.materials || []) !== JSON.stringify(next.materials)) ||
    old.start !== next.start || old.end !== next.end ||
    Boolean(old.cancelled) !== next.cancelled ||
    oldWeekday !== (next.weekday ?? targetDay.getDay()) ||
    old.repeatsWeekly !== next.repeatsWeekly;
}

function showReviewDialog() {
  let html = `<div class="dialog-content"><div class="dialog-head"><h2>נמצאו שינויים</h2><button class="close-button" data-action="close-review">×</button></div>`;
  if (!reviewChanges.length) html += `<div class="empty">לא נמצאו שינויים ברורים.</div>`;
  for (let i = 0; i < reviewChanges.length; i++) {
    const change = reviewChanges[i];
    const next = change.next;
    html += `<section class="review-row">
      <label><input type="checkbox" data-review-accept="${i}" ${change.accepted ? "checked" : ""}>${change.kind === "added" ? "שיעור חדש" : change.kind === "cancelled" ? "ביטול" : "עדכון"}</label>
      ${change.old ? `<p class="change-summary">היה: ${escapeHTML(change.old.subject)} · ${escapeHTML(change.old.room || "ללא חדר")}${change.old.teacher ? ` · ${escapeHTML(change.old.teacher)}` : ""}</p>` : ""}
      <div class="field"><label>מקצוע</label><input data-review-field="${i}:subject" value="${escapeHTML(next.subject)}"></div>
      <div class="form-grid">
        <div class="field"><label>חדר</label><input data-review-field="${i}:room" value="${escapeHTML(next.room || "")}"></div>
        <div class="field"><label>מורה</label><input data-review-field="${i}:teacher" value="${escapeHTML(next.teacher || "")}"></div>
        <div class="field"><label>התחלה</label><input type="time" data-review-field="${i}:start" value="${escapeHTML(next.start)}"></div>
        <div class="field"><label>סיום</label><input type="time" data-review-field="${i}:end" value="${escapeHTML(next.end)}"></div>
      </div>
      <p class="change-summary">${escapeHTML(change.targetDate)} · ${escapeHTML(next.start)}–${escapeHTML(next.end)}</p>
    </section>`;
  }
  html += `<div class="dialog-actions"><button class="button" data-action="apply-review" ${reviewChanges.length ? "" : "disabled"}>אישור שינויים</button></div></div>`;
  reviewDialog.innerHTML = html;
  reviewDialog.showModal();
}

function applyReview() {
  for (const input of reviewDialog.querySelectorAll("[data-review-field]")) {
    const [index, field] = input.dataset.reviewField.split(":");
    const change = reviewChanges[Number(index)];
    if (change) change.next[field] = input.value.trim();
  }
  reviewChanges.forEach((change, index) => {
    const checkbox = reviewDialog.querySelector(`[data-review-accept="${index}"]`);
    change.accepted = checkbox?.checked ?? false;
  });
  for (const change of reviewChanges.filter(item => item.accepted)) {
    const next = change.next;
    if (next.end <= next.start) return showToast("בדקו את שעת ההתחלה והסיום.");
    const updated = {
      ...change.old,
      ...next,
      id: change.old?.id || next.id,
      weekday: next.weekday ?? (change.old?.repeatsWeekly ? change.old.weekday : dateFromKey(change.targetDate).getDay()),
      date: next.repeatsWeekly || change.old?.repeatsWeekly ? null : next.date || change.targetDate,
      repeatsWeekly: next.repeatsWeekly || Boolean(change.old?.repeatsWeekly)
    };
    if (change.old) {
      const position = state.lessons.findIndex(item => item.id === change.old.id);
      if (position >= 0) state.lessons[position] = updated;
    } else state.lessons.push(updated);
  }
  relinkHomework();
  persist();
  reviewDialog.close();
  showToast("השינויים שנבחרו נשמרו במכשיר.");
  refresh();
}

function relinkHomework() {
  for (const item of state.homework.filter(x => !x.done)) {
    const next = state.lessons.filter(lesson => lesson.subject === item.subject)
      .map(lesson => nextOccurrence(lesson, new Date(item.createdAt)))
      .filter(Boolean).sort((a, b) => a.startsAt - b.startsAt)[0];
    if (next) item.dueAt = next.startsAt.toISOString();
  }
}

function loadDemo() {
  if (state.demoLoaded) return showToast("מערכת ההדגמה כבר נטענה.");
  const now = new Date();
  const today = dateKey(now);
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const startCurrent = Math.max(0, nowMinutes - 12);
  const endCurrent = Math.min(1439, nowMinutes + 28);
  const time = minutes => `${String(Math.floor((minutes + 1440) % 1440 / 60)).padStart(2, "0")}:${String((minutes + 1440) % 60).padStart(2, "0")}`;
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const demo = [
    { subject: "מתמטיקה", teacher: "דנה לוי", room: "204", weekday: now.getDay(), repeatsWeekly: true, date: null, start: time(startCurrent), end: time(endCurrent), cycle: "everyWeek", materials: ["מחברת מתמטיקה", "קלמר"], color: COLORS[0], cancelled: false },
    { subject: "אנגלית", teacher: "מיכל כהן", room: "12", weekday: now.getDay(), repeatsWeekly: true, date: null, start: time(nowMinutes + 55), end: time(nowMinutes + 100), cycle: "everyWeek", materials: ["ספר אנגלית"], color: COLORS[1], cancelled: false },
    { subject: "מדעים", teacher: "אורי", room: "מעבדה 2", weekday: tomorrow.getDay(), repeatsWeekly: true, date: null, start: "08:30", end: "09:15", cycle: "everyWeek", materials: ["חלוק מעבדה"], color: COLORS[2], cancelled: false },
    { subject: "חינוך גופני", teacher: "", room: "אולם", weekday: tomorrow.getDay(), repeatsWeekly: true, date: null, start: "09:30", end: "10:15", cycle: "everyWeek", materials: ["בגדי ספורט", "נעלי ספורט"], color: COLORS[3], cancelled: false }
  ];
  state.lessons.push(...demo.map(item => ({ id: crypto.randomUUID(), ...item })));
  state.demoLoaded = true;
  persist();
  showToast(`מערכת הדגמה נוספה · ${today}`);
  refresh();
}

function deleteLesson(id) {
  state.lessons = state.lessons.filter(item => item.id !== id);
  persist();
  lessonDialog.close();
  refresh();
}

async function handleAppClick(event) {
  const tab = event.target.closest("[data-tab]");
  if (tab) {
    activeTab = tab.dataset.tab;
    render();
    return;
  }
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const action = button.dataset.action;
  if (action === "add-lesson") showLessonDialog();
  if (action === "edit-lesson") {
    const lesson = state.lessons.find(item => item.id === button.dataset.id);
    if (lesson) showLessonDialog(lesson);
  }
  if (action === "delete-lesson") deleteLesson(button.dataset.id);
  if (action === "add-homework") showHomeworkDialog();
  if (action === "delete-homework") {
    state.homework = state.homework.filter(item => item.id !== button.dataset.id);
    persist(); renderHomework();
  }
  if (action === "save-settings") saveSettingsFromForm();
  if (action === "save-tags") {
    for (const input of appView.querySelectorAll("[data-subject-tags]")) {
      const subject = input.dataset.subjectTags;
      for (const lesson of state.lessons.filter(item => item.subject === subject)) lesson.materials = splitTags(input.value);
    }
    persist(); showToast("תגיות הציוד נשמרו."); scheduleReminders();
  }
  if (action === "enable-notifications") await enableNotifications();
  if (action === "demo") loadDemo();
  if (action === "clear-data") {
    if (confirm("למחוק את כל המערכת והמשימות מהמכשיר?")) {
      state = blankState(); persist(); apiKey = ""; refresh();
    }
  }
  if (action === "apply-review") applyReview();
  if (action === "close-review") reviewDialog.close();
}

appView.addEventListener("click", event => { handleAppClick(event); });
document.querySelector(".tabbar").addEventListener("click", event => {
  const tab = event.target.closest("[data-tab]");
  if (!tab) return;
  activeTab = tab.dataset.tab;
  render();
});
document.querySelector("#quick-import").addEventListener("click", () => picker.click());
picker.addEventListener("change", () => importScreenshots(picker.files));
reviewDialog.addEventListener("change", event => {
  const field = event.target.dataset.reviewField;
  if (!field) return;
  const [index, name] = field.split(":");
  const change = reviewChanges[Number(index)];
  if (change) change.next[name] = event.target.value;
});
lessonDialog.addEventListener("click", event => {
  const remove = event.target.closest('[data-action="delete-lesson"]');
  if (remove) deleteLesson(remove.dataset.id);
});
appView.addEventListener("change", event => {
  const input = event.target.closest('[data-action="toggle-homework"]');
  if (!input) return;
  const item = state.homework.find(x => x.id === input.dataset.id);
  if (item) { item.done = input.checked; persist(); renderHomework(); }
});

appView.addEventListener("change", event => {
  if (event.target.id !== "api-provider") return;
  const endpoint = document.querySelector("#api-endpoint");
  const model = document.querySelector("#api-model");
  if (event.target.value === "gemini") {
    endpoint.value = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
    model.value = "gemini-2.5-flash";
  } else {
    endpoint.value = "https://api.openai.com/v1/chat/completions";
    model.value = "gpt-4o-mini";
  }
});

function refresh() {
  render();
  scheduleReminders();
}

appView.addEventListener("input", event => {
  if (event.target.id === "api-key") apiKey = event.target.value;
});

window.addEventListener("focus", scheduleReminders);
window.addEventListener("pageshow", scheduleReminders);
setInterval(() => {
  if (activeTab === "today") renderToday();
  document.querySelector("#today-date").textContent = formatDate(new Date());
}, 1000);

if ("serviceWorker" in navigator && location.protocol !== "file:") {
  navigator.serviceWorker.register("./service-worker.js").catch(error => {
    console.error("Service worker registration failed:", error);
  });
}

if (!state.lessons.length) {
  loadDemo();
} else {
  render();
  scheduleReminders();
}
