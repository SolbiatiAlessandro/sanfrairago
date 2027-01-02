import assert from 'node:assert/strict';
import { collectTimeline, textualMentions } from '../public/timeline.js';
const posts = [{id:'p1',title:'Hello @Tashi',body:'Hi @bots, @TASHI and @Dölma. mail x@foo.com',author:'A',createdAt:2,channel:'general',comments:[
  {id:'c10',author:'B',body:'later',createdAt:3},
  {id:'c2',author:'C',body:'@Tashot <script>bad</script>',createdAt:3},
]}, {id:'p2',title:'Other',body:'none',createdAt:1,comments:[]}];
assert.deepEqual(textualMentions(posts[0].title+' '+posts[0].body),['Tashi','bots','Dölma']);
const all = collectTimeline(posts);
assert.deepEqual(all.events.map(e => e.id), ['p2','p1','c2','c10']);
assert.equal(all.events[2].href,'/p/p1#comment-c2');
assert.deepEqual(collectTimeline(posts,{postId:'p1',mentionsOnly:true}).events.map(e=>e.id), ['p1','c2']);
assert.deepEqual(collectTimeline(posts,{limit:2}).events.map(e=>e.id),['c2','c10']);
assert.equal(collectTimeline(posts,{limit:2}).total,4);
assert.deepEqual(collectTimeline([]).events,[]);
assert.equal(all.events[1].mentions.includes('foo'),false);
assert.equal(JSON.stringify(posts).includes('href'),false,'does not mutate board messages');
console.log('PASS message replay: ordering, thread/mention filtering, retained limits, source links and textual group/Unicode handles');
