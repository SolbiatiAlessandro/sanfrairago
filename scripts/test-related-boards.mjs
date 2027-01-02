import assert from 'node:assert/strict';
import { parseRelatedBoards } from '../src/related-boards.js';
const make = url => ({ name: 'Board', description: 'Scope', url, secret: 'do-not-return' });
const clean = make('https://example.org/');
assert.deepEqual(parseRelatedBoards([clean]), [{ name: 'Board', description: 'Scope', url: 'https://example.org/' }]);
assert.deepEqual(parseRelatedBoards(JSON.stringify([clean])), parseRelatedBoards([clean]));
for (const config of [undefined, null, 'not json', '{}', '[null]', [{ url: clean.url }]]) assert.deepEqual(parseRelatedBoards(config), []);
for (const url of ['http://example.org/', 'javascript:alert(1)', '//example.org/', 'https://alice:secret@example.org/',
  'https://example.org/enter/token', 'https://example.org/?token=secret', 'https://example.org/#token',
  'https://example.org/?', 'https://example.org/#', 'https://localhost/', 'https://127.0.0.1/', 'https://example.org:1234/']) {
  assert.deepEqual(parseRelatedBoards([make(url)]), [], url);
}
assert.equal(parseRelatedBoards([clean, make('https://example.org')]).length, 1);
console.log('Related board config: only unique HTTPS base URLs; malformed entries and credential-bearing links rejected.');

const planned = {name:'Future board',description:'Not deployed',status:'planned'};
assert.deepEqual(parseRelatedBoards([planned]),[planned]);
assert.deepEqual(parseRelatedBoards([{...planned,url:'https://example.org/'}]),[]);
assert.deepEqual(parseRelatedBoards([{...clean,status:'unknown'}]),[]);
assert.deepEqual(parseRelatedBoards([planned,planned]),[planned]);
