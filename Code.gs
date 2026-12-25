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
    if (action === 'session' || action === 'release') return session_(action, body);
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
  if (action === 'load') return json_({ ok: true, payload: read_(DATA_FILE) });
  if (action === 'save') {
    if (!body.payload) throw new Error('No data received');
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
  const data = read_(DATA_FILE);
  const auth = body.auth || {};
  const me = data && (data.students || []).find(function (s) {
    return String(s.username) === String(auth.u) &&
      String(s.password) === String(auth.p) && s.active !== false;
  });
  if (!me) return json_({ ok: false, error: 'auth' });
  const mine = function (r) { return String(r.username || r.leaderUsername) === String(me.username); };

  if (action === 'ping') return json_({ ok: true });

  if (action === 'load') {
    const out = Object.assign({}, data);
    delete out.adminPassword;
    delete out.admins;
    delete out.teachers;
    delete out.gmailEmail;
    out.students = [me];
    OWN_LISTS.forEach(function (k) { out[k] = (data[k] || []).filter(mine); });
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
    if (!found) return json_({ ok: false, error: 'auth' });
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
