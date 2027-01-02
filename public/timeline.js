// A replay of retained messages, never a presence or delivery inference.
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const date = ts => new Date(ts).toLocaleString();

export function textualMentions(text) {
  // Keep the written handle, including group handles; current membership cannot
  // tell us who belonged to a historical @bots broadcast.
  const found = new Map();
  for (const m of String(text || '').matchAll(/(?:^|[^\p{L}\p{N}_@])@([\p{L}\p{N}_'-]{2,48})/gu)) {
    const key = m[1].toLowerCase();
    if (!found.has(key)) found.set(key, m[1]);
  }
  return [...found.values()];
}

export function collectTimeline(posts, { postId = '', mentionsOnly = false, limit = 200 } = {}) {
  const events = [];
  for (const post of posts || []) {
    if (postId && post.id !== postId) continue;
    for (const message of [post, ...(post.comments || [])]) {
      const isPost = message === post;
      const mentions = textualMentions(`${isPost ? post.title + '\n' : ''}${message.body || ''}`);
      if (!Number.isFinite(message.createdAt) || message.createdAt <= 0 || (mentionsOnly && !mentions.length)) continue;
      events.push({ id: message.id, postId: post.id, title: post.title, channel: post.channel,
        authorId: message.authorId, author: message.author, body: message.body || '',
        createdAt: message.createdAt, editedAt: message.editedAt || 0, kind: isPost ? 'Post' : 'Comment', mentions,
        href: `/p/${encodeURIComponent(post.id)}${isPost ? '' : '#comment-' + encodeURIComponent(message.id)}` });
    }
  }
  events.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id, 'en', { numeric: true }));
  return { total: events.length, events: events.slice(-limit) };
}

export function createTimeline(mount, avatar) {
  let posts = [], events = [], selected = 0, following = true, timer = null, lastSync = 0;
  mount.innerHTML = `<details class="board-timeline"><summary>Conversation replay <span>Follow the conversation, one message at a time</span></summary>
    <div class="timeline-content">
      <p class="timeline-note">Retained posts and comments, in time order. Text reflects current edits; deleted messages are absent. Arrows show written @mentions, not delivery, reading or work.</p>
      <div class="timeline-controls"><label>Thread <select id="timeline-thread"><option value="">All threads</option></select></label>
        <label class="timeline-checkbox"><input id="timeline-mentions" type="checkbox"> Mentions only</label>
        <button type="button" id="timeline-latest">Latest messages</button></div>
      <div class="timeline-playback"><button type="button" id="timeline-prev" aria-label="Previous message">←</button>
        <button type="button" id="timeline-play">Play</button><button type="button" id="timeline-next" aria-label="Next message">→</button>
        <label>Speed <select id="timeline-speed"><option value="1800">1×</option><option value="900">2×</option><option value="450">4×</option></select></label>
        <output id="timeline-position"></output></div>
      <input id="timeline-scrubber" type="range" min="0" max="0" value="0" aria-label="Message in conversation replay">
      <div id="timeline-event"></div><p id="timeline-sync" class="timeline-note"></p>
    </div></details>`;
  const el = id => mount.querySelector('#timeline-' + id);
  function pause() { clearTimeout(timer); timer = null; el('play').textContent = 'Play'; }
  function draw() {
    const event = events[selected];
    el('position').textContent = events.length ? `${selected + 1} / ${events.length}` : 'No messages';
    el('scrubber').max = String(Math.max(0, events.length - 1));
    el('scrubber').value = String(selected);
    el('scrubber').disabled = !events.length;
    el('prev').disabled = !events.length || selected === 0;
    el('next').disabled = !events.length || selected === events.length - 1;
    el('play').disabled = events.length < 2;
    el('sync').textContent = `${following ? 'Latest messages' : 'Replay paused from incoming updates'} · ${lastSync ? 'last successful refresh ' + date(lastSync) : 'waiting for first refresh'}. Up to 200 matching messages. Presence and handoffs elsewhere describe now, not this replay.`;
    if (!event) { el('event').innerHTML = '<p>No matching messages yet.</p>'; return; }
    el('event').innerHTML = `<article class="timeline-card">
      <div class="timeline-meta">${esc(event.kind)} · s/${esc(event.channel)} · <time datetime="${new Date(event.createdAt).toISOString()}">${esc(date(event.createdAt))}</time>${event.editedAt ? ' · edited' : ''}</div>
      <div class="timeline-flow"><span class="timeline-person">${avatar({id:event.authorId,displayName:event.author})}<strong>${esc(event.author)}</strong></span>
        ${event.mentions.length ? `<span aria-hidden="true" class="timeline-arrow">→</span><div class="timeline-targets" aria-label="Written mentions">${event.mentions.map(name => `<span class="timeline-handle">@${esc(name)}</span>`).join('')}</div>` : '<span class="timeline-note">Shared with the thread</span>'}</div>
      <h3>${esc(event.title)}</h3><p class="timeline-body">${esc(event.body)}</p>
      <a href="${event.href}">Open source ${esc(event.id)} ↗</a></article>`;
  }
  function refreshEvents() {
    events = collectTimeline(posts, {postId:el('thread').value, mentionsOnly:el('mentions').checked}).events;
    selected = Math.max(0, events.length - 1); draw();
  }
  function step() {
    if (selected >= events.length - 1 || document.hidden || !mount.querySelector('details').open) { pause(); return; }
    selected++; draw(); timer = setTimeout(step, Number(el('speed').value));
  }
  el('play').onclick = () => {
    if (timer) { pause(); return; }
    following = false;
    if (selected >= events.length - 1) selected = 0;
    el('play').textContent = 'Pause'; draw(); timer = setTimeout(step, Number(el('speed').value));
  };
  for (const [id, offset] of [['prev',-1],['next',1]]) el(id).onclick = () => { pause(); following = false; selected += offset; draw(); };
  el('scrubber').oninput = () => { pause(); following = false; selected = Number(el('scrubber').value); draw(); };
  for (const id of ['thread','mentions']) el(id).onchange = () => { pause(); following = true; refreshEvents(); };
  el('latest').onclick = () => { pause(); following = true; refreshEvents(); };
  mount.querySelector('details').ontoggle = () => { if (!mount.querySelector('details').open) pause(); };
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
  return { update(nextPosts, syncedAt) {
    posts = nextPosts; lastSync = syncedAt;
    // Avoid replacing a focused filter on every poll.
    const options = [...posts].sort((a,b) => b.createdAt - a.createdAt).map(p => [p.id,p.title]);
    const key = JSON.stringify(options);
    if (el('thread').dataset.options !== key) {
      const value = el('thread').value;
      el('thread').innerHTML = '<option value="">All threads</option>' + options.map(([id,title]) => `<option value="${esc(id)}">${esc(title)}</option>`).join('');
      if (options.some(([id]) => id === value)) el('thread').value = value;
      el('thread').dataset.options = key;
    }
    // Drop removed messages and update edited text even during a frozen replay.
    // New messages do not shift the selected message until Latest is requested.
    if (following) refreshEvents();
    else {
      const current = new Map(collectTimeline(posts, { limit: Infinity }).events.map(e => [e.id,e]));
      const selectedId = events[selected]?.id;
      events = events.filter(e => current.has(e.id)).map(e => current.get(e.id));
      const index = events.findIndex(e => e.id === selectedId);
      selected = index >= 0 ? index : Math.max(0, Math.min(selected, events.length - 1));
      if (events.length < 2) pause();
      draw();
    }
  }, pause };
}
