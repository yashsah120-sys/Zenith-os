import { vfs, ROOT_IDS } from '../core/fs.js';
import { sysState } from '../core/state.js';
import { bus } from '../core/events.js';
import { openHandoffSheet } from '../core/interconnect.js';

const TRACK_LABELS = ['Kick', 'Snare', 'Hi-Hat', 'Synth'];
const SYNTH_NOTES = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 392.0, 329.63];

function scheduleStepAudio(ctx, dest, stepIdx, time, tracks) {
  if (tracks[0][stepIdx]) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.frequency.setValueAtTime(140, time);
    osc.frequency.exponentialRampToValueAtTime(42, time + 0.14);
    g.gain.setValueAtTime(0.6, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.16);
    osc.connect(g).connect(dest);
    osc.start(time);
    osc.stop(time + 0.18);
  }
  if (tracks[1][stepIdx]) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(190, time);
    g.gain.setValueAtTime(0.35, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.12);
    osc.connect(g).connect(dest);
    osc.start(time);
    osc.stop(time + 0.13);
  }
  if (tracks[2][stepIdx]) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(6200, time);
    g.gain.setValueAtTime(0.09, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.05);
    osc.connect(g).connect(dest);
    osc.start(time);
    osc.stop(time + 0.06);
  }
  if (tracks[3][stepIdx]) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(SYNTH_NOTES[stepIdx % SYNTH_NOTES.length], time);
    g.gain.setValueAtTime(0.16, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.18);
    osc.connect(g).connect(dest);
    osc.start(time);
    osc.stop(time + 0.2);
  }
}

function encodeWavFromBuffer(audioBuf) {
  const numCh = 1;
  const data = audioBuf.getChannelData(0);
  const len = data.length * 2 + 44;
  const buf = new ArrayBuffer(len);
  const view = new DataView(buf);
  const writeStr = (off, s) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, len - 8, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numCh, true);
  view.setUint32(24, audioBuf.sampleRate, true);
  view.setUint32(28, audioBuf.sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, data.length * 2, true);
  let pos = 44;
  for (let i = 0; i < data.length; i++) {
    const s = Math.max(-1, Math.min(1, data[i]));
    view.setInt16(pos, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    pos += 2;
  }
  return new Blob([buf], { type: 'audio/wav' });
}

export function mountMusicStudio(container, winObj) {
  winObj.setTitle('Music Studio — 16-Step Sequencer');
  const tracks = [
    [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0],
    [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0],
    [1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 1],
    [1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 0],
  ];
  let bpm = 112;
  let playing = false;
  let step = 0;
  let timer = null;
  let audioCtx = null;
  let lastExportedNodeId = null;

  async function renderWavNode() {
    const stepSec = 60 / bpm / 4;
    const totalSec = stepSec * 16 + 0.3;
    const off = new OfflineAudioContext(1, Math.ceil(44100 * totalSec), 44100);
    for (let i = 0; i < 16; i++) scheduleStepAudio(off, off.destination, i, i * stepSec, tracks);
    const rendered = await off.startRendering();
    const wavBlob = encodeWavFromBuffer(rendered);
    const dataUrl = await new Promise((res) => {
      const fr = new FileReader();
      fr.onload = () => res(fr.result);
      fr.readAsDataURL(wavBlob);
    });
    const fname = `Beat_${bpm}bpm_${Date.now().toString(36)}.wav`;
    const created = await vfs.createFile(ROOT_IDS.DOWNLOADS, fname, dataUrl, 'audio/wav');
    lastExportedNodeId = created.id;
    return created;
  }

  function render() {
    container.innerHTML = `
      <div class="app-main" style="height:100%;">
        <div class="app-toolbar" style="justify-content:space-between; flex-wrap:wrap;">
          <div style="display:flex; gap:8px; align-items:center;">
            <button class="btn btn-primary" id="ms-play">${playing ? '■ Stop' : '▶ Play Pattern'}</button>
            <label style="font-size:12px;">BPM: <strong id="ms-bpm-lbl">${bpm}</strong>
              <input type="range" id="ms-bpm" min="70" max="160" value="${bpm}" style="width:90px; vertical-align:middle;" />
            </label>
          </div>
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <button class="btn btn-secondary" id="ms-clear">Clear</button>
            <button class="btn btn-secondary" id="ms-to-music">Bounce → Music</button>
            <button class="btn btn-secondary" id="ms-to-player">→ Media Player</button>
            <button class="btn btn-primary" id="ms-wav">Export WAV</button>
          </div>
        </div>
        <div class="app-scroll" style="display:flex; flex-direction:column; gap:10px;">
          ${tracks
            .map(
              (row, r) => `
            <div style="display:grid; grid-template-columns:72px 1fr; gap:8px; align-items:center;">
              <strong style="font-size:12.5px;">${TRACK_LABELS[r]}</strong>
              <div class="seq-grid">
                ${row
                  .map(
                    (on, c) => `<button class="seq-step ${on ? 'on' : ''} ${playing && c === step ? 'playing' : ''}" data-r="${r}" data-c="${c}"></button>`
                  )
                  .join('')}
              </div>
            </div>`
            )
            .join('')}
        </div>
      </div>
    `;

    container.querySelector('#ms-play').addEventListener('click', () => {
      playing = !playing;
      clearInterval(timer);
      if (playing) {
        if (!audioCtx) {
          const AC = window.AudioContext || window.webkitAudioContext;
          audioCtx = new AC();
        }
        if (audioCtx.state === 'suspended') audioCtx.resume();
        const intervalMs = Math.round((60 / bpm / 4) * 1000);
        timer = setInterval(() => {
          scheduleStepAudio(audioCtx, audioCtx.destination, step, audioCtx.currentTime, tracks);
          container.querySelectorAll('.seq-step.playing').forEach((el) => el.classList.remove('playing'));
          container.querySelectorAll(`.seq-step[data-c="${step}"]`).forEach((el) => el.classList.add('playing'));
          step = (step + 1) % 16;
        }, intervalMs);
      }
      render();
    });
    container.querySelector('#ms-bpm').addEventListener('input', (e) => {
      bpm = Number(e.target.value);
      container.querySelector('#ms-bpm-lbl').textContent = String(bpm);
    });
    container.querySelector('#ms-clear').addEventListener('click', () => {
      tracks.forEach((r) => r.fill(0));
      render();
    });
    container.querySelectorAll('.seq-step').forEach((b) =>
      b.addEventListener('click', () => {
        const r = Number(b.dataset.r);
        const c = Number(b.dataset.c);
        tracks[r][c] = tracks[r][c] ? 0 : 1;
        b.classList.toggle('on', !!tracks[r][c]);
      })
    );
    container.querySelector('#ms-wav').addEventListener('click', async () => {
      const created = await renderWavNode();
      sysState.pushNotification('Music Studio', `Exported "${created.name}" to Downloads.`, { appId: 'music', context: { nodeId: created.id, autoplay: true } });
    });
    container.querySelector('#ms-to-music').addEventListener('click', async () => {
      const created = await renderWavNode();
      bus.emit('app:launch', { appId: 'music', context: { nodeId: created.id, autoplay: true } });
    });
    container.querySelector('#ms-to-player').addEventListener('click', async () => {
      const created = await renderWavNode();
      bus.emit('app:launch', { appId: 'player', context: { nodeId: created.id } });
    });
  }

  render();
  return {
    cleanup: () => {
      clearInterval(timer);
      if (audioCtx) audioCtx.close().catch(() => {});
    },
    onGetHandoff: () => ({ sourceApp: 'musicstudio', nodeId: lastExportedNodeId, title: `Music Studio Beat (${bpm} BPM)`, text: `16-step beat pattern at ${bpm} BPM.` }),
  };
}
