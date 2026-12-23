/**
 * WGSS Exam & File Transaction Cloud Bridge (Google Apps Script)
 * Supports:
 *  - GET  ?action=load                         -> returns saved system payload from Drive JSON
 *  - GET  ?action=listTx&toUser=&grade=&since= -> lists append-only file transactions
 *  - POST { action: "save", payload }          -> saves system payload JSON to Drive
 *  - POST { action: "appendTx", tx, fileBase64 } -> appends file transaction + uploads file to Drive
 *  - POST { action: "sendEmailAttachment", to, subject, body, fileName, fileContent }
 */

const STATE_FILE_NAME = "wgss_exam_cloud_state.json";
const TX_SHEET_NAME = "FileTransactions";
const TX_FOLDER_NAME = "WGSS_File_Transactions";

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function getOrCreateStateFile_() {
  const it = DriveApp.getFilesByName(STATE_FILE_NAME);
  if (it.hasNext()) return it.next();
  return DriveApp.createFile(STATE_FILE_NAME, JSON.stringify({}), MimeType.PLAIN_TEXT);
}

function getOrCreateTxSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(TX_SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(TX_SHEET_NAME);
    sh.appendRow([
      "txId", "direction", "fromUser", "toUser", "grade", "section",
      "subject", "worksheetId", "fileName", "mimeType", "sizeBytes",
      "sha256", "driveFileId", "driveUrl", "status", "createdAt"
    ]);
  }
  return sh;
}

function getOrCreateTxFolder_() {
  const it = DriveApp.getFoldersByName(TX_FOLDER_NAME);
  return it.hasNext() ? it.next() : DriveApp.createFolder(TX_FOLDER_NAME);
}

function handleListTx_(e) {
  const sh = getOrCreateTxSheet_();
  const rows = sh.getDataRange().getValues();
  if (rows.length <= 1) return { ok: true, transactions: [] };
  const headers = rows[0];
  const since = Number((e.parameter && e.parameter.since) || 0);
  const toFilter = String((e.parameter && e.parameter.toUser) || "").trim();
  const gradeFilter = String((e.parameter && e.parameter.grade) || "").trim();

  const out = [];
  for (let i = 1; i < rows.length; i++) {
    const obj = {};
    headers.forEach((h, c) => (obj[h] = rows[i][c]));
    const ts = Number(obj.createdAt || 0);
    if (since && ts <= since) continue;
    if (toFilter && obj.toUser !== "ALL" && obj.toUser !== toFilter) continue;
    if (gradeFilter && obj.grade !== "ALL" && String(obj.grade) !== gradeFilter) continue;
    out.push(obj);
  }
  return { ok: true, transactions: out };
}

function handleAppendTx_(body) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const tx = body.tx || {};
    if (!tx.txId || !tx.direction || !tx.fromUser || !tx.fileName) {
      return { ok: false, error: "Missing required tx fields." };
    }

    const sh = getOrCreateTxSheet_();
    const lastRow = sh.getLastRow();
    if (lastRow > 1) {
      const existingIds = sh.getRange(2, 1, lastRow - 1, 1).getValues().flat();
      if (existingIds.includes(tx.txId)) {
        return { ok: true, duplicate: true, txId: tx.txId };
      }
    }

    let driveFileId = "";
    let driveUrl = "";
    if (body.fileBase64) {
      const bytes = Utilities.base64Decode(body.fileBase64);
      const blob = Utilities.newBlob(
        bytes,
        tx.mimeType || "application/octet-stream",
        tx.txId + "_" + tx.fileName
      );
      const folder = getOrCreateTxFolder_();
      const file = folder.createFile(blob);
      file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
      driveFileId = file.getId();
      driveUrl = file.getUrl();
    }

    sh.appendRow([
      tx.txId,
      tx.direction,
      tx.fromUser,
      tx.toUser || "ALL",
      String(tx.grade || "ALL"),
      String(tx.section || "ALL"),
      String(tx.subject || ""),
      String(tx.worksheetId || ""),
      tx.fileName,
      tx.mimeType || "application/octet-stream",
      Number(tx.sizeBytes || 0),
      String(tx.sha256 || ""),
      driveFileId,
      driveUrl,
      tx.status || "sent",
      Number(tx.createdAt || Date.now())
    ]);

    return { ok: true, txId: tx.txId, driveFileId, driveUrl };
  } finally {
    lock.releaseLock();
  }
}

function doGet(e) {
  try {
    const action = (e && e.parameter && e.parameter.action) || "load";
    if (action === "listTx") {
      return jsonOut_(handleListTx_(e));
    }
    if (action === "load") {
      const file = getOrCreateStateFile_();
      const text = file.getBlob().getDataAsString() || "{}";
      const payload = JSON.parse(text);
      return jsonOut_({ ok: true, payload });
    }
    return jsonOut_({ ok: false, error: "Invalid action: " + action });
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err) });
  }
}

function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    const action = body.action || "save";

    if (action === "appendTx") {
      return jsonOut_(handleAppendTx_(body));
    }
    if (action === "save") {
      const lock = LockService.getScriptLock();
      lock.waitLock(15000);
      try {
        const file = getOrCreateStateFile_();
        file.setContent(JSON.stringify(body.payload || {}));
        return jsonOut_({ ok: true, savedAt: Date.now() });
      } finally {
        lock.releaseLock();
      }
    }
    if (action === "sendEmailAttachment") {
      const to = String(body.to || "").trim();
      if (!to) return jsonOut_({ ok: false, error: "Missing recipient email." });
      const blob = Utilities.newBlob(
        String(body.fileContent || ""),
        "application/octet-stream",
        String(body.fileName || "wgss_exam_package.wgss")
      );
      MailApp.sendEmail({
        to: to,
        subject: String(body.subject || "WGSS Package"),
        body: String(body.body || "Encrypted package attached."),
        attachments: [blob]
      });
      return jsonOut_({ ok: true, sent: true });
    }
    return jsonOut_({ ok: false, error: "Invalid action: " + action });
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err) });
  }
}
