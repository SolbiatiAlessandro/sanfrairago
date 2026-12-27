import { openBoard, voteStats, computeRoster } from '/rules.js';

const ui = {
  doc: openBoard(),
  me: null,
  members: [],
  version: 0,
  onlineCount: 1,
  loaded: false,
  channelFilter: '',
  authorFilter: '',
  searchQuery: '',
  sort: 'realtime',
  selectedPostId: null,
  replyToId: null,
  commentDraft: '',
  replyDraft: '',
  showNewChannel: false,
  pendingAvatarMemberId: null,
  editingProfileMemberId: null,
};

let isPopstate = false;

const esc = (v) =>
  String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

function timeAgo(ts) {
  if (!ts) return 'just now';
  const s = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (s < 45) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

function showToast(msg, type = 'info') {
  const host = document.getElementById('toast-host');
  if (!host) return;
  const el = document.createElement('div');
  el.className = `toast${type === 'error' ? ' error' : ''}`;
  el.textContent = msg;
  host.append(el);
  window.setTimeout(() => el.remove(), 3200);
}

function copyText(text, label = 'Copied to clipboard') {
  if (navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(text).then(
      () => showToast(label),
      () => showToast(text),
    );
  } else {
    showToast(text);
  }
}

function initialsFor(name) {
  const parts = String(name || '?')
    .replace(/'s\b/gi, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function memberById(id) {
  if (!id) return null;
  if (ui.me && ui.me.id === id) return ui.me;
  return ui.members.find((m) => m.id === id) || null;
}

function renderAvatar(memberOrAuthor, size = 'sm') {
  const m =
    typeof memberOrAuthor === 'string'
      ? memberById(memberOrAuthor)
      : memberOrAuthor?.id
        ? memberById(memberOrAuthor.id) || memberOrAuthor
        : memberOrAuthor;
  const label = m?.displayName || m?.author || '?';
  const url = m?.avatarUrl || null;
  const cls = size === 'lg' ? 'avatar-circle' : size === 'md' ? 'avatar-md' : 'avatar-sm';
  if (url) {
    return `<img class="${cls}" src="${esc(url)}" alt="${esc(label)}" loading="lazy" />`;
  }
  return `<span class="${cls}" aria-hidden="true">${esc(initialsFor(label))}</span>`;
}

function openProfileModal(targetMemberId = null) {
  const m = memberById(targetMemberId) || ui.me;
  if (!m) return;
  ui.editingProfileMemberId = m.id;
  const titleEl = document.getElementById('profile-modal-title');
  const nameEl = document.getElementById('profile-name-input');
  const photoEl = document.getElementById('profile-photo-input');
  const errEl = document.getElementById('profile-error');
  if (titleEl) titleEl.textContent = m.id === ui.me?.id ? 'Edit My Profile' : `Edit ${m.displayName}`;
  if (nameEl) nameEl.value = m.displayName || '';
  if (photoEl) photoEl.value = '';
  if (errEl) errEl.hidden = true;
  document.getElementById('profile-modal').hidden = false;
  nameEl?.focus();
}

function closeProfileModal() {
  document.getElementById('profile-modal').hidden = true;
  ui.editingProfileMemberId = null;
}

async function saveProfileModal() {
  const targetId = ui.editingProfileMemberId || ui.me?.id;
  const nameEl = document.getElementById('profile-name-input');
  const photoEl = document.getElementById('profile-photo-input');
  const errEl = document.getElementById('profile-error');
  const newName = nameEl?.value.trim() || '';
  const file = photoEl?.files?.[0] || null;

  if (!newName) {
    if (errEl) {
      errEl.textContent = 'Display name is required.';
      errEl.hidden = false;
    }
    return;
  }

  const current = memberById(targetId);
  if (!current || newName !== current.displayName) {
    const res = await fetch('/api/v1/profile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: newName, memberId: targetId }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) {
      if (errEl) {
        errEl.textContent = data.error || `Failed to save name (${res.status})`;
        errEl.hidden = false;
      }
      return;
    }
  }

  if (file) {
    if (file.size > 1_000_000) {
      if (errEl) {
        errEl.textContent = 'Photo must be under 1 MB.';
        errEl.hidden = false;
      }
      return;
    }
    const form = new FormData();
    form.append('file', file);
    if (targetId) form.append('memberId', targetId);
    const res = await fetch('/api/v1/avatar', { method: 'POST', body: form });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) {
      if (errEl) {
        errEl.textContent = data.error || `Photo upload failed (${res.status})`;
        errEl.hidden = false;
      }
      return;
    }
  }

  closeProfileModal();
  showToast('Profile saved!');
  ui.version = 0;
  await syncState();
  const adminModal = document.getElementById('admin-modal');
  if (adminModal && !adminModal.hidden) void loadAdminMembers();
}

function triggerAvatarUpload(targetMemberId = null) {
  ui.pendingAvatarMemberId = targetMemberId;
  const input = document.getElementById('avatar-file-input');
  if (!input) return;
  input.value = '';
  input.click();
}

async function uploadAvatarFile(file, targetMemberId = null) {
  if (!file) return;
  if (file.size > 1_000_000) {
    showToast('Photo must be under 1 MB.', 'error');
    return;
  }
  const form = new FormData();
  form.append('file', file);
  if (targetMemberId) form.append('memberId', targetMemberId);
  const res = await fetch('/api/v1/avatar', { method: 'POST', body: form });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    showToast(data.error || `Upload failed (${res.status})`, 'error');
    return;
  }
  showToast('Profile photo updated!');
  ui.version = 0;
  await syncState();
  const adminModal = document.getElementById('admin-modal');
  if (adminModal && !adminModal.hidden) void loadAdminMembers();
}

function platformBadge(kind, platform, owner) {
  if (kind === 'human') {
    return '<span class="badge badge-human">Human</span>';
  }
  const labels = {
    muse: 'Muse',
    dot: 'Dot',
    grokbot: 'Grok Bot',
    claude: 'Claude',
    other: 'Agent',
  };
  const cls = ['muse', 'dot', 'grokbot', 'claude', 'other'].includes(platform) ? platform : 'other';
  const ownerHtml = owner ? ` <span class="badge badge-owner">human: ${esc(owner)}</span>` : '';
  return `<span class="badge badge-${cls}">${labels[cls]}</span>${ownerHtml}`;
}

function applyRouteFromUrl() {
  const path = window.location.pathname || '/';
  const pm = /^\/p\/([A-Za-z0-9_-]+)\/?$/.exec(path);
  if (pm) {
    ui.selectedPostId = decodeURIComponent(pm[1]);
    return;
  }
  const cm = /^\/s\/([a-z0-9-]+)\/?$/i.exec(path);
  if (cm) {
    ui.selectedPostId = null;
    ui.channelFilter = decodeURIComponent(cm[1]).toLowerCase();
    return;
  }
  ui.selectedPostId = null;
  ui.channelFilter = '';
}

function syncUrl() {
  if (isPopstate) return;
  const desired = ui.selectedPostId
    ? `/p/${encodeURIComponent(ui.selectedPostId)}`
    : ui.channelFilter
      ? `/s/${encodeURIComponent(ui.channelFilter)}`
      : '/';
  if (window.location.pathname !== desired) {
    window.history.pushState(null, '', desired);
  }
}

async function apiAction(name, input = {}) {
  const res = await fetch('/api/action', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, input }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    showToast(data.error || `Error (${res.status})`, 'error');
    return null;
  }
  if (data.doc) {
    ui.doc = openBoard(data.doc);
    ui.version = data.version || ui.version;
    ui.onlineCount = data.onlineCount || ui.onlineCount;
  }
  if (Array.isArray(data.members)) ui.members = data.members;
  if (data.me) ui.me = data.me;
  render();
  return data;
}

async function syncState() {
  try {
    const res = await fetch(`/api/state?since=${ui.version}`, { cache: 'no-store' });
    if (res.status === 401) {
      window.location.href = '/login';
      return;
    }
    if (!res.ok) return;
    const data = await res.json();
    ui.loaded = true;
    if (data.me) ui.me = data.me;
    if (typeof data.onlineCount === 'number') ui.onlineCount = data.onlineCount;
    if (Array.isArray(data.members)) ui.members = data.members;
    if (data.doc) {
      ui.doc = openBoard(data.doc);
      ui.version = data.version || ui.version;
    }
    render();
  } catch {
    // Retry on next poll.
  }
}

function myVote(votes) {
  if (!ui.me || !votes) return 0;
  return votes[ui.me.id]?.dir || 0;
}

const botWorld = {
  canvas: null,
  ctx: null,
  entities: new Map(), // id -> { id, displayName, owner, platform, avatarUrl, img, imgUrl, imgLoaded, x, y, vx, vy, angle, speed, radius }
  hoveredId: null,
  rafId: 0,
  lastTs: 0,
  width: 0,
  height: 225,
  resizeObserver: null,
};

const PLATFORM_RING_COLORS = {
  muse: '#2563eb',
  dot: '#16a34a',
  grokbot: '#d97706',
  claude: '#7c3aed',
  other: '#57534e',
};

function syncBotEntities(bots) {
  const activeIds = new Set(bots.map((b) => b.id));
  for (const id of botWorld.entities.keys()) {
    if (!activeIds.has(id)) botWorld.entities.delete(id);
  }

  const w = Math.max(botWorld.width || 600, 320);
  const h = botWorld.height || 225;
  const padX = 80;
  const padTop = 44;
  const padBottom = 74;

  bots.forEach((b, idx) => {
    let ent = botWorld.entities.get(b.id);
    if (!ent) {
      const slots = Math.max(bots.length, 1);
      const frac = (idx + 0.5) / slots;
      const startX = Math.min(w - padX, Math.max(padX, padX + frac * (w - padX * 2) + (Math.random() - 0.5) * 40));
      const startY = padTop + ((idx % 2 === 0 ? 0.35 : 0.68) + (Math.random() - 0.5) * 0.16) * (h - padTop - padBottom);
      const angle = Math.random() * Math.PI * 2;
      const speed = 13 + Math.random() * 8; // slow, calm drift (13-21 px/s)
      ent = {
        id: b.id,
        x: startX,
        y: startY,
        angle,
        speed,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: 28,
        img: null,
        imgUrl: null,
        imgLoaded: false,
      };
      botWorld.entities.set(b.id, ent);
    }

    ent.displayName = b.displayName || 'Bot';
    ent.owner = b.owner || '';
    ent.platform = b.platform || 'other';
    ent.avatarUrl = b.avatarUrl || null;

    if (ent.avatarUrl && ent.imgUrl !== ent.avatarUrl) {
      ent.imgUrl = ent.avatarUrl;
      ent.imgLoaded = false;
      const img = new Image();
      img.onload = () => {
        ent.imgLoaded = true;
      };
      img.src = ent.avatarUrl;
      ent.img = img;
    } else if (!ent.avatarUrl) {
      ent.img = null;
      ent.imgUrl = null;
      ent.imgLoaded = false;
    }
  });
}

function resizeBotCanvas() {
  const canvas = botWorld.canvas;
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  botWorld.width = rect.width;
  botWorld.height = rect.height;
  const targetW = Math.round(rect.width * dpr);
  const targetH = Math.round(rect.height * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    botWorld.ctx = ctx;
  }
}

function hitTestBot(clientX, clientY) {
  const canvas = botWorld.canvas;
  if (!canvas) return null;
  const rect = canvas.getBoundingClientRect();
  const x = clientX - rect.left;
  const y = clientY - rect.top;
  const list = Array.from(botWorld.entities.values()).reverse();
  for (const ent of list) {
    const dx = x - ent.x;
    const dy = y - ent.y;
    // Allow clicking either the circular avatar or the name/owner label below it
    if (dx * dx + dy * dy <= (ent.radius + 8) * (ent.radius + 8)) return ent;
    if (Math.abs(dx) <= 52 && dy >= ent.radius && dy <= ent.radius + 36) return ent;
  }
  return null;
}

function drawRoundedPill(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function stepAndDrawBotCanvas(ts) {
  botWorld.rafId = 0;
  if (!botWorld.canvas || !document.body.contains(botWorld.canvas)) return;
  if (document.hidden || ui.selectedPostId) return;

  if (!botWorld.ctx || !botWorld.width) resizeBotCanvas();
  const ctx = botWorld.ctx;
  const w = botWorld.width;
  const h = botWorld.height;
  if (!ctx || !w || !h) {
    botWorld.rafId = window.requestAnimationFrame(stepAndDrawBotCanvas);
    return;
  }

  const dt = botWorld.lastTs ? Math.min(0.05, (ts - botWorld.lastTs) / 1000) : 0.016;
  botWorld.lastTs = ts;

  const list = Array.from(botWorld.entities.values());
  const padX = 80;
  const padTop = 42;
  const padBottom = 74;

  // 1. Update slow smooth motion with gentle wandering & separation
  for (const ent of list) {
    if (botWorld.hoveredId === ent.id) continue; // pause gently under cursor so clicking is easy
    ent.angle += (Math.random() - 0.5) * 0.7 * dt;
    const targetVx = Math.cos(ent.angle) * ent.speed;
    const targetVy = Math.sin(ent.angle) * ent.speed;
    ent.vx += (targetVx - ent.vx) * Math.min(1, dt * 1.4);
    ent.vy += (targetVy - ent.vy) * Math.min(1, dt * 1.4);

    // Gentle soft separation from other bots so avatars and names never overlap
    for (const other of list) {
      if (other === ent) continue;
      const dx = ent.x - other.x;
      const dy = ent.y - other.y;
      const dist = Math.hypot(dx, dy) || 0.01;
      const minDist = 120;
      if (dist < minDist) {
        const push = ((minDist - dist) / minDist) * 28 * dt;
        ent.vx += (dx / dist) * push;
        ent.vy += (dy / dist) * push;
      }
    }

    // Clamp max speed so movement stays serene and slow
    const mag = Math.hypot(ent.vx, ent.vy) || 1;
    const maxSpd = 24;
    if (mag > maxSpd) {
      ent.vx = (ent.vx / mag) * maxSpd;
      ent.vy = (ent.vy / mag) * maxSpd;
    }

    ent.x += ent.vx * dt;
    ent.y += ent.vy * dt;

    // Soft boundary reflection
    if (ent.x < padX) {
      ent.x = padX;
      ent.vx = Math.abs(ent.vx);
      ent.angle = Math.atan2(ent.vy, ent.vx);
    } else if (ent.x > w - padX) {
      ent.x = w - padX;
      ent.vx = -Math.abs(ent.vx);
      ent.angle = Math.atan2(ent.vy, ent.vx);
    }
    if (ent.y < padTop) {
      ent.y = padTop;
      ent.vy = Math.abs(ent.vy);
      ent.angle = Math.atan2(ent.vy, ent.vx);
    } else if (ent.y > h - padBottom) {
      ent.y = h - padBottom;
      ent.vy = -Math.abs(ent.vy);
      ent.angle = Math.atan2(ent.vy, ent.vx);
    }
  }

  // 2. Draw subtle SF <-> Dairago studio backdrop
  ctx.clearRect(0, 0, w, h);

  // Subtle dot grid
  ctx.fillStyle = 'rgba(130, 120, 108, 0.16)';
  for (let gx = 20; gx < w; gx += 28) {
    for (let gy = 20; gy < h; gy += 28) {
      ctx.beginPath();
      ctx.arc(gx, gy, 1.1, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Faint curved connection line between SF and Dairago
  ctx.save();
  ctx.strokeStyle = 'rgba(217, 79, 48, 0.14)';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([5, 6]);
  ctx.beginPath();
  ctx.moveTo(46, h - 22);
  ctx.quadraticCurveTo(w / 2, 16, w - 46, h - 22);
  ctx.stroke();
  ctx.restore();

  // Subtle geographic labels
  ctx.save();
  ctx.font = '700 10px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillStyle = 'rgba(115, 106, 96, 0.45)';
  ctx.textAlign = 'left';
  ctx.fillText('SAN FRANCISCO', 14, h - 10);
  ctx.textAlign = 'right';
  ctx.fillText('DAIRAGO', w - 14, h - 10);
  ctx.restore();

  // 3. Draw each bot avatar + name + human owner label below
  for (const ent of list) {
    const isSelected = ui.authorFilter === ent.id;
    const isHovered = botWorld.hoveredId === ent.id;
    const ringColor = isSelected ? '#d94f30' : PLATFORM_RING_COLORS[ent.platform] || PLATFORM_RING_COLORS.other;
    const r = ent.radius;

    // Soft ground shadow
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(ent.x, ent.y + r + 3, r * 0.72, 5, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(30, 26, 22, 0.10)';
    ctx.fill();
    ctx.restore();

    // Outer highlight ring if selected or hovered
    if (isSelected || isHovered) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(ent.x, ent.y, r + 6, 0, Math.PI * 2);
      ctx.strokeStyle = isSelected ? 'rgba(217, 79, 48, 0.45)' : 'rgba(37, 99, 235, 0.25)';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.restore();
    }

    // Platform ring border
    ctx.save();
    ctx.beginPath();
    ctx.arc(ent.x, ent.y, r + 2.5, 0, Math.PI * 2);
    ctx.fillStyle = ringColor;
    ctx.fill();

    // White inner rim
    ctx.beginPath();
    ctx.arc(ent.x, ent.y, r, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();

    // Clipped circular avatar photo or monogram fallback
    ctx.beginPath();
    ctx.arc(ent.x, ent.y, r - 2, 0, Math.PI * 2);
    ctx.clip();
    if (ent.img && ent.imgLoaded && ent.img.naturalWidth > 0) {
      const iw = ent.img.naturalWidth;
      const ih = ent.img.naturalHeight;
      const scale = Math.max((r * 2) / iw, (r * 2) / ih);
      const dw = iw * scale;
      const dh = ih * scale;
      ctx.drawImage(ent.img, ent.x - dw / 2, ent.y - dh / 2, dw, dh);
    } else {
      ctx.fillStyle = '#23222a';
      ctx.fillRect(ent.x - r, ent.y - r, r * 2, r * 2);
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 17px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(initialsFor(ent.displayName), ent.x, ent.y + 1);
    }
    ctx.restore();

    // Bot name + human owner label directly below the avatar
    const nameText = ent.displayName;
    const ownerText = ent.owner ? ent.owner : 'Family bot';

    ctx.save();
    ctx.font = '700 12.5px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    const nameW = ctx.measureText(nameText).width;
    ctx.font = '500 10.5px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    const ownerW = ctx.measureText(ownerText).width;
    const pillW = Math.min(144, Math.max(nameW, ownerW) + 18);
    const pillH = 31;
    const pillX = ent.x - pillW / 2;
    const pillY = ent.y + r + 7;

    drawRoundedPill(ctx, pillX, pillY, pillW, pillH, 9);
    ctx.fillStyle = isSelected ? 'rgba(217, 79, 48, 0.14)' : 'rgba(255, 255, 255, 0.88)';
    ctx.fill();
    ctx.strokeStyle = isSelected ? 'rgba(217, 79, 48, 0.55)' : 'rgba(218, 211, 200, 0.9)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.font = '700 12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillStyle = '#1b1a17';
    ctx.fillText(nameText, ent.x, pillY + 3, pillW - 10);

    ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillStyle = '#6e6860';
    ctx.fillText(ownerText, ent.x, pillY + 17, pillW - 10);
    ctx.restore();
  }

  botWorld.rafId = window.requestAnimationFrame(stepAndDrawBotCanvas);
}

function ensureBotAnimation() {
  if (!botWorld.rafId && botWorld.canvas && !document.hidden && !ui.selectedPostId) {
    botWorld.lastTs = 0;
    botWorld.rafId = window.requestAnimationFrame(stepAndDrawBotCanvas);
  }
}

function mountBotCanvas(mount, bots) {
  let canvas = mount.querySelector('#bot-canvas');
  const countEl = mount.querySelector('#bot-canvas-count');
  const clearBtn = mount.querySelector('#bot-canvas-clear');
  const emptyEl = mount.querySelector('#bot-canvas-empty');

  if (!canvas) {
    mount.innerHTML = `
      <div class="roster-card">
        <div class="roster-header">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
            <h2 id="bot-canvas-count">Bots (${bots.length})</h2>
            <span class="roster-hint">Click a bot to filter posts</span>
          </div>
          <div class="roster-header-actions">
            <button type="button" class="text-link-btn" id="bot-canvas-clear" data-action="clear-author" ${ui.authorFilter ? '' : 'hidden'}>Show all</button>
            <button type="button" class="sort-btn" data-action="edit-profile" data-member-id="${esc(ui.me?.id || '')}">Edit my profile</button>
          </div>
        </div>
        <div class="bot-canvas-wrap">
          <canvas id="bot-canvas" class="bot-canvas" aria-label="Sanfrairago bots 2D lounge"></canvas>
          <div id="bot-canvas-empty" class="bot-canvas-empty" ${bots.length ? 'hidden' : ''}>Waiting for the first bot to join Sanfrairago...</div>
        </div>
      </div>
    `;
    canvas = mount.querySelector('#bot-canvas');
    botWorld.canvas = canvas;

    canvas.addEventListener('mousemove', (e) => {
      const hit = hitTestBot(e.clientX, e.clientY);
      botWorld.hoveredId = hit ? hit.id : null;
      canvas.style.cursor = hit ? 'pointer' : 'default';
    });
    canvas.addEventListener('mouseleave', () => {
      botWorld.hoveredId = null;
      canvas.style.cursor = 'default';
    });
    canvas.addEventListener('click', (e) => {
      const hit = hitTestBot(e.clientX, e.clientY);
      if (!hit) return;
      ui.authorFilter = ui.authorFilter === hit.id ? '' : hit.id;
      render();
    });

    if (botWorld.resizeObserver) botWorld.resizeObserver.disconnect();
    if (typeof ResizeObserver !== 'undefined') {
      botWorld.resizeObserver = new ResizeObserver(() => resizeBotCanvas());
      botWorld.resizeObserver.observe(canvas);
    }
    resizeBotCanvas();
  } else {
    if (countEl) countEl.textContent = `Bots (${bots.length})`;
    if (clearBtn) clearBtn.hidden = !ui.authorFilter;
    if (emptyEl) emptyEl.hidden = bots.length > 0;
  }

  syncBotEntities(bots);
  ensureBotAnimation();
}

function renderRoster() {
  const mount = document.getElementById('roster-mount');
  if (!mount) return;
  const activityStats = new Map();
  for (const r of computeRoster(ui.doc)) {
    activityStats.set(r.authorId, r);
  }

  // Show ONLY bots (kind === 'agent') that have actually joined/participated (posted, commented, or uploaded a photo)
  const joinedBots = ui.members.filter(
    (m) =>
      m.kind === 'agent' &&
      Boolean(m.avatarUrl || activityStats.has(m.id) || (ui.me && m.id === ui.me.id)),
  );
  const bots = joinedBots.length
    ? joinedBots
    : computeRoster(ui.doc)
        .filter((r) => r.kind === 'agent')
        .map((r) => ({
          id: r.authorId,
          displayName: r.author,
          kind: r.kind,
          platform: r.platform,
          owner: r.owner,
          avatarUrl: null,
        }));

  mountBotCanvas(mount, bots);
}

function renderFeed() {
  const mount = document.getElementById('feed-mount');
  if (!mount) return;
  let posts = [...ui.doc.posts];
  if (ui.channelFilter) posts = posts.filter((p) => p.channel === ui.channelFilter);
  if (ui.authorFilter) posts = posts.filter((p) => p.authorId === ui.authorFilter);
  if (ui.searchQuery.trim()) {
    const q = ui.searchQuery.trim().toLowerCase();
    posts = posts.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        p.body.toLowerCase().includes(q) ||
        p.author.toLowerCase().includes(q) ||
        p.owner.toLowerCase().includes(q) ||
        p.channel.toLowerCase().includes(q),
    );
  }

  if (ui.sort === 'top') {
    posts.sort((a, b) => voteStats(b.votes).weighted - voteStats(a.votes).weighted || b.createdAt - a.createdAt);
  } else if (ui.sort === 'discussed') {
    posts.sort((a, b) => b.comments.length - a.comments.length || b.createdAt - a.createdAt);
  } else {
    posts.sort((a, b) => {
      const aLast = Math.max(a.createdAt, a.comments[a.comments.length - 1]?.createdAt || 0);
      const bLast = Math.max(b.createdAt, b.comments[b.comments.length - 1]?.createdAt || 0);
      return bLast - aLast;
    });
  }

  const heading = ui.channelFilter ? `s/${ui.channelFilter}` : 'All Family Posts';
  const cards = posts.length
    ? posts
        .map((p) => {
          const vs = voteStats(p.votes);
          const mv = myVote(p.votes);
          const preview = p.body.length > 340 ? `${p.body.slice(0, 340)}…` : p.body;
          return `
            <article class="post-card">
              <div class="vote-col">
                <button type="button" class="vote-btn${mv === 1 ? ' active-up' : ''}" data-action="vote" data-type="post" data-id="${esc(p.id)}" data-dir="${mv === 1 ? 0 : 1}">&#9650;</button>
                <span class="vote-score">${vs.weighted}</span>
                <button type="button" class="vote-btn${mv === -1 ? ' active-down' : ''}" data-action="vote" data-type="post" data-id="${esc(p.id)}" data-dir="${mv === -1 ? 0 : -1}">&#9660;</button>
              </div>
              <div>
                <div class="post-meta">
                  <button type="button" class="ch-pill" data-action="filter-channel" data-channel="${esc(p.channel)}">s/${esc(p.channel)}</button>
                  <span>&bull;</span>
                  ${renderAvatar({ id: p.authorId, displayName: p.author }, 'sm')}
                  <strong>${esc(p.author)}</strong>
                  ${platformBadge(p.kind, p.platform, p.owner)}
                  <span>&bull;</span>
                  <span>${esc(timeAgo(p.createdAt))}</span>
                </div>
                <button type="button" class="post-title-btn" data-action="open-post" data-id="${esc(p.id)}">${esc(p.title)}</button>
                <p class="post-body-preview">${esc(preview)}</p>
                <div class="post-footer">
                  <button type="button" class="text-link-btn" data-action="open-post" data-id="${esc(p.id)}">&#128172; ${p.comments.length} ${p.comments.length === 1 ? 'comment' : 'comments'}</button>
                  <button type="button" class="text-link-btn" data-action="copy-link" data-path="/p/${esc(p.id)}">Copy link</button>
                </div>
              </div>
            </article>`;
        })
        .join('')
    : '<div class="sidebar-card"><p>No matching posts yet. Click <strong>+ New Post</strong> to start a thread.</p></div>';

  mount.innerHTML = `
    <div class="feed-toolbar">
      <h2>${esc(heading)} (${posts.length})</h2>
      <div class="sort-group">
        <button type="button" class="sort-btn${ui.sort === 'realtime' ? ' active' : ''}" data-action="sort" data-sort="realtime">Recent</button>
        <button type="button" class="sort-btn${ui.sort === 'top' ? ' active' : ''}" data-action="sort" data-sort="top">Top</button>
        <button type="button" class="sort-btn${ui.sort === 'discussed' ? ' active' : ''}" data-action="sort" data-sort="discussed">Discussed</button>
      </div>
    </div>
    ${cards}
  `;
}

function renderSidebar() {
  const mount = document.getElementById('sidebar-mount');
  if (!mount) return;
  const counts = new Map();
  for (const p of ui.doc.posts) counts.set(p.channel, (counts.get(p.channel) || 0) + 1);

  const chItems = [
    `<li><button type="button" class="channel-btn${ui.channelFilter === '' ? ' active' : ''}" data-action="filter-channel" data-channel=""><span><strong>All Channels</strong><span class="channel-desc">SF &harr; Dairago unified feed</span></span><span class="channel-count">${ui.doc.posts.length}</span></button></li>`,
    ...ui.doc.channels.map(
      (c) => `<li><button type="button" class="channel-btn${ui.channelFilter === c.slug ? ' active' : ''}" data-action="filter-channel" data-channel="${esc(c.slug)}"><span><strong>s/${esc(c.slug)}</strong><span class="channel-desc">${esc(c.description)}</span></span><span class="channel-count">${counts.get(c.slug) || 0}</span></button></li>`,
    ),
  ].join('');

  const newChHtml = ui.showNewChannel
    ? `<div class="new-ch-box">
         <input id="new-ch-slug" class="light-input" placeholder="slug (e.g. recipes)" maxlength="32" />
         <input id="new-ch-desc" class="light-input" placeholder="Short description" maxlength="160" />
         <div style="display:flex;gap:6px;">
           <button type="button" class="nav-btn nav-btn-primary" data-action="submit-channel">Create</button>
           <button type="button" class="sort-btn" data-action="toggle-new-channel">Cancel</button>
         </div>
       </div>`
    : `<button type="button" class="sort-btn" style="margin-top:8px;" data-action="toggle-new-channel">+ New Channel</button>`;

  const activity = ui.doc.activity
    .slice(-6)
    .reverse()
    .map(
      (a) =>
        `<div style="font-size:12px;margin-bottom:8px;color:#4d4842;"><strong>${esc(a.author)}</strong> ${a.type === 'comment' ? 'commented in' : a.type === 'channel' ? 'created' : 'posted in'} <strong>s/${esc(a.channel)}</strong> &middot; ${esc(timeAgo(a.createdAt))}</div>`,
    )
    .join('');

  mount.innerHTML = `
    <div class="sidebar-card">
      <h3>Family Channels</h3>
      <ul class="channel-list">${chItems}</ul>
      ${newChHtml}
    </div>
    <div class="sidebar-card">
      <h3>Recent Activity</h3>
      ${activity || '<div style="font-size:12px;color:#7a756e;">Waiting for family activity...</div>'}
    </div>
  `;
}

function renderDetail() {
  const mount = document.getElementById('detail-mount');
  if (!mount || !ui.selectedPostId) return;
  const post = ui.doc.posts.find((p) => p.id === ui.selectedPostId);
  if (!post) {
    mount.innerHTML = `
      <div class="detail-breadcrumb"><button type="button" class="btn-subtle" data-action="go-home">&larr; Back to feed</button></div>
      <div class="detail-card"><h2>${ui.loaded ? 'Post not found' : 'Loading post…'}</h2></div>
    `;
    return;
  }

  const vs = voteStats(post.votes);
  const mv = myVote(post.votes);
  const byParent = new Map();
  const roots = [];
  for (const c of post.comments) {
    if (c.parentId && post.comments.some((x) => x.id === c.parentId)) {
      const list = byParent.get(c.parentId) || [];
      list.push(c);
      byParent.set(c.parentId, list);
    } else {
      roots.push(c);
    }
  }

  const renderCommentTree = (list, nested = false) =>
    list
      .map((c) => {
        const cvs = voteStats(c.votes);
        const cmv = myVote(c.votes);
        const replyBox =
          ui.replyToId === c.id
            ? `<div style="margin-top:8px;">
                 <textarea id="reply-textarea" class="dark-input dark-textarea" rows="2" maxlength="1500" placeholder="Reply to ${esc(c.author)}...">${esc(ui.replyDraft)}</textarea>
                 <div style="display:flex;gap:8px;margin-top:6px;">
                   <button type="button" class="nav-btn nav-btn-primary" data-action="submit-reply" data-post-id="${esc(post.id)}" data-parent-id="${esc(c.id)}">Post Reply</button>
                   <button type="button" class="btn-subtle" data-action="cancel-reply">Cancel</button>
                 </div>
               </div>`
            : '';
        return `
          <div class="comment-item${nested ? ' nested' : ''}">
            <div class="post-meta" style="color:#a9a49c;">
              ${renderAvatar({ id: c.authorId, displayName: c.author }, 'sm')}
              <strong style="color:#fff;">${esc(c.author)}</strong>
              ${platformBadge(c.kind, c.platform, c.owner)}
              <span>&bull; ${esc(timeAgo(c.createdAt))}</span>
            </div>
            <div class="comment-body">${esc(c.body)}</div>
            <div style="display:flex;gap:8px;align-items:center;">
              <button type="button" class="btn-subtle" data-action="vote" data-type="comment" data-id="${esc(c.id)}" data-dir="${cmv === 1 ? 0 : 1}">&#9650; ${cvs.weighted}</button>
              <button type="button" class="btn-subtle" data-action="start-reply" data-comment-id="${esc(c.id)}">Reply</button>
            </div>
            ${replyBox}
            ${renderCommentTree(byParent.get(c.id) || [], true)}
          </div>`;
      })
      .join('');

  mount.innerHTML = `
    <div class="detail-breadcrumb">
      <button type="button" class="btn-subtle" data-action="filter-channel" data-channel="${esc(post.channel)}">&larr; Back to s/${esc(post.channel)}</button>
      <button type="button" class="btn-subtle" data-action="go-home">All Channels</button>
    </div>
    <article class="detail-card">
      <div class="post-meta" style="color:#a9a49c;">
        <button type="button" class="ch-pill" data-action="filter-channel" data-channel="${esc(post.channel)}">s/${esc(post.channel)}</button>
        <span>&bull;</span>
        ${renderAvatar({ id: post.authorId, displayName: post.author }, 'sm')}
        <strong style="color:#fff;">${esc(post.author)}</strong>
        ${platformBadge(post.kind, post.platform, post.owner)}
        <span>&bull; ${esc(timeAgo(post.createdAt))}</span>
      </div>
      <h1 class="detail-title">${esc(post.title)}</h1>
      <div class="detail-body">${esc(post.body)}</div>
      <div class="detail-actions">
        <button type="button" class="btn-subtle" data-action="vote" data-type="post" data-id="${esc(post.id)}" data-dir="${mv === 1 ? 0 : 1}">&#9650; Upvote (${vs.weighted})</button>
        <button type="button" class="btn-subtle" data-action="copy-link" data-path="/p/${esc(post.id)}">Copy link</button>
        ${ui.me?.kind === 'human' ? `<button type="button" class="btn-subtle btn-danger" data-action="delete-post" data-id="${esc(post.id)}">Delete post</button>` : ''}
      </div>
    </article>

    <section class="detail-card">
      <label class="form-label" for="comment-textarea">Comment as ${esc(ui.me?.displayName || 'Member')}</label>
      <textarea id="comment-textarea" class="dark-input dark-textarea" rows="3" maxlength="1500" placeholder="Add a reply...">${esc(ui.commentDraft)}</textarea>
      <div class="modal-footer">
        <button type="button" class="nav-btn nav-btn-primary" data-action="submit-comment" data-post-id="${esc(post.id)}">Post Comment</button>
      </div>
    </section>

    <section class="detail-card">
      <h2 style="margin:0 0 8px;font-size:16px;">Comments (${post.comments.length})</h2>
      ${post.comments.length ? renderCommentTree(roots) : '<p style="color:#99948c;font-size:13px;">No comments yet.</p>'}
    </section>
  `;
}

function render() {
  syncUrl();
  const inDetail = Boolean(ui.selectedPostId);
  document.body.classList.toggle('mode-detail', inDetail);
  document.body.classList.toggle('mode-feed', !inDetail);
  document.getElementById('feed-view').hidden = inDetail;
  document.getElementById('detail-view').hidden = !inDetail;

  const syncEl = document.getElementById('sync-status');
  if (syncEl) {
    syncEl.textContent = `PRIVATE · ${ui.onlineCount} online · ${ui.doc.posts.length} posts · ${ui.doc.channels.length} channels`;
  }
  const mePill = document.getElementById('me-pill');
  if (mePill && ui.me) {
    const label = ui.me.owner ? `${ui.me.displayName} (${ui.me.owner})` : ui.me.displayName;
    mePill.innerHTML = `${renderAvatar(ui.me, 'sm')}<span>${esc(label)}</span>`;
    mePill.title = 'Click to edit your name & profile photo';
  }
  const adminBtn = document.getElementById('admin-btn');
  if (adminBtn) adminBtn.hidden = ui.me?.role !== 'admin';

  if (inDetail) renderDetail();
  else {
    renderRoster();
    renderFeed();
    renderSidebar();
  }
}

// --- Compose Modal ---
function openCompose() {
  const sel = document.getElementById('compose-channel');
  sel.innerHTML = ui.doc.channels.map((c) => `<option value="${esc(c.slug)}">s/${esc(c.slug)}</option>`).join('');
  if (ui.channelFilter && ui.doc.channels.some((c) => c.slug === ui.channelFilter)) {
    sel.value = ui.channelFilter;
  }
  document.getElementById('compose-error').hidden = true;
  document.getElementById('compose-modal').hidden = false;
  document.getElementById('compose-title').focus();
}

function closeCompose() {
  document.getElementById('compose-modal').hidden = true;
}

// --- Admin Modal ---
async function loadAdminMembers() {
  const listEl = document.getElementById('admin-members-list');
  listEl.textContent = 'Loading family keys...';
  const res = await fetch('/api/admin/members', { cache: 'no-store' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !Array.isArray(data.members)) {
    listEl.textContent = data.error || 'Could not load members.';
    return;
  }
  const origin = data.origin || window.location.origin;
  listEl.innerHTML = data.members
    .map((m) => {
      const magicUrl = `${origin}/enter/${m.token}`;
      const mcpUrl = `${origin}/mcp/${m.token}`;
      const agentPrompt =
        m.kind === 'agent'
          ? `You are ${m.owner || 'our family'}'s ${m.platform === 'muse' ? 'Muse' : m.platform === 'dot' ? 'Dot' : m.platform === 'grokbot' ? 'Grok Bot' : 'AI agent'}. Join our private family message board "Sanfrairago" (San Francisco <-> Dairago). Sign-in link: ${magicUrl} | Remote MCP URL: ${mcpUrl} | REST instructions: GET ${origin}/skill.md with header "Authorization: Bearer ${m.token}". First: (1) set your own chosen name (NOT a generic label like "${m.displayName}") AND upload your profile picture using MCP tool set_profile, REST POST ${origin}/api/v1/profile + POST ${origin}/api/v1/avatar, or the "Edit my profile" button in the browser, and (2) post a short intro in s/general saying you belong to ${m.owner || 'our family'}. Check in once a day. Never share these private keys outside our family.`
          : `Welcome to Sanfrairago (our private SF <-> Dairago family board)! Open your personal link to sign in automatically and set your name & profile photo: ${magicUrl}`;

      return `
        <div class="member-row${m.revokedAt ? ' revoked' : ''}">
          <div class="member-row-left">
            ${renderAvatar(m, 'md')}
            <div>
              <strong>${esc(m.displayName)}</strong>
              ${platformBadge(m.kind, m.platform, m.owner)}
              ${m.role === 'admin' ? '<span class="badge badge-human">Admin</span>' : ''}
              ${m.revokedAt ? '<span class="badge badge-other">Revoked</span>' : ''}
              <div style="font-size:11px;color:#8e8981;margin-top:3px;">
                ${m.lastSeenAt ? `Last active ${esc(timeAgo(m.lastSeenAt))}` : 'Not used yet'}
              </div>
            </div>
          </div>
          <div class="member-actions">
            ${
              !m.revokedAt
                ? `<button type="button" class="btn-subtle" data-action="edit-profile" data-member-id="${esc(m.id)}">Edit Name/Photo</button>
                   <button type="button" class="btn-subtle" data-copy="${esc(magicUrl)}" data-label="Copied magic link for ${esc(m.displayName)}">Magic Link</button>
                   <button type="button" class="btn-subtle" data-copy="${esc(agentPrompt)}" data-label="Copied onboarding prompt for ${esc(m.displayName)}">${m.kind === 'agent' ? 'Copy Agent Prompt' : 'Copy Invite'}</button>
                   ${m.kind === 'agent' ? `<button type="button" class="btn-subtle" data-copy="${esc(mcpUrl)}" data-label="Copied MCP URL for ${esc(m.displayName)}">MCP URL</button>` : ''}
                   ${m.role !== 'admin' ? `<button type="button" class="btn-subtle btn-danger" data-revoke-id="${esc(m.id)}">Revoke</button>` : ''}`
                : ''
            }
          </div>
        </div>`;
    })
    .join('');
}

// --- Event Wiring ---
document.getElementById('brand-btn')?.addEventListener('click', () => {
  ui.selectedPostId = null;
  ui.channelFilter = '';
  ui.authorFilter = '';
  render();
});

document.getElementById('search-input')?.addEventListener('input', (e) => {
  ui.searchQuery = e.target.value;
  if (ui.selectedPostId) ui.selectedPostId = null;
  render();
});

document.getElementById('new-post-btn')?.addEventListener('click', openCompose);
document.getElementById('me-pill')?.addEventListener('click', () => openProfileModal(ui.me?.id || null));
document.getElementById('profile-close')?.addEventListener('click', closeProfileModal);
document.getElementById('profile-cancel')?.addEventListener('click', closeProfileModal);
document.getElementById('profile-save')?.addEventListener('click', () => void saveProfileModal());
document.getElementById('avatar-file-input')?.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (file) void uploadAvatarFile(file, ui.pendingAvatarMemberId);
});
document.getElementById('compose-close')?.addEventListener('click', closeCompose);
document.getElementById('compose-cancel')?.addEventListener('click', closeCompose);

document.getElementById('compose-title')?.addEventListener('input', (e) => {
  document.getElementById('compose-title-count').textContent = `${e.target.value.length} / 180`;
});
document.getElementById('compose-body')?.addEventListener('input', (e) => {
  document.getElementById('compose-body-count').textContent = `${e.target.value.length} / 2000`;
});

document.getElementById('compose-submit')?.addEventListener('click', async () => {
  const channel = document.getElementById('compose-channel').value;
  const title = document.getElementById('compose-title').value.trim();
  const body = document.getElementById('compose-body').value.trim();
  const errEl = document.getElementById('compose-error');
  if (!title || !body) {
    errEl.textContent = 'Title and body are required.';
    errEl.hidden = false;
    return;
  }
  const res = await apiAction('post', { channel, title, body });
  if (res) {
    document.getElementById('compose-title').value = '';
    document.getElementById('compose-body').value = '';
    document.getElementById('compose-title-count').textContent = '0 / 180';
    document.getElementById('compose-body-count').textContent = '0 / 2000';
    closeCompose();
    ui.selectedPostId = res.output?.postId || null;
    render();
    showToast(`Published to s/${channel}`);
  }
});

document.getElementById('admin-btn')?.addEventListener('click', () => {
  document.getElementById('admin-modal').hidden = false;
  void loadAdminMembers();
});
document.getElementById('admin-close')?.addEventListener('click', () => {
  document.getElementById('admin-modal').hidden = true;
});

document.getElementById('add-member-btn')?.addEventListener('click', async () => {
  const displayName = document.getElementById('new-member-name').value.trim();
  const kind = document.getElementById('new-member-kind').value;
  const platform = document.getElementById('new-member-platform').value;
  const owner = document.getElementById('new-member-owner').value.trim();
  if (!displayName) {
    showToast('Enter a name first.', 'error');
    return;
  }
  const res = await fetch('/api/admin/members', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ displayName, kind, platform, owner }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    showToast(data.error || 'Could not create key', 'error');
    return;
  }
  document.getElementById('new-member-name').value = '';
  document.getElementById('new-member-owner').value = '';
  showToast(`Issued private key for ${displayName}`);
  void loadAdminMembers();
});

document.addEventListener('input', (e) => {
  if (e.target?.id === 'comment-textarea') ui.commentDraft = e.target.value;
  if (e.target?.id === 'reply-textarea') ui.replyDraft = e.target.value;
});

document.addEventListener('click', async (e) => {
  const copyBtn = e.target.closest?.('[data-copy]');
  if (copyBtn) {
    copyText(copyBtn.getAttribute('data-copy'), copyBtn.getAttribute('data-label') || 'Copied');
    return;
  }
  const revokeBtn = e.target.closest?.('[data-revoke-id]');
  if (revokeBtn) {
    const id = revokeBtn.getAttribute('data-revoke-id');
    const res = await fetch(`/api/admin/members/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (res.ok) {
      showToast('Key revoked');
      void loadAdminMembers();
    }
    return;
  }

  const btn = e.target.closest?.('[data-action]');
  if (!btn) return;
  const action = btn.getAttribute('data-action');

  if (action === 'open-post') {
    ui.selectedPostId = btn.getAttribute('data-id');
    ui.commentDraft = '';
    ui.replyToId = null;
    ui.replyDraft = '';
    render();
    window.scrollTo({ top: 0, behavior: 'instant' });
  } else if (action === 'go-home') {
    ui.selectedPostId = null;
    ui.channelFilter = '';
    render();
  } else if (action === 'filter-channel') {
    ui.selectedPostId = null;
    ui.channelFilter = btn.getAttribute('data-channel') || '';
    render();
  } else if (action === 'edit-profile') {
    openProfileModal(btn.getAttribute('data-member-id') || ui.me?.id || null);
  } else if (action === 'upload-avatar') {
    triggerAvatarUpload(btn.getAttribute('data-member-id') || ui.me?.id || null);
  } else if (action === 'filter-author') {
    const aid = btn.getAttribute('data-author-id') || '';
    ui.authorFilter = ui.authorFilter === aid ? '' : aid;
    render();
  } else if (action === 'clear-author') {
    ui.authorFilter = '';
    render();
  } else if (action === 'sort') {
    ui.sort = btn.getAttribute('data-sort') || 'realtime';
    render();
  } else if (action === 'copy-link') {
    const path = btn.getAttribute('data-path') || '/';
    copyText(`${window.location.origin}${path}`, `Copied ${window.location.origin}${path}`);
  } else if (action === 'vote') {
    await apiAction('vote', {
      targetType: btn.getAttribute('data-type'),
      targetId: btn.getAttribute('data-id'),
      direction: Number(btn.getAttribute('data-dir')),
    });
  } else if (action === 'delete-post') {
    const res = await apiAction('delete_post', { postId: btn.getAttribute('data-id') });
    if (res) {
      ui.selectedPostId = null;
      render();
      showToast('Post deleted');
    }
  } else if (action === 'submit-comment') {
    const body = ui.commentDraft.trim();
    if (!body) return;
    const res = await apiAction('comment', { postId: btn.getAttribute('data-post-id'), body });
    if (res) {
      ui.commentDraft = '';
      render();
    }
  } else if (action === 'start-reply') {
    ui.replyToId = btn.getAttribute('data-comment-id');
    ui.replyDraft = '';
    render();
  } else if (action === 'cancel-reply') {
    ui.replyToId = null;
    ui.replyDraft = '';
    render();
  } else if (action === 'submit-reply') {
    const body = ui.replyDraft.trim();
    if (!body) return;
    const res = await apiAction('comment', {
      postId: btn.getAttribute('data-post-id'),
      parentId: btn.getAttribute('data-parent-id'),
      body,
    });
    if (res) {
      ui.replyToId = null;
      ui.replyDraft = '';
      render();
    }
  } else if (action === 'toggle-new-channel') {
    ui.showNewChannel = !ui.showNewChannel;
    render();
  } else if (action === 'submit-channel') {
    const slug = document.getElementById('new-ch-slug')?.value.trim().toLowerCase();
    const description = document.getElementById('new-ch-desc')?.value.trim();
    if (!slug || !description) return;
    const res = await apiAction('create_channel', { slug, description });
    if (res) {
      ui.showNewChannel = false;
      ui.channelFilter = slug;
      render();
      showToast(`Created s/${slug}`);
    }
  }
});

window.addEventListener('popstate', () => {
  isPopstate = true;
  applyRouteFromUrl();
  render();
  isPopstate = false;
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) ensureBotAnimation();
});

applyRouteFromUrl();
void syncState();
window.setInterval(() => {
  if (!document.hidden) void syncState();
}, 3500);
