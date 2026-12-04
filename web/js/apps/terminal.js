import { vfs, ROOT_IDS } from '../core/fs.js';
import { bus } from '../core/events.js';
import { sysState } from '../core/state.js';
import { STORES, dbPut } from '../core/storage.js';
import { copyTextEverywhere } from '../core/clipboard.js';
import { setWallpaperFromImage, openHandoffSheet } from '../core/interconnect.js';
import { getAvailableApps } from './registry.js';

export function mountTerminal(container, winObj) {
  let cwdId = ROOT_IDS.DOCUMENTS;
  let cmdHistory = [];
  let histIdx = -1;

  container.innerHTML = `
    <div class="terminal-root" id="term-root">
      <div class="term-line" style="color:#38bdf8; font-weight:700;">Zenith OS Shell (zsh-web) — Type 'help' for available commands.</div>
      <div id="term-output"></div>
      <div class="term-prompt-row">
        <span class="term-prompt-label" id="term-prompt">zenith:~/Documents$</span>
        <input class="term-input" id="term-input" autocomplete="off" spellcheck="false" />
      </div>
    </div>
  `;

  const root = container.querySelector('#term-root');
  const output = container.querySelector('#term-output');
  const promptEl = container.querySelector('#term-prompt');
  const input = container.querySelector('#term-input');

  async function updatePrompt() {
    const chain = await vfs.getPath(cwdId);
    const pathText = chain.length <= 1 ? '/' : '/' + chain.slice(1).map((n) => n.name).join('/');
    promptEl.textContent = `zenith:${pathText}$`;
    winObj.setTitle(`Terminal — ${chain[chain.length - 1]?.name || '/'}`);
  }

  function print(text, color = null) {
    const div = document.createElement('div');
    div.className = 'term-line';
    if (color) div.style.color = color;
    div.textContent = text;
    output.appendChild(div);
    root.scrollTop = root.scrollHeight;
  }

  async function runCommand(raw) {
    const trimmed = raw.trim();
    print(`${promptEl.textContent} ${raw}`, '#94a3b8');
    if (!trimmed) return;
    cmdHistory.unshift(trimmed);
    histIdx = -1;

    const args = tokenize(trimmed);
    const cmd = args[0].toLowerCase();

    switch (cmd) {
      case 'help':
        print(
          'Commands: help, ls, cd <dir>, pwd, cat <file>, mkdir <name>, touch <file>, echo <txt> [> file], rm <name>, cp <src> <dst>, mv <src> <dst>, open <app|file|app:arg>, wallpaper <imgPath>, note <text>, remind <task>, clip <text>, share <file>, apps, storage, calc <expr>, date, whoami, uname, zenith, neofetch, history, clear'
        );
        break;
      case 'clear':
        output.innerHTML = '';
        break;
      case 'pwd': {
        const chain = await vfs.getPath(cwdId);
        print(chain.length <= 1 ? '/' : '/' + chain.slice(1).map((n) => n.name).join('/'));
        break;
      }
      case 'ls': {
        const target = args[1] ? await vfs.resolvePathString(args[1], cwdId) : await vfs.getNode(cwdId);
        if (!target) return print(`ls: ${args[1]}: No such directory`, '#f87171');
        const items = target.type === 'folder' ? await vfs.listChildren(target.id) : [target];
        print(items.map((i) => (i.type === 'folder' ? `${i.name}/` : i.name)).join('   ') || '(empty)');
        break;
      }
      case 'cd': {
        const dest = args[1] || '/Documents';
        const node = await vfs.resolvePathString(dest, cwdId);
        if (!node || node.type !== 'folder') return print(`cd: ${dest}: No such directory`, '#f87171');
        cwdId = node.id;
        await updatePrompt();
        break;
      }
      case 'cat': {
        if (!args[1]) return print('Usage: cat <file>', '#fbbf24');
        const node = await vfs.resolvePathString(args[1], cwdId);
        if (!node || node.type !== 'file') return print(`cat: ${args[1]}: File not found`, '#f87171');
        print(node.content?.startsWith('data:') ? `[Binary data: ${node.mime}]` : node.content || '');
        break;
      }
      case 'mkdir':
        if (!args[1]) return print('Usage: mkdir <folder>', '#fbbf24');
        await vfs.createFolder(cwdId, args[1]);
        print(`Created folder '${args[1]}'`, '#34d399');
        break;
      case 'touch':
        if (!args[1]) return print('Usage: touch <filename>', '#fbbf24');
        await vfs.createFile(cwdId, args[1], '', 'text/plain');
        print(`Created '${args[1]}'`, '#34d399');
        break;
      case 'echo': {
        const redirIdx = args.indexOf('>');
        if (redirIdx !== -1 && args[redirIdx + 1]) {
          const text = args.slice(1, redirIdx).join(' ');
          const fname = args[redirIdx + 1];
          const existing = await vfs.resolvePathString(fname, cwdId);
          if (existing && existing.type === 'file') await vfs.updateFile(existing.id, { content: text });
          else await vfs.createFile(cwdId, fname, text, 'text/plain');
          print(`Wrote to '${fname}'`, '#34d399');
        } else {
          print(args.slice(1).join(' '));
        }
        break;
      }
      case 'rm': {
        if (!args[1]) return print('Usage: rm <name>', '#fbbf24');
        const node = await vfs.resolvePathString(args[1], cwdId);
        if (!node) return print(`rm: ${args[1]}: Not found`, '#f87171');
        await vfs.deleteNode(node.id, false);
        print(`Moved '${node.name}' to Trash`, '#fbbf24');
        break;
      }
      case 'cp': {
        if (!args[1] || !args[2]) return print('Usage: cp <source> <destFolder>', '#fbbf24');
        const src = await vfs.resolvePathString(args[1], cwdId);
        const dst = await vfs.resolvePathString(args[2], cwdId);
        if (!src || !dst || dst.type !== 'folder') return print('cp: invalid source or destination folder', '#f87171');
        await vfs.copy(src.id, dst.id);
        print(`Copied '${src.name}' to '${dst.name}'`, '#34d399');
        break;
      }
      case 'mv': {
        if (!args[1] || !args[2]) return print('Usage: mv <source> <destFolder>', '#fbbf24');
        const src = await vfs.resolvePathString(args[1], cwdId);
        const dst = await vfs.resolvePathString(args[2], cwdId);
        if (!src || !dst || dst.type !== 'folder') return print('mv: invalid source or destination folder', '#f87171');
        await vfs.move(src.id, dst.id);
        print(`Moved '${src.name}' to '${dst.name}'`, '#34d399');
        break;
      }
      case 'open': {
        if (!args[1]) return print('Usage: open <appId|appId:arg|filePath>', '#fbbf24');
        const spec = args.slice(1).join(' ');
        const colonIdx = spec.indexOf(':');
        if (colonIdx > 0 && !spec.startsWith('http')) {
          const appId = spec.slice(0, colonIdx).toLowerCase();
          const arg = spec.slice(colonIdx + 1);
          const ctxMap = {
            settings: { tab: arg },
            photos: { tab: arg },
            maps: { query: arg },
            weather: { city: arg },
            dictionary: { word: arg },
            translate: { text: arg },
            mail: { composeTo: arg },
            messages: { recipient: arg },
          };
          bus.emit('app:launch', { appId, context: ctxMap[appId] || { text: arg } });
          print(`Launched ${appId} (${arg})`, '#34d399');
          break;
        }
        const fileNode = await vfs.resolvePathString(spec, cwdId);
        if (fileNode && fileNode.type === 'file') {
          const opts = vfs.getOpenWithOptions(fileNode);
          const targetApp = opts[0]?.appId || 'preview';
          bus.emit('app:launch', { appId: targetApp, context: { nodeId: fileNode.id } });
          print(`Opened '${fileNode.name}' in ${targetApp}`, '#34d399');
          break;
        }
        if (fileNode && fileNode.type === 'folder') {
          bus.emit('app:launch', { appId: 'finder', context: { folderId: fileNode.id } });
          print(`Opened folder '${fileNode.name}' in Files`, '#34d399');
          break;
        }
        bus.emit('app:launch', { appId: args[1].toLowerCase() });
        break;
      }
      case 'wallpaper': {
        if (!args[1]) {
          bus.emit('app:launch', { appId: 'settings', context: { tab: 'wallpaper' } });
          print('Opened Wallpaper Settings.', '#34d399');
          break;
        }
        const node = await vfs.resolvePathString(args[1], cwdId);
        if (!node || node.type !== 'file' || !(node.mime || '').startsWith('image/')) {
          return print(`wallpaper: '${args[1]}' is not an image file`, '#f87171');
        }
        await setWallpaperFromImage({ src: node.content, name: node.name, nodeId: node.id, sourceApp: 'terminal' });
        print(`Applied '${node.name}' as desktop wallpaper.`, '#34d399');
        break;
      }
      case 'note': {
        const body = args.slice(1).join(' ');
        if (!body) return print('Usage: note <text>', '#fbbf24');
        const parts = body.split('::');
        const title = (parts.length > 1 ? parts[0] : body.slice(0, 36)).trim();
        const text = (parts.length > 1 ? parts.slice(1).join('::') : body).trim();
        const id = `note_${Date.now().toString(36)}`;
        await dbPut(STORES.NOTES, { id, folder: 'Terminal', title, body: text, html: `<p>${text}</p>`, updatedAt: Date.now() });
        bus.emit('notes:changed');
        print(`Saved note '${title}'`, '#34d399');
        break;
      }
      case 'remind': {
        const title = args.slice(1).join(' ').trim();
        if (!title) return print('Usage: remind <task>', '#fbbf24');
        await dbPut(STORES.CALENDAR, {
          id: `rem_${Date.now().toString(36)}`,
          title,
          date: new Date().toISOString().slice(0, 10),
          kind: 'reminder',
          completed: false,
          list: 'Inbox',
          priority: 'medium',
          createdAt: Date.now(),
        });
        bus.emit('calendar:changed');
        print(`Added reminder: '${title}'`, '#34d399');
        break;
      }
      case 'clip': {
        const text = args.slice(1).join(' ');
        if (!text) return print('Usage: clip <text>', '#fbbf24');
        await copyTextEverywhere(text, 'Terminal');
        print('Copied to Universal Clipboard.', '#34d399');
        break;
      }
      case 'share': {
        if (!args[1]) return print('Usage: share <filePath>', '#fbbf24');
        const node = await vfs.resolvePathString(args[1], cwdId);
        if (!node) return print(`share: ${args[1]}: Not found`, '#f87171');
        openHandoffSheet({ sourceApp: 'terminal', nodeId: node.id, title: node.name });
        break;
      }
      case 'apps': {
        const list = await getAvailableApps();
        print(list.map((a) => `${a.id.padEnd(14)} ${a.name}`).join('\n'));
        break;
      }
      case 'storage': {
        if (navigator.storage?.estimate) {
          const est = await navigator.storage.estimate();
          print(`Quota usage: ${((est.usage || 0) / 1048576).toFixed(2)} MB / ~${((est.quota || 0) / 1048576).toFixed(0)} MB`);
        } else {
          print('IndexedDB + localStorage active (storage.estimate unavailable)');
        }
        break;
      }
      case 'calc': {
        const expr = args.slice(1).join(' ');
        if (!/^[0-9+\-*/().%\s]+$/.test(expr)) return print('calc: numeric expressions only', '#f87171');
        try {
          const res = Function(`"use strict"; return (${expr});`)();
          print(String(res), '#34d399');
        } catch {
          print('calc: invalid expression', '#f87171');
        }
        break;
      }
      case 'date':
        print(new Date().toString());
        break;
      case 'whoami':
        print(sysState.prefs.guestMode ? 'guest' : sysState.prefs.userName);
        break;
      case 'uname':
        print(`Zenith OS ${sysState.prefs.installedUpdateVersion || '28.0.0'} Web-Kernel`);
        break;
      case 'history':
        print(cmdHistory.slice().reverse().map((c, i) => `${i + 1}  ${c}`).join('\n'));
        break;
      case 'lumina':
      case 'zenith':
      case 'neofetch':
        print(
          `   /\\      ${sysState.prefs.userName}@zenith\n  /  \\     OS: Zenith OS ${sysState.prefs.installedUpdateVersion || '28.0.0'}\n / /\\ \\    Storage: IndexedDB + localStorage\n/_/  \\_\\   Theme: ${sysState.prefs.theme} | ${sysState.getActiveSpaceName()}`,
          '#38bdf8'
        );
        break;
      default:
        print(`zsh: command not found: ${cmd}`, '#f87171');
    }
  }

  root.addEventListener('click', () => input.focus());
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const val = input.value;
      input.value = '';
      runCommand(val);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (histIdx < cmdHistory.length - 1) {
        histIdx += 1;
        input.value = cmdHistory[histIdx];
      }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (histIdx > 0) {
        histIdx -= 1;
        input.value = cmdHistory[histIdx];
      } else {
        histIdx = -1;
        input.value = '';
      }
    }
  });

  updatePrompt();
  setTimeout(() => input.focus(), 50);
}

function tokenize(str) {
  const tokens = [];
  const regex = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = regex.exec(str))) {
    tokens.push(m[1] ?? m[2] ?? m[3]);
  }
  return tokens;
}
