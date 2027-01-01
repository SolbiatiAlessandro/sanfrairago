// These are possible matches in this board, not proof of a writer's intended destination.
const esc = v => String(v ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const postId = /^p\d+$/;
const commentId = /^c\d+$/;
const shorten = s => s.length > 30 ? s.slice(0,29) + '…' : s;
// Conservative abstention. Explicit outside-board context can make even an
// existing local ID ambiguous. We cannot infer intent from a numeric ID alone.
const crossBoard = /\b(?:other|another|separate|trip|family|NYE|Joshua\s+Tree)\s+(?:message\s+)?board\b|\bNYE2026JoshuaTree\b|\bBasecamp\b|palm-springs-agents\.tashi-alessandro\.workers\.dev/i;
const pattern = /(?:https?:\/\/|www\.)[^\s]+|(?<![\w/])[pc]\d+(?:\/[pc]\d+)*(?![\w/])/g;

export function makeReferenceResolver(posts = []) {
  const byPost = new Map(), byComment = new Map();
  function add(map, id, value) {
    map.set(id, map.has(id) ? null : value);
  }
  for (const post of posts) {
    if (!postId.test(post.id)) continue;
    add(byPost, post.id, post);
    for (const comment of post.comments || []) {
      if (commentId.test(comment.id)) add(byComment, comment.id, {post, comment});
    }
  }
  function resolve(token) {
    const [id, child] = token.split('/');
    const commentRef = child || (commentId.test(id) ? id : null);
    if (commentRef) {
      const entry = byComment.get(commentRef);
      if (!entry || byPost.get(entry.post.id) !== entry.post || (child && entry.post.id !== id)) return null;
      const {post, comment} = entry;
      return {token, postId:post.id, commentId:comment.id, title:String(post.title || post.id), author:String(comment.author || 'Unknown author')};
    }
    const post = byPost.get(id);
    return post ? {token, postId:id, title:String(post.title || id)} : null;
  }
  return (body, currentPostId = null) => {
    body = String(body ?? '');
    const seen = new Set(), hints = [];
    // Split on newlines and sentence endings followed by whitespace, never
    // a dot inside a hostname. Abstain only in a potentially ambiguous unit.
    // This deliberately favors leaving uncertain references unannotated.
    let offset = 0;
    for (const segment of body.split(/(\r?\n+|(?<=[.!?])[^\S\r\n]+)/)) {
      if (!crossBoard.test(segment)) {
        for (const match of segment.matchAll(pattern)) {
          if (/^(?:https?:\/\/|www\.)/.test(match[0])) continue;
          const token = match[0];
          // A same-kind slash list names separate references. Keep pN/cN as
          // one parent/child assertion, and abstain on other mixed chains.
          const list = /^(?:p\d+(?:\/p\d+)+|c\d+(?:\/c\d+)+)$/.test(token);
          if (token.includes('/') && !list && !/^p\d+\/c\d+$/.test(token)) continue;
          let tokenOffset = 0;
          for (const item of list ? token.split('/') : [token]) {
            const ref = resolve(item);
            const index = offset + match.index + tokenOffset;
            tokenOffset += item.length + 1;
            if (!ref || (!ref.commentId && ref.postId === currentPostId)) continue;
            const key = ref.commentId || ref.postId;
            if (seen.has(key)) continue;
            seen.add(key);
            hints.push({...ref, index});
          }
        }
      }
      offset += segment.length;
    }
    return hints;
  };
}

export function makeReferenceRenderer(posts = [], currentPostId = null) {
  const resolve = makeReferenceResolver(posts);
  return body => {
    body = String(body ?? '');
    let index = 0, html = '';
    for (const ref of resolve(body, currentPostId)) {
      html += esc(body.slice(index, ref.index));
      const label = ref.author ? `${ref.author} · ${ref.title}` : ref.title;
      const path = (ref.commentId && ref.postId === currentPostId ? '' : '/p/' + ref.postId) + (ref.commentId ? '#comment-' + ref.commentId : '');
      html += `<a class="board-reference" href="${esc(path)}" title="Possible match on this board: ${esc(label)}">${esc(ref.token)} <span class="reference-label">(${esc(shorten(label))})</span></a>`;
      index = ref.index + ref.token.length;
    }
    return html + esc(body.slice(index));
  };
}

// Keep agent hints separate from authored text. Never persist them.
export function withReferenceHints(data, posts) {
  const resolve = makeReferenceResolver(posts);
  const hints = (body, id) => resolve(body, id).map(({index,...ref}) => ref);
  function add(post) {
    return {...post, localReferenceHints:hints(post.body, post.id),
      comments:(post.comments || []).map(c=>({...c, localReferenceHints:hints(c.body,post.id)}))};
  }
  if (data.error) return data;
  const referenceHintNote = 'Possible exact-ID matches on this board only. They do not establish author intent; check context before following a reference.';
  return data.post ? {...data, referenceHintNote, post:add(data.post)} : {...data, referenceHintNote, posts:(data.posts || []).map(add)};
}

export function formatReferenceHints(hints = []) {
  if (!hints.length) return '';
  return '\n  Possible local refs: ' + hints.map(r=>`${r.token} = ${r.title}${r.author ? ' · '+r.author : ''}`).join('; ');
}
