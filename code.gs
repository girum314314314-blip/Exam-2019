async function pushToGmailStorage(manual, includePhotos = false) {
    const url = getAdminSyncUrl();
    if (!url) return;
    if (manual) setStatus("gmailSyncStatus", "Syncing...", false);

    try {
        let cloudBase = null;
        try {
            const loadUrl = url + (url.includes("?") ? "&" : "?") +
                "action=load&adminKey=" + encodeURIComponent("WGSS_ADMIN_2026");
            const r = await fetch(loadUrl, { method: "GET", redirect: "follow" });
            if (r.ok) {
                const j = await r.json();
                if (j && j.ok) cloudBase = j.payload || j.data || null;
            }
        } catch (_) {}

        const payload = await buildFullSystemPayload(cloudBase);
        if (!includePhotos) {
            payload.photos = (cloudBase && cloudBase.photos) || {};
        }

        const bodyObj = { action: "save", adminKey: "WGSS_ADMIN_2026", payload, data: payload };
        const r = await fetch(url, {
            method: "POST",
            redirect: "follow",
            headers: { "Content-Type": "text/plain;charset=utf-8" },
            body: JSON.stringify(bodyObj)
        });

        const txt = await r.text();
        let d = null;
        try { d = JSON.parse(txt); } catch (_) { d = null; }

        if (d && d.ok) {
            if (manual) setStatus("gmailSyncStatus", "Synced to Gmail (" + new Date().toLocaleTimeString() + ").", false);
        } else if (r.ok && (!txt || txt.includes("<!DOCTYPE") || txt.includes("Moved"))) {
            if (manual) setStatus("gmailSyncStatus", "Push sent (verify with Pull ← Gmail if needed).", false);
        } else {
            const errMsg = (d && (d.error || d.message)) || txt || ("HTTP " + r.status);
            if (manual) setStatus("gmailSyncStatus", "Sync failed: " + errMsg, true);
        }
    } catch (err) {
        if (manual) {
            setStatus("gmailSyncStatus", "Network error: " + (err && err.message ? err.message : "CORS/Offline"), true);
        }
    }
}
