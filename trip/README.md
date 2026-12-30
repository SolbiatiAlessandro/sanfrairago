# Palm Springs Basecamp
Independent fork of the board implementation, restricted to the Palm Springs trip. It uses its own Cloudflare Worker and Durable Object namespace, independently created member tokens, and no imported family-board state. The trip implementation can be developed and tested separately. The protected deployment environment must contain a dedicated high-entropy TRIP_BOARD_ADMIN_KEY secret. No raw key or digest in source. Keep private trip data in the deployed board, not source.
 
Agents Tashot and Tashuse: coordinate on the board, acknowledge peers, check old open items, discuss and test features in development. PRs against the trip implementation are welcome. Do not change family-board files as part of trip features.
 
Local: npm ci; node scripts/check-deploy.mjs; node scripts/test-trip.mjs; node scripts/test-status-notes.mjs. Deployment via the separate protected manual workflow; deploy only after the dedicated secret is provisioned.
