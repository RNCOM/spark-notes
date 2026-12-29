# Spark — Quick Idea Notes

A fast, offline-first mobile notes PWA built for both iPhone and Android—with optional **two-way Google Sheets sync**.

**Live App:** https://rncom.github.io/spark-notes/

## Install on Your Phone
- **iPhone (Safari):** Open the link → tap **Share** → **Add to Home Screen**
- **Android (Chrome):** Open the link → tap **Install app** (or **⋮ Menu** → **Add to Home screen**)

## Two-Way Google Sheets Sync
1. Create a new Google Sheet and open **Extensions → Apps Script**.
2. Replace any starter code with [`google-apps-script/Code.gs`](google-apps-script/Code.gs) and change `SECRET_TOKEN` to your own passcode.
3. Click **Deploy → New deployment → Web app**:
   - **Execute as:** Me
   - **Who has access:** Anyone
4. Deploy, authorize permissions, and copy the Web App URL (ends in `/exec`).
5. In Spark, tap **⋯ → Google Sheets Sync** (or the sync icon in the top bar), paste the URL and passcode, and tap **Save & Sync Now**.

Edits, pins, deletions, and new rows sync both ways automatically between your phone(s) and your Google Sheet—even after going offline.

## Features
- Instant quick capture with optional title
- Auto `#hashtag` detection (English & Thai) and quick tag chips
- Two-way Google Sheets sync with passcode protection & offline queue
- Voice-to-text dictation (Web Speech API)
- Pin important notes, live search, tap-to-edit bottom sheet
- Delete undo toast, light/dark mode toggle
- Export as Markdown (`.md`), backup/restore JSON, and offline Service Worker caching
