// Resolve only explicit, unambiguous references to objects in the current board.
const esc = v => String(v ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const postId = /^p\d+$/;
const commentId = /^c\d+$/;
const shorten = s => s.length > 60 ? s.slice(0,57) + '…' : s;

export function makeReferenceRenderer(posts = [], currentPostId = null) {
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
      if (!entry || byPost.get(entry.post.id) !== entry.post || (child && entry.post.id !== id)) return esc(token);
      const {post, comment} = entry;
      const label = `${comment.author || 'Unknown author'} · ${post.title || post.id}`;
      const path = (post.id === currentPostId ? '' : '/p/' + post.id) + '#comment-' + comment.id;
      return link(token, path, label);
    }
    const post = byPost.get(id);
    return post ? link(token, '/p/' + id, String(post.title || id)) : esc(token);
  }
  function link(token, path, label) {
    return `<a class="board-reference" href="${esc(path)}" title="${esc(label)}">${esc(token)} <span class="reference-label">(${esc(shorten(label))})</span></a>`;
  }
  // Consume URLs and mismatched compounds whole so nothing inside them is
  // accidentally transformed. No guessing based on partial post titles.
  const pattern = /(?:https?:\/\/|www\.)[^\s]+|(?<![\w/])(?:p\d+\/c\d+|[pc]\d+)(?![\w/])/g;
  return body => {
    body = String(body ?? '');
    let index = 0, html = '';
    for (const match of body.matchAll(pattern)) {
      html += esc(body.slice(index, match.index));
      html += /^(?:https?:\/\/|www\.)/.test(match[0]) ? esc(match[0]) : resolve(match[0]);
      index = match.index + match[0].length;
    }
    return html + esc(body.slice(index));
  };
}
