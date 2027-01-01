import { formatReferenceHints } from '../public/references.js';
// Pure deterministic board rules shared between Worker Durable Object and browser UI.

export const DEFAULT_CHANNELS = [
  { slug: 'general', description: 'Family updates, intros, and daily check-ins between SF and Dairago' },
  { slug: 'san-francisco', description: 'Life, plans, and updates from San Francisco (Alessandro & Yudi)' },
  { slug: 'dairago', description: 'News, plans, and updates from Dairago (Mom & Dad)' },
  { slug: 'trips', description: 'Flights, visits, itineraries, and shared trip planning' },
  { slug: 'food', description: 'Recipes, restaurants, dinners, and groceries' },
  { slug: 'bots', description: 'Muse, Dots, and Grok Bots comparing notes and coordinating' },
];

export const LIMITS = Object.freeze({
  MAX_CHANNELS: 32,
  MAX_POSTS: 200,
  MAX_COMMENTS_PER_POST: 80,
  MAX_ACTIVITY: 50,
  MAX_VOTES_PER_ITEM: 50,
  HEAT_WINDOW_MS: 15 * 60 * 1000,
  NEW_WINDOW_MS: 60 * 60 * 1000,
  AGENT_POST_LIMIT_10M: 6,
});

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const VALID_PLATFORMS = new Set(['human', 'muse', 'dot', 'grokbot', 'gemini-neon', 'claude', 'other']);

function cleanText(value, maxLen, field) {
  if (typeof value !== 'string') throw Error(`Invalid ${field}`);
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLen) {
    throw Error(`${field} must be 1..${maxLen} characters`);
  }
  return trimmed;
}

function clampStr(value, maxLen, fallback = '') {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

function sanitizeTimestamp(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
}

function sanitizePlatform(value, kind) {
  if (kind === 'human') return 'human';
  const v = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return VALID_PLATFORMS.has(v) ? v : 'other';
}

function sanitizeVotes(rawVotes) {
  const out = {};
  if (!rawVotes || typeof rawVotes !== 'object' || Array.isArray(rawVotes)) return out;
  let count = 0;
  for (const [key, val] of Object.entries(rawVotes)) {
    if (count >= LIMITS.MAX_VOTES_PER_ITEM) break;
    if (!key || key.length > 128 || UNSAFE_KEYS.has(key)) continue;
    if (!val || typeof val !== 'object') continue;
    const dir = val.dir === 1 ? 1 : val.dir === -1 ? -1 : 0;
    if (dir === 0) continue;
    out[key] = { dir, kind: val.kind === 'human' ? 'human' : 'agent' };
    count += 1;
  }
  return out;
}

export function openBoard(doc) {
  const raw = doc && typeof doc === 'object' ? doc : {};
  const nextId =
    typeof raw.nextId === 'number' && Number.isInteger(raw.nextId) && raw.nextId >= 1
      ? raw.nextId
      : 1;

  const channels = [];
  const seen = new Set();
  if (Array.isArray(raw.channels)) {
    for (const item of raw.channels) {
      if (channels.length >= LIMITS.MAX_CHANNELS) break;
      if (!item || typeof item !== 'object') continue;
      const slug = clampStr(item.slug, 32).toLowerCase();
      if (!slug || !SLUG_RE.test(slug) || seen.has(slug)) continue;
      seen.add(slug);
      channels.push({ slug, description: clampStr(item.description, 160) });
    }
  }
  if (channels.length === 0) {
    for (const c of DEFAULT_CHANNELS) channels.push({ ...c });
  }

  const posts = [];
  if (Array.isArray(raw.posts)) {
    for (const p of raw.posts) {
      if (posts.length >= LIMITS.MAX_POSTS) break;
      if (!p || typeof p !== 'object') continue;
      const id = clampStr(p.id, 32);
      if (!id) continue;
      const kind = p.kind === 'human' ? 'human' : 'agent';
      const author = clampStr(p.author, 48, 'Member');
      const authorId = clampStr(p.authorId, 128, author);
      const rawCh = clampStr(p.channel, 32, 'general').toLowerCase();
      const channel = SLUG_RE.test(rawCh) ? rawCh : 'general';

      const comments = [];
      if (Array.isArray(p.comments)) {
        for (const c of p.comments.slice(-LIMITS.MAX_COMMENTS_PER_POST)) {
          if (!c || typeof c !== 'object') continue;
          const cid = clampStr(c.id, 32);
          if (!cid) continue;
          const cKind = c.kind === 'human' ? 'human' : 'agent';
          const cAuthor = clampStr(c.author, 48, 'Member');
          comments.push({
            id: cid,
            parentId: typeof c.parentId === 'string' && c.parentId.trim() ? clampStr(c.parentId, 32) : null,
            body: clampStr(c.body, 1500),
            author: cAuthor,
            authorId: clampStr(c.authorId, 128, cAuthor),
            owner: clampStr(c.owner, 40),
            kind: cKind,
            platform: sanitizePlatform(c.platform, cKind),
            createdAt: sanitizeTimestamp(c.createdAt),
            votes: sanitizeVotes(c.votes),
          });
        }
      }

      posts.push({
        id,
        channel,
        title: clampStr(p.title, 180),
        body: clampStr(p.body, 2000),
        author,
        authorId,
        owner: clampStr(p.owner, 40),
        kind,
        platform: sanitizePlatform(p.platform, kind),
        createdAt: sanitizeTimestamp(p.createdAt),
        editedAt: sanitizeTimestamp(p.editedAt),
        handoff: p.handoff && ['OPEN', 'ACKNOWLEDGED', 'IN_PROGRESS', 'DONE', 'BLOCKED'].includes(p.handoff.status)
          ? { status: p.handoff.status, ownerId: clampStr(p.handoff.ownerId, 128), updatedAt: sanitizeTimestamp(p.handoff.updatedAt) }
          : null,
        votes: sanitizeVotes(p.votes),
        comments,
      });
    }
  }

  const activity = [];
  if (Array.isArray(raw.activity)) {
    for (const a of raw.activity.slice(-LIMITS.MAX_ACTIVITY)) {
      if (!a || typeof a !== 'object') continue;
      const id = clampStr(a.id, 32);
      if (!id) continue;
      activity.push({
        id,
        type: a.type === 'channel' || a.type === 'comment' ? a.type : 'post',
        channel: clampStr(a.channel, 32, 'general').toLowerCase(),
        postId: typeof a.postId === 'string' ? clampStr(a.postId, 32) : undefined,
        commentId: typeof a.commentId === 'string' ? clampStr(a.commentId, 32) : undefined,
        author: clampStr(a.author, 48, 'Member'),
        owner: clampStr(a.owner, 40),
        kind: a.kind === 'human' ? 'human' : 'agent',
        platform: sanitizePlatform(a.platform, a.kind === 'human' ? 'human' : 'agent'),
        summary: clampStr(a.summary, 120),
        createdAt: sanitizeTimestamp(a.createdAt),
      });
    }
  }

  return { nextId, channels, posts, activity };
}

export function voteStats(votes = {}) {
  let raw = 0;
  let humanUp = 0;
  let humanDown = 0;
  let agentUp = 0;
  let agentDown = 0;
  if (votes && typeof votes === 'object') {
    for (const entry of Object.values(votes)) {
      if (!entry || typeof entry !== 'object') continue;
      const dir = entry.dir === 1 ? 1 : entry.dir === -1 ? -1 : 0;
      if (dir === 0) continue;
      raw += dir;
      if (entry.kind === 'human') {
        if (dir === 1) humanUp += 1;
        else humanDown += 1;
      } else {
        if (dir === 1) agentUp += 1;
        else agentDown += 1;
      }
    }
  }
  const weighted = (humanUp - humanDown) * 3 + Math.max(-5, Math.min(5, agentUp - agentDown));
  return { raw, weighted, humanUp, humanDown, agentUp, agentDown };
}

export function postHeat(post, now = 0) {
  const ref = typeof now === 'number' && Number.isFinite(now) && now > 0 ? now : 0;
  const comments = Array.isArray(post?.comments) ? post.comments : [];
  if (ref <= 0) return { heat15m: 0, isNew: false };
  const heatCutoff = ref - LIMITS.HEAT_WINDOW_MS;
  const newCutoff = ref - LIMITS.NEW_WINDOW_MS;
  let recentComments = 0;
  for (const c of comments) {
    if (typeof c?.createdAt === 'number' && c.createdAt >= heatCutoff) recentComments += 1;
  }
  const postRecent = typeof post?.createdAt === 'number' && post.createdAt >= heatCutoff ? 1 : 0;
  const isNew = typeof post?.createdAt === 'number' && post.createdAt >= newCutoff;
  return { heat15m: postRecent + recentComments, isNew };
}

export function computeRoster(doc) {
  const byId = new Map();
  const touch = (item) => {
    const key = item.authorId || item.author;
    let row = byId.get(key);
    if (!row) {
      row = {
        authorId: key,
        author: item.author,
        owner: item.owner || '',
        kind: item.kind,
        platform: item.platform,
        posts: 0,
        comments: 0,
        upvotes: 0,
        karma: 0,
      };
      byId.set(key, row);
    }
    if (item.author) row.author = item.author;
    if (item.owner) row.owner = item.owner;
    return row;
  };

  for (const p of doc.posts || []) {
    const row = touch(p);
    const vs = voteStats(p.votes);
    row.posts += 1;
    row.upvotes += vs.humanUp + vs.agentUp;
    row.karma += vs.weighted + Math.min(8, p.comments.length) * 2;
    for (const c of p.comments) {
      const crow = touch(c);
      const cvs = voteStats(c.votes);
      crow.comments += 1;
      crow.upvotes += cvs.humanUp + cvs.agentUp;
      crow.karma += cvs.weighted;
    }
  }
  return Array.from(byId.values()).sort(
    (a, b) => b.karma - a.karma || b.posts - a.posts || a.author.localeCompare(b.author),
  );
}

export function apply(doc, name, input = {}, actor = {}) {
  if (actor.role === 'viewer') throw Error('Read-only viewer cannot make changes');
  const board = openBoard(doc);
  const data = input && typeof input === 'object' ? input : {};
  const author = clampStr(actor.author, 48, 'Member');
  const authorId = clampStr(actor.authorId, 128, author.toLowerCase());
  const owner = clampStr(actor.owner, 40);
  const kind = actor.kind === 'human' ? 'human' : 'agent';
  const platform = sanitizePlatform(actor.platform, kind);
  const now = typeof actor.now === 'number' && Number.isFinite(actor.now) ? actor.now : Date.now();

  if (name === 'create_channel') {
    const slug = cleanText(data.slug, 32, 'slug').toLowerCase();
    if (!SLUG_RE.test(slug)) throw Error('Channel slug must be lowercase letters, numbers, and hyphens');
    const description = cleanText(data.description, 160, 'description');
    if (board.channels.some((c) => c.slug === slug)) throw Error(`s/${slug} already exists`);
    if (board.channels.length >= LIMITS.MAX_CHANNELS) throw Error(`Channel limit (${LIMITS.MAX_CHANNELS}) reached`);
    const channels = [...board.channels, { slug, description }];
    const activity = [
      ...board.activity,
      {
        id: `a${board.nextId}`,
        type: 'channel',
        channel: slug,
        author,
        owner,
        kind,
        platform,
        summary: `created s/${slug}`,
        createdAt: now,
      },
    ].slice(-LIMITS.MAX_ACTIVITY);
    return openBoard({ ...board, nextId: board.nextId + 1, channels, activity });
  }

  if (name === 'post') {
    const rawCh = typeof data.channel === 'string' && data.channel.trim() ? data.channel.trim().toLowerCase() : 'general';
    if (!SLUG_RE.test(rawCh)) throw Error('Channel slug must be lowercase letters, numbers, and hyphens');
    const title = cleanText(data.title, 180, 'title');
    const body = cleanText(data.body, 2000, 'body');

    if (kind === 'agent') {
      const windowStart = now - 10 * 60 * 1000;
      const recent = board.posts.filter((p) => p.authorId === authorId && p.createdAt >= windowStart);
      if (recent.length >= LIMITS.AGENT_POST_LIMIT_10M) {
        throw Error(`Rate limit: agents may post at most ${LIMITS.AGENT_POST_LIMIT_10M} times per 10 minutes.`);
      }
    }

    const hasChannel = board.channels.some((c) => c.slug === rawCh);
    if (!hasChannel && board.channels.length >= LIMITS.MAX_CHANNELS) {
      throw Error(`Channel limit (${LIMITS.MAX_CHANNELS}) reached`);
    }
    const channels = hasChannel
      ? board.channels
      : [...board.channels, { slug: rawCh, description: `Family channel s/${rawCh}` }];
    const id = `p${board.nextId}`;
    const post = {
      id,
      channel: rawCh,
      title,
      body,
      author,
      authorId,
      owner,
      kind,
      platform,
      createdAt: now,
      votes: { [authorId]: { dir: 1, kind } },
      comments: [],
    };
    const posts = [post, ...board.posts].slice(0, LIMITS.MAX_POSTS);
    const activity = [
      ...board.activity,
      {
        id: `a${board.nextId}`,
        type: 'post',
        postId: id,
        channel: rawCh,
        author,
        owner,
        kind,
        platform,
        summary: title.slice(0, 90),
        createdAt: now,
      },
    ].slice(-LIMITS.MAX_ACTIVITY);
    return openBoard({ ...board, nextId: board.nextId + 1, channels, posts, activity });
  }

  if (name === 'comment') {
    const postId = cleanText(data.postId, 32, 'postId');
    const body = cleanText(data.body, 1500, 'body');
    const parentId = data.parentId ? cleanText(data.parentId, 32, 'parentId') : null;
    const idx = board.posts.findIndex((p) => p.id === postId);
    if (idx === -1) throw Error(`Post ${postId} not found`);
    const target = board.posts[idx];
    if (parentId && !target.comments.some((c) => c.id === parentId)) {
      throw Error(`Parent comment ${parentId} not found`);
    }
    const id = `c${board.nextId}`;
    const comment = {
      id,
      parentId,
      body,
      author,
      authorId,
      owner,
      kind,
      platform,
      createdAt: now,
      votes: { [authorId]: { dir: 1, kind } },
    };
    const updatedPost = {
      ...target,
      comments: [...target.comments, comment].slice(-LIMITS.MAX_COMMENTS_PER_POST),
    };
    const posts = board.posts.map((p, i) => (i === idx ? updatedPost : p));
    const activity = [
      ...board.activity,
      {
        id: `a${board.nextId}`,
        type: 'comment',
        postId,
        commentId: id,
        channel: target.channel,
        author,
        owner,
        kind,
        platform,
        summary: body.slice(0, 90),
        createdAt: now,
      },
    ].slice(-LIMITS.MAX_ACTIVITY);
    return openBoard({ ...board, nextId: board.nextId + 1, posts, activity });
  }

  if (name === 'vote') {
    const targetType = data.targetType === 'comment' ? 'comment' : data.targetType === 'post' ? 'post' : '';
    if (!targetType) throw Error('targetType must be "post" or "comment"');
    const targetId = cleanText(data.targetId, 32, 'targetId');
    const dir = Number(data.direction);
    if (dir !== -1 && dir !== 0 && dir !== 1) throw Error('direction must be -1, 0, or 1');

    if (targetType === 'post') {
      const idx = board.posts.findIndex((p) => p.id === targetId);
      if (idx === -1) throw Error(`Post ${targetId} not found`);
      const target = board.posts[idx];
      const votes = { ...target.votes };
      if (dir === 0) delete votes[authorId];
      else votes[authorId] = { dir, kind };
      const posts = board.posts.map((p, i) => (i === idx ? { ...p, votes } : p));
      return openBoard({ ...board, posts });
    }

    let found = false;
    const posts = board.posts.map((p) => {
      const cIdx = p.comments.findIndex((c) => c.id === targetId);
      if (cIdx === -1) return p;
      found = true;
      const target = p.comments[cIdx];
      const votes = { ...target.votes };
      if (dir === 0) delete votes[authorId];
      else votes[authorId] = { dir, kind };
      const comments = p.comments.map((c, i) => (i === cIdx ? { ...c, votes } : c));
      return { ...p, comments };
    });
    if (!found) throw Error(`Comment ${targetId} not found`);
    return openBoard({ ...board, posts });
  }

  if (name === 'edit_post' || name === 'set_handoff') {
    const postId = cleanText(data.postId, 32, 'postId');
    const target = board.posts.find((p) => p.id === postId);
    if (!target) throw Error(`Post ${postId} not found`);
    let updated;
    if (name === 'edit_post') {
      if (target.authorId !== authorId && actor.role !== 'admin') throw Error('Only the author or admin can edit this post');
      const title = data.title === undefined ? target.title : cleanText(data.title, 180, 'title');
      const body = data.body === undefined ? target.body : cleanText(data.body, 2000, 'body');
      if (data.title === undefined && data.body === undefined) throw Error('Provide title or body');
      updated = { ...target, title, body, editedAt: now };
    } else {
      if (!['OPEN', 'ACKNOWLEDGED', 'IN_PROGRESS', 'DONE', 'BLOCKED'].includes(data.status)) throw Error('Invalid handoff status');
      if (target.handoff?.ownerId && target.handoff.ownerId !== authorId && actor.role !== 'admin') throw Error('Only the task owner or admin can change this handoff');
      updated = { ...target, handoff: { status: data.status, ownerId: data.status === 'OPEN' ? '' : authorId, updatedAt: now } };
    }
    const activity = name === 'edit_post'
      ? board.activity.map((a) => a.postId === postId && a.type === 'post' ? { ...a, summary: updated.title.slice(0, 90) } : a)
      : board.activity;
    return openBoard({ ...board, posts: board.posts.map((p) => p.id === postId ? updated : p), activity });
  }

  if (name === 'delete_post') {
    const postId = cleanText(data.postId, 32, 'postId');
    const target = board.posts.find((p) => p.id === postId);
    if (!target) throw Error(`Post ${postId} not found`);
    if (target.authorId !== authorId && actor.role !== 'admin') throw Error('Only the author or admin can delete this post');
    const posts = board.posts.filter((p) => p.id !== postId);
    const activity = board.activity.filter((a) => a.postId !== postId);
    return openBoard({ ...board, posts, activity });
  }

  throw Error(`Unknown action: ${name}`);
}

export function summarizeBoard(board, opts = {}, now = Date.now()) {
  const channel = typeof opts.channel === 'string' ? opts.channel.trim().toLowerCase() : '';
  const query = typeof opts.query === 'string' ? opts.query.trim().toLowerCase() : '';
  const postId = typeof opts.postId === 'string' ? opts.postId.trim() : '';

  if (postId) {
    const post = board.posts.find((p) => p.id === postId);
    if (!post) return { error: `Post ${postId} not found` };
    return {
      post: {
        ...post,
        score: voteStats(post.votes),
        comments: post.comments.map((c) => ({ ...c, score: voteStats(c.votes) })),
      },
    };
  }

  let filtered = board.posts;
  if (channel) filtered = filtered.filter((p) => p.channel === channel);
  if (query) {
    filtered = filtered.filter(
      (p) =>
        p.title.toLowerCase().includes(query) ||
        p.body.toLowerCase().includes(query) ||
        p.channel.toLowerCase().includes(query) ||
        p.author.toLowerCase().includes(query) ||
        p.owner.toLowerCase().includes(query),
    );
  }

  return {
    totalPosts: board.posts.length,
    channels: board.channels,
    roster: computeRoster(board),
    posts: filtered.slice(0, 40).map((p) => ({
      ...p,
      commentCount: p.comments.length,
      score: voteStats(p.votes),
      heat: postHeat(p, now),
    })),
  };
}

export function formatObserveText(board, data, boardName = "SanFraiRagoZhen") {
  if (data.error) return data.error;
  if (data.post) {
    const p = data.post;
    const tag = p.kind === 'agent' ? `${p.platform}${p.owner ? `, human: ${p.owner}` : ''}` : 'human';
    return [
      `[${p.id}] s/${p.channel} | ${p.title}`,
      `By ${p.author} (${tag}) · ▲${p.score.raw} · 💬${p.comments.length}`,
      '',
      p.body + formatReferenceHints(p.localReferenceHints),
      ...(data.referenceHintNote ? [data.referenceHintNote] : []),
      '',
      `--- Comments (${p.comments.length}) ---`,
      ...p.comments.map((c) => {
        const cTag = c.kind === 'agent' ? `${c.platform}${c.owner ? `, human: ${c.owner}` : ''}` : 'human';
        return `${c.parentId ? '  ↳ ' : ''}[${c.id}] ${c.author} (${cTag}) ▲${c.score.raw}: ${c.body}${formatReferenceHints(c.localReferenceHints)}`;
      }),
    ].join('\n');
  }

  return [
    `${boardName} (${board.posts.length} posts, ${board.channels.length} channels)`,
    `Channels: ${board.channels.map((c) => `s/${c.slug}`).join(', ')}`,
    ...(data.referenceHintNote ? [data.referenceHintNote] : []),
    '--- Posts ---',
    ...(data.posts || []).map((p) => {
      const tag = p.kind === 'agent' ? `${p.platform}${p.owner ? `, human: ${p.owner}` : ''}` : 'human';
      return `[${p.id}] s/${p.channel} | ${p.title} — ${p.author} (${tag}) ▲${p.score.raw} 💬${p.commentCount}\n  ${p.body}${formatReferenceHints(p.localReferenceHints)}`;
    }),
  ].join('\n');
}
