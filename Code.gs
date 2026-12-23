/**
 * Parse POST body once and return { body, error }.
 * Supports JSON bodies as well as form-encoded `payload` or `data`.
 */
function parsePostBody_(e) {
  const raw = e && e.postData && typeof e.postData.contents === 'string'
    ? e.postData.contents.trim()
    : '';

  if (raw) {
    try {
      return { body: JSON.parse(raw), error: null };
    } catch (err) {
      return { body: null, error: 'Invalid JSON body: ' + err.message };
    }
  }

  const params = (e && e.parameter) || {};
  const formPayload = params.payload || params.data || '';
  if (formPayload) {
    try {
      return { body: JSON.parse(formPayload), error: null };
    } catch (err) {
      return { body: null, error: 'Invalid form payload JSON: ' + err.message };
    }
  }

  return { body: {}, error: null };
}

/**
 * Verify staff/admin key against Script Properties.
 * Returns { ok: true } or { ok: false, error, code }.
 */
function verifyAdminKey_(body, e) {
  const props = PropertiesService.getScriptProperties();
  const expectedKey = (props.getProperty('ADMIN_KEY') || '').trim();

  if (!expectedKey) {
    return {
      ok: false,
      code: 'config',
      error: 'ADMIN_KEY is not configured in Script Properties.'
    };
  }

  const params = (e && e.parameter) || {};
  const providedKey = String(
    (body && (body.key || body.adminKey)) ||
    params.key ||
    params.adminKey ||
    ''
  ).trim();

  if (!providedKey || providedKey !== expectedKey) {
    return {
      ok: false,
      code: 'auth',
      error: 'Invalid or missing staff cloud key.'
    };
  }

  return { ok: true };
}

/**
 * Single-parse doPost entry point.
 */
function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    const parsed = parsePostBody_(e);
    if (parsed.error) {
      return jsonResponse_({ ok: false, error: parsed.error });
    }

    const body = parsed.body || {};
    const action = String(body.action || (e && e.parameter && e.parameter.action) || '').trim();

    const adminActions = {
      save: true,
      saveSystem: true,
      push: true,
      syncPush: true,
      sendEmailAttachment: true,
      sendResultEmail: true
    };

    if (adminActions[action]) {
      const auth = verifyAdminKey_(body, e);
      if (!auth.ok) {
        return jsonResponse_({
          ok: false,
          auth: false,
          code: auth.code,
          error: auth.error
        });
      }
    }

    // Route `body` directly to your existing handlers (no second JSON.parse)
    return routePostAction_(action, body, e);
  } catch (err) {
    return jsonResponse_({
      ok: false,
      error: err && err.message ? err.message : String(err)
    });
  } finally {
    lock.releaseLock();
  }
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
