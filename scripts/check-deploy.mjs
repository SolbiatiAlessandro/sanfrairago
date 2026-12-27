import assert from 'node:assert/strict';
import fs from 'node:fs';
const config = JSON.parse(fs.readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8'));
const personal = '6315d88122fdbd377150d7eaf1aafe0c';
assert.equal(config.account_id, personal, 'Deployment must use the personal account');
assert.equal(config.assets.run_worker_first, true, 'Private assets must pass the Worker auth wall');
assert.ok(!process.env.CLOUDFLARE_ACCOUNT_ID || process.env.CLOUDFLARE_ACCOUNT_ID === personal, 'Environment must use the personal account');
console.log('Personal account and worker-first privacy configuration verified.');
