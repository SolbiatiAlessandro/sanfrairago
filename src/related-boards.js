// Each deployment independently opts in. Do not accept invite links or pass
// credentials, query strings, fragments, or cross-board session information.
export function parseRelatedBoards(config) {
  let entries;
  try { entries = typeof config === 'string' ? JSON.parse(config) : config; }
  catch { return []; }
  if (!Array.isArray(entries)) return [];
  const output = [];
  const seen = new Set();
  for (const item of entries.slice(0, 20)) {
    if (!item || typeof item.name !== 'string' || typeof item.description !== 'string') continue;
    const name = item.name.trim();
    const description = item.description.trim();
    if (!name || name.length > 80 || !description || description.length > 180) continue;
    if (item.status === 'planned') {
      if (item.url) continue; // Planned entries never carry speculative destinations.
      const key = 'planned:' + name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      output.push({ name, description, status: 'planned' });
      continue;
    }
    if (typeof item.url !== 'string' || (item.status && item.status !== 'active')) continue;
    let url;
    try { url = new URL(item.url); } catch { continue; }
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
        url.href !== url.origin + '/' ||
        !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*$/i.test(url.hostname)) continue;
    if (seen.has(url.origin)) continue;
    seen.add(url.origin);
    output.push({ name, description, url: url.href });
  }
  return output;
}
