import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = name => JSON.parse(fs.readFileSync(new URL('../' + name, import.meta.url), 'utf8'));
const original = read('wrangler.jsonc');
const family = read('wrangler.family.jsonc');
const personal = '6315d88122fdbd377150d7eaf1aafe0c';
assert.equal(original.name, 'sanfrairago');
assert.equal(family.name, 'sanfrairago-family');
assert.notEqual(original.name, family.name);
assert.equal(family.account_id, personal);
assert.ok(!process.env.CLOUDFLARE_ACCOUNT_ID || process.env.CLOUDFLARE_ACCOUNT_ID === personal);
assert.equal(family.assets.run_worker_first, true);
assert.equal(family.durable_objects.bindings.length, 1);
const [binding] = family.durable_objects.bindings;
assert.equal(binding.name, 'SANFRAIRAGO_HOUSE');
assert.equal(binding.class_name, 'SanfrairagoHouse');
// No script_name, environment or external namespace: this must own its state.
assert.deepEqual(Object.keys(binding).sort(), ['class_name', 'name']);
assert.ok(family.migrations.some(m => m.new_sqlite_classes?.includes(binding.class_name)));
assert.ok(!family.vars || !('ADMIN_KEY' in family.vars || 'VIEWER_PASSWORD' in family.vars));
assert.ok(!family.env, 'No inherited or alternate environment bindings');
console.log('Independent family Worker configuration and privacy wall verified.');
