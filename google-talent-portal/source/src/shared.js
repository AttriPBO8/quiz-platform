// shared: rules used by both the server (Code.gs) and the page (Index.html).
// The build copies this file into both. Keep it pure: no Google services, no DOM.

var ROLE_NAMES = { super: 'Super admin', admin: 'Admin', trainer: 'Trainer', user: 'Learner' };
var EDUCATION = ['School', 'Graduate', 'Post Graduate'];

// Days between two yyyy-MM-dd dates (b - a).
function daysBetween(a, b) {
  if (!a || !b) return 0;
  var pa = String(a).split('-'), pb = String(b).split('-');
  return Math.round((Date.UTC(+pb[0], +pb[1] - 1, +pb[2]) - Date.UTC(+pa[0], +pa[1] - 1, +pa[2])) / 864e5);
}
function addDays(d, n) {
  var p = String(d).split('-'), t = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]) + n * 864e5);
  return t.getUTCFullYear() + '-' + ('0' + (t.getUTCMonth() + 1)).slice(-2) + '-' + ('0' + t.getUTCDate()).slice(-2);
}

// One place that decides what an assignment's status means.
// a: { status, dueDate, attempts, bestPct } ; quiz: { attempts (allowed) } ; today: yyyy-MM-dd
function progressOf(a, allowed, today) {
  var tries = Number(a.attempts || 0), max = Number(allowed || 1);
  if (a.status === 'completed') return { key: 'completed', label: 'Completed', done: true };
  var overdue = !!a.dueDate && a.dueDate < today;
  if (tries >= max) return { key: 'not_passed', label: 'Not passed', done: true };
  if (overdue) return { key: 'overdue', label: 'Overdue', done: false };
  if (tries > 0) return { key: 'retry', label: 'Try again', done: false };
  return { key: 'not_started', label: 'Not started', done: false };
}

// Should a reminder go out today? Every `every` days after assignment or the last reminder.
function reminderDue(a, today, every) {
  if (a.status === 'completed' || !a.dueDate) return false;
  var since = a.lastReminder || a.assignedOn;
  return daysBetween(since, today) >= (every || 3);
}

function percent(score, total) { return total ? Math.round(score * 1000 / total) / 10 : 0; }
