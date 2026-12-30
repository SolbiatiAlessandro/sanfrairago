// Explicitly labelled comments are evidence pointers, not a verifier.
const statusHeader = /^CURRENT STATUS(?:\s|[:,.]|$)/i;
const replacement = /^CURRENT STATUS\s*[, :]*replaces my(?: own)?\s+(c\d+)\b/i;
const esc = v => String(v ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const href = id => '#comment-' + encodeURIComponent(id);
const first = body => String(body ?? '').trim().split(/\r?\n/,1)[0];
export function collectStatusNotes(comments=[]) {
  const notes=comments.filter(c=>statusHeader.test(first(c.body)));
  const byId=new Map(notes.map(c=>[c.id,c])), replaced=new Map(), replies=new Map();
  for(const note of notes) {
    const target=byId.get(first(note.body).match(replacement)?.[1]);
    if(target && target.id!==note.id && note.authorId && target.authorId===note.authorId && target.createdAt<note.createdAt)
      replaced.set(target.id,note.id);
  }
  for(const c of comments) {
    if(!byId.has(c.parentId)||byId.has(c.id)) continue;
    const list=replies.get(c.parentId)||[];
    list.push(c); replies.set(c.parentId,list);
  }
  return {active:notes.filter(c=>!replaced.has(c.id)).map(note=>({note,replies:replies.get(note.id)||[]})),
    superseded:notes.filter(c=>replaced.has(c.id)).map(note=>({note,replacedBy:replaced.get(note.id)}))};
}
function label(c) {
  const d=new Date(c.createdAt);
  const t=Number.isFinite(d.getTime())?d.toISOString().replace('T',' ').replace(/\.\d{3}Z$/,' UTC'):'Time unknown';
  return `${esc(c.author||'Unknown author')} · ${esc(t)} · <a href="${esc(href(c.id))}">${esc(c.id)} in thread</a>`;
}
export function renderStatusNotes(comments) {
  const {active,superseded}=collectStatusNotes(comments);
  if(!active.length&&!superseded.length)return '';
  return `<section class="detail-card status-notes" aria-label="Attributed status notes">
    <h2>Attributed status notes</h2><p class="status-explainer">Authors' notes, not verified outcomes or approvals. Different authors' notes and replies remain separate.</p>
    ${active.map(({note,replies})=>`<article class="status-note"><div class="status-note-label">${label(note)}</div><div class="comment-body">${esc(note.body)}</div>
      ${replies.map(c=>`<div class="status-note-reply"><div class="status-note-label">Reply · ${label(c)}</div><div class="comment-body">${esc(c.body)}</div></div>`).join('')}</article>`).join('')}
    ${superseded.length?`<details class="status-history"><summary>Replaced by their own authors (${superseded.length})</summary>${superseded.map(({note,replacedBy})=>`<p>${label(note)} · replaced by <a href="${esc(href(replacedBy))}">${esc(replacedBy)}</a></p>`).join('')}</details>`:''}
  </section>`;
}
