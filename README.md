# Glass Player — Offline MP3 Player (v2 PWA)

Host on **GitHub Pages** and tap **Add to Home Screen** on your phone—works **100% offline** with your custom icon and Liquid Glass UI.

## Deploy / Update on GitHub Pages
1. Upload all files (`index.html`, `styles.css`, `app.js`, `manifest.json`, `sw.js`, `icon-192.png`, `icon-512.png`, `apple-touch-icon.png`) to your GitHub repo and tap **Commit changes**.
2. Go to **Settings → Pages → Deploy from branch (`main` / root) → Save**.
3. Open your GitHub Pages link and tap **Add to Home Screen**.

## What's New in v2
- **Custom App Icon** generated from your artwork (`icon-192.png`, `icon-512.png`, `apple-touch-icon.png`).
- **Liquid Glass Redesign** inspired by your reference screenshots: crisp specular curved rim highlights, double-framed glass album art, circular glass transport buttons, capsule action pills (`UP NEXT`, `EQ`, `IMPORT`), frosted floating context menu aesthetic, and reactive dark/light ambient glow behind the Now Playing screen.
- **Top-Left Search Button (🔍)** that expands a floating Liquid Glass search bar anywhere in the app.
- **Top-Right 3-Bar Menu (≡)** opening a frosted slide-in drawer with **Profile** and **Settings**.
- **Google Account & Data Backup** inside **both Profile and Settings**:
  - **Local JSON Backup & Restore** works 100% offline immediately (saves playlists, favorites, recently played, theme, color palette, accent color, EQ, speed, crossfade, and profile).
  - **Google Account / Drive Backup:** Because GitHub Pages is static HTML/JS, paste your own free Google OAuth Web Client ID (from Google Cloud Console → Credentials → OAuth 2.0 Client ID with your GitHub Pages URL as an authorized JavaScript origin) to enable direct Sign in with Google and `appDataFolder` Drive backup/restore.

## Note About MP3 Audio Files in Backups
JSON backups stay tiny and instant by backing up your playlists, favorites, history, profile, and settings. Your actual MP3 audio blobs stay safely stored locally inside IndexedDB on your phone.
