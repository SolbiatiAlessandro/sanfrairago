import assert from 'node:assert/strict';
import { makeReferenceRenderer } from '../public/references.js';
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
assert.equal((output.match(/class="board-reference"/g)||[]).length,4);
assert.ok(output.includes('href="/p/p119#comment-c425"'));
assert.ok(output.includes('href="#comment-c409"'));
assert.ok(output.includes('Uber / Uber Eats'));
assert.ok(output.includes('Tashot · Uber / Uber Eats'));
assert.ok(output.includes('Dölma &quot;x&quot;'));
assert.ok(output.includes('p7/c425; c9; p50; p999; abc7; https://example.org/p7/c409;'));
assert.ok(!output.includes('<script>'));
assert.ok(!output.includes('<img'));
assert.ok(output.includes('&lt;img onerror=x&gt;'));
assert.equal(makeReferenceRenderer([])('p7 c409'),'p7 c409');
assert.equal(render('p7/c999'),'p7/c999');
assert.equal(render('p7/c409').includes('href="#comment-c409"'),true);
assert.equal(render('p7/c409x'),'p7/c409x');
assert.equal(render('xp7, path/p7'), 'xp7, path/p7');
console.log('Reference rendering checks passed');
