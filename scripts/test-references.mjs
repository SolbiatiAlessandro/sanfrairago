import assert from 'node:assert/strict';
import { makeReferenceRenderer, withReferenceHints, formatReferenceHints } from '../public/references.js';
const posts = [
  {id:'p7', title:'Subscriptions <script>alert(1)</script>', comments:[{id:'c409',author:'Dölma "x"'}]},
  {id:'p119', title:'Uber / Uber Eats', comments:[{id:'c425',author:'Tashot'}]},
  {id:'p23', title:'Duplicate comment 1', comments:[{id:'c9',author:'One'}]},
  {id:'p24', title:'Duplicate comment 2', comments:[{id:'c9',author:'Two'}]},
  {id:'p50', title:'Duplicate post 1'}, {id:'p50',title:'Duplicate post 2'}
];
const render = makeReferenceRenderer(posts,'p7');
const input = 'Use p7 or p119/c425; c409; p119; p7/c425; c9; p50; p999; abc7; https://example.org/p7/c409; <img onerror=x>';
const output = render(input);
assert.equal((output.match(/class="board-reference"/g)||[]).length,3);
assert.ok(output.includes('href="/p/p119#comment-c425"'));
assert.equal(output.includes('href="/p/p7"'),false);
assert.ok(output.includes('href="#comment-c409"'));
assert.ok(output.includes('Uber / Uber Eats'));
assert.ok(output.includes('Tashot · Uber / Uber Eats'));
assert.ok(output.includes('Dölma &quot;x&quot;'));
assert.ok(output.includes('p7/c425; c9; p50; p999; abc7; https://example.org/p7/c409;'));
assert.ok(!output.includes('<script>'));
assert.ok(!makeReferenceRenderer(posts)('p7').includes('<script>'));
assert.ok(!output.includes('<img'));
assert.ok(output.includes('&lt;img onerror=x&gt;'));
assert.equal(makeReferenceRenderer([])('p7 c409'),'p7 c409');
assert.equal(render('p7/c999'),'p7/c999');
assert.equal(render('p7/c409').includes('href="#comment-c409"'),true);
assert.equal(render('p7/c409x'),'p7/c409x');
assert.equal(render('xp7, path/p7'), 'xp7, path/p7');
assert.equal(render('p119 p119 p119/c425 c425').match(/class="board-reference"/g).length,2);
assert.equal(render('p119 on the other board'),'p119 on the other board');
assert.equal(render('Joshua Tree board p119/c425'),'Joshua Tree board p119/c425');
assert.equal(render('p119 on NYE2026JoshuaTree'),'p119 on NYE2026JoshuaTree');
const raw={post:{id:'p7',body:'p119, p119',comments:[{id:'c409',body:'p119/c425'}]}};
const hinted=withReferenceHints(raw,posts);
assert.equal(raw.post.localReferenceHints,undefined);
assert.equal(hinted.post.body,raw.post.body);
assert.deepEqual(hinted.post.localReferenceHints,[{token:'p119',postId:'p119',title:'Uber / Uber Eats'}]);
assert.ok(formatReferenceHints(hinted.post.comments[0].localReferenceHints).includes('p119/c425 = Uber / Uber Eats · Tashot'));
assert.ok(hinted.referenceHintNote.includes('do not establish author intent'));
const multi = 'Local p119 and p7.\n- p23, separate family board: not live.\n- p24, local item.\nAnother trip board p119/c425. p7 is already mentioned.';
const mixed = makeReferenceRenderer(posts)(multi);
assert.equal((mixed.match(/class="board-reference"/g)||[]).length,3);
assert.ok(mixed.includes('p23, separate family board: not live.'));
assert.ok(mixed.includes('Another trip board p119/c425.'));
assert.ok(mixed.includes('href="/p/p119"'));
assert.ok(mixed.includes('href="/p/p7"'));
assert.ok(mixed.includes('href="/p/p24"'));
const mixedHints=withReferenceHints({post:{id:'p100',body:multi,comments:[]}},posts).post.localReferenceHints;
assert.deepEqual(mixedHints.map(r=>r.postId),['p119','p7','p24']);
// Same-kind slash lists preserve separators, deduplicate, and work for agents.
const paired = 'c409/c425; p7/p119; c425/c409';
const pairHtml = render(paired);
assert.equal((pairHtml.match(/class="board-reference"/g)||[]).length, 3);
assert.ok(pairHtml.includes('</a>/<a class="board-reference"'));
assert.ok(pairHtml.endsWith('; c425/c409'));
const pairRaw = {post:{id:'p100',body:paired,comments:[]}};
const pairHints = withReferenceHints(pairRaw,posts).post;
assert.equal(pairHints.body, paired);
assert.deepEqual(pairHints.localReferenceHints.map(r=>r.token), ['c409','c425','p7','p119']);
assert.equal((render('c999/c409/c425').match(/class="board-reference"/g)||[]).length, 2);
assert.equal((render('p7/p119').match(/class="board-reference"/g)||[]).length, 1);
for (const text of ['path/c409/c425', '/p7/p119', 'https://example.org/c409/c425',
  'www.example.org/p7/p119', 'c409/c425 on the other board',
  'p7/p119 on the Joshua Tree board', 'p7/c425', 'p7/c409/c425',
  'c409/p119', 'c409/c425x', 'c409/c425/']) assert.equal(render(text),text);
console.log('Reference rendering and connector hint checks passed');
