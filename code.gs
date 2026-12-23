const STORAGE_PROP_KEY = "WGSS_CLOUD_PAYLOAD_V1";
const ADMIN_KEY = "WGSS_ADMIN_2026";

function doGet(e) {
  try {
    const p = (e && e.parameter) || {};
    const action = String(p.action || "load").toLowerCase();
    if (action === "ping") {
      return jsonResponse({ ok: true, status: "online", timestamp: Date.now() });
    }
    if (action === "load" || action === "pull") {
      const payload = readStoredPayload_();
      return jsonResponse({ ok: true, payload: payload, data: payload, updatedAt: payload ? payload.updatedAt : null });
    }
    return jsonResponse({ ok: false, error: "Invalid action: " + action });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

function doPost(e) {
  try {
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : "{}";
    const body = JSON.parse(raw);
    const action = String(body.action || "save").toLowerCase();

    if (action === "save" || action === "push" || action === "sync") {
      const incoming = body.payload || body.data || null;
      if (!incoming || typeof incoming !== "object") {
        return jsonResponse({ ok: false, error: "Missing payload object" });
      }
      const current = readStoredPayload_() || {};
      const merged = mergePayloads_(current, incoming);
      writeStoredPayload_(merged);
      return jsonResponse({ ok: true, savedAt: Date.now(), updatedAt: merged.updatedAt });
    }

    if (action === "load" || action === "pull") {
      const payload = readStoredPayload_();
      return jsonResponse({ ok: true, payload: payload, data: payload });
    }

    if (action === "sendemailattachment") {
      const to = String(body.to || "").trim();
      const subject = String(body.subject || "WGSS Package").trim();
      const textBody = String(body.body || "Encrypted package attached.").trim();
      const fileName = String(body.fileName || "wgss_exam_package.wgss").trim();
      const fileContent = String(body.fileContent || "");
      if (to && typeof MailApp !== "undefined") {
        const blob = Utilities.newBlob(fileContent, "application/octet-stream", fileName);
        MailApp.sendEmail({ to: to, subject: subject, body: textBody, attachments: [blob] });
      }
      return jsonResponse({ ok: true, sentTo: to });
    }

    return jsonResponse({ ok: false, error: "Invalid action: " + action });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

function readStoredPayload_() {
  const props = PropertiesService.getScriptProperties();
  const str = props.getProperty(STORAGE_PROP_KEY);
  if (!str) return null;
  try {
    const parsed = JSON.parse(str);
    if (parsed && parsed.__driveBackupFileId) {
      const file = DriveApp.getFileById(parsed.__driveBackupFileId);
      return JSON.parse(file.getBlob().getDataAsString("UTF-8"));
    }
    return parsed;
  } catch (_) {
    return null;
  }
}

function writeStoredPayload_(payload) {
  const props = PropertiesService.getScriptProperties();
  const serialized = JSON.stringify(payload);
  if (serialized.length < 480000) {
    props.setProperty(STORAGE_PROP_KEY, serialized);
  } else {
    const file = getOrCreateBackupFile_();
    file.setContent(serialized);
    props.setProperty(STORAGE_PROP_KEY, JSON.stringify({ __driveBackupFileId: file.getId(), updatedAt: payload.updatedAt || Date.now() }));
  }
}

function getOrCreateBackupFile_() {
  const name = "WGSS_CLOUD_STORAGE_BACKUP.json";
  const files = DriveApp.getFilesByName(name);
  if (files.hasNext()) return files.next();
  return DriveApp.createFile(name, "{}", MimeType.PLAIN_TEXT);
}

function mergeArrayById_(baseArr, incArr) {
  const map = {};
  (Array.isArray(baseArr) ? baseArr : []).forEach(function(item) {
    if (item && item.id) map[item.id] = item;
  });
  (Array.isArray(incArr) ? incArr : []).forEach(function(item) {
    if (!item || !item.id) return;
    const prev = map[item.id];
    if (!prev || Number(item.updatedAt || 0) >= Number(prev.updatedAt || 0)) {
      map[item.id] = item;
    }
  });
  return Object.keys(map).map(function(k) { return map[k]; });
}

function mergePayloads_(base, inc) {
  const out = Object.assign({}, base || {}, inc || {});
  out.updatedAt = Math.max(Number((base && base.updatedAt) || 0), Number((inc && inc.updatedAt) || 0), Date.now());
  out.results = mergeArrayById_(base && base.results, inc && inc.results);
  out.worksheetSubmissions = mergeArrayById_(base && base.worksheetSubmissions, inc && inc.worksheetSubmissions);
  out.groupSubmissions = mergeArrayById_(base && base.groupSubmissions, inc && inc.groupSubmissions);
  out.reentryRequests = mergeArrayById_(base && base.reentryRequests, inc && inc.reentryRequests);
  out.reentryPermissions = Object.assign({}, (base && base.reentryPermissions) || {}, (inc && inc.reentryPermissions) || {});
  out.studentResultAccess = Object.assign({}, (base && base.studentResultAccess) || {}, (inc && inc.studentResultAccess) || {});
  out.photos = Object.assign({}, (base && base.photos) || {}, (inc && inc.photos) || {});
  return out;
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
