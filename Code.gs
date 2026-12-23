/* Small helpers so the script also runs on Google's old (Rhino) engine */
if (!Object.assign) Object.assign = function (t) { for (var i = 1; i < arguments.length; i++) { var s = arguments[i]; if (s) for (var k in s) if (Object.prototype.hasOwnProperty.call(s, k)) t[k] = s[k]; } return t; };
if (!Object.fromEntries) Object.fromEntries = function (a) { var o = {}; a.forEach(function (p) { o[p[0]] = p[1]; }); return o; };
if (!Array.prototype.findIndex) Array.prototype.findIndex = function (f) { for (var i = 0; i < this.length; i++) if (f(this[i], i, this)) return i; return -1; };
if (!Array.prototype.find) Array.prototype.find = function (f) { var i = this.findIndex(f); return i < 0 ? undefined : this[i]; };
if (!Array.prototype.includes) Array.prototype.includes = function (v) { return this.indexOf(v) > -1; };
if (!String.prototype.includes) String.prototype.includes = function (v) { return this.indexOf(v) > -1; };
var __rest = (this && this.__rest) || function (s, e) {
    var t = {};
    for (var p in s) if (Object.prototype.hasOwnProperty.call(s, p) && e.indexOf(p) < 0)
        t[p] = s[p];
    if (s != null && typeof Object.getOwnPropertySymbols === "function")
        for (var i = 0, p = Object.getOwnPropertySymbols(s); i < p.length; i++) {
            if (e.indexOf(p[i]) < 0 && Object.prototype.propertyIsEnumerable.call(s, p[i]))
                t[p[i]] = s[p[i]];
        }
    return t;
};
/**
 * Wolkite General Secondary School - Online Exam & Worksheet Backend
 * Setup: paste into Code.gs, run setupSheets() once, then deploy as a web app
 * (Execute as: Me, Who has access: Anyone).
 * Optional Script Properties (Project Settings):
 *   ADMIN_KEY       - REQUIRED: a long secret that staff type on the admin page
 *   ALLOWED_EMAILS  - comma-separated addresses that may receive the exam package
 */
var SHEET_NAMES = { STUDENTS: 'Students', EXAMS: 'Exams', QUESTIONS: 'Questions', RESULTS: 'Results', SETTINGS: 'Settings', LOGS: 'Logs' };
var SYSTEM_FILE = 'wgss_system_data.json';
var ADDON_FILE = 'wgss_addon_data.json';
var PROTECTED = ['getStudents', 'getResults', 'saveExamConfig', 'toggleExamStatus', 'syncQuestions', 'saveStudent', 'updateSetting', 'resetAllData'];
function setupSheets() {
    var _a;
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var definitions = (_a = {},
        _a[SHEET_NAMES.STUDENTS] = ['StudentID', 'FullName', 'Grade', 'Section', 'Password', 'Status', 'RegisteredAt'],
        _a[SHEET_NAMES.EXAMS] = ['ExamID', 'Subject', 'ExamType', 'SubjectCode', 'Grade', 'DurationMinutes', 'Status', 'UpdatedAt'],
        _a[SHEET_NAMES.QUESTIONS] = ['QuestionID', 'ExamID', 'Subject', 'Type', 'QuestionText', 'OptionA', 'OptionB', 'OptionC', 'OptionD', 'CorrectAnswer', 'Points', 'ImageURL'],
        _a[SHEET_NAMES.RESULTS] = ['Timestamp', 'StudentID', 'FullName', 'Grade', 'Section', 'ExamID', 'Subject', 'SubjectCode', 'Score', 'TotalPoints', 'Percentage', 'ShortAnswersJSON', 'Status'],
        _a[SHEET_NAMES.SETTINGS] = ['Key', 'Value', 'UpdatedAt'],
        _a[SHEET_NAMES.LOGS] = ['Timestamp', 'Role', 'UserID', 'Action', 'Details'],
        _a);
    Object.keys(definitions).forEach(function (name) {
        if (ss.getSheetByName(name))
            return;
        var sheet = ss.insertSheet(name);
        sheet.appendRow(definitions[name]);
        sheet.getRange(1, 1, 1, definitions[name].length).setFontWeight('bold');
    });
    var settingsSheet = ss.getSheetByName(SHEET_NAMES.SETTINGS);
    var existing = getColumnValues(settingsSheet, 1);
    [['global_exam_status', 'ACTIVE'], ['allow_result_view', 'FALSE'], ['prevent_duplicate_submit', 'TRUE'], ['school_name', 'Wolkite General Secondary School']]
        .forEach(function (_a) {
        var k = _a[0], v = _a[1];
        if (!existing.includes(k))
            settingsSheet.appendRow([k, v, new Date().toISOString()]);
    });
    DriveApp.getRootFolder(); // asks for Drive permission
    MailApp.getRemainingDailyQuota(); // asks for email permission
    return 'Sheets initialized successfully.';
}
function isAdminKey(key) {
    var props = PropertiesService.getScriptProperties();
    var real = String(props.getProperty('ADMIN_KEY') || '').trim();
    key = String(key || '').trim();
    if (!real && key.length >= 32) { // no key yet: remember the one made by the first admin computer
        props.setProperty('ADMIN_KEY', key);
        real = key;
    }
    return !!real && key === real;
}
function doGet(e) {
    try {
        var p = (e && e.parameter) || {};
        var action = p.action || 'ping';
        if (PROTECTED.includes(action) && !isAdminKey(p.key))
            return jsonResponse({ ok: false, error: 'Not allowed.' });
        switch (action) {
            case 'ping': return jsonResponse({ ok: true, message: 'WGSSS Exam API is online', timestamp: new Date().toISOString() });
            case 'getSettings': return jsonResponse({ ok: true, settings: getAllSettings() });
            case 'getExams': return jsonResponse({ ok: true, exams: getSheetDataAsObjects(SHEET_NAMES.EXAMS) });
            case 'getResults': return jsonResponse({ ok: true, results: getSheetDataAsObjects(SHEET_NAMES.RESULTS) });
            case 'getStudents': return jsonResponse({ ok: true, students: getSheetDataAsObjects(SHEET_NAMES.STUDENTS) });
            case 'getQuestions': return handleGetQuestions(p);
            default: return jsonResponse({ ok: false, error: 'Unknown GET action: ' + action });
        }
    }
    catch (err) {
        return jsonResponse({ ok: false, error: err.toString() });
    }
}
function doPost(e) {
    try { // login sessions are handled outside the long save lock
        var b = JSON.parse(e.postData.contents);
        if (b.action === 'session' || b.action === 'release')
            return jsonResponse(handleSession(b));
    }
    catch (err) {
        return jsonResponse({ ok: false, error: err.toString() });
    }
    var lock = LockService.getScriptLock();
    try {
        lock.waitLock(30000);
        var body = e.postData && e.postData.contents ? JSON.parse(e.postData.contents) : {};
        var action = body.action || '';
        if (PROTECTED.includes(action) && !isAdminKey(body.key))
            return jsonResponse({ ok: false, error: 'Not allowed.' });
        var staff = isAdminKey(body.key);
        var me = staff ? null : findStudent(body.auth);
        switch (action) {
            case 'load': return jsonResponse({ ok: true, partial: !staff, payload: staff ? readJsonFile(SYSTEM_FILE) : studentView(me) });
            case 'loadAddon': return jsonResponse({ ok: true, payload: addonView(staff, me) });
            case 'save':
                if (staff)
                    return jsonResponse(handleSaveSystem(body));
                return jsonResponse(me ? addStudentRecords(me, body.payload || {}) : { ok: false, error: 'auth' });
            case 'saveAddon': return jsonResponse(staff ? handleSaveAddon(body) : { ok: false, error: 'auth' });
            case 'sendEmailAttachment': return jsonResponse(staff ? handleSendEmail(body) : { ok: false, error: 'auth' });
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
                return jsonResponse({ ok: true });
            default: return jsonResponse({ ok: false, error: 'Unknown POST action: ' + action });
        }
    }
    catch (err) {
        return jsonResponse({ ok: false, error: err.toString() });
    }
    finally {
        lock.releaseLock();
    }
}
/* ===== Cloud sync used by admin.html and exam.html ===== */
function getDataFile(name) {
    var props = PropertiesService.getScriptProperties();
    var id = props.getProperty(name);
    if (id)
        return DriveApp.getFileById(id); // errors stop the request, so data is not replaced
    var file = DriveApp.createFile(name, 'null', 'application/json');
    props.setProperty(name, file.getId());
    return file;
}
function readJsonFile(name) {
    var id = PropertiesService.getScriptProperties().getProperty(name);
    return id ? JSON.parse(DriveApp.getFileById(id).getBlob().getDataAsString()) : null;
}
var LISTS = ['results', 'worksheetSubmissions', 'groupSubmissions', 'reentryRequests'];
function owner(r) { return r && (r.username || r.leaderUsername); }
function rowKey(r) { return r.id + '|' + owner(r); }
function handleSaveSystem(body) {
    if (!body.payload || typeof body.payload !== 'object')
        return { ok: false, error: 'No data.' };
    var old = readJsonFile(SYSTEM_FILE) || {};
    var merged = Object.assign({}, old, body.payload);
    LISTS.forEach(function (name) {
        var map = {};
        (old[name] || []).concat(body.payload[name] || []).forEach(function (r) {
            var p = map[rowKey(r)];
            if (!p || (r.updatedAt || 0) >= (p.updatedAt || 0))
                map[rowKey(r)] = r;
        });
        merged[name] = Object.keys(map).map(function (k) { return map[k]; });
    });
    getDataFile(SYSTEM_FILE).setContent(JSON.stringify(merged));
    return { ok: true };
}
function findStudent(auth) {
    if (!auth || !auth.u || !auth.p)
        return null;
    var cache = CacheService.getScriptCache(), k = 'fail_' + auth.u;
    var fails = Number(cache.get(k) || 0);
    if (fails >= 10)
        return null; // wait 10 minutes after 10 wrong passwords
    var list = (readJsonFile(SYSTEM_FILE) || {}).students || [];
    var s = list.find(function (x) { return x.username === auth.u && String(x.password) === auth.p && x.active !== false; });
    if (!s)
        cache.put(k, String(fails + 1), 600);
    return s || null;
}
/** What a student (or a visitor who is not logged in) may receive. */
function studentView(me) {
    var _a;
    var all = readJsonFile(SYSTEM_FILE);
    if (!all)
        return null;
    var out = {};
    ['markSettings', 'examSchedules', 'examMasterEnabled', 'reentryMode', 'extraTime'].forEach(function (k) { if (k in all)
        out[k] = all[k]; });
    if (!me)
        return out;
    var u = me.username;
    var mine = function (list) { return (list || []).filter(function (r) { return owner(r) === u; }); };
    var myGrade = function (list) { return (list || []).filter(function (q) { return !q.grade || q.grade === 'ALL' || String(q.grade) === String(me.grade); }); };
    out.students = [me];
    ['questions', 'worksheets', 'groupExercises'].forEach(function (k) { return out[k] = myGrade(all[k]); });
    LISTS.forEach(function (k) { return out[k] = mine(all[k]); });
    out.groupSubmissions = (all.groupSubmissions || []).filter(function (r) { return JSON.stringify(r).includes('"' + u + '"'); });
    out.reentryPermissions = {};
    Object.keys(all.reentryPermissions || {}).forEach(function (k) { if (k.indexOf(u + '__') === 0)
        out.reentryPermissions[k] = all.reentryPermissions[k]; });
    if (me.photoId && all.photos && all.photos[me.photoId])
        out.photos = (_a = {}, _a[me.photoId] = all.photos[me.photoId], _a);
    return out;
}
/** Students can only add their own records, never replace marks. */
function addStudentRecords(me, payload) {
    var all = readJsonFile(SYSTEM_FILE) || {};
    LISTS.forEach(function (name) {
        all[name] = all[name] || [];
        (payload[name] || []).filter(function (r) { return r && r.id && owner(r) === me.username; }).forEach(function (r) {
            var i = all[name].findIndex(function (x) { return rowKey(x) === rowKey(r); });
            if (name === 'reentryRequests') {
                r.status = 'pending';
                if (i < 0)
                    all[name].push(r);
                else if (all[name][i].status === 'pending')
                    all[name][i] = r;
            }
            else if (i < 0 && !(name === 'results' && r.scheduleId && all[name].some(function (x) { return x.username === r.username && x.scheduleId === r.scheduleId; }))) {
                all[name].push(r);
                var k = me.username + '__' + r.scheduleId, perms = all.reentryPermissions || {};
                if (name === 'results' && perms[k] && perms[k].scope === 'once')
                    delete perms[k];
            }
        });
    });
    getDataFile(SYSTEM_FILE).setContent(JSON.stringify(all));
    return { ok: true };
}
function addonView(staff, me) {
    var x = readJsonFile(ADDON_FILE);
    if (!x || staff)
        return x;
    var att = {};
    if (me)
        Object.keys(x.att).forEach(function (d) {
            var _a;
            if (x.att[d][me.username])
                att[d] = (_a = {}, _a[me.username] = x.att[d][me.username], _a);
        });
    return { att: att, notices: x.notices || [], explain: me ? x.explain || {} : {} };
}
function handleSaveAddon(body) {
    var x = body.payload; // only what changed on that device
    if (!x || !x.att || !Array.isArray(x.add) || !Array.isArray(x.del))
        return { ok: false, error: 'Update this page.' };
    var old = readJsonFile(ADDON_FILE) || { att: {}, explain: {}, notices: [] };
    var id = function (n) { return [n.d, n.g || '', n.t].join('|'); };
    Object.keys(x.att).forEach(function (day) { old.att[day] = Object.assign(old.att[day] || {}, x.att[day]); });
    old.explain = Object.assign(old.explain || {}, x.explain || {});
    var drop = x.del.concat(x.add.map(id));
    old.notices = x.add.slice().reverse().concat((old.notices || []).filter(function (n) { return !drop.includes(id(n)); }));
    getDataFile(ADDON_FILE).setContent(JSON.stringify(old));
    return { ok: true };
}
function handleSendEmail(body) {
    var allowed = String(PropertiesService.getScriptProperties().getProperty('ALLOWED_EMAILS') || '')
        .split(',').concat(Session.getEffectiveUser().getEmail()).map(function (s) { return s.trim().toLowerCase(); }).filter(Boolean);
    var to = String(body.to || '').trim().toLowerCase();
    if (!allowed.includes(to))
        return { ok: false, error: 'Recipient is not on the allowed list.' };
    MailApp.sendEmail(to, 'WGSS Package', 'Encrypted package attached.', {
        attachments: [Utilities.newBlob(String(body.fileContent || ''), 'application/octet-stream', 'wgss_exam_package.wgss')]
    });
    return { ok: true };
}
/* ===== One device per student, and unfinished work that follows them ===== */
function sessionUser(auth) {
    if (!auth || !auth.u || !auth.p)
        return null;
    var cache = CacheService.getScriptCache(), k = 'auth_' + auth.u;
    if (cache.get(k) === auth.p)
        return auth.u;
    if (!findStudent(auth))
        return null;
    cache.put(k, auth.p, 600);
    return auth.u;
}
function handleSession(body) {
    var u = sessionUser(body.auth), device = String(body.device || '');
    if (!u || !device)
        return { ok: false, error: ((readJsonFile(SYSTEM_FILE) || {}).students || []).length ? 'auth' : 'nodata' };
    var cache = CacheService.getScriptCache(), k = 'ses_' + u;
    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
        var owner_1 = cache.get(k);
        if (owner_1 && owner_1 !== device)
            return { ok: false, error: 'busy' };
        if (body.action === 'release')
            cache.remove(k);
        else
            cache.put(k, device, 120); // frees itself after 2 minutes of silence
    }
    finally {
        lock.releaseLock();
    }
    var name = 'progress_' + u + '.json';
    if (body.progress)
        getDataFile(name).setContent(JSON.stringify(body.progress));
    return { ok: true, progress: body.claim ? readJsonFile(name) : null };
}
/* ===== Sheet-based actions ===== */
function handleStudentLogin(data) {
    var studentId = String(data.studentId || '').trim();
    var subjectCode = String(data.subjectCode || '').trim().toUpperCase();
    if (!studentId || !subjectCode)
        return { ok: false, error: 'Student ID and Subject Code are required.' };
    var settings = getAllSettings();
    if (settings.global_exam_status === 'PAUSED')
        return { ok: false, error: 'The exam is currently paused by the administrator.' };
    var exam = getSheetDataAsObjects(SHEET_NAMES.EXAMS).find(function (x) { return String(x.SubjectCode || '').trim().toUpperCase() === subjectCode; });
    if (!exam)
        return { ok: false, error: 'Invalid subject code. Please check with your teacher or admin.' };
    if (String(exam.Status || '').toUpperCase() === 'PAUSED')
        return { ok: false, error: 'This subject exam is currently paused.' };
    var same = function (r) { return String(r.StudentID || '').trim().toLowerCase() === studentId.toLowerCase(); };
    var student = getSheetDataAsObjects(SHEET_NAMES.STUDENTS).find(same);
    if (student && String(student.Status || '').toUpperCase() === 'BLOCKED')
        return { ok: false, error: 'This student account is blocked. Contact the administrator.' };
    if (String(settings.prevent_duplicate_submit).toUpperCase() === 'TRUE' &&
        getSheetDataAsObjects(SHEET_NAMES.RESULTS).some(function (r) { return same(r) && String(r.ExamID || '') === String(exam.ExamID || ''); })) {
        return { ok: false, error: 'You have already submitted this exam.' };
    }
    logActivity('STUDENT', studentId, 'LOGIN', "Logged in for ".concat(exam.Subject, " (").concat(subjectCode, ")"));
    if (student)
        delete student.Password;
    return { ok: true, exam: exam, student: student || {
            StudentID: studentId, FullName: data.fullName || studentId, Grade: data.grade || exam.Grade || '', Section: data.section || ''
        } };
}
function handleGetQuestions(params) {
    var examId = params.examId ? String(params.examId).trim() : '';
    var all = getSheetDataAsObjects(SHEET_NAMES.QUESTIONS);
    var filtered = examId ? all.filter(function (q) { return String(q.ExamID || '').trim() === examId; }) : all;
    var withAnswers = String(params.includeAnswers || '').toLowerCase() === 'true' && isAdminKey(params.key);
    var result = withAnswers ? filtered : filtered.map(function (_a) {
        var CorrectAnswer = _a.CorrectAnswer, rest = __rest(_a, ["CorrectAnswer"]);
        return rest;
    });
    return jsonResponse({ ok: true, count: result.length, questions: result });
}
function handleSubmitExam(data) {
    var studentId = String(data.studentId || '').trim();
    var examId = String(data.examId || '').trim();
    if (!studentId || !examId)
        return { ok: false, error: 'Missing studentId or examId.' };
    var score = Number(data.score || 0), total = Number(data.totalPoints || 0);
    var percentage = total > 0 ? Math.round((score / total) * 10000) / 100 : 0;
    SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAMES.RESULTS).appendRow([
        new Date().toISOString(), studentId, data.fullName || '', data.grade || '', data.section || '', examId,
        data.subject || '', data.subjectCode || '', score, total, percentage,
        JSON.stringify(data.shortAnswers || {}), data.status || 'SUBMITTED'
    ]);
    logActivity('STUDENT', studentId, 'SUBMIT', "Exam ".concat(examId, ": ").concat(score, "/").concat(total, " (").concat(percentage, "%)"));
    return { ok: true, message: 'Exam submitted successfully.', percentage: percentage };
}
function handleSaveExamConfig(data) {
    var examId = String(data.examId || ('EX-' + Date.now())).trim();
    var values = [examId, data.subject || '', data.examType || 'TEST', String(data.subjectCode || '').trim().toUpperCase(),
        data.grade || '', Number(data.durationMinutes || 45), String(data.status || 'ACTIVE').toUpperCase(), new Date().toISOString()];
    upsertRow(SHEET_NAMES.EXAMS, examId, values);
    logActivity('ADMIN', data.adminId || 'admin', 'SAVE_EXAM', "".concat(examId, " (").concat(values[3], ")"));
    return { ok: true, examId: examId };
}
function handleToggleExamStatus(data) {
    var status = String(data.status || 'ACTIVE').toUpperCase();
    if (!data.examId) {
        updateSettingValue('global_exam_status', status);
        logActivity('ADMIN', data.adminId || 'admin', 'GLOBAL_STATUS', status);
        return { ok: true, global_exam_status: status };
    }
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAMES.EXAMS);
    var rows = sheet.getDataRange().getValues();
    for (var i = 1; i < rows.length; i++) {
        if (String(rows[i][0]) !== String(data.examId))
            continue;
        sheet.getRange(i + 1, 7).setValue(status);
        sheet.getRange(i + 1, 8).setValue(new Date().toISOString());
        logActivity('ADMIN', data.adminId || 'admin', 'EXAM_STATUS', "".concat(data.examId, ": ").concat(status));
        return { ok: true, examId: data.examId, status: status };
    }
    return { ok: false, error: 'Exam ID not found.' };
}
function handleSyncQuestions(data) {
    var examId = String(data.examId || '').trim();
    var questions = Array.isArray(data.questions) ? data.questions : [];
    if (!examId)
        return { ok: false, error: 'examId is required.' };
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAMES.QUESTIONS);
    var rows = sheet.getDataRange().getValues();
    var kept = [rows[0]].concat(rows.slice(1).filter(function (r) { return String(r[1]) !== examId; }));
    questions.forEach(function (q, i) { return kept.push([q.questionId || "".concat(examId, "-Q").concat(i + 1), examId, q.subject || data.subject || '',
        q.type || 'MCQ', q.questionText || '', q.optionA || '', q.optionB || '', q.optionC || '', q.optionD || '',
        q.correctAnswer || '', Number(q.points || 1), q.imageUrl || '']); });
    sheet.clearContents();
    sheet.getRange(1, 1, kept.length, kept[0].length).setValues(kept);
    logActivity('ADMIN', data.adminId || 'admin', 'SYNC_QUESTIONS', "".concat(examId, ": ").concat(questions.length, " questions"));
    return { ok: true, synced: questions.length };
}
function handleSaveStudent(data) {
    var id = String(data.studentId || '').trim();
    if (!id)
        return { ok: false, error: 'studentId is required.' };
    upsertRow(SHEET_NAMES.STUDENTS, id, [id, data.fullName || '', data.grade || '', data.section || '',
        data.password || '', String(data.status || 'ACTIVE').toUpperCase(), new Date().toISOString()]);
    return { ok: true, studentId: id };
}
function handleUpdateSetting(data) {
    if (!data.key)
        return { ok: false, error: 'Setting key is required.' };
    updateSettingValue(data.key, data.value);
    return { ok: true, key: data.key, value: data.value };
}
function handleResetAllData(data) {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var targets = [SHEET_NAMES.RESULTS, SHEET_NAMES.LOGS].concat(data.clearStudents ? [SHEET_NAMES.STUDENTS] : []);
    targets.forEach(function (name) {
        var sheet = ss.getSheetByName(name);
        if (sheet && sheet.getLastRow() > 1) {
            sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).clearContent();
        }
    });
    updateSettingValue('global_exam_status', 'ACTIVE');
    logActivity('ADMIN', data.adminId || 'admin', 'RESET_ALL_DATA', "Cleared: ".concat(targets.join(', ')));
    return { ok: true, cleared: targets };
}
/* ===== Helpers ===== */
function upsertRow(sheetName, id, values) {
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
    var i = sheet.getDataRange().getValues().findIndex(function (r, n) { return n > 0 && String(r[0]).toLowerCase() === id.toLowerCase(); });
    if (i > 0)
        sheet.getRange(i + 1, 1, 1, values.length).setValues([values]);
    else
        sheet.appendRow(values);
}
function getSheetDataAsObjects(sheetName) {
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
    if (!sheet || sheet.getLastRow() < 2)
        return [];
    var data = sheet.getDataRange().getValues();
    return data.slice(1).map(function (row) { return Object.fromEntries(data[0].map(function (h, i) { return [h, row[i]]; })); });
}
function getAllSettings() {
    return Object.fromEntries(getSheetDataAsObjects(SHEET_NAMES.SETTINGS).map(function (r) { return [r.Key, r.Value]; }));
}
function updateSettingValue(key, value) {
    upsertRow(SHEET_NAMES.SETTINGS, String(key), [key, value, new Date().toISOString()]);
}
function getColumnValues(sheet, col) {
    if (!sheet || sheet.getLastRow() < 2)
        return [];
    return sheet.getRange(2, col, sheet.getLastRow() - 1, 1).getValues().map(function (r) { return r[0]; });
}
function logActivity(role, userId, action, details) {
    try {
        var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAMES.LOGS);
        if (sheet)
            sheet.appendRow([new Date().toISOString(), role, userId, action, details]);
    }
    catch (e) { }
}
function jsonResponse(payload) {
    return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(ContentService.MimeType.JSON);
}
