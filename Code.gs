const DATA_FILE = 'WGSS_Exam_Data.json';
const ADDON_FILE = 'WGSS_Addon_Data.json';
const OWN_LISTS = ['results', 'worksheetSubmissions', 'groupSubmissions', 'reentryRequests'];

/** Run once from the editor to approve Drive and email permissions. */
function setup() {
  if (!findFile_(DATA_FILE)) DriveApp.createFile(DATA_FILE, '', 'text/plain');
  MailApp.getRemainingDailyQuota();
  Logger.log('Permissions approved.');
}

function doGet() {
  return json_({ ok: true, message: 'WGSS cloud is running' });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const body = JSON.parse(e.postData.contents);
    const action = body.action || 'ping';
    // Frequent exam heartbeats skip the global lock so students don't queue up
    if (action === 'session' || action === 'release') {
      if (blocked_(body)) return json_({ ok: false, error: 'auth' });
      return session_(action, body);
    }
    // "Forgot password" works without a login, so it comes before the login block
    const help = passwordRoute_(body, lock);
    if (help) return help;
    if (blocked_(body)) return json_({ ok: false, error: 'auth' });
    // Student submissions are queued, so students don't wait for each other
    if (!body.key && action === 'save') return queueSave_(body);
    lock.waitLock(25000);
    if (body.key) return admin_(action, body);
    return student_(action, body);
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

function admin_(action, body) {
  const props = PropertiesService.getScriptProperties();
  let saved = props.getProperty('ADMIN_KEY');
  // The first admin computer to connect claims the cloud
  if (!saved && String(body.key).length >= 32) {
    props.setProperty('ADMIN_KEY', body.key);
    saved = body.key;
  }
  if (body.key !== saved) return json_({ ok: false, error: 'auth' });

  if (action === 'ping') return json_({ ok: true });
  if (action === 'load') {
    mergeInbox_();
    return json_({ ok: true, payload: read_(DATA_FILE) });
  }
  if (action === 'save') {
    if (!body.payload) throw new Error('No data received');
    keepRecords_(body.payload, read_(DATA_FILE));
    write_(DATA_FILE, body.payload);
    return json_({ ok: true });
  }
  if (action === 'loadAddon') return json_({ ok: true, payload: addon_() });
  if (action === 'saveAddon') {
    saveAddon_(body.payload || {});
    return json_({ ok: true });
  }
  if (action === 'sendEmailAttachment') {
    MailApp.sendEmail(body.to, body.subject, body.body, {
      attachments: [Utilities.newBlob(body.fileContent, 'application/octet-stream', body.fileName)]
    });
    return json_({ ok: true });
  }
  return json_({ ok: false, error: 'Unknown action: ' + action });
}

function student_(action, body) {
  if (action === 'load') mergeInbox_();
  const data = read_(DATA_FILE);
  const auth = body.auth || {};
  const me = data && (data.students || []).find(function (s) {
    return String(s.username) === String(auth.u) &&
      String(s.password) === String(auth.p) && s.active !== false;
  });
  if (!me) return fail_(auth.u);
  const mine = function (r) { return String(r.username || r.leaderUsername) === String(me.username); };

  if (action === 'ping') return json_({ ok: true });
  if (action === 'changePassword') return setPassword_(data, me, body);

  if (action === 'load') {
    const out = Object.assign({}, data);
    delete out.adminPassword;
    delete out.admins;
    delete out.teachers;
    delete out.gmailEmail;
    out.students = [me];
    // Only names and usernames of the same grade, for group work
    out.classmates = (data.students || []).filter(function (s) {
      return String(s.grade) === String(me.grade) && s.active !== false;
    }).map(function (s) {
      // No grandfather name here: it is the answer to the password security question
      return { username: String(s.username), name: [s.first, s.father].filter(Boolean).join(' ') };
    });
    // Students never receive the exam answer key
    out.questions = (data.questions || []).map(function (q) {
      const copy = Object.assign({}, q);
      delete copy.correct;
      return copy;
    });
    OWN_LISTS.forEach(function (k) { out[k] = (data[k] || []).filter(mine); });
    out.results = out.results.map(function (r) {
      return Object.assign({}, r, {
        questions: (r.questions || []).map(function (q) {
          const copy = Object.assign({}, q);
          delete copy.correct;
          delete copy._origCorrect;
          return copy;
        })
      });
    });
    ['studentResultAccess', 'reentryPermissions'].forEach(function (k) {
      const all = data[k] || {};
      out[k] = {};
      Object.keys(all).forEach(function (id) {
        if (id.indexOf(String(me.username)) === 0 || id === String(me.id)) out[k][id] = all[id];
      });
    });
    out.photos = {};
    if (me.photoId && data.photos) out.photos[me.photoId] = data.photos[me.photoId];
    return json_({ ok: true, partial: true, payload: out });
  }

  if (action === 'save') {
    const incoming = body.payload || {};
    OWN_LISTS.forEach(function (k) {
      const list = data[k] || [];
      (incoming[k] || []).filter(mine).forEach(function (rec) {
        if (!rec.id) return;
        const i = list.findIndex(function (x) { return x.id === rec.id; });
        if (i < 0) list.push(rec);
        else if (mine(list[i]) && (rec.updatedAt || 0) >= (list[i].updatedAt || 0)) list[i] = rec;
      });
      data[k] = list;
    });
    data.updatedAt = Date.now();
    write_(DATA_FILE, data);
    return json_({ ok: true });
  }

  if (action === 'loadAddon') {
    const a = addon_();
    const att = {};
    Object.keys(a.att).forEach(function (day) {
      if (me.username in a.att[day]) {
        att[day] = {};
        att[day][me.username] = a.att[day][me.username];
      }
    });
    return json_({ ok: true, payload: { att: att, explain: {}, notices: a.notices } });
  }

  return json_({ ok: false, error: 'auth' });
}

/** Login check, one-device rule and saved exam progress for exam.html. */
function session_(action, body) {
  const auth = body.auth || {};
  const user = String(auth.u || '');
  const pass = String(auth.p || '');
  const cache = CacheService.getScriptCache();
  const cacheKey = 'login_' + user;

  if (body.claim || cache.get(cacheKey) !== pass) {
    const data = read_(DATA_FILE);
    if (!data || !(data.students || []).length) return json_({ ok: false, error: 'nodata' });
    const found = data.students.some(function (s) {
      return String(s.username) === user && String(s.password) === pass && s.active !== false;
    });
    if (!found) return fail_(user);
    cache.put(cacheKey, pass, 300);
  }

  const props = PropertiesService.getScriptProperties();
  const lockKey = 'device_' + user;
  const holder = JSON.parse(props.getProperty(lockKey) || 'null');
  const busy = holder && holder.device !== body.device && Date.now() - holder.time < 120000;

  if (action === 'release') {
    if (!busy) props.deleteProperty(lockKey);
    return json_({ ok: true });
  }
  if (busy) return json_({ ok: false, error: 'busy' });
  props.setProperty(lockKey, JSON.stringify({ device: body.device, time: Date.now() }));

  if (!body.claim && !body.progress) return json_({ ok: true });

  const fileName = 'WGSS_Progress_' + user + '.json';
  const progress = read_(fileName) || {};
  if (body.progress) {
    const prefixes = ['wgss_exam_state_' + user + '_', 'wgss_ws_draft_' + user + '_'];
    const stamp = function (x) { return (x && x.lastSavedAt) || 0; };
    Object.keys(body.progress).forEach(function (k) {
      const mine = prefixes.some(function (p) { return k.indexOf(p) === 0; });
      if (mine && stamp(body.progress[k]) >= stamp(progress[k])) progress[k] = body.progress[k];
    });
    write_(fileName, progress);
  }
  return json_({ ok: true, progress: body.claim ? progress : {} });
}

function addon_() {
  return Object.assign({ att: {}, explain: {}, notices: [] }, read_(ADDON_FILE) || {});
}

function saveAddon_(p) {
  const a = addon_();
  Object.keys(p.att || {}).forEach(function (day) {
    a.att[day] = Object.assign(a.att[day] || {}, p.att[day]);
  });
  Object.assign(a.explain, p.explain || {});
  const id = function (n) { return [n.d, n.g || '', n.t].join('|'); };
  const drop = (p.del || []).concat((p.add || []).map(id));
  a.notices = a.notices.filter(function (n) { return drop.indexOf(id(n)) < 0; })
    .concat(p.add || []);
  write_(ADDON_FILE, a);
}

function findFile_(name) {
  const files = DriveApp.getFilesByName(name);
  while (files.hasNext()) {
    const f = files.next();
    if (!f.isTrashed()) return f;
  }
  return null;
}

function read_(name) {
  const file = findFile_(name);
  const text = file ? file.getBlob().getDataAsString() : '';
  return text ? JSON.parse(text) : null;
}

function write_(name, data) {
  const file = findFile_(name);
  const text = JSON.stringify(data);
  if (file) file.setContent(text);
  else DriveApp.createFile(name, text, 'text/plain');
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/* ===== Added: login limit, submission queue, score check, daily backup ===== */
const INBOX_FOLDER = 'WGSS_Inbox';
const BACKUP_FOLDER = 'WGSS_Backups';

/** 10 wrong passwords block that username for 10 minutes. */
function blocked_(body) {
  const u = body.auth && body.auth.u;
  return !body.key && !!u && Number(CacheService.getScriptCache().get('fail_' + u)) >= 10;
}
function fail_(user) {
  const c = CacheService.getScriptCache(), k = 'fail_' + user;
  c.put(k, String(Number(c.get(k)) + 1), 600);
  return json_({ ok: false, error: 'auth' });
}

function folder_(name) {
  const it = DriveApp.getFoldersByName(name);
  while (it.hasNext()) {
    const f = it.next();
    if (!f.isTrashed()) return f;
  }
  return DriveApp.createFolder(name);
}

/** Each submission becomes its own small file. */
function queueSave_(body) {
  const data = read_(DATA_FILE);
  const auth = body.auth || {};
  const me = data && (data.students || []).find(function (s) {
    return String(s.username) === String(auth.u) && String(s.password) === String(auth.p) && s.active !== false;
  });
  if (!me) return fail_(auth.u);
  folder_(INBOX_FOLDER).createFile(Utilities.getUuid() + '.json',
    JSON.stringify({ user: String(me.username), payload: body.payload || {} }), 'text/plain');
  return json_({ ok: true });
}

/** Call only while holding the script lock. */
function mergeInbox_() {
  const files = folder_(INBOX_FOLDER).getFiles();
  if (!files.hasNext()) return;
  const data = read_(DATA_FILE);
  if (!data) return;
  const gone = data.deleted || {}, done = [];
  while (files.hasNext() && done.length < 200) {
    const file = files.next();
    if (file.isTrashed()) continue;
    const item = JSON.parse(file.getBlob().getDataAsString());
    OWN_LISTS.forEach(function (k) {
      const list = data[k] || [];
      (item.payload[k] || []).forEach(function (rec) {
        const owner = function (r) { return String(r.username || r.leaderUsername) === item.user; };
        if (!rec.id || !owner(rec) || gone[k + ':' + rec.id] > 0) return;
        const i = list.findIndex(function (x) { return x.id === rec.id; });
        if (i >= 0 && (!owner(list[i]) || (rec.updatedAt || 0) < (list[i].updatedAt || 0))) return;
        if (k === 'results') checkScore_(rec, data);
        if (i < 0) list.push(rec);
        else list[i] = rec;
      });
      data[k] = list;
    });
    done.push(file);
  }
  data.updatedAt = Date.now();
  write_(DATA_FILE, data);
  done.forEach(function (f) { f.setTrashed(true); });
}

/** An admin save must not erase submissions that arrived in the meantime. */
function keepRecords_(incoming, current) {
  keepPasswords_(incoming, current);
  if (!current) return;
  const gone = incoming.deleted || {};
  OWN_LISTS.forEach(function (k) {
    const list = incoming[k] || [];
    const have = {};
    list.forEach(function (r) { have[r.id] = true; });
    (current[k] || []).forEach(function (r) {
      if (r.id && !have[r.id] && !(gone[k + ':' + r.id] > 0)) list.push(r);
    });
    incoming[k] = list;
  });
}

/** Re-marks an exam with the teacher's answer key and labels a score that differs. */
function checkScore_(rec, data) {
  if (!rec.questions || !rec.answers) return;
  const marks = data.markSettings || { tfMark: 1, mcMark: 1 };
  const text = function (q, letter) {
    return String(q.type !== 'TF' && q[letter] !== undefined ? q[letter] : letter).trim().toUpperCase();
  };
  const pending = rec.pending || rec.questions.some(function (q) { return !q.correct; });
  let score = 0, total = 0;
  for (let i = 0; i < rec.questions.length; i++) {
    const q = rec.questions[i];
    const keys = (data.questions || []).filter(function (m) { return m.question === q.question; });
    if (!keys.length) { // question was edited or deleted: the teacher must mark it
      if (pending && String(rec.examTitle).indexOf('[CHECK') < 0) rec.examTitle += ' [CHECK SCORE]';
      return;
    }
    const mark = Number(q.type === 'TF' ? marks.tfMark : marks.mcMark);
    total += mark;
    if (pending) {
      const right = text(keys[0], keys[0].correct);
      q.correct = q.type === 'TF' ? keys[0].correct : ['A', 'B', 'C', 'D'].filter(function (l) { return text(q, l) === right; })[0];
    }
    const answer = rec.answers[i];
    if (answer && keys.some(function (m) { return text(m, m.correct) === text(q, answer); })) {
      score += mark;
    }
  }
  if (pending) {
    rec.score = score;
    rec.total = total;
    rec.percent = total > 0 ? Math.round(score / total * 100) : 0;
    rec.pending = false;
    rec.updatedAt = Date.now();
    return;
  }
  if (Math.abs(score - Number(rec.score)) > 0.001 && String(rec.examTitle).indexOf('[CHECK') < 0) {
    rec.examTitle = (rec.examTitle || rec.subject) + ' [CHECK SCORE: ' + score + ']';
  }
}

/** Run once from the editor to start the daily backup. */
function installBackup() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'dailyBackup') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('dailyBackup').timeBased().everyDays(1).atHour(2).create();
  dailyBackup();
}

function dailyBackup() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    mergeInbox_();
    const folder = folder_(BACKUP_FOLDER);
    const day = Utilities.formatDate(new Date(), 'Africa/Addis_Ababa', 'yyyy-MM-dd_HHmm');
    [DATA_FILE, ADDON_FILE].forEach(function (name) {
      const file = findFile_(name);
      if (file) file.makeCopy(day + '_' + name, folder);
    });
    // keep 14 days
    const cutoff = Date.now() - 14 * 86400000;
    const files = folder.getFiles();
    while (files.hasNext()) {
      const f = files.next();
      if (f.getDateCreated().getTime() < cutoff) f.setTrashed(true);
    }
  } finally {
    lock.releaseLock();
  }
}

/* ===== Added: student password change, hint and security question ===== */
function setPassword_(data, student, body) {
  const pw = String(body.newPassword || '');
  const hint = String(body.hint || '').trim().slice(0, 80);
  if (!/^\d{6}$/.test(pw) || pw === '123456' || pw === String(student.password)) {
    return json_({ ok: false, error: 'weak' });
  }
  const digits = hint.replace(/\D/g, '');
  for (let i = 0; i <= 2; i++) {
    if (digits.indexOf(pw.substr(i, 4)) >= 0) return json_({ ok: false, error: 'hint' });
  }
  student.password = pw;
  student.pwHint = hint;
  student.pwAt = Math.max(Date.now(), (student.pwAt || 0) + 1);
  data.updatedAt = Date.now();
  write_(DATA_FILE, data);
  CacheService.getScriptCache().removeAll(['login_' + student.username, 'fail_' + student.username]);
  return json_({ ok: true });
}

function passwordHelp_(action, body) {
  const user = String(body.username || '').trim();
  const data = read_(DATA_FILE);
  const s = data && (data.students || []).find(function (x) {
    return String(x.username) === user && x.active !== false;
  });
  if (action === 'passwordHint') return json_({ ok: true, hint: (s && s.pwHint) || '' });
  const cache = CacheService.getScriptCache(), key = 'reset_' + user;
  const tries = Number(cache.get(key));
  if (tries >= 5) return json_({ ok: false, error: 'wait' });
  const clean = function (v) { return String(v || '').replace(/\s+/g, ' ').trim().toUpperCase(); };
  if (!s || !clean(s.grand) || clean(s.grand) !== clean(body.grand)) {
    cache.put(key, String(tries + 1), 3600);
    return json_({ ok: false, error: 'answer' });
  }
  return setPassword_(data, s, body);
}

/* Returns a reply for "Forgot password" requests, or null for every other request. */
function passwordRoute_(body, lock) {
  if (body.key || (body.action !== 'passwordHint' && body.action !== 'resetPassword')) return null;
  lock.waitLock(25000);
  return passwordHelp_(body.action, body);
}

/* A password the student changed must survive an older copy on the admin computer. */
function keepPasswords_(incoming, current) {
  if (!current) return;
  const old = {};
  (current.students || []).forEach(function (s) { old[s.id] = s; });
  (incoming.students || []).forEach(function (s) {
    const c = old[s.id];
    if (c && (c.pwAt || 0) > (s.pwAt || 0)) {
      s.password = c.password;
      s.pwHint = c.pwHint;
      s.pwAt = c.pwAt;
    }
  });
}
