/**
 * Spark Quick Notes — Two-Way Google Sheets Sync (Google Apps Script)
 *
 * Setup (2 minutes):
 * 1. Open Google Sheets and create a new spreadsheet.
 * 2. Go to Extensions -> Apps Script.
 * 3. Delete any starter code, paste ALL of this file, and set SECRET_TOKEN below.
 * 4. Click Save (Ctrl/Cmd + S).
 * 5. Click Deploy -> New deployment -> Select type: Web app.
 *    - Execute as: Me
 *    - Who has access: Anyone
 * 6. Click Deploy, authorize permissions (Advanced -> Go to Untitled project -> Allow),
 *    and copy the Web app URL (ends in /exec).
 * 7. Open Spark -> ... menu -> Google Sheets Sync -> paste the URL and your SECRET_TOKEN.
 */

const SHEET_NAME = 'SparkNotes';
const SECRET_TOKEN = 'CHANGE_ME_TO_YOUR_PASSCODE';
const HEADERS = [
  'id', 'title', 'body', 'tags', 'pinned',
  'updatedAt', 'updatedReadable', 'deleted',
  'createdAt', 'createdReadable'
];

function doGet() {
  return jsonResponse({
    ok: true,
    service: 'Spark Notes Sync',
    message: 'Endpoint is live. Use POST from the Spark app to sync.'
  });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
    const payload = JSON.parse((e.postData && e.postData.contents) || '{}');

    if (SECRET_TOKEN && SECRET_TOKEN !== 'CHANGE_ME_TO_YOUR_PASSCODE') {
      if (payload.token !== SECRET_TOKEN) {
        return jsonResponse({ ok: false, error: 'Invalid passcode' });
      }
    } else if (payload.token !== SECRET_TOKEN) {
      return jsonResponse({
        ok: false,
        error: 'Set SECRET_TOKEN in Apps Script first (replace CHANGE_ME_TO_YOUR_PASSCODE).'
      });
    }

    const sheet = getOrCreateSheet();

    if (payload.action === 'ping') {
      return jsonResponse({
        ok: true,
        serverTime: Date.now(),
        noteCount: Math.max(0, sheet.getLastRow() - 1)
      });
    }

    if (payload.action === 'sync') {
      const clientNotes = Array.isArray(payload.notes) ? payload.notes : [];
      const merged = mergeNotes(sheet, clientNotes);
      return jsonResponse({
        ok: true,
        serverTime: Date.now(),
        notes: merged
      });
    }

    return jsonResponse({ ok: false, error: 'Unknown action' });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    try { lock.releaseLock(); } catch (ignore) {}
  }
}

/**
 * Simple trigger: automatically updates `updatedAt` when you edit a row
 * directly inside Google Sheets so manual sheet edits sync back to your phone.
 * Also sets `createdAt` when adding a brand-new row.
 */
function onEdit(e) {
  try {
    if (!e || !e.range) return;
    const sheet = e.range.getSheet();
    if (sheet.getName() !== SHEET_NAME) return;
    const startRow = e.range.getRow();
    const numRows = e.range.getNumRows();
    const col = e.range.getColumn();

    // Only react to data rows (row >= 2) and editable columns A..E or H
    if (startRow < 2) return;
    if (col === 6 || col === 7 || col === 9 || col === 10) return;

    const now = Date.now();
    const readable = formatTimestamp(now);

    for (let r = startRow; r < startRow + numRows; r++) {
      const idCell = sheet.getRange(r, 1);
      if (!String(idCell.getValue() || '').trim()) {
        const title = String(sheet.getRange(r, 2).getValue() || '').trim();
        const body = String(sheet.getRange(r, 3).getValue() || '').trim();
        if (!title && !body) continue;
        idCell.setValue('sheet_' + now + '_' + Math.random().toString(36).slice(2, 7));
      }
      sheet.getRange(r, 6).setValue(now);
      sheet.getRange(r, 7).setValue(readable);
      const createdCell = sheet.getRange(r, 9);
      if (!Number(createdCell.getValue())) {
        createdCell.setValue(now);
        sheet.getRange(r, 10).setValue(readable);
      }
    }
  } catch (ignore) {}
}

function getOrCreateSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
  }
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
    sheet.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
  } else if (sheet.getLastColumn() < HEADERS.length) {
    // Non-destructively append new createdAt/createdReadable headers to older sheets
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
    sheet.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
  }
  return sheet;
}

function mergeNotes(sheet, clientNotes) {
  const lastRow = sheet.getLastRow();
  const map = new Map();
  let sheetDirty = false;
  const now = Date.now();

  if (lastRow > 1) {
    const colCount = Math.max(8, Math.min(HEADERS.length, sheet.getLastColumn()));
    const values = sheet.getRange(2, 1, lastRow - 1, colCount).getValues();
    for (let i = 0; i < values.length; i++) {
      const row = values[i];
      let id = String(row[0] || '').trim();
      const title = String(row[1] || '');
      const body = String(row[2] || '');
      const tags = parseTags(row[3]);
      const pinned = toBool(row[4]);
      let updatedAt = Number(row[5]) || 0;
      const deleted = toBool(row[7]);
      let createdAt = colCount >= 9 ? (Number(row[8]) || 0) : 0;

      if (!id && !title.trim() && !body.trim()) continue;
      if (!id) {
        id = 'sheet_' + now + '_' + i + '_' + Math.random().toString(36).slice(2, 6);
        sheetDirty = true;
      }
      if (!updatedAt) {
        updatedAt = now;
        sheetDirty = true;
      }
      if (!createdAt) {
        createdAt = updatedAt;
        sheetDirty = true;
      } else {
        createdAt = Math.min(createdAt, updatedAt);
      }

      map.set(id, { id, title, body, tags, pinned, createdAt, updatedAt, deleted });
    }
  }

  for (let i = 0; i < clientNotes.length; i++) {
    const incoming = normalizeNote(clientNotes[i], now);
    if (!incoming) continue;
    const existing = map.get(incoming.id);
    if (!existing) {
      map.set(incoming.id, incoming);
      sheetDirty = true;
    } else {
      const earliestCreated = Math.min(existing.createdAt || incoming.createdAt, incoming.createdAt);
      if (incoming.updatedAt > existing.updatedAt) {
        incoming.createdAt = earliestCreated;
        map.set(incoming.id, incoming);
        sheetDirty = true;
      } else if (incoming.updatedAt === existing.updatedAt && incoming.deleted && !existing.deleted) {
        incoming.createdAt = earliestCreated;
        map.set(incoming.id, incoming);
        sheetDirty = true;
      } else if (earliestCreated < existing.createdAt) {
        existing.createdAt = earliestCreated;
        sheetDirty = true;
      }
    }
  }

  const merged = Array.from(map.values()).sort((a, b) => b.updatedAt - a.updatedAt);

  if (sheetDirty) {
    const rows = merged.map((n) => [
      n.id,
      n.title,
      n.body,
      (n.tags || []).join(', '),
      !!n.pinned,
      n.updatedAt,
      formatTimestamp(n.updatedAt),
      !!n.deleted,
      n.createdAt,
      formatTimestamp(n.createdAt)
    ]);
    const clearCols = Math.max(HEADERS.length, sheet.getLastColumn());
    if (lastRow > 1) {
      sheet.getRange(2, 1, lastRow - 1, clearCols).clearContent();
    }
    if (rows.length > 0) {
      sheet.getRange(2, 1, rows.length, HEADERS.length).setValues(rows);
    }
  }

  return merged;
}

function normalizeNote(raw, fallbackTime) {
  if (!raw || !raw.id) return null;
  const id = String(raw.id).trim();
  if (!id) return null;
  const updatedAt = Number(raw.updatedAt) || fallbackTime;
  const rawCreated = Number(raw.createdAt);
  const createdAt = rawCreated > 0 ? Math.min(rawCreated, updatedAt) : updatedAt;
  return {
    id: id,
    title: String(raw.title || ''),
    body: String(raw.body || ''),
    tags: parseTags(raw.tags),
    pinned: !!raw.pinned,
    createdAt: createdAt,
    updatedAt: updatedAt,
    deleted: !!raw.deleted
  };
}

function parseTags(val) {
  if (Array.isArray(val)) {
    return val.map((t) => String(t).replace(/^#/, '').trim().toLowerCase()).filter(Boolean);
  }
  return String(val || '')
    .split(',')
    .map((t) => t.replace(/^#/, '').trim().toLowerCase())
    .filter(Boolean);
}

function toBool(val) {
  if (typeof val === 'boolean') return val;
  const s = String(val || '').trim().toLowerCase();
  return s === 'true' || s === '1' || s === 'yes';
}

function formatTimestamp(ms) {
  const tz = Session.getScriptTimeZone() || 'Asia/Bangkok';
  return Utilities.formatDate(new Date(ms), tz, 'yyyy-MM-dd HH:mm:ss');
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
