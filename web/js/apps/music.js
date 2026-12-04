import { STORES, dbGetAll, dbPut, dbDelete } from '../core/storage.js';
import { sysState } from '../core/state.js';
import { bus } from '../core/events.js';
import { vfs } from '../core/fs.js';
import { pickFromApp, openHandoffSheet } from '../core/interconnect.js';

const BUILTIN_TRACKS = [
  {
    id: 'trk_aurora',
    title: 'Aurora Horizon',
    artist: 'Zenith Synth Engine',
    album: 'Ambient Focus',
    playlist: 'Focus Mix',
    duration: 45,
    kind: 'synth',
    freqs: [220, 277.18, 329.63, 440],
    tempo: 0.75,
  },
  {
    id: 'trk_midnight',
    title: 'Midnight Glass',
    artist: 'Zenith Synth Engine',
    album: 'Late Night Code',
    playlist: 'Focus Mix',
    duration: 60,
    kind: 'synth',
    freqs: [196, 246.94, 293.66, 392],
    tempo: 0.6,
  },
  {
    id: 'trk_dunes',
    title: 'Solar Pulse',
    artist: 'Zenith Synth Engine',
    album: 'Warm Horizons',
    playlist: 'Synthwave',
    duration: 50,
    kind: 'synth',
    freqs: [261.63, 329.63, 392, 523.25],
    tempo: 1.1,
  },
];

export async function ensureSeededMusic() {
  const existing = await dbGetAll(STORES.MUSIC);
  if (existing.length > 0) return;
  for (const t of BUILTIN_TRACKS) await dbPut(STORES.MUSIC, t);
}

export function mountMusic(container, winObj, launchContext) {
  let tracks = [];
  let activePlaylist = 'All';
  let currentTrackId = null;
  let playing = false;
  let elapsed = 0;
  let tickTimer = null;

  // Audio playback engines (either WebAudio Synth OR HTMLAudioElement for imported files)
  let audioCtx = null;
  let gainNode = null;
  let analyser = null;
  let synthTimer = null;
  let synthNoteIdx = 0;
  let htmlAudio = null;
  let animId = null;

  container.innerHTML = `
    <div class="app-shell responsive-collapse">
      <aside class="app-sidebar">
        <div class="sidebar-section-label">Library</div>
        <div id="music-playlists"></div>
        <div style="margin-top:auto; padding-top:10px; display:flex; flex-direction:column; gap:6px;">
          <button class="btn btn-primary" id="music-import" style="width:100%;">+ Import Audio</button>
          <button class="btn btn-secondary" id="music-browse-vfs" style="width:100%;">Browse Drive Audio...</button>
          <button class="btn btn-secondary" id="music-studio-btn" style="width:100%;">Music Studio ↗</button>
          <input type="file" accept="audio/*" multiple id="music-file-in" class="hidden" />
        </div>
      </aside>
      <div class="app-main">
        <div style="padding:14px 16px; border-bottom:1px solid var(--divider); background:var(--surface-sidebar); display:flex; align-items:center; gap:14px; flex-wrap:wrap;">
          <canvas id="music-viz" width="160" height="54" style="border-radius:10px; background:rgba(0,0,0,0.28);"></canvas>
          <div style="flex:1; min-width:160px;">
            <div id="music-now-title" style="font-weight:700; font-size:15px;">Select a Track</div>
            <div id="music-now-sub" style="font-size:12px; color:var(--text-secondary);">Built-in Web Audio synth & local audio player</div>
            <div style="display:flex; align-items:center; gap:8px; margin-top:6px;">
              <span id="music-time-cur" style="font-size:11px; font-variant-numeric:tabular-nums;">0:00</span>
              <input type="range" id="music-seek" min="0" max="100" value="0" class="cc-range" style="flex:1;" />
              <span id="music-time-dur" style="font-size:11px; font-variant-numeric:tabular-nums;">0:00</span>
            </div>
          </div>
          <div style="display:flex; align-items:center; gap:6px;">
            <button class="btn btn-secondary" id="music-prev" title="Previous">⏮</button>
            <button class="btn btn-primary" id="music-play" title="Play / Pause" style="min-width:68px;">Play</button>
            <button class="btn btn-secondary" id="music-next" title="Next">⏭</button>
            <button class="btn btn-secondary" id="music-share" title="Send Track">⇄</button>
          </div>
        </div>
        <div class="app-scroll" id="music-list"></div>
      </div>
    </div>
  `;

  const plEl = container.querySelector('#music-playlists');
  const listEl = container.querySelector('#music-list');
  const nowTitle = container.querySelector('#music-now-title');
  const nowSub = container.querySelector('#music-now-sub');
  const seekEl = container.querySelector('#music-seek');
  const curEl = container.querySelector('#music-time-cur');
  const durEl = container.querySelector('#music-time-dur');
  const playBtn = container.querySelector('#music-play');
  const vizCanvas = container.querySelector('#music-viz');
  const vizCtx = vizCanvas.getContext('2d');
  const fileIn = container.querySelector('#music-file-in');

  async function openVfsAudio(nodeId, autoplay = true) {
    if (!nodeId) return;
    const node = await vfs.getNode(nodeId);
    if (!node || !(node.mime || '').startsWith('audio/')) return;
    let existing = tracks.find((t) => t.vfsNodeId === node.id);
    if (!existing) {
      existing = {
        id: `trk_vfs_${node.id}`,
        vfsNodeId: node.id,
        title: node.name.replace(/\.[^.]+$/, ''),
        artist: 'Zenith Drive',
        album: 'Files Audio',
        playlist: 'Zenith Drive',
        duration: 60,
        kind: 'file',
        dataUrl: node.content,
      };
      await dbPut(STORES.MUSIC, existing);
      tracks.push(existing);
    }
    elapsed = 0;
    if (autoplay) playTrack(existing);
    else {
      currentTrackId = existing.id;
      render();
    }
  }

  async function load() {
    tracks = await dbGetAll(STORES.MUSIC);
    if (!currentTrackId && tracks.length) currentTrackId = tracks[0].id;
    if (launchContext?.nodeId) {
      await openVfsAudio(launchContext.nodeId, launchContext.autoplay !== false);
      return;
    }
    render();
  }

  function stopPlaybackEngines() {
    clearInterval(tickTimer);
    clearInterval(synthTimer);
    if (htmlAudio) {
      htmlAudio.pause();
      htmlAudio.src = '';
      htmlAudio = null;
    }
    playing = false;
    playBtn.textContent = 'Play';
  }

  function ensureAudioCtx() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        audioCtx = new AC();
        gainNode = audioCtx.createGain();
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 64;
        gainNode.gain.value = (sysState.prefs.volume ?? 75) / 100 * 0.28;
        gainNode.connect(analyser);
        analyser.connect(audioCtx.destination);
      }
    }
    if (audioCtx?.state === 'suspended') audioCtx.resume().catch(() => {});
  }

  function playTrack(track) {
    stopPlaybackEngines();
    if (!track) return;
    currentTrackId = track.id;
    playing = true;
    playBtn.textContent = 'Pause';
    winObj.setTitle(`Music — ${track.title}`);

    if (track.kind === 'file' && track.dataUrl) {
      htmlAudio = new Audio(track.dataUrl);
      htmlAudio.volume = (sysState.prefs.volume ?? 75) / 100;
      htmlAudio.currentTime = elapsed < track.duration ? elapsed : 0;
      htmlAudio.play().catch((err) => {
        sysState.pushNotification('Music', `Playback blocked: ${err.message}`);
      });
      htmlAudio.addEventListener('ended', () => nextTrack());
      tickTimer = setInterval(() => {
        if (!htmlAudio) return;
        elapsed = htmlAudio.currentTime;
        const dur = htmlAudio.duration || track.duration || 30;
        if (dur !== track.duration && Number.isFinite(dur)) track.duration = Math.round(dur);
        updateNowBar(track);
      }, 400);
    } else {
      ensureAudioCtx();
      const freqs = track.freqs || [220, 277, 330, 440];
      const triggerNote = () => {
        if (!audioCtx || !gainNode) return;
        const osc = audioCtx.createOscillator();
        const env = audioCtx.createGain();
        osc.type = 'triangle';
        osc.frequency.value = freqs[synthNoteIdx % freqs.length];
        synthNoteIdx += 1;
        const t = audioCtx.currentTime;
        env.gain.setValueAtTime(0.001, t);
        env.gain.exponentialRampToValueAtTime(0.7, t + 0.08);
        env.gain.exponentialRampToValueAtTime(0.001, t + 1.1);
        osc.connect(env);
        env.connect(gainNode);
        osc.start(t);
        osc.stop(t + 1.15);
      };
      triggerNote();
      synthTimer = setInterval(triggerNote, Math.round(900 / (track.tempo || 1)));
      tickTimer = setInterval(() => {
        elapsed += 0.5;
        if (elapsed >= (track.duration || 45)) {
          elapsed = 0;
          nextTrack();
          return;
        }
        updateNowBar(track);
      }, 500);
    }
    render();
  }

  function nextTrack() {
    const list = visibleTracks();
    if (!list.length) return;
    const idx = list.findIndex((t) => t.id === currentTrackId);
    const next = list[(idx + 1) % list.length];
    elapsed = 0;
    playTrack(next);
  }

  function prevTrack() {
    const list = visibleTracks();
    if (!list.length) return;
    const idx = list.findIndex((t) => t.id === currentTrackId);
    const prev = list[(idx - 1 + list.length) % list.length];
    elapsed = 0;
    playTrack(prev);
  }

  function visibleTracks() {
    return activePlaylist === 'All' ? tracks : tracks.filter((t) => (t.playlist || 'Library') === activePlaylist);
  }

  function updateNowBar(track) {
    if (!track) return;
    nowTitle.textContent = track.title;
    nowSub.textContent = `${track.artist || 'Unknown'} · ${track.album || 'Zenith OS'}`;
    const dur = Math.max(1, track.duration || 45);
    curEl.textContent = formatSec(elapsed);
    durEl.textContent = formatSec(dur);
    seekEl.value = String(Math.min(100, Math.round((elapsed / dur) * 100)));
  }

  function drawViz() {
    vizCtx.clearRect(0, 0, vizCanvas.width, vizCanvas.height);
    const bars = 16;
    const w = vizCanvas.width / bars;
    let bins = null;
    if (analyser && playing) {
      bins = new Uint8Array(analyser.frequencyBinCount);
      analyser.getByteFrequencyData(bins);
    }
    for (let i = 0; i < bars; i++) {
      let h = 6;
      if (playing) {
        h = bins ? Math.max(6, (bins[i] / 255) * (vizCanvas.height - 8)) : 10 + Math.abs(Math.sin(Date.now() / 220 + i)) * 34;
      }
      vizCtx.fillStyle = '#fb7185';
      vizCtx.fillRect(i * w + 2, vizCanvas.height - h - 2, w - 4, h);
    }
    animId = requestAnimationFrame(drawViz);
  }
  drawViz();

  function render() {
    const playlists = ['All', ...new Set(tracks.map((t) => t.playlist || 'Library'))];
    plEl.innerHTML = playlists
      .map(
        (pl) => `<button class="sidebar-item ${pl === activePlaylist ? 'active' : ''}" data-pl="${escapeHtml(pl)}">${escapeHtml(pl)}</button>`
      )
      .join('');
    plEl.querySelectorAll('[data-pl]').forEach((b) =>
      b.addEventListener('click', () => {
        activePlaylist = b.dataset.pl;
        render();
      })
    );

    const active = tracks.find((t) => t.id === currentTrackId) || tracks[0];
    if (active) updateNowBar(active);

    const list = visibleTracks();
    listEl.innerHTML = list
      .map(
        (t) => `
        <div style="display:flex; align-items:center; justify-content:space-between; padding:9px 12px; border-bottom:1px solid var(--divider); border-radius:8px; background:${t.id === currentTrackId ? 'var(--accent-soft)' : 'transparent'}; gap:10px;">
          <button class="crumb-btn music-pick" data-tid="${t.id}" style="flex:1; text-align:left; display:flex; flex-direction:column; gap:2px;">
            <span style="font-weight:700; font-size:13.5px;">${t.id === currentTrackId && playing ? '▶ ' : ''}${escapeHtml(t.title)}</span>
            <span style="font-size:11.5px; color:var(--text-secondary);">${escapeHtml(t.artist)} · ${escapeHtml(t.playlist || 'Library')}</span>
          </button>
          <span style="font-size:12px; color:var(--text-muted); font-variant-numeric:tabular-nums;">${formatSec(t.duration || 45)}</span>
          ${t.kind === 'file' ? `<button class="btn btn-danger music-del" data-tid="${t.id}" style="padding:3px 8px; min-height:24px;">×</button>` : ''}
        </div>`
      )
      .join('');

    listEl.querySelectorAll('.music-pick').forEach((b) =>
      b.addEventListener('click', () => {
        const t = tracks.find((x) => x.id === b.dataset.tid);
        elapsed = 0;
        playTrack(t);
      })
    );
    listEl.querySelectorAll('.music-del').forEach((b) =>
      b.addEventListener('click', async () => {
        if (b.dataset.tid === currentTrackId) stopPlaybackEngines();
        await dbDelete(STORES.MUSIC, b.dataset.tid);
        tracks = tracks.filter((x) => x.id !== b.dataset.tid);
        render();
      })
    );
  }

  playBtn.addEventListener('click', () => {
    const active = tracks.find((t) => t.id === currentTrackId) || tracks[0];
    if (!active) return;
    if (playing) stopPlaybackEngines();
    else playTrack(active);
  });
  container.querySelector('#music-next').addEventListener('click', nextTrack);
  container.querySelector('#music-prev').addEventListener('click', prevTrack);
  seekEl.addEventListener('input', () => {
    const active = tracks.find((t) => t.id === currentTrackId);
    if (!active) return;
    elapsed = (Number(seekEl.value) / 100) * (active.duration || 45);
    if (htmlAudio) htmlAudio.currentTime = elapsed;
    updateNowBar(active);
  });

  container.querySelector('#music-import').addEventListener('click', () => fileIn.click());
  container.querySelector('#music-browse-vfs').addEventListener('click', async () => {
    const picked = await pickFromApp('media', { title: 'Open Audio File from Files' });
    if (picked?.nodeId) await openVfsAudio(picked.nodeId, true);
  });
  container.querySelector('#music-studio-btn').addEventListener('click', () => bus.emit('app:launch', { appId: 'musicstudio' }));
  container.querySelector('#music-share').addEventListener('click', () => {
    const active = tracks.find((t) => t.id === currentTrackId) || tracks[0];
    if (!active) return;
    openHandoffSheet({
      sourceApp: 'music',
      nodeId: active.vfsNodeId || null,
      title: active.title,
      mediaSrc: active.dataUrl || null,
      text: `${active.title} — ${active.artist} (${active.playlist || 'Library'})`,
    });
  });
  fileIn.addEventListener('change', async () => {
    for (const file of Array.from(fileIn.files || [])) {
      const dataUrl = await new Promise((res, rej) => {
        const r = new FileReader();
        r.onload = () => res(r.result);
        r.onerror = () => rej(r.error);
        r.readAsDataURL(file);
      });
      const trk = {
        id: `trk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        title: file.name.replace(/\.[^.]+$/, ''),
        artist: 'Imported Audio',
        album: 'Local Library',
        playlist: 'Imported',
        duration: 60,
        kind: 'file',
        dataUrl,
      };
      await dbPut(STORES.MUSIC, trk);
      tracks.push(trk);
    }
    fileIn.value = '';
    sysState.pushNotification('Music', 'Imported audio tracks into Music Library.', { appId: 'music' });
    render();
  });

  const offPrefs = bus.on('prefs:changed', (p) => {
    if (gainNode) gainNode.gain.value = (p.volume ?? 75) / 100 * 0.28;
    if (htmlAudio) htmlAudio.volume = (p.volume ?? 75) / 100;
  });

  load();
  return {
    cleanup: () => {
      offPrefs();
      stopPlaybackEngines();
      cancelAnimationFrame(animId);
      if (audioCtx) audioCtx.close().catch(() => {});
    },
    onContext: (ctx) => ctx?.nodeId && openVfsAudio(ctx.nodeId, ctx.autoplay !== false),
    onGetHandoff: () => {
      const active = tracks.find((t) => t.id === currentTrackId) || tracks[0];
      return {
        sourceApp: 'music',
        nodeId: active?.vfsNodeId || null,
        title: active?.title || 'Zenith Music',
        mediaSrc: active?.dataUrl || null,
        text: active ? `${active.title} — ${active.artist}` : '',
      };
    },
  };
}

function formatSec(sec) {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
