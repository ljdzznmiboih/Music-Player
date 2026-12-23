/* Glass Player v3 — Offline MP3 Player PWA */
(() => {
  'use strict';

  const DB_NAME = 'glass_mp3_db_v1';
  const DB_STORE = 'tracks';
  const BACKUP_FILE_NAME = 'glass_player_backup.json';

  const KEYS = {
    glass: 'glass_player_liquid_glass',
    themeMode: 'glass_player_theme_mode',
    palette: 'glass_player_palette',
    accent: 'glass_player_accent',
    favorites: 'glass_player_favorites',
    recents: 'glass_player_recents',
    playlists: 'glass_player_playlists',
    crossfade: 'glass_player_crossfade',
    speed: 'glass_player_speed',
    volume: 'glass_player_volume',
    eqPreset: 'glass_player_eq_preset',
    eqGains: 'glass_player_eq_gains',
    profileName: 'glass_player_profile_name',
    googleUser: 'glass_player_google_user',
    googleClientId: 'glass_player_google_client_id',
    lastBackup: 'glass_player_last_backup',
  };

  const PALETTES = [
    { id: 'obsidian', name: 'Obsidian', swatch: 'linear-gradient(135deg,#2d313c,#d9c6a3)' },
    { id: 'midnight', name: 'Midnight', swatch: 'linear-gradient(135deg,#0a84ff,#bf5af2)' },
    { id: 'emerald', name: 'Emerald', swatch: 'linear-gradient(135deg,#30d158,#00c7be)' },
    { id: 'violet', name: 'Violet', swatch: 'linear-gradient(135deg,#bf5af2,#ff375f)' },
    { id: 'rose', name: 'Rose', swatch: 'linear-gradient(135deg,#ff375f,#ff9f0a)' },
    { id: 'amber', name: 'Amber', swatch: 'linear-gradient(135deg,#ff9f0a,#ffd60a)' },
  ];

  const ACCENT_SWATCHES = ['#d9c6a3', '#5ac8fa', '#0a84ff', '#30d158', '#bf5af2', '#ff375f', '#ff9f0a', '#ffd60a'];

  const EQ_FREQS = [60, 230, 910, 3600, 14000];
  const EQ_LABELS = ['60Hz', '230Hz', '910Hz', '3.6kHz', '14kHz'];
  const EQ_PRESETS = {
    Flat: [0, 0, 0, 0, 0],
    'Bass Boost': [6, 4, 0, -1, 0],
    Vocal: [-2, 0, 4, 3, -1],
    Electronic: [5, 2, -1, 3, 5],
    Acoustic: [3, 2, 1, 2, 3],
    'Late Night': [-3, -1, 2, 1, -2],
  };

  const state = {
    tracks: [],
    favorites: new Set(readJSON(KEYS.favorites, [])),
    recents: readJSON(KEYS.recents, []),
    playlists: readJSON(KEYS.playlists, []),
    queue: [],
    currentIndex: -1,
    filter: 'all',
    search: '',
    shuffle: false,
    repeat: 'off',
    activePlaylistId: null,
    pickerTrackId: null,
    currentObjectUrl: null,
    volume: parseFloat(localStorage.getItem(KEYS.volume) ?? '1'),
    preMuteVolume: 1,
    speed: parseFloat(localStorage.getItem(KEYS.speed) ?? '1'),
    crossfade: parseFloat(localStorage.getItem(KEYS.crossfade) ?? '0'),
    eqPreset: localStorage.getItem(KEYS.eqPreset) || 'Flat',
    eqGains: readJSON(KEYS.eqGains, [0, 0, 0, 0, 0]),
    liquidGlass: localStorage.getItem(KEYS.glass) !== 'false',
    themeMode: localStorage.getItem(KEYS.themeMode) || 'dark',
    palette: localStorage.getItem(KEYS.palette) || 'obsidian',
    accent: localStorage.getItem(KEYS.accent) || '#d9c6a3',
    profileName: localStorage.getItem(KEYS.profileName) || 'Local Listener',
    googleUser: readJSON(KEYS.googleUser, null),
    googleClientId: localStorage.getItem(KEYS.googleClientId) || '',
    googleAccessToken: null,
    lastBackup: localStorage.getItem(KEYS.lastBackup) || '',
    activeSinkId: 'default',
    outputDevices: [],
  };

  // ---- Audio Engine ----
  const audio = new Audio();
  audio.preload = 'auto';
  let audioCtx = null;
  let sourceNode = null;
  let eqNodes = [];
  let gainNode = null;
  let fadingOutForNext = false;

  function ensureAudioGraph() {
    if (audioCtx) {
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    audioCtx = new AC();
    sourceNode = audioCtx.createMediaElementSource(audio);
    eqNodes = EQ_FREQS.map((freq, idx) => {
      const f = audioCtx.createBiquadFilter();
      f.type = idx === 0 ? 'lowshelf' : idx === EQ_FREQS.length - 1 ? 'highshelf' : 'peaking';
      f.frequency.value = freq;
      f.Q.value = 1.1;
      f.gain.value = state.eqGains[idx] || 0;
      return f;
    });
    gainNode = audioCtx.createGain();
    gainNode.gain.value = state.volume;
    let prev = sourceNode;
    for (const node of eqNodes) {
      prev.connect(node);
      prev = node;
    }
    prev.connect(gainNode);
    gainNode.connect(audioCtx.destination);
  }

  // ---- Audio Output Devices (Speaker / Headphones switching) ----
  async function refreshAudioOutputs() {
    const listEl = $('outputDeviceList');
    const hintEl = $('outputHint');
    listEl.innerHTML = '';

    let devices = [];
    if (navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) {
      try {
        const all = await navigator.mediaDevices.enumerateDevices();
        devices = all.filter((d) => d.kind === 'audiooutput');
      } catch {
        devices = [];
      }
    }

    if (!devices.length) {
      devices = [{ deviceId: 'default', label: 'Device Speaker' }];
    }

    state.outputDevices = devices;
    const canRoute = typeof audio.setSinkId === 'function' || (audioCtx && typeof audioCtx.setSinkId === 'function');

    devices.forEach((dev, idx) => {
      const id = dev.deviceId || 'default';
      const label = dev.label && dev.label.trim()
        ? dev.label.trim()
        : (idx === 0 ? 'Device Speaker' : `Audio Output ${idx + 1}`);
      const isActive = id === state.activeSinkId || (state.activeSinkId === 'default' && idx === 0);
      if (isActive) $('activeDeviceLabel').textContent = label;

      const btn = document.createElement('button');
      btn.className = `device-item${isActive ? ' active' : ''}`;
      btn.innerHTML = `<span>${escapeHtml(label)}</span><span>${isActive ? '●' : ''}</span>`;
      btn.onclick = async () => {
        try {
          if (typeof audio.setSinkId === 'function') await audio.setSinkId(id);
          if (audioCtx && typeof audioCtx.setSinkId === 'function') await audioCtx.setSinkId(id);
          state.activeSinkId = id;
          $('activeDeviceLabel').textContent = label;
          refreshAudioOutputs();
          showToast(`Output: ${label}`);
        } catch {
          showToast('Your browser manages output switching in system controls');
        }
      };
      listEl.appendChild(btn);
    });

    if (!canRoute) {
      hintEl.textContent = 'Tip: This browser routes Bluetooth/headphone switching through your phone’s quick settings.';
    } else if (devices.every((d) => !d.label)) {
      hintEl.textContent = 'Connect headphones or Bluetooth audio to see its device name here.';
    } else {
      hintEl.textContent = '';
    }
  }

  // ---- Utilities ----
  function $(id) { return document.getElementById(id); }
  function readJSON(k, fb) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fb; } catch { return fb; } }
  function saveJSON(k, v) { localStorage.setItem(k, JSON.stringify(v)); }
  function fmtTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '0:00';
    const s = Math.floor(sec);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }
  function hexToRgb(hex) {
    const c = hex.replace('#', '');
    if (c.length !== 6) return '217, 198, 163';
    return `${parseInt(c.slice(0,2),16)}, ${parseInt(c.slice(2,4),16)}, ${parseInt(c.slice(4,6),16)}`;
  }
  function escapeHtml(str) {
    return String(str || '').replace(/[&<>"']/g, (c) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
  }
  let toastTimer = null;
  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
  }

  // ---- IndexedDB ----
  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(DB_STORE)) {
          req.result.createObjectStore(DB_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function dbPutTrack(record) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, 'readwrite');
      tx.objectStore(DB_STORE).put(record);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  }
  async function dbDeleteTrack(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, 'readwrite');
      tx.objectStore(DB_STORE).delete(id);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  }
  async function dbLoadAllMeta() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const list = [];
      const tx = db.transaction(DB_STORE, 'readonly');
      const req = tx.objectStore(DB_STORE).openCursor();
      req.onsuccess = () => {
        const cur = req.result;
        if (cur) {
          const { id, title, artist, album, duration, artworkDataUrl, addedAt } = cur.value;
          list.push({ id, title, artist, album, duration, artworkDataUrl, addedAt });
          cur.continue();
        } else {
          list.sort((a, b) => (a.title || '').localeCompare(b.title || ''));
          resolve(list);
        }
      };
      req.onerror = () => reject(req.error);
    });
  }
  async function dbGetBlob(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, 'readonly');
      const req = tx.objectStore(DB_STORE).get(id);
      req.onsuccess = () => resolve(req.result ? req.result.blob : null);
      req.onerror = () => reject(req.error);
    });
  }

  // ---- Pure-JS ID3v2 Parser ----
  function decodeTextFrame(bytes) {
    if (!bytes.length) return '';
    const enc = bytes[0];
    const data = bytes.subarray(1);
    try {
      if (enc === 1 || enc === 2) return new TextDecoder('utf-16').decode(data).replace(/\0/g, '').trim();
      if (enc === 3) return new TextDecoder('utf-8').decode(data).replace(/\0/g, '').trim();
      return new TextDecoder('iso-8859-1').decode(data).replace(/\0/g, '').trim();
    } catch { return ''; }
  }
  function parseApicFrame(bytes) {
    if (bytes.length < 10) return null;
    let i = 1;
    let mime = '';
    while (i < bytes.length && bytes[i] !== 0) mime += String.fromCharCode(bytes[i++]);
    i += 2;
    const enc = bytes[0];
    if (enc === 1 || enc === 2) {
      while (i + 1 < bytes.length && !(bytes[i] === 0 && bytes[i + 1] === 0)) i += 2;
      i += 2;
    } else {
      while (i < bytes.length && bytes[i] !== 0) i++;
      i++;
    }
    const imgBytes = bytes.subarray(i);
    if (!imgBytes.length) return null;
    const blob = new Blob([imgBytes], { type: mime || 'image/jpeg' });
    return new Promise((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => resolve(null);
      r.readAsDataURL(blob);
    });
  }
  async function parseID3(file) {
    const meta = { title: file.name.replace(/\.[^.]+$/, ''), artist: 'Unknown Artist', album: 'Local Files', artworkDataUrl: null };
    try {
      const buf = await file.slice(0, 512 * 1024).arrayBuffer();
      const view = new DataView(buf);
      if (view.byteLength < 10) return meta;
      if (String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2)) !== 'ID3') return meta;
      const major = view.getUint8(3);
      const tagSize = ((view.getUint8(6) & 0x7f) << 21) | ((view.getUint8(7) & 0x7f) << 14) |
                      ((view.getUint8(8) & 0x7f) << 7) | (view.getUint8(9) & 0x7f);
      let off = 10;
      const limit = Math.min(tagSize + 10, view.byteLength);
      while (off + 10 <= limit) {
        const id = String.fromCharCode(view.getUint8(off), view.getUint8(off+1), view.getUint8(off+2), view.getUint8(off+3));
        if (!/^[A-Z0-9]{4}$/.test(id)) break;
        const size = major === 4
          ? ((view.getUint8(off+4) & 0x7f) << 21) | ((view.getUint8(off+5) & 0x7f) << 14) |
            ((view.getUint8(off+6) & 0x7f) << 7) | (view.getUint8(off+7) & 0x7f)
          : view.getUint32(off+4);
        off += 10;
        if (size <= 0 || off + size > limit) break;
        const bytes = new Uint8Array(buf, off, size);
        if (id === 'TIT2') meta.title = decodeTextFrame(bytes) || meta.title;
        else if (id === 'TPE1') meta.artist = decodeTextFrame(bytes) || meta.artist;
        else if (id === 'TALB') meta.album = decodeTextFrame(bytes) || meta.album;
        else if (id === 'APIC' && !meta.artworkDataUrl) meta.artworkDataUrl = await parseApicFrame(bytes);
        off += size;
      }
    } catch { /* ignore */ }
    return meta;
  }
  function probeDuration(file) {
    return new Promise((resolve) => {
      const tmp = new Audio();
      const url = URL.createObjectURL(file);
      tmp.src = url;
      const done = (d) => { URL.revokeObjectURL(url); resolve(Number.isFinite(d) ? d : 0); };
      tmp.onloadedmetadata = () => done(tmp.duration);
      tmp.onerror = () => done(0);
    });
  }

  async function handleImportFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    showToast(`Importing ${files.length} file(s)...`);
    let added = 0;
    for (const file of files) {
      const id = `trk_${file.name}_${file.size}`;
      if (state.tracks.some((t) => t.id === id)) continue;
      const [meta, duration] = await Promise.all([parseID3(file), probeDuration(file)]);
      const rec = { id, title: meta.title, artist: meta.artist, album: meta.album, duration, artworkDataUrl: meta.artworkDataUrl, blob: file, addedAt: Date.now() };
      await dbPutTrack(rec);
      state.tracks.push({ id, title: meta.title, artist: meta.artist, album: meta.album, duration, artworkDataUrl: meta.artworkDataUrl, addedAt: rec.addedAt });
      added++;
    }
    state.tracks.sort((a, b) => a.title.localeCompare(b.title));
    renderAll();
    showToast(added ? `Imported ${added} song(s) offline` : 'Songs already in library');
  }

  // ---- Appearance ----
  function applyAppearance() {
    const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    const isLight = state.themeMode === 'light' || (state.themeMode === 'system' && !prefersDark);
    document.body.classList.toggle('theme-light', isLight);
    document.body.classList.toggle('theme-dark', !isLight);
    document.body.classList.toggle('glass-on', state.liquidGlass);
    document.body.setAttribute('data-palette', state.palette);
    document.documentElement.style.setProperty('--accent', state.accent);
    document.documentElement.style.setProperty('--accent-rgb', hexToRgb(state.accent));
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', isLight ? '#ffffff' : '#000000');

    $('toggleGlass').checked = state.liquidGlass;
    $('customAccentInput').value = state.accent;
    document.querySelectorAll('#themeModeGroup button').forEach((b) => b.classList.toggle('active', b.dataset.mode === state.themeMode));
    document.querySelectorAll('.palette-btn').forEach((b) => b.classList.toggle('active', b.dataset.palette === state.palette));
    document.querySelectorAll('.swatch').forEach((b) => b.classList.toggle('active', b.dataset.color.toLowerCase() === state.accent.toLowerCase()));
  }

  // ---- Navigation ----
  const TITLES = { library: 'Library', playlists: 'Playlists', profile: 'Profile', settings: 'Settings' };
  function switchView(viewName) {
    document.querySelectorAll('.view').forEach((s) => s.classList.remove('active'));
    const el = $(`view${viewName[0].toUpperCase()}${viewName.slice(1)}`);
    if (el) el.classList.add('active');
    $('pageTitle').textContent = TITLES[viewName] || 'Library';
    document.querySelectorAll('.nav-item[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === viewName));
    $('menuOverlay').classList.add('hidden');
  }

  // ---- Profile, Google Account & Backup ----
  function buildBackupObject() {
    return {
      app: 'Glass Player',
      version: 3,
      exportedAt: new Date().toISOString(),
      favorites: Array.from(state.favorites),
      recents: state.recents,
      playlists: state.playlists,
      settings: {
        liquidGlass: state.liquidGlass,
        themeMode: state.themeMode,
        palette: state.palette,
        accent: state.accent,
        speed: state.speed,
        crossfade: state.crossfade,
        volume: state.volume,
        eqPreset: state.eqPreset,
        eqGains: state.eqGains,
        profileName: state.profileName,
      },
    };
  }

  function applyBackupObject(data) {
    if (!data || typeof data !== 'object') throw new Error('Invalid backup file');
    if (Array.isArray(data.favorites)) { state.favorites = new Set(data.favorites); saveJSON(KEYS.favorites, data.favorites); }
    if (Array.isArray(data.recents)) { state.recents = data.recents; saveJSON(KEYS.recents, data.recents); }
    if (Array.isArray(data.playlists)) { state.playlists = data.playlists; saveJSON(KEYS.playlists, data.playlists); }
    if (data.settings) {
      const s = data.settings;
      if (typeof s.liquidGlass === 'boolean') { state.liquidGlass = s.liquidGlass; localStorage.setItem(KEYS.glass, String(s.liquidGlass)); }
      if (s.themeMode) { state.themeMode = s.themeMode; localStorage.setItem(KEYS.themeMode, s.themeMode); }
      if (s.palette) { state.palette = s.palette; localStorage.setItem(KEYS.palette, s.palette); }
      if (s.accent) { state.accent = s.accent; localStorage.setItem(KEYS.accent, s.accent); }
      if (typeof s.speed === 'number') { state.speed = s.speed; localStorage.setItem(KEYS.speed, String(s.speed)); }
      if (typeof s.crossfade === 'number') { state.crossfade = s.crossfade; localStorage.setItem(KEYS.crossfade, String(s.crossfade)); }
      if (typeof s.volume === 'number') { state.volume = s.volume; localStorage.setItem(KEYS.volume, String(s.volume)); }
      if (s.eqPreset) { state.eqPreset = s.eqPreset; localStorage.setItem(KEYS.eqPreset, s.eqPreset); }
      if (Array.isArray(s.eqGains)) { state.eqGains = s.eqGains; saveJSON(KEYS.eqGains, s.eqGains); }
      if (s.profileName) { state.profileName = s.profileName; localStorage.setItem(KEYS.profileName, s.profileName); }
    }
    applyAppearance();
    renderAll();
    renderAccountAndBackup();
  }

  function exportJsonBackup() {
    const json = JSON.stringify(buildBackupObject(), null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = BACKUP_FILE_NAME;
    a.click();
    URL.revokeObjectURL(url);
    state.lastBackup = `Last export: ${new Date().toLocaleString()}`;
    localStorage.setItem(KEYS.lastBackup, state.lastBackup);
    renderAccountAndBackup();
    showToast('Backup exported');
  }

  async function importJsonBackup(file) {
    if (!file) return;
    try {
      const text = await file.text();
      applyBackupObject(JSON.parse(text));
      showToast('Backup restored');
    } catch {
      showToast('Could not read backup file');
    }
  }

  async function smartRestore() {
    if (state.googleAccessToken) {
      const fromDrive = confirm('Restore from Google Drive? (Cancel to pick a local JSON file)');
      if (fromDrive) {
        await restoreFromGoogleDrive();
        return;
      }
    }
    $('restoreFileInput').click();
  }

  function loadGsiScript() {
    return new Promise((resolve, reject) => {
      if (window.google && window.google.accounts && window.google.accounts.oauth2) return resolve();
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error('Google script failed (check internet)'));
      document.head.appendChild(s);
    });
  }

  async function connectGoogleAccount() {
    if (!state.googleClientId) {
      showToast('Add your Google OAuth Client ID below first');
      document.querySelectorAll('.oauth-details').forEach((d) => { d.open = true; });
      return;
    }
    try {
      await loadGsiScript();
      const client = window.google.accounts.oauth2.initTokenClient({
        client_id: state.googleClientId,
        scope: 'openid email profile https://www.googleapis.com/auth/drive.appdata',
        callback: async (resp) => {
          if (resp.error) { showToast(`Google sign-in failed: ${resp.error}`); return; }
          state.googleAccessToken = resp.access_token;
          try {
            const uRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
              headers: { Authorization: `Bearer ${resp.access_token}` },
            });
            const profile = await uRes.json();
            state.googleUser = { name: profile.name || 'Google User', email: profile.email || '', picture: profile.picture || '' };
            if (profile.name) { state.profileName = profile.name; localStorage.setItem(KEYS.profileName, profile.name); }
            saveJSON(KEYS.googleUser, state.googleUser);
            renderAccountAndBackup();
            showToast(`Connected as ${state.googleUser.email}`);
          } catch { showToast('Connected to Google'); }
        },
      });
      client.requestAccessToken();
    } catch (err) {
      showToast(err.message || 'Need internet to connect Google');
    }
  }

  function disconnectGoogleAccount() {
    state.googleUser = null;
    state.googleAccessToken = null;
    localStorage.removeItem(KEYS.googleUser);
    renderAccountAndBackup();
    showToast('Google account disconnected');
  }

  async function findDriveBackupFileId() {
    const q = encodeURIComponent(`name='${BACKUP_FILE_NAME}' and trashed=false`);
    const res = await fetch(`https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=${q}&fields=files(id,name,modifiedTime)`, {
      headers: { Authorization: `Bearer ${state.googleAccessToken}` },
    });
    const data = await res.json();
    return data.files && data.files.length ? data.files[0].id : null;
  }

  async function backupToGoogleDrive() {
    if (!state.googleAccessToken) {
      showToast('Connect Google Account first to back up to Drive');
      return;
    }
    try {
      const existingId = await findDriveBackupFileId();
      const content = JSON.stringify(buildBackupObject());
      const metadata = existingId ? { name: BACKUP_FILE_NAME } : { name: BACKUP_FILE_NAME, parents: ['appDataFolder'] };
      const form = new FormData();
      form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
      form.append('file', new Blob([content], { type: 'application/json' }));
      const url = existingId
        ? `https://www.googleapis.com/upload/drive/v3/files/${existingId}?uploadType=multipart`
        : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart';
      const res = await fetch(url, {
        method: existingId ? 'PATCH' : 'POST',
        headers: { Authorization: `Bearer ${state.googleAccessToken}` },
        body: form,
      });
      if (!res.ok) throw new Error('Drive upload failed');
      state.lastBackup = `Last Drive backup: ${new Date().toLocaleString()}`;
      localStorage.setItem(KEYS.lastBackup, state.lastBackup);
      renderAccountAndBackup();
      showToast('Backed up to Google Drive');
    } catch (e) {
      showToast(e.message || 'Drive backup failed');
    }
  }

  async function restoreFromGoogleDrive() {
    if (!state.googleAccessToken) { showToast('Connect Google Account first'); return; }
    try {
      const fileId = await findDriveBackupFileId();
      if (!fileId) { showToast('No Drive backup found yet'); return; }
      const res = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
        headers: { Authorization: `Bearer ${state.googleAccessToken}` },
      });
      applyBackupObject(await res.json());
      showToast('Restored from Google Drive');
    } catch { showToast('Drive restore failed'); }
  }

  function renderAccountAndBackup() {
    const name = (state.googleUser && state.googleUser.name) || state.profileName || 'Local Listener';
    const initials = name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase() || 'GP';
    $('profileDisplayName').textContent = name;
    $('drawerUserSub').textContent = state.googleUser ? state.googleUser.email : name;
    $('profileEmail').textContent = state.googleUser
      ? `${state.googleUser.email} • Connected`
      : 'Offline profile • Not connected to Google';
    const avatar = $('profileAvatar');
    if (state.googleUser && state.googleUser.picture) avatar.innerHTML = `<img src="${state.googleUser.picture}" alt="" />`;
    else avatar.textContent = initials;

    $('statTracks').textContent = String(state.tracks.length);
    $('statPlaylists').textContent = String(state.playlists.length);
    $('statFavorites').textContent = String(state.tracks.filter((t) => state.favorites.has(t.id)).length);

    document.querySelectorAll('.google-status-text').forEach((el) => {
      el.textContent = state.googleUser
        ? `Connected as ${state.googleUser.email}${state.googleAccessToken ? ' (Drive ready)' : ' (tap Connect to refresh)'}`
        : 'Not connected yet. Connect to enable Drive backup.';
    });
    document.querySelectorAll('.js-google-disconnect').forEach((el) => el.classList.toggle('hidden', !state.googleUser));
    document.querySelectorAll('.js-client-id').forEach((el) => { if (document.activeElement !== el) el.value = state.googleClientId; });
    document.querySelectorAll('.js-last-backup').forEach((el) => {
      el.textContent = state.lastBackup || 'Backs up playlists, favorites, history, profile & theme settings.';
    });
  }

  // ---- Playback ----
  function currentTrack() {
    if (state.currentIndex < 0 || state.currentIndex >= state.queue.length) return null;
    return state.tracks.find((t) => t.id === state.queue[state.currentIndex]) || null;
  }

  async function playFromList(list, idx) {
    if (!list.length) return;
    state.queue = list.map((t) => t.id);
    if (state.shuffle && state.queue.length > 1) {
      const picked = state.queue[idx];
      const rest = state.queue.filter((_, i) => i !== idx);
      for (let i = rest.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [rest[i], rest[j]] = [rest[j], rest[i]];
      }
      state.queue = [picked, ...rest];
      state.currentIndex = 0;
    } else {
      state.currentIndex = idx;
    }
    await loadAndPlayCurrent();
  }

  async function loadAndPlayCurrent() {
    const track = currentTrack();
    if (!track) return;
    ensureAudioGraph();
    const blob = await dbGetBlob(track.id);
    if (!blob) { showToast('Audio file missing'); return; }
    if (state.currentObjectUrl) URL.revokeObjectURL(state.currentObjectUrl);
    state.currentObjectUrl = URL.createObjectURL(blob);
    audio.src = state.currentObjectUrl;
    audio.playbackRate = state.speed;
    fadingOutForNext = false;
    if (gainNode) gainNode.gain.value = state.crossfade > 0 ? 0.05 : state.volume;
    audio.volume = state.volume;
    try { await audio.play(); } catch { showToast('Tap Play to start audio'); }
    state.recents = [track.id, ...state.recents.filter((id) => id !== track.id)].slice(0, 50);
    saveJSON(KEYS.recents, state.recents);
    updateMediaSession(track);
    renderPlaybackUI();
    renderTrackList();
  }

  function updateMediaSession(track) {
    if (!('mediaSession' in navigator) || !track) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist,
        album: track.album,
        artwork: track.artworkDataUrl ? [{ src: track.artworkDataUrl, sizes: '512x512' }] : [],
      });
      navigator.mediaSession.setActionHandler('play', togglePlayPause);
      navigator.mediaSession.setActionHandler('pause', togglePlayPause);
      navigator.mediaSession.setActionHandler('previoustrack', skipPrev);
      navigator.mediaSession.setActionHandler('nexttrack', skipNext);
      navigator.mediaSession.setActionHandler('seekto', (d) => { if (d.seekTime != null) audio.currentTime = d.seekTime; });
    } catch { /* ignore */ }
  }

  async function togglePlayPause() {
    if (!currentTrack()) { if (state.tracks.length) await playFromList(getFilteredTracks(), 0); return; }
    ensureAudioGraph();
    if (audio.paused) await audio.play().catch(() => {});
    else audio.pause();
    renderPlaybackUI();
  }
  async function skipNext() {
    if (!state.queue.length) return;
    if (state.currentIndex + 1 < state.queue.length) { state.currentIndex++; await loadAndPlayCurrent(); }
    else if (state.repeat === 'all') { state.currentIndex = 0; await loadAndPlayCurrent(); }
    else { audio.pause(); renderPlaybackUI(); }
  }
  async function skipPrev() {
    if (!state.queue.length) return;
    if (audio.currentTime > 3) { audio.currentTime = 0; return; }
    if (state.currentIndex > 0) { state.currentIndex--; await loadAndPlayCurrent(); }
    else audio.currentTime = 0;
  }
  function seekRelative(sec) {
    if (!Number.isFinite(audio.duration)) return;
    audio.currentTime = Math.max(0, Math.min(audio.duration, audio.currentTime + sec));
  }
  function toggleShuffle() { state.shuffle = !state.shuffle; renderPlaybackUI(); showToast(state.shuffle ? 'Shuffle On' : 'Shuffle Off'); }
  function cycleRepeat() {
    state.repeat = state.repeat === 'off' ? 'all' : state.repeat === 'all' ? 'one' : 'off';
    renderPlaybackUI();
    showToast(`Repeat: ${state.repeat === 'off' ? 'Off' : state.repeat === 'all' ? 'All' : 'One'}`);
  }
  function setVolume(val) {
    state.volume = Math.max(0, Math.min(1, val));
    audio.volume = state.volume;
    if (gainNode) gainNode.gain.value = state.volume;
    localStorage.setItem(KEYS.volume, String(state.volume));
    $('npVolumeSlider').value = String(state.volume);
    $('drawerVolumeSlider').value = String(state.volume);
    $('drawerVolumeVal').textContent = `${Math.round(state.volume * 100)}%`;
  }
  function toggleMute() {
    if (state.volume > 0) { state.preMuteVolume = state.volume; setVolume(0); }
    else setVolume(state.preMuteVolume > 0 ? state.preMuteVolume : 1);
  }
  function setEqGain(i, v) {
    state.eqGains[i] = v;
    state.eqPreset = 'Custom';
    if (eqNodes[i]) eqNodes[i].gain.value = v;
    localStorage.setItem(KEYS.eqPreset, 'Custom');
    saveJSON(KEYS.eqGains, state.eqGains);
    renderEq();
  }
  function selectEqPreset(name) {
    const gains = EQ_PRESETS[name];
    if (!gains) return;
    state.eqPreset = name;
    state.eqGains = [...gains];
    eqNodes.forEach((n, i) => { n.gain.value = gains[i]; });
    localStorage.setItem(KEYS.eqPreset, name);
    saveJSON(KEYS.eqGains, state.eqGains);
    renderEq();
  }

  audio.addEventListener('timeupdate', () => {
    const dur = audio.duration || 0;
    const pos = audio.currentTime || 0;
    $('miniProgressFill').style.width = `${dur > 0 ? (pos / dur) * 100 : 0}%`;
    if (document.activeElement !== $('npSeek')) {
      $('npSeek').value = dur > 0 ? String(Math.round((pos / dur) * 1000)) : '0';
    }
    $('npCurrentTime').textContent = fmtTime(pos);
    $('npDuration').textContent = fmtTime(dur);

    if (state.crossfade > 0 && gainNode && dur > 5 && !audio.paused) {
      const rem = dur - pos;
      if (rem <= state.crossfade && rem > 0) {
        gainNode.gain.value = state.volume * Math.max(0.02, rem / state.crossfade);
        if (rem < 0.25 && !fadingOutForNext && state.repeat !== 'one') {
          fadingOutForNext = true;
          skipNext();
        }
      } else if (pos < state.crossfade) {
        gainNode.gain.value = state.volume * Math.max(0.05, pos / state.crossfade);
      } else {
        gainNode.gain.value = state.volume;
      }
    }
  });
  audio.addEventListener('ended', () => {
    if (state.repeat === 'one') { audio.currentTime = 0; audio.play().catch(() => {}); }
    else skipNext();
  });
  audio.addEventListener('play', renderPlaybackUI);
  audio.addEventListener('pause', renderPlaybackUI);

  // ---- Library & Playlists ----
  function getFilteredTracks() {
    let list = state.tracks;
    if (state.filter === 'favorites') list = list.filter((t) => state.favorites.has(t.id));
    else if (state.filter === 'recent') {
      const map = new Map(state.tracks.map((t) => [t.id, t]));
      list = state.recents.map((id) => map.get(id)).filter(Boolean);
    }
    const q = state.search.trim().toLowerCase();
    if (q) list = list.filter((t) => t.title.toLowerCase().includes(q) || t.artist.toLowerCase().includes(q) || t.album.toLowerCase().includes(q));
    return list;
  }
  function toggleFavorite(id) {
    if (state.favorites.has(id)) state.favorites.delete(id);
    else state.favorites.add(id);
    saveJSON(KEYS.favorites, Array.from(state.favorites));
    renderTrackList();
    renderPlaybackUI();
    renderAccountAndBackup();
  }
  async function deleteTrack(id) {
    await dbDeleteTrack(id);
    state.tracks = state.tracks.filter((t) => t.id !== id);
    state.favorites.delete(id);
    state.recents = state.recents.filter((r) => r !== id);
    state.playlists.forEach((p) => { p.trackIds = p.trackIds.filter((tid) => tid !== id); });
    saveJSON(KEYS.favorites, Array.from(state.favorites));
    saveJSON(KEYS.recents, state.recents);
    saveJSON(KEYS.playlists, state.playlists);
    renderAll();
    renderAccountAndBackup();
    showToast('Removed track');
  }
  function createPlaylist(name) {
    const trimmed = (name || '').trim();
    if (!trimmed) return null;
    const pl = { id: `pl_${Date.now()}`, name: trimmed, trackIds: [] };
    state.playlists.unshift(pl);
    saveJSON(KEYS.playlists, state.playlists);
    renderPlaylists();
    renderAccountAndBackup();
    return pl;
  }

  // ---- Rendering ----
  function renderArt(el, track) {
    if (track && track.artworkDataUrl) el.innerHTML = `<img src="${track.artworkDataUrl}" alt="" />`;
    else el.textContent = '♪';
  }
  function buildTrackElement(track, list, i, opts = {}) {
    const cur = currentTrack();
    const isPlaying = cur && cur.id === track.id;
    const isFav = state.favorites.has(track.id);
    const div = document.createElement('div');
    div.className = `track-item glass-card${isPlaying ? ' playing' : ''}`;
    div.innerHTML = `
      <div class="track-art">${track.artworkDataUrl ? `<img src="${track.artworkDataUrl}" alt="" />` : '♪'}</div>
      <div class="track-info">
        <div class="track-title">${escapeHtml(track.title)}</div>
        <div class="track-sub">${escapeHtml(track.artist)} • ${fmtTime(track.duration)}</div>
      </div>
      <div class="track-actions">
        <button class="icon-plain fav-btn ${isFav ? 'fav-active' : ''}" title="Favorite">
          <svg viewBox="0 0 24 24" fill="${isFav ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
        </button>
        <button class="icon-plain add-pl-btn" title="Add to playlist">+</button>
        <button class="icon-plain del-btn" title="${opts.removeFromPlaylist ? 'Remove' : 'Delete'}">×</button>
      </div>
    `;
    div.addEventListener('click', (e) => { if (!e.target.closest('.track-actions')) playFromList(list, i); });
    div.querySelector('.fav-btn').addEventListener('click', () => toggleFavorite(track.id));
    div.querySelector('.add-pl-btn').addEventListener('click', () => openPlaylistPicker(track.id));
    div.querySelector('.del-btn').addEventListener('click', () => opts.removeFromPlaylist ? opts.removeFromPlaylist() : deleteTrack(track.id));
    return div;
  }

  function renderTrackList() {
    const list = getFilteredTracks();
    const wrap = $('trackList');
    wrap.innerHTML = '';
    $('countAll').textContent = String(state.tracks.length);
    $('countFav').textContent = String(state.tracks.filter((t) => state.favorites.has(t.id)).length);
    $('storageSummary').textContent = `${state.tracks.length} track(s) saved offline`;
    $('emptyLibrary').classList.toggle('hidden', state.tracks.length > 0);
    list.forEach((t, i) => wrap.appendChild(buildTrackElement(t, list, i)));
  }

  function renderPlaylists() {
    const grid = $('playlistGrid');
    const head = $('playlistDetailHeader');
    const tracksWrap = $('playlistTracks');
    if (state.activePlaylistId) {
      const pl = state.playlists.find((p) => p.id === state.activePlaylistId);
      if (!pl) { state.activePlaylistId = null; return renderPlaylists(); }
      grid.classList.add('hidden');
      head.classList.remove('hidden');
      tracksWrap.classList.remove('hidden');
      const map = new Map(state.tracks.map((t) => [t.id, t]));
      const tracks = pl.trackIds.map((id) => map.get(id)).filter(Boolean);
      $('plDetailName').textContent = pl.name;
      $('plDetailCount').textContent = `${tracks.length} track(s)`;
      tracksWrap.innerHTML = '';
      tracks.forEach((t, i) => tracksWrap.appendChild(buildTrackElement(t, tracks, i, {
        removeFromPlaylist: () => {
          pl.trackIds = pl.trackIds.filter((id) => id !== t.id);
          saveJSON(KEYS.playlists, state.playlists);
          renderPlaylists();
        },
      })));
      $('btnPlayPlaylist').onclick = () => playFromList(tracks, 0);
      return;
    }
    grid.classList.remove('hidden');
    head.classList.add('hidden');
    tracksWrap.classList.add('hidden');
    grid.innerHTML = '';
    if (!state.playlists.length) {
      grid.innerHTML = '<div class="glass-card empty-state" style="grid-column:1/-1"><p>No playlists yet. Tap <strong>+ New Playlist</strong> to create one.</p></div>';
      return;
    }
    state.playlists.forEach((pl) => {
      const count = pl.trackIds.filter((id) => state.tracks.some((t) => t.id === id)).length;
      const card = document.createElement('div');
      card.className = 'glass-card pl-card';
      card.innerHTML = `<div class="pl-card-top"><span class="pl-icon">♫</span><button class="icon-plain pl-del">×</button></div><h3>${escapeHtml(pl.name)}</h3><span class="muted small">${count} track(s)</span>`;
      card.addEventListener('click', (e) => { if (!e.target.closest('.pl-del')) { state.activePlaylistId = pl.id; renderPlaylists(); } });
      card.querySelector('.pl-del').addEventListener('click', () => {
        state.playlists = state.playlists.filter((p) => p.id !== pl.id);
        saveJSON(KEYS.playlists, state.playlists);
        renderPlaylists();
        renderAccountAndBackup();
      });
      grid.appendChild(card);
    });
  }

  function renderPlaybackUI() {
    const track = currentTrack();
    $('miniPlayer').classList.toggle('hidden', !track);
    if (!track) return;
    $('miniTitle').textContent = track.title;
    $('miniArtist').textContent = track.artist;
    renderArt($('miniArt'), track);
    $('npTitle').textContent = track.title;
    $('npArtist').textContent = `${track.artist} • ${track.album}`;
    renderArt($('npArt'), track);
    $('npBackdropArt').style.backgroundImage = track.artworkDataUrl ? `url("${track.artworkDataUrl}")` : 'none';

    const playSvg = !audio.paused
      ? '<path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/>'
      : '<path d="M8 5v14l11-7z"/>';
    $('miniPlayIcon').innerHTML = playSvg;
    $('npPlayIcon').innerHTML = playSvg;

    const fav = state.favorites.has(track.id);
    $('npFavBtn').classList.toggle('fav-active', fav);
    $('npFavBtn').querySelector('svg').setAttribute('fill', fav ? 'currentColor' : 'none');
    $('ctxFavLabel').textContent = fav ? 'Undo Favourite' : 'Favourite';
    $('ctxFavBtn').querySelector('svg').setAttribute('fill', fav ? 'currentColor' : 'none');
    $('ctxFavBtn').classList.toggle('fav-active', fav);

    $('npShuffle').classList.toggle('active', state.shuffle);
    $('npRepeat').classList.toggle('active', state.repeat !== 'off');
  }

  function renderEq() {
    const pw = $('eqPresets');
    pw.innerHTML = '';
    Object.keys(EQ_PRESETS).forEach((name) => {
      const btn = document.createElement('button');
      btn.className = `chip${state.eqPreset === name ? ' active' : ''}`;
      btn.textContent = name;
      btn.onclick = () => selectEqPreset(name);
      pw.appendChild(btn);
    });
    const sw = $('eqSliders');
    sw.innerHTML = '';
    EQ_LABELS.forEach((label, i) => {
      const v = state.eqGains[i] || 0;
      const col = document.createElement('div');
      col.className = 'eq-band';
      col.innerHTML = `<span class="small muted">${v > 0 ? '+' : ''}${Math.round(v)}</span><input type="range" min="-12" max="12" step="1" value="${v}" aria-label="${label}" /><span class="small muted">${label}</span>`;
      col.querySelector('input').addEventListener('input', (e) => setEqGain(i, parseFloat(e.target.value)));
      sw.appendChild(col);
    });
    $('speedSlider').value = String(state.speed);
    $('speedVal').textContent = `${state.speed.toFixed(2)}×`;
    $('settingsCrossfadeSlider').value = String(state.crossfade);
    $('settingsCrossfadeVal').textContent = state.crossfade === 0 ? 'Off' : `${state.crossfade}s`;
    $('npVolumeSlider').value = String(state.volume);
    $('drawerVolumeSlider').value = String(state.volume);
    $('drawerVolumeVal').textContent = `${Math.round(state.volume * 100)}%`;
  }

  function renderThemePickers() {
    const pg = $('paletteGrid');
    pg.innerHTML = '';
    PALETTES.forEach((p) => {
      const btn = document.createElement('button');
      btn.className = 'palette-btn';
      btn.dataset.palette = p.id;
      btn.innerHTML = `<span class="palette-dot" style="background:${p.swatch}"></span><span>${p.name}</span>`;
      btn.onclick = () => { state.palette = p.id; localStorage.setItem(KEYS.palette, p.id); applyAppearance(); };
      pg.appendChild(btn);
    });
    const sw = $('accentSwatches');
    sw.innerHTML = '';
    ACCENT_SWATCHES.forEach((hex) => {
      const btn = document.createElement('button');
      btn.className = 'swatch';
      btn.dataset.color = hex;
      btn.style.background = hex;
      btn.onclick = () => { state.accent = hex; localStorage.setItem(KEYS.accent, hex); applyAppearance(); };
      sw.appendChild(btn);
    });
  }

  function openPlaylistPicker(trackId) {
    state.pickerTrackId = trackId;
    const list = $('plPickerList');
    list.innerHTML = '';
    state.playlists.forEach((pl) => {
      const btn = document.createElement('button');
      btn.className = 'picker-item';
      btn.textContent = pl.name;
      btn.onclick = () => {
        if (!pl.trackIds.includes(trackId)) pl.trackIds.push(trackId);
        saveJSON(KEYS.playlists, state.playlists);
        $('plPickerModal').classList.add('hidden');
        renderPlaylists();
        showToast(`Added to ${pl.name}`);
      };
      list.appendChild(btn);
    });
    $('plPickerModal').classList.remove('hidden');
  }

  function renderQueueSheet() {
    const wrap = $('queueList');
    wrap.innerHTML = '';
    const map = new Map(state.tracks.map((t) => [t.id, t]));
    state.queue.forEach((id, i) => {
      const t = map.get(id);
      if (!t) return;
      const item = document.createElement('div');
      item.className = `track-item glass-card${i === state.currentIndex ? ' playing' : ''}`;
      item.innerHTML = `<div class="track-info"><div class="track-title">${escapeHtml(t.title)}</div><div class="track-sub">${escapeHtml(t.artist)}</div></div>`;
      item.onclick = () => { state.currentIndex = i; loadAndPlayCurrent(); $('queueModal').classList.add('hidden'); };
      wrap.appendChild(item);
    });
  }

  function renderAll() {
    renderTrackList();
    renderPlaylists();
    renderPlaybackUI();
    renderEq();
    renderAccountAndBackup();
  }

  // ---- Wire Events ----
  function wireEvents() {
    // Top-right Search button
    $('btnSearchTop').onclick = () => {
      const wrap = $('searchBarWrap');
      const hidden = wrap.classList.toggle('hidden');
      if (!hidden) { switchView('library'); setTimeout(() => $('searchInput').focus(), 40); }
    };
    $('btnClearSearch').onclick = () => {
      state.search = '';
      $('searchInput').value = '';
      $('searchBarWrap').classList.add('hidden');
      renderTrackList();
    };
    $('searchInput').oninput = (e) => { state.search = e.target.value; renderTrackList(); };

    // Top-left 3-bar Menu Drawer
    $('btnMenuTop').onclick = () => $('menuOverlay').classList.remove('hidden');
    $('btnCloseMenu').onclick = () => $('menuOverlay').classList.add('hidden');
    $('menuOverlay').onclick = (e) => { if (e.target === $('menuOverlay')) $('menuOverlay').classList.add('hidden'); };
    document.querySelectorAll('[data-drawer-view]').forEach((btn) => {
      btn.onclick = () => switchView(btn.dataset.drawerView);
    });
    $('drawerImportBtn').onclick = () => { $('menuOverlay').classList.add('hidden'); $('fileInput').click(); };
    $('drawerEqBtn').onclick = () => { $('menuOverlay').classList.add('hidden'); renderEq(); $('eqModal').classList.remove('hidden'); };

    // Bottom Navigation
    document.querySelectorAll('.nav-item[data-view]').forEach((btn) => { btn.onclick = () => switchView(btn.dataset.view); });
    $('navNowPlayingBtn').onclick = () => { $('nowPlayingModal').classList.remove('hidden'); refreshAudioOutputs(); };

    // Import
    const openImport = () => $('fileInput').click();
    $('btnImportTop').onclick = openImport;
    $('btnImportEmpty').onclick = openImport;
    $('btnImportSettings').onclick = openImport;
    $('fileInput').onchange = (e) => { handleImportFiles(e.target.files); e.target.value = ''; };

    // Filters
    document.querySelectorAll('.filter-pill').forEach((pill) => {
      pill.onclick = () => {
        state.filter = pill.dataset.filter;
        document.querySelectorAll('.filter-pill').forEach((p) => p.classList.toggle('active', p === pill));
        renderTrackList();
      };
    });

    // Profile name edit
    $('btnEditProfileName').onclick = () => {
      const next = prompt('Display name:', state.profileName);
      if (next && next.trim()) {
        state.profileName = next.trim();
        localStorage.setItem(KEYS.profileName, state.profileName);
        renderAccountAndBackup();
      }
    };

    // Google Account & Backup (3 buttons: Export, Restore, Backup)
    document.querySelectorAll('.js-google-connect').forEach((b) => { b.onclick = connectGoogleAccount; });
    document.querySelectorAll('.js-google-disconnect').forEach((b) => { b.onclick = disconnectGoogleAccount; });
    document.querySelectorAll('.js-save-client-id').forEach((b) => {
      b.onclick = () => {
        const input = b.parentElement.querySelector('.js-client-id');
        state.googleClientId = (input.value || '').trim();
        localStorage.setItem(KEYS.googleClientId, state.googleClientId);
        renderAccountAndBackup();
        showToast('Google OAuth Client ID saved');
      };
    });
    document.querySelectorAll('.js-export-backup').forEach((b) => { b.onclick = exportJsonBackup; });
    document.querySelectorAll('.js-import-backup').forEach((b) => { b.onclick = smartRestore; });
    document.querySelectorAll('.js-drive-backup').forEach((b) => { b.onclick = backupToGoogleDrive; });
    $('restoreFileInput').onchange = (e) => { importJsonBackup(e.target.files[0]); e.target.value = ''; };

    // Playlists
    $('btnNewPlaylist').onclick = () => { const n = prompt('New playlist name:'); if (n) { createPlaylist(n); showToast('Playlist created'); } };
    $('btnBackPlaylists').onclick = () => { state.activePlaylistId = null; renderPlaylists(); };
    $('plPickerClose').onclick = () => $('plPickerModal').classList.add('hidden');
    $('plPickerCreate').onclick = () => {
      const pl = createPlaylist(prompt('New playlist name:'));
      if (pl && state.pickerTrackId) {
        pl.trackIds.push(state.pickerTrackId);
        saveJSON(KEYS.playlists, state.playlists);
        $('plPickerModal').classList.add('hidden');
        renderPlaylists();
        showToast(`Created & added to ${pl.name}`);
      }
    };

    // Mini Player & Now Playing
    $('miniPlayer').onclick = (e) => { if (!e.target.closest('button')) { $('nowPlayingModal').classList.remove('hidden'); refreshAudioOutputs(); } };
    $('miniPrev').onclick = skipPrev;
    $('miniPlay').onclick = togglePlayPause;
    $('miniNext').onclick = skipNext;

    $('npClose').onclick = () => { $('nowPlayingModal').classList.add('hidden'); $('outputDrawer').classList.add('hidden'); };
    $('npPrev').onclick = skipPrev;
    $('npPlay').onclick = togglePlayPause;
    $('npNext').onclick = skipNext;
    $('npShuffle').onclick = toggleShuffle;
    $('npRepeat').onclick = cycleRepeat;
    $('npFavBtn').onclick = () => { const t = currentTrack(); if (t) toggleFavorite(t.id); };
    $('npSeek').oninput = (e) => { if (Number.isFinite(audio.duration)) audio.currentTime = (parseFloat(e.target.value) / 1000) * audio.duration; };

    // Sideways volume sliders (synced)
    $('npVolumeSlider').oninput = (e) => setVolume(parseFloat(e.target.value));
    $('drawerVolumeSlider').oninput = (e) => setVolume(parseFloat(e.target.value));

    // Collapsible upward Audio Output drawer
    $('btnToggleOutput').onclick = () => {
      const isHidden = $('outputDrawer').classList.toggle('hidden');
      if (!isHidden) refreshAudioOutputs();
    };
    $('btnRefreshDevices').onclick = refreshAudioOutputs;
    if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
      navigator.mediaDevices.addEventListener('devicechange', refreshAudioOutputs);
    }

    // Now Playing Top-Right 3-Dot Context Menu (Ref 55887.jpg)
    $('npDotsBtn').onclick = () => $('npContextOverlay').classList.remove('hidden');
    $('npContextOverlay').onclick = (e) => { if (e.target === $('npContextOverlay')) $('npContextOverlay').classList.add('hidden'); };
    $('ctxFavBtn').onclick = () => { const t = currentTrack(); if (t) toggleFavorite(t.id); };
    $('ctxShareBtn').onclick = async () => {
      const t = currentTrack();
      $('npContextOverlay').classList.add('hidden');
      if (!t) return;
      if (navigator.share) {
        try { await navigator.share({ title: t.title, text: `Listening to ${t.title} by ${t.artist}` }); } catch {}
      } else {
        showToast(`${t.title} — ${t.artist}`);
      }
    };
    $('ctxAddPlBtn').onclick = () => {
      $('npContextOverlay').classList.add('hidden');
      const t = currentTrack();
      if (t) openPlaylistPicker(t.id);
    };
    $('ctxEqBtn').onclick = () => {
      $('npContextOverlay').classList.add('hidden');
      renderEq();
      $('eqModal').classList.remove('hidden');
    };
    $('ctxQueueBtn').onclick = () => {
      $('npContextOverlay').classList.add('hidden');
      renderQueueSheet();
      $('queueModal').classList.remove('hidden');
    };
    $('ctxDeleteBtn').onclick = () => {
      $('npContextOverlay').classList.add('hidden');
      const t = currentTrack();
      if (t && confirm(`Delete "${t.title}" from offline storage?`)) deleteTrack(t.id);
    };

    // Equalizer & Queue sheets
    const openEq = () => { renderEq(); $('eqModal').classList.remove('hidden'); };
    $('btnOpenEqSettings').onclick = openEq;
    $('npEqBtn').onclick = openEq;
    $('eqClose').onclick = () => $('eqModal').classList.add('hidden');
    $('eqModal').onclick = (e) => { if (e.target === $('eqModal')) $('eqModal').classList.add('hidden'); };

    $('npQueueBtn').onclick = () => { renderQueueSheet(); $('queueModal').classList.remove('hidden'); };
    $('queueClose').onclick = () => $('queueModal').classList.add('hidden');
    $('queueModal').onclick = (e) => { if (e.target === $('queueModal')) $('queueModal').classList.add('hidden'); };

    $('speedSlider').oninput = (e) => {
      state.speed = parseFloat(e.target.value);
      audio.playbackRate = state.speed;
      localStorage.setItem(KEYS.speed, String(state.speed));
      $('speedVal').textContent = `${state.speed.toFixed(2)}×`;
    };

    // Separate Crossfade slider in Settings
    $('settingsCrossfadeSlider').oninput = (e) => {
      state.crossfade = parseFloat(e.target.value);
      localStorage.setItem(KEYS.crossfade, String(state.crossfade));
      $('settingsCrossfadeVal').textContent = state.crossfade === 0 ? 'Off' : `${state.crossfade}s`;
    };

    // Appearance controls
    $('toggleGlass').onchange = (e) => { state.liquidGlass = e.target.checked; localStorage.setItem(KEYS.glass, String(state.liquidGlass)); applyAppearance(); };
    document.querySelectorAll('#themeModeGroup button').forEach((btn) => {
      btn.onclick = () => { state.themeMode = btn.dataset.mode; localStorage.setItem(KEYS.themeMode, state.themeMode); applyAppearance(); };
    });
    $('customAccentInput').oninput = (e) => { state.accent = e.target.value; localStorage.setItem(KEYS.accent, state.accent); applyAppearance(); };

    // Keyboard Shortcuts
    window.addEventListener('keydown', (e) => {
      if (['INPUT', 'TEXTAREA'].includes(e.target.tagName)) return;
      if (e.code === 'Space') { e.preventDefault(); togglePlayPause(); }
      else if (e.key === 'ArrowRight' && e.shiftKey) seekRelative(10);
      else if (e.key === 'ArrowLeft' && e.shiftKey) seekRelative(-10);
      else if (e.key === 'ArrowRight') skipNext();
      else if (e.key === 'ArrowLeft') skipPrev();
      else if (e.key.toLowerCase() === 's') toggleShuffle();
      else if (e.key.toLowerCase() === 'r') cycleRepeat();
      else if (e.key.toLowerCase() === 'm') toggleMute();
      else if (e.key.toLowerCase() === 'f') { const t = currentTrack(); if (t) toggleFavorite(t.id); }
      else if (e.key === '/') {
        e.preventDefault();
        $('searchBarWrap').classList.remove('hidden');
        switchView('library');
        $('searchInput').focus();
      }
    });
  }

  async function init() {
    renderThemePickers();
    applyAppearance();
    wireEvents();
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
    try { state.tracks = await dbLoadAllMeta(); } catch { state.tracks = []; }
    renderAll();
    refreshAudioOutputs();
  }

  init();
})();
