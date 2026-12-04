import { vfs, ROOT_IDS } from '../core/fs.js';
import { bus } from '../core/events.js';
import { sysState } from '../core/state.js';
import { prefsStorage } from '../core/storage.js';
import {
  getActivePickerSession,
  completePickerSession,
  cancelPickerSession,
  setWallpaperFromImage,
  openHandoffSheet,
} from '../core/interconnect.js';
import { dialogService } from '../core/dialogs.js';

const PHOTO_META_KEY = 'aether_photo_meta_v1';

export function mountPhotos(container, winObj, launchContext) {
  let photos = [];
  let selectedPhoto = null;
  let fullScreen = false;
  let activeAlbum = 'all'; // 'all' | 'favorites' | custom album name
  let meta = prefsStorage.get(PHOTO_META_KEY, { favorites: [], albums: ['Nature', 'Workspace'], itemAlbums: {} });
  let editState = defaultEdit();
  let pendingNodeId = launchContext?.nodeId || null;

  function saveMeta() {
    prefsStorage.set(PHOTO_META_KEY, meta);
  }

  function defaultEdit() {
    return { brightness: 100, contrast: 100, saturate: 100, grayscale: 0, sepia: 0, rotate: 0, flipH: false };
  }

  async function loadPhotos() {
    const all = await vfs.listAll();
    photos = all.filter((n) => n.type === 'file' && n.mime?.startsWith('image/') && n.parentId !== ROOT_IDS.TRASH);
    if (pendingNodeId) {
      selectedPhoto = photos.find((p) => p.id === pendingNodeId) || null;
      pendingNodeId = null;
      editState = defaultEdit();
    } else if (selectedPhoto) {
      selectedPhoto = photos.find((p) => p.id === selectedPhoto.id) || null;
    }
    render();
  }

  function getFilteredPhotos() {
    if (activeAlbum === 'all') return photos;
    if (activeAlbum === 'favorites') return photos.filter((p) => meta.favorites.includes(p.id));
    return photos.filter((p) => meta.itemAlbums[p.id] === activeAlbum);
  }

  function render() {
    const picker = getActivePickerSession('photos');
    if (selectedPhoto && fullScreen) {
      renderFullScreenViewer();
      return;
    }

    if (!selectedPhoto) {
      const list = getFilteredPhotos();
      winObj.setTitle(`Photos — ${activeAlbum === 'all' ? 'All Photos' : activeAlbum} (${list.length})`);
      container.innerHTML = `
        <div class="app-shell responsive-collapse" style="height:100%;">
          <aside class="app-sidebar" style="width:185px;">
            <div class="sidebar-section-label">Library</div>
            <button class="sidebar-item ${activeAlbum === 'all' ? 'active' : ''}" data-alb="all">All Photos (${photos.length})</button>
            <button class="sidebar-item ${activeAlbum === 'favorites' ? 'active' : ''}" data-alb="favorites">Favorites (${meta.favorites.filter((id) => photos.some((p) => p.id === id)).length})</button>
            <div class="sidebar-section-label" style="display:flex; justify-content:space-between; align-items:center;">
              <span>Albums</span>
              <button class="btn btn-secondary" id="ph-new-album" style="padding:1px 7px; min-height:20px; font-size:11px;">+</button>
            </div>
            ${meta.albums
              .map(
                (a) =>
                  `<button class="sidebar-item ${activeAlbum === a ? 'active' : ''}" data-alb="${escapeHtml(a)}">${escapeHtml(a)}</button>`
              )
              .join('')}
          </aside>
          <div class="app-main">
            <div class="app-toolbar" style="justify-content:space-between;">
              <strong>${activeAlbum === 'all' ? 'All Photos' : activeAlbum === 'favorites' ? 'Favorites' : escapeHtml(activeAlbum)}</strong>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <button class="btn btn-secondary" id="photos-open-wall-settings">Wallpaper Settings ↗</button>
                <button class="btn btn-primary" id="photos-import">Import Photo</button>
                <input type="file" accept="image/*" multiple id="photos-file-in" class="hidden" />
              </div>
            </div>
            ${
              picker
                ? `<div class="picker-banner">
                     <span><strong>Wallpaper Picker Active:</strong> ${escapeHtml(picker.label)}</span>
                     <button class="btn btn-secondary" id="ph-cancel-picker" style="min-height:24px;padding:2px 10px;font-size:11.5px;">Cancel Picker</button>
                   </div>`
                : ''
            }
            <div class="app-scroll">
              ${
                list.length === 0
                  ? '<p style="color:var(--text-secondary);">No photos in this album. Import photos or assign images to albums.</p>'
                  : `<div class="photos-grid">${list
                      .map((p) => {
                        const isFav = meta.favorites.includes(p.id);
                        return `
                        <div style="position:relative;">
                          <button class="photo-tile" data-id="${p.id}" title="${escapeHtml(p.name)}" style="width:100%;">
                            <img src="${escapeHtml(p.content)}" alt="${escapeHtml(p.name)}" />
                          </button>
                          <button class="ph-fav-badge" data-fav-id="${p.id}" title="Toggle Favorite" style="position:absolute; top:6px; right:6px; border:none; border-radius:999px; width:26px; height:26px; background:rgba(0,0,0,0.55); color:${isFav ? '#fb7185' : '#fff'}; cursor:pointer;">${isFav ? '♥' : '♡'}</button>
                          <button class="ph-wall-badge" data-wall-id="${p.id}" title="Set as Desktop Wallpaper" style="position:absolute; bottom:6px; right:6px; border:none; border-radius:999px; padding:3px 8px; font-size:10px; font-weight:700; background:rgba(10,132,255,0.88); color:#fff; cursor:pointer;">${picker ? 'Use' : 'Wallpaper'}</button>
                        </div>`;
                      })
                      .join('')}</div>`
              }
            </div>
          </div>
        </div>
      `;

      container.querySelector('#ph-cancel-picker')?.addEventListener('click', () => {
        if (picker) cancelPickerSession(picker.id);
        render();
      });
      container.querySelector('#photos-open-wall-settings').addEventListener('click', () => {
        bus.emit('app:launch', { appId: 'settings', context: { tab: 'wallpaper' } });
      });

      container.querySelectorAll('[data-alb]').forEach((b) =>
        b.addEventListener('click', () => {
          activeAlbum = b.dataset.alb;
          render();
        })
      );
      container.querySelector('#ph-new-album').addEventListener('click', async () => {
        const name = await dialogService.prompt({
          title: 'New Photo Album',
          message: 'Enter a name for the new album:',
          defaultValue: 'Travel',
          placeholder: 'Album name',
        });
        if (name && name.trim() && !meta.albums.includes(name.trim())) {
          meta.albums.push(name.trim());
          saveMeta();
          activeAlbum = name.trim();
          render();
        }
      });

      const fi = container.querySelector('#photos-file-in');
      container.querySelector('#photos-import').addEventListener('click', () => fi.click());
      fi.addEventListener('change', async () => {
        if (fi.files?.length) {
          const added = await vfs.importBrowserFiles(fi.files, ROOT_IDS.PICTURES);
          if (activeAlbum !== 'all' && activeAlbum !== 'favorites') {
            for (const n of added) meta.itemAlbums[n.id] = activeAlbum;
            saveMeta();
          }
          loadPhotos();
        }
      });

      container.querySelectorAll('.photo-tile').forEach((tile) => {
        tile.addEventListener('click', async () => {
          const picked = photos.find((p) => p.id === tile.dataset.id) || null;
          if (!picked) return;
          if (picker) {
            await completePickerSession(picker.id, { src: picked.content, name: picked.name, nodeId: picked.id });
            return;
          }
          selectedPhoto = picked;
          editState = defaultEdit();
          render();
        });
      });

      container.querySelectorAll('[data-wall-id]').forEach((btn) => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const picked = photos.find((p) => p.id === btn.dataset.wallId);
          if (!picked) return;
          if (picker) {
            await completePickerSession(picker.id, { src: picked.content, name: picked.name, nodeId: picked.id });
          } else {
            await setWallpaperFromImage({ src: picked.content, name: picked.name, nodeId: picked.id, sourceApp: 'photos' });
          }
        });
      });

      container.querySelectorAll('[data-fav-id]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          toggleFav(btn.dataset.favId);
        });
      });
      return;
    }

    const isFav = meta.favorites.includes(selectedPhoto.id);
    const currentAlbum = meta.itemAlbums[selectedPhoto.id] || '';

    winObj.setTitle(`Photos — ${selectedPhoto.name}`);
    container.innerHTML = `
      <div class="app-shell responsive-collapse" style="height:100%;">
        <div class="app-main">
          <div class="app-toolbar" style="justify-content:space-between;">
            <button class="btn btn-secondary" id="ph-back">← Library</button>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              <button class="btn btn-primary" id="ph-set-wall">Set Wallpaper</button>
              <button class="btn btn-secondary" id="ph-set-space-wall">Space Wallpaper</button>
              <button class="btn btn-secondary" id="ph-fullscreen">Full View</button>
              <button class="btn btn-secondary" id="ph-fav-btn">${isFav ? '♥ Favorited' : '♡ Favorite'}</button>
              <button class="btn btn-secondary" id="ph-rotate">Rotate 90°</button>
              <button class="btn btn-secondary" id="ph-flip">Flip</button>
              <button class="btn btn-secondary" id="ph-reset">Reset</button>
              <button class="btn btn-secondary" id="ph-open-paint">Paint</button>
              <button class="btn btn-secondary" id="ph-open-movie">Movie Studio</button>
              <button class="btn btn-secondary" id="ph-share">Send To...</button>
              <button class="btn btn-secondary" id="ph-save">Save Copy</button>
              <button class="btn btn-primary" id="ph-save-orig" title="Update original VFS file">Save Original</button>
              <button class="btn btn-danger" id="ph-delete">Delete</button>
            </div>
          </div>
          <div class="photo-editor-stage">
            <canvas id="ph-canvas"></canvas>
          </div>
        </div>
        <aside class="app-sidebar" style="width:220px; border-right:none; border-left:1px solid var(--divider); gap:10px;">
          <div class="sidebar-section-label">Organize</div>
          <select class="app-input" id="ph-album-select">
            <option value="">No Album</option>
            ${meta.albums.map((a) => `<option value="${escapeHtml(a)}" ${currentAlbum === a ? 'selected' : ''}>${escapeHtml(a)}</option>`).join('')}
          </select>
          <div class="sidebar-section-label">Adjustments</div>
          ${sliderRow('Brightness', 'brightness', 40, 180, editState.brightness)}
          ${sliderRow('Contrast', 'contrast', 40, 180, editState.contrast)}
          ${sliderRow('Saturation', 'saturate', 0, 200, editState.saturate)}
          ${sliderRow('Sepia', 'sepia', 0, 100, editState.sepia)}
          ${sliderRow('Grayscale', 'grayscale', 0, 100, editState.grayscale)}
        </aside>
      </div>
    `;

    const canvas = container.querySelector('#ph-canvas');
    const ctx = canvas.getContext('2d');
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => drawEdited(img, canvas, ctx);
    img.src = selectedPhoto.content;

    container.querySelector('#ph-back').addEventListener('click', () => {
      selectedPhoto = null;
      render();
    });
    container.querySelector('#ph-set-wall').addEventListener('click', async () => {
      const src = canvas.width ? canvas.toDataURL('image/jpeg', 0.92) : selectedPhoto.content;
      if (picker) {
        await completePickerSession(picker.id, { src, name: selectedPhoto.name, nodeId: selectedPhoto.id });
      } else {
        await setWallpaperFromImage({ src, name: selectedPhoto.name, nodeId: selectedPhoto.id, sourceApp: 'photos' });
      }
    });
    container.querySelector('#ph-set-space-wall').addEventListener('click', async () => {
      const src = canvas.width ? canvas.toDataURL('image/jpeg', 0.92) : selectedPhoto.content;
      await setWallpaperFromImage({
        src,
        name: selectedPhoto.name,
        nodeId: selectedPhoto.id,
        sourceApp: 'photos',
        spaceId: sysState.prefs.activeSpace,
      });
    });
    container.querySelector('#ph-open-paint').addEventListener('click', () => {
      bus.emit('app:launch', { appId: 'sketchpad', context: { nodeId: selectedPhoto.id } });
    });
    container.querySelector('#ph-open-movie').addEventListener('click', () => {
      bus.emit('app:launch', { appId: 'moviestudio', context: { addNodeId: selectedPhoto.id } });
    });
    container.querySelector('#ph-share').addEventListener('click', () => {
      const src = canvas.width ? canvas.toDataURL('image/jpeg', 0.92) : selectedPhoto.content;
      openHandoffSheet({ sourceApp: 'photos', nodeId: selectedPhoto.id, title: selectedPhoto.name, imageSrc: src });
    });
    container.querySelector('#ph-fullscreen').addEventListener('click', () => {
      fullScreen = true;
      render();
    });
    container.querySelector('#ph-fav-btn').addEventListener('click', () => toggleFav(selectedPhoto.id));
    container.querySelector('#ph-album-select').addEventListener('change', (e) => {
      if (e.target.value) meta.itemAlbums[selectedPhoto.id] = e.target.value;
      else delete meta.itemAlbums[selectedPhoto.id];
      saveMeta();
    });
    container.querySelector('#ph-rotate').addEventListener('click', () => {
      editState.rotate = (editState.rotate + 90) % 360;
      drawEdited(img, canvas, ctx);
    });
    container.querySelector('#ph-flip').addEventListener('click', () => {
      editState.flipH = !editState.flipH;
      drawEdited(img, canvas, ctx);
    });
    container.querySelector('#ph-reset').addEventListener('click', () => {
      editState = defaultEdit();
      render();
    });
    container.querySelector('#ph-save').addEventListener('click', async () => {
      const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
      const base = selectedPhoto.name.replace(/\.[^.]+$/, '');
      const newName = `${base}_edited.jpg`;
      await vfs.createFile(ROOT_IDS.PICTURES, newName, dataUrl, 'image/jpeg');
      sysState.pushNotification('Photos', `Saved "${newName}" to Pictures.`, { appId: 'photos' });
      loadPhotos();
    });
    container.querySelector('#ph-save-orig')?.addEventListener('click', async () => {
      const targetMime = (selectedPhoto.mime || '').includes('png') ? 'image/png' : 'image/jpeg';
      const dataUrl = canvas.toDataURL(targetMime, 0.92);
      await vfs.updateFile(selectedPhoto.id, { content: dataUrl, mime: targetMime });
      sysState.showToast('Photos', `Updated original "${selectedPhoto.name}".`);
      sysState.pushNotification('Photos', `Saved edits back to "${selectedPhoto.name}".`, { appId: 'photos', context: { nodeId: selectedPhoto.id } });
      editState = defaultEdit();
      loadPhotos();
    });
    container.querySelector('#ph-delete').addEventListener('click', async () => {
      await vfs.deleteNode(selectedPhoto.id, false);
      sysState.pushNotification('Photos', `Moved "${selectedPhoto.name}" to Trash.`, { appId: 'finder', context: { folderId: ROOT_IDS.TRASH } });
      selectedPhoto = null;
      loadPhotos();
    });

    container.querySelectorAll('[data-edit-key]').forEach((input) => {
      input.addEventListener('input', () => {
        editState[input.dataset.editKey] = Number(input.value);
        drawEdited(img, canvas, ctx);
      });
    });
  }

  function renderFullScreenViewer() {
    const list = getFilteredPhotos();
    const idx = list.findIndex((p) => p.id === selectedPhoto.id);
    winObj.setTitle(`Photos — ${selectedPhoto.name} (Full View)`);
    container.innerHTML = `
      <div style="flex:1; display:flex; flex-direction:column; background:#05070c; color:#fff; height:100%;">
        <div class="app-toolbar" style="justify-content:space-between; background:rgba(0,0,0,0.45); border-color:rgba(255,255,255,0.12);">
          <button class="btn btn-secondary" id="fs-exit">Exit Full View</button>
          <span style="font-size:13px; font-weight:600;">${escapeHtml(selectedPhoto.name)} (${idx + 1}/${list.length})</span>
          <div style="display:flex; gap:6px;">
            <button class="btn btn-primary" id="fs-wall">Set Wallpaper</button>
            <button class="btn btn-secondary" id="fs-share">Send To...</button>
            <button class="btn btn-secondary" id="fs-prev" ${idx <= 0 ? 'disabled' : ''}>← Prev</button>
            <button class="btn btn-secondary" id="fs-next" ${idx >= list.length - 1 ? 'disabled' : ''}>Next →</button>
          </div>
        </div>
        <div class="photo-editor-stage" style="background:#05070c;">
          <img src="${escapeHtml(selectedPhoto.content)}" alt="${escapeHtml(selectedPhoto.name)}" style="max-width:100%; max-height:100%;" />
        </div>
      </div>
    `;
    container.querySelector('#fs-exit').addEventListener('click', () => {
      fullScreen = false;
      render();
    });
    container.querySelector('#fs-wall').addEventListener('click', () => {
      setWallpaperFromImage({ src: selectedPhoto.content, name: selectedPhoto.name, nodeId: selectedPhoto.id, sourceApp: 'photos' });
    });
    container.querySelector('#fs-share').addEventListener('click', () => {
      openHandoffSheet({ sourceApp: 'photos', nodeId: selectedPhoto.id, title: selectedPhoto.name, imageSrc: selectedPhoto.content });
    });
    container.querySelector('#fs-prev').addEventListener('click', () => {
      if (idx > 0) {
        selectedPhoto = list[idx - 1];
        render();
      }
    });
    container.querySelector('#fs-next').addEventListener('click', () => {
      if (idx < list.length - 1) {
        selectedPhoto = list[idx + 1];
        render();
      }
    });
  }

  function toggleFav(id) {
    if (meta.favorites.includes(id)) {
      meta.favorites = meta.favorites.filter((x) => x !== id);
    } else {
      meta.favorites.push(id);
    }
    saveMeta();
    render();
  }

  function drawEdited(img, canvas, ctx) {
    const rot = editState.rotate;
    const swap = rot === 90 || rot === 270;
    const w = img.naturalWidth || 800;
    const h = img.naturalHeight || 600;
    const maxDim = 1280;
    const scale = Math.min(1, maxDim / Math.max(w, h));
    const dw = Math.round(w * scale);
    const dh = Math.round(h * scale);

    canvas.width = swap ? dh : dw;
    canvas.height = swap ? dw : dh;

    ctx.save();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.filter = `brightness(${editState.brightness}%) contrast(${editState.contrast}%) saturate(${editState.saturate}%) sepia(${editState.sepia}%) grayscale(${editState.grayscale}%)`;
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((rot * Math.PI) / 180);
    ctx.scale(editState.flipH ? -1 : 1, 1);
    ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
    ctx.restore();
  }

  function sliderRow(label, key, min, max, val) {
    return `
      <label style="display:flex; flex-direction:column; gap:3px; font-size:12px;">
        <span>${label}</span>
        <input type="range" class="cc-range" min="${min}" max="${max}" value="${val}" data-edit-key="${key}" />
      </label>
    `;
  }

  const offFs = bus.on('fs:changed', () => {
    if (!selectedPhoto) loadPhotos();
  });
  const offPicker = bus.on('picker:changed', () => render());
  loadPhotos();
  return {
    cleanup: () => {
      offFs();
      offPicker();
    },
    onContext: (ctx) => {
      if (ctx?.nodeId) {
        pendingNodeId = ctx.nodeId;
        fullScreen = false;
        loadPhotos();
      }
    },
    onGetHandoff: () => ({
      sourceApp: 'photos',
      nodeId: selectedPhoto?.id || null,
      title: selectedPhoto?.name || 'Photos Library',
      imageSrc: selectedPhoto?.content || undefined,
    }),
  };
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
