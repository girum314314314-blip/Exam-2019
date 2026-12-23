/**
 * Wolkite General Secondary School - Online Exam & Worksheet Backend
 * Setup: paste into Code.gs, run setupSheets() once, then deploy as a web app
 * (Execute as: Me, Who has access: Anyone).
 * Optional Script Properties (Project Settings):
 *   ADMIN_KEY       - REQUIRED: a long secret that staff type on the admin page
 *   ALLOWED_EMAILS  - comma-separated addresses that may receive the exam package
 */
const SHEET_NAMES = { STUDENTS:'Students', EXAMS:'Exams', QUESTIONS:'Questions', RESULTS:'Results', SETTINGS:'Settings', LOGS:'Logs' };
const SYSTEM_FILE = 'wgss_system_data.json';
const ADDON_FILE = 'wgss_addon_data.json';
const PROTECTED = ['getStudents','getResults','saveExamConfig','toggleExamStatus','syncQuestions','saveStudent','updateSetting','resetAllData'];

function setupSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const definitions = {
    [SHEET_NAMES.STUDENTS]: ['StudentID','FullName','Grade','Section','Password','Status','RegisteredAt'],
    [SHEET_NAMES.EXAMS]: ['ExamID','Subject','ExamType','SubjectCode','Grade','DurationMinutes','Status','UpdatedAt'],
    [SHEET_NAMES.QUESTIONS]: ['QuestionID','ExamID','Subject','Type','QuestionText','OptionA','OptionB','OptionC','OptionD','CorrectAnswer','Points','ImageURL'],
    [SHEET_NAMES.RESULTS]: ['Timestamp','StudentID','FullName','Grade','Section','ExamID','Subject','SubjectCode','Score','TotalPoints','Percentage','ShortAnswersJSON','Status'],
    [SHEET_NAMES.SETTINGS]: ['Key','Value','UpdatedAt'],
    [SHEET_NAMES.LOGS]: ['Timestamp','Role','UserID','Action','Details']
  };
  Object.keys(definitions).forEach(name => {
    if (ss.getSheetByName(name)) return;
    const sheet = ss.insertSheet(name);
    sheet.appendRow(definitions[name]);
    sheet.getRange(1, 1, 1, definitions[name].length).setFontWeight('bold');
  });
  const settingsSheet = ss.getSheetByName(SHEET_NAMES.SETTINGS);
  const existing = getColumnValues(settingsSheet, 1);
  [['global_exam_status','ACTIVE'], ['allow_result_view','FALSE'], ['prevent_duplicate_submit','TRUE'], ['school_name','Wolkite General Secondary School']]
    .forEach(([k, v]) => { if (!existing.includes(k)) settingsSheet.appendRow([k, v, new Date().toISOString()]); });
  DriveApp.getRootFolder(); // asks for Drive permission
  MailApp.getRemainingDailyQuota(); // asks for email permission
  return 'Sheets initialized successfully.';
}

function isAdminKey(key) {
  const real = PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');
  return !!real && String(key || '').trim() === real.trim(); // ignores stray spaces
}

function doGet(e) {
  try {
    const p = (e && e.parameter) || {};
    const action = p.action || 'ping';
    if (PROTECTED.includes(action) && !isAdminKey(p.key)) return jsonResponse({ ok:false, error:'Not allowed.' });
    switch (action) {
      case 'ping': return jsonResponse({ ok:true, message:'WGSSS Exam API is online', timestamp:new Date().toISOString() });
      case 'getSettings': return jsonResponse({ ok:true, settings:getAllSettings() });
      case 'getExams': return jsonResponse({ ok:true, exams:getSheetDataAsObjects(SHEET_NAMES.EXAMS) });
      case 'getResults': return jsonResponse({ ok:true, results:getSheetDataAsObjects(SHEET_NAMES.RESULTS) });
      case 'getStudents': return jsonResponse({ ok:true, students:getSheetDataAsObjects(SHEET_NAMES.STUDENTS) });
      case 'getQuestions': return handleGetQuestions(p);
      default: return jsonResponse({ ok:false, error:'Unknown GET action: ' + action });
    }
  } catch (err) {
    return jsonResponse({ ok:false, error:err.toString() });
  }
}

function doPost(e) {
  try { // login sessions are handled outside the long save lock
    const b = JSON.parse(e.postData.contents);
    if (b.action === 'session' || b.action === 'release') return jsonResponse(handleSession(b));
  } catch (err) {
    return jsonResponse({ ok:false, error:err.toString() });
  }
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
    const body = e.postData && e.postData.contents ? JSON.parse(e.postData.contents) : {};
    const action = body.action || '';
    if (PROTECTED.includes(action) && !isAdminKey(body.key)) return jsonResponse({ ok:false, error:'Not allowed.' });
    const staff = isAdminKey(body.key);
    const me = staff ? null : findStudent(body.auth);
    switch (action) {
      case 'load': return jsonResponse({ ok:true, partial:!staff, payload:staff ? readJsonFile(SYSTEM_FILE) : studentView(me) });
      case 'loadAddon': return jsonResponse({ ok:true, payload:addonView(staff, me) });
      case 'save':
        if (staff) return jsonResponse(handleSaveSystem(body));
        return jsonResponse(me ? addStudentRecords(me, body.payload || {}) : { ok:false, error:'auth' });
      case 'saveAddon': return jsonResponse(staff ? handleSaveAddon(body) : { ok:false, error:'auth' });
      case 'sendEmailAttachment': return jsonResponse(staff ? handleSendEmail(body) : { ok:false, error:'auth' });
      case 'studentLogin': return jsonResponse(handleStudentLogin(body));
      case 'submitExam': return jsonResponse(handleSubmitExam(body));
      case 'saveExamConfig': return jsonResponse(handleSaveExamConfig(body));
      case 'toggleExamStatus': return jsonResponse(handleToggleExamStatus(body));
      case 'syncQuestions': return jsonResponse(handleSyncQuestions(body));
      case 'saveStudent': return jsonResponse(handleSaveStudent(body));
      case 'updateSetting': return jsonResponse(handleUpdateSetting(body));
      case 'resetAllData': return jsonResponse(handleResetAllData(body));
      case 'logActivity':
        logActivity(body.role || 'SYSTEM', body.userId || '', body.event || 'INFO', body.details || '');
        return jsonResponse({ ok:true });
      default: return jsonResponse({ ok:false, error:'Unknown POST action: ' + action });
    }
  } catch (err) {
    return jsonResponse({ ok:false, error:err.toString() });
  } finally {
    lock.releaseLock();
  }
}

/* ===== Cloud sync used by admin.html and exam.html ===== */
function getDataFile(name) {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty(name);
  if (id) return DriveApp.getFileById(id); // errors stop the request, so data is not replaced
  const file = DriveApp.createFile(name, 'null', 'application/json');
  props.setProperty(name, file.getId());
  return file;
}
function readJsonFile(name) {
  const id = PropertiesService.getScriptProperties().getProperty(name);
  return id ? JSON.parse(DriveApp.getFileById(id).getBlob().getDataAsString()) : null;
}
const LISTS = ['results','worksheetSubmissions','groupSubmissions','reentryRequests'];
function owner(r) { return r && (r.username || r.leaderUsername); }
function rowKey(r) { return r.id + '|' + owner(r); }

function handleSaveSystem(body) {
  if (!body.payload || typeof body.payload !== 'object') return { ok:false, error:'No data.' };
  const old = readJsonFile(SYSTEM_FILE) || {};
  const merged = Object.assign({}, old, body.payload);
  LISTS.forEach(name => { // keep records that arrived while staff were saving
    const map = new Map();
    (old[name] || []).concat(body.payload[name] || []).forEach(r => {
      const p = map.get(rowKey(r));
      if (!p || (r.updatedAt || 0) >= (p.updatedAt || 0)) map.set(rowKey(r), r);
    });
    merged[name] = Array.from(map.values());
  });
  getDataFile(SYSTEM_FILE).setContent(JSON.stringify(merged));
  return { ok:true };
}

function findStudent(auth) {
  if (!auth || !auth.u || !auth.p) return null;
  const cache = CacheService.getScriptCache(), k = 'fail_' + auth.u;
  const fails = Number(cache.get(k) || 0);
  if (fails >= 10) return null; // wait 10 minutes after 10 wrong passwords
  const list = (readJsonFile(SYSTEM_FILE) || {}).students || [];
  const s = list.find(x => x.username === auth.u && String(x.password) === auth.p && x.active !== false);
  if (!s) cache.put(k, String(fails + 1), 600);
  return s || null;
}

/** What a student (or a visitor who is not logged in) may receive. */
function studentView(me) {
  const all = readJsonFile(SYSTEM_FILE);
  if (!all) return null;
  const out = {};
  ['markSettings','examSchedules','examMasterEnabled','reentryMode','extraTime'].forEach(k => { if (k in all) out[k] = all[k]; });
  if (!me) return out;
  const u = me.username;
  const mine = list => (list || []).filter(r => owner(r) === u);
  const myGrade = list => (list || []).filter(q => !q.grade || q.grade === 'ALL' || String(q.grade) === String(me.grade));
  out.students = [me];
  ['questions','worksheets','groupExercises'].forEach(k => out[k] = myGrade(all[k]));
  LISTS.forEach(k => out[k] = mine(all[k]));
  out.groupSubmissions = (all.groupSubmissions || []).filter(r => JSON.stringify(r).includes('"' + u + '"'));
  out.reentryPermissions = {};
  Object.keys(all.reentryPermissions || {}).forEach(k => { if (k.indexOf(u + '__') === 0) out.reentryPermissions[k] = all.reentryPermissions[k]; });
  if (me.photoId && all.photos && all.photos[me.photoId]) out.photos = { [me.photoId]: all.photos[me.photoId] };
  return out;
}

/** Students can only add their own records, never replace marks. */
function addStudentRecords(me, payload) {
  const all = readJsonFile(SYSTEM_FILE) || {};
  LISTS.forEach(name => {
    all[name] = all[name] || [];
    (payload[name] || []).filter(r => r && r.id && owner(r) === me.username).forEach(r => {
      const i = all[name].findIndex(x => rowKey(x) === rowKey(r));
      if (name === 'reentryRequests') {
        r.status = 'pending';
        if (i < 0) all[name].push(r); else if (all[name][i].status === 'pending') all[name][i] = r;
      } else if (i < 0 && !(name === 'results' && r.scheduleId && all[name].some(x => x.username === r.username && x.scheduleId === r.scheduleId))) {
        all[name].push(r);
        const k = me.username + '__' + r.scheduleId, perms = all.reentryPermissions || {};
        if (name === 'results' && perms[k] && perms[k].scope === 'once') delete perms[k];
      }
    });
  });
  getDataFile(SYSTEM_FILE).setContent(JSON.stringify(all));
  return { ok:true };
}

function addonView(staff, me) {
  const x = readJsonFile(ADDON_FILE);
  if (!x || staff) return x;
  const att = {};
  if (me) Object.keys(x.att).forEach(d => { if (x.att[d][me.username]) att[d] = { [me.username]: x.att[d][me.username] }; });
  return { att:att, notices:x.notices || [], explain:me ? x.explain || {} : {} };
}

function handleSaveAddon(body) {
  const x = body.payload; // only what changed on that device
  if (!x || !x.att || !Array.isArray(x.add) || !Array.isArray(x.del)) return { ok:false, error:'Update this page.' };
  const old = readJsonFile(ADDON_FILE) || { att:{}, explain:{}, notices:[] };
  const id = n => [n.d, n.g || '', n.t].join('|');
  Object.keys(x.att).forEach(day => { old.att[day] = Object.assign(old.att[day] || {}, x.att[day]); });
  old.explain = Object.assign(old.explain || {}, x.explain || {});
  const drop = x.del.concat(x.add.map(id));
  old.notices = x.add.slice().reverse().concat((old.notices || []).filter(n => !drop.includes(id(n))));
  getDataFile(ADDON_FILE).setContent(JSON.stringify(old));
  return { ok:true };
}
function handleSendEmail(body) {
  const allowed = String(PropertiesService.getScriptProperties().getProperty('ALLOWED_EMAILS') || '')
    .split(',').concat(Session.getEffectiveUser().getEmail()).map(s => s.trim().toLowerCase()).filter(Boolean);
  const to = String(body.to || '').trim().toLowerCase();
  if (!allowed.includes(to)) return { ok:false, error:'Recipient is not on the allowed list.' };
  MailApp.sendEmail(to, 'WGSS Package', 'Encrypted package attached.', {
    attachments:[Utilities.newBlob(String(body.fileContent || ''), 'application/octet-stream', 'wgss_exam_package.wgss')]
  });
  return { ok:true };
}

/* ===== One device per student, and unfinished work that follows them ===== */
function sessionUser(auth) {
  if (!auth || !auth.u || !auth.p) return null;
  const cache = CacheService.getScriptCache(), k = 'auth_' + auth.u;
  if (cache.get(k) === auth.p) return auth.u;
  if (!findStudent(auth)) return null;
  cache.put(k, auth.p, 600);
  return auth.u;
}
function handleSession(body) {
  const u = sessionUser(body.auth), device = String(body.device || '');
  if (!u || !device) return { ok:false, error:((readJsonFile(SYSTEM_FILE) || {}).students || []).length ? 'auth' : 'nodata' };
  const cache = CacheService.getScriptCache(), k = 'ses_' + u;
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const owner = cache.get(k);
    if (owner && owner !== device) return { ok:false, error:'busy' };
    if (body.action === 'release') cache.remove(k); else cache.put(k, device, 120); // frees itself after 2 minutes of silence
  } finally {
    lock.releaseLock();
  }
  const name = 'progress_' + u + '.json';
  if (body.progress) getDataFile(name).setContent(JSON.stringify(body.progress));
  return { ok:true, progress:body.claim ? readJsonFile(name) : null };
}

/* ===== Sheet-based actions ===== */
function handleStudentLogin(data) {
  const studentId = String(data.studentId || '').trim();
  const subjectCode = String(data.subjectCode || '').trim().toUpperCase();
  if (!studentId || !subjectCode) return { ok:false, error:'Student ID and Subject Code are required.' };
  const settings = getAllSettings();
  if (settings.global_exam_status === 'PAUSED') return { ok:false, error:'The exam is currently paused by the administrator.' };
  const exam = getSheetDataAsObjects(SHEET_NAMES.EXAMS).find(x => String(x.SubjectCode || '').trim().toUpperCase() === subjectCode);
  if (!exam) return { ok:false, error:'Invalid subject code. Please check with your teacher or admin.' };
  if (String(exam.Status || '').toUpperCase() === 'PAUSED') return { ok:false, error:'This subject exam is currently paused.' };
  const same = r => String(r.StudentID || '').trim().toLowerCase() === studentId.toLowerCase();
  const student = getSheetDataAsObjects(SHEET_NAMES.STUDENTS).find(same);
  if (student && String(student.Status || '').toUpperCase() === 'BLOCKED') return { ok:false, error:'This student account is blocked. Contact the administrator.' };
  if (String(settings.prevent_duplicate_submit).toUpperCase() === 'TRUE' &&
      getSheetDataAsObjects(SHEET_NAMES.RESULTS).some(r => same(r) && String(r.ExamID || '') === String(exam.ExamID || ''))) {
    return { ok:false, error:'You have already submitted this exam.' };
  }
  logActivity('STUDENT', studentId, 'LOGIN', `Logged in for ${exam.Subject} (${subjectCode})`);
  if (student) delete student.Password;
  return { ok:true, exam:exam, student: student || {
    StudentID:studentId, FullName:data.fullName || studentId, Grade:data.grade || exam.Grade || '', Section:data.section || '' } };
}

function handleGetQuestions(params) {
  const examId = params.examId ? String(params.examId).trim() : '';
  const all = getSheetDataAsObjects(SHEET_NAMES.QUESTIONS);
  const filtered = examId ? all.filter(q => String(q.ExamID || '').trim() === examId) : all;
  const withAnswers = String(params.includeAnswers || '').toLowerCase() === 'true' && isAdminKey(params.key);
  const result = withAnswers ? filtered : filtered.map(({ CorrectAnswer, ...rest }) => rest);
  return jsonResponse({ ok:true, count:result.length, questions:result });
}

function handleSubmitExam(data) {
  const studentId = String(data.studentId || '').trim();
  const examId = String(data.examId || '').trim();
  if (!studentId || !examId) return { ok:false, error:'Missing studentId or examId.' };
  const score = Number(data.score || 0), total = Number(data.totalPoints || 0);
  const percentage = total > 0 ? Math.round((score / total) * 10000) / 100 : 0;
  SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAMES.RESULTS).appendRow([
    new Date().toISOString(), studentId, data.fullName || '', data.grade || '', data.section || '', examId,
    data.subject || '', data.subjectCode || '', score, total, percentage,
    JSON.stringify(data.shortAnswers || {}), data.status || 'SUBMITTED']);
  logActivity('STUDENT', studentId, 'SUBMIT', `Exam ${examId}: ${score}/${total} (${percentage}%)`);
  return { ok:true, message:'Exam submitted successfully.', percentage:percentage };
}

function handleSaveExamConfig(data) {
  const examId = String(data.examId || ('EX-' + Date.now())).trim();
  const values = [examId, data.subject || '', data.examType || 'TEST', String(data.subjectCode || '').trim().toUpperCase(),
    data.grade || '', Number(data.durationMinutes || 45), String(data.status || 'ACTIVE').toUpperCase(), new Date().toISOString()];
  upsertRow(SHEET_NAMES.EXAMS, examId, values);
  logActivity('ADMIN', data.adminId || 'admin', 'SAVE_EXAM', `${examId} (${values[3]})`);
  return { ok:true, examId:examId };
}

function handleToggleExamStatus(data) {
  const status = String(data.status || 'ACTIVE').toUpperCase();
  if (!data.examId) {
    updateSettingValue('global_exam_status', status);
    logActivity('ADMIN', data.adminId || 'admin', 'GLOBAL_STATUS', status);
    return { ok:true, global_exam_status:status };
  }
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAMES.EXAMS);
  const rows = sheet.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) !== String(data.examId)) continue;
    sheet.getRange(i + 1, 7).setValue(status);
    sheet.getRange(i + 1, 8).setValue(new Date().toISOString());
    logActivity('ADMIN', data.adminId || 'admin', 'EXAM_STATUS', `${data.examId}: ${status}`);
    return { ok:true, examId:data.examId, status:status };
  }
  return { ok:false, error:'Exam ID not found.' };
}

function handleSyncQuestions(data) {
  const examId = String(data.examId || '').trim();
  const questions = Array.isArray(data.questions) ? data.questions : [];
  if (!examId) return { ok:false, error:'examId is required.' };
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAMES.QUESTIONS);
  const rows = sheet.getDataRange().getValues();
  const kept = [rows[0]].concat(rows.slice(1).filter(r => String(r[1]) !== examId));
  questions.forEach((q, i) => kept.push([q.questionId || `${examId}-Q${i + 1}`, examId, q.subject || data.subject || '',
    q.type || 'MCQ', q.questionText || '', q.optionA || '', q.optionB || '', q.optionC || '', q.optionD || '',
    q.correctAnswer || '', Number(q.points || 1), q.imageUrl || '']));
  sheet.clearContents();
  sheet.getRange(1, 1, kept.length, kept[0].length).setValues(kept);
  logActivity('ADMIN', data.adminId || 'admin', 'SYNC_QUESTIONS', `${examId}: ${questions.length} questions`);
  return { ok:true, synced:questions.length };
}

function handleSaveStudent(data) {
  const id = String(data.studentId || '').trim();
  if (!id) return { ok:false, error:'studentId is required.' };
  upsertRow(SHEET_NAMES.STUDENTS, id, [id, data.fullName || '', data.grade || '', data.section || '',
    data.password || '', String(data.status || 'ACTIVE').toUpperCase(), new Date().toISOString()]);
  return { ok:true, studentId:id };
}

function handleUpdateSetting(data) {
  if (!data.key) return { ok:false, error:'Setting key is required.' };
  updateSettingValue(data.key, data.value);
  return { ok:true, key:data.key, value:data.value };
}

function handleResetAllData(data) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const targets = [SHEET_NAMES.RESULTS, SHEET_NAMES.LOGS].concat(data.clearStudents ? [SHEET_NAMES.STUDENTS] : []);
  targets.forEach(name => {
    const sheet = ss.getSheetByName(name);
    if (sheet && sheet.getLastRow() > 1) {
      sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).clearContent();
    }
  });
  updateSettingValue('global_exam_status', 'ACTIVE');
  logActivity('ADMIN', data.adminId || 'admin', 'RESET_ALL_DATA', `Cleared: ${targets.join(', ')}`);
  return { ok:true, cleared:targets };
}

/* ===== Helpers ===== */
function upsertRow(sheetName, id, values) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  const i = sheet.getDataRange().getValues().findIndex((r, n) => n > 0 && String(r[0]).toLowerCase() === id.toLowerCase());
  if (i > 0) sheet.getRange(i + 1, 1, 1, values.length).setValues([values]);
  else sheet.appendRow(values);
}
function getSheetDataAsObjects(sheetName) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const data = sheet.getDataRange().getValues();
  return data.slice(1).map(row => Object.fromEntries(data[0].map((h, i) => [h, row[i]])));
}
function getAllSettings() {
  return Object.fromEntries(getSheetDataAsObjects(SHEET_NAMES.SETTINGS).map(r => [r.Key, r.Value]));
}
function updateSettingValue(key, value) {
  upsertRow(SHEET_NAMES.SETTINGS, String(key), [key, value, new Date().toISOString()]);
}
function getColumnValues(sheet, col) {
  if (!sheet || sheet.getLastRow() < 2) return [];
  return sheet.getRange(2, col, sheet.getLastRow() - 1, 1).getValues().flat();
}
function logActivity(role, userId, action, details) {
  try {
    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAMES.LOGS);
    if (sheet) sheet.appendRow([new Date().toISOString(), role, userId, action, details]);
  } catch (e) {}
}
function jsonResponse(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(ContentService.MimeType.JSON);
}
