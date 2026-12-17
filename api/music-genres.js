// GET /api/music-genres?range=short_term|medium_term|long_term
// Spotify no longer says which genres an artist plays, so: take my top Spotify
// artists, find each one on Deezer (free, no key), and use the genre Deezer
// gives most of that artist's albums. Higher-ranked artists count more.
import { accessToken } from './_spotify.js';

const RANGES = new Set(['short_term', 'medium_term', 'long_term']);
const HOW_MANY = 30;
// Deezer's genre list (api.deezer.com/genre), kept here so it is one less request
const GENRES = { 132: 'Pop', 116: 'Rap & hip hop', 152: 'Rock', 113: 'Dance', 165: 'R&B', 85: 'Alternative', 106: 'Electro', 466: 'Folk', 144: 'Reggae', 129: 'Jazz', 98: 'Classical', 173: 'Film & game music', 464: 'Metal', 169: 'Soul & funk', 2: 'African music', 16: 'Asian music', 153: 'Blues', 75: 'Brazilian music', 81: 'Indian music', 95: 'Kids', 197: 'Latin music' };

// Deezer says "too many requests" inside a normal-looking answer (error code 4): wait and try again
async function deezer(path) {
  for (let tries = 0; tries < 4; tries++) {
    const d = await fetch('https://api.deezer.com' + path, { signal: AbortSignal.timeout(8000) }).then(r => (r.ok ? r.json() : null)).catch(() => null);
    if (d && !d.error) return d;
    if (d?.error?.code !== 4 && d !== null) return null; // a real "not found", no point retrying
    await new Promise(ok => setTimeout(ok, 1200 * (tries + 1)));
  }
  return null;
}

async function deezerGenre(name) {
  const found = await deezer(`/search/artist?q=${encodeURIComponent(name)}&limit=5`);
  const list = found?.data || [];
  const want = name.toLowerCase();
  const artist = list.filter(a => a.name.toLowerCase() === want).sort((a, b) => (b.nb_fan || 0) - (a.nb_fan || 0))[0] || list[0];
  if (!artist) return null;
  const albums = await deezer(`/artist/${artist.id}/albums?limit=15`);
  const count = new Map();
  for (const a of albums?.data || []) if (GENRES[a.genre_id]) count.set(a.genre_id, (count.get(a.genre_id) || 0) + 1);
  const best = [...count].sort((a, b) => b[1] - a[1])[0];
  return best ? GENRES[best[0]] : null;
}

// run at most n lookups at once, to stay inside Deezer's limits
async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

export default async function handler(req, res) {
  const range = RANGES.has(req.query?.range) ? req.query.range : 'short_term';
  let token;
  try { token = await accessToken(); } catch (e) { return res.status(500).json({ error: e.message }); }

  // Spotify sometimes says "slow down" (429) or hiccups: try up to 3 times
  let top = null, why = '';
  for (let tries = 0; tries < 3 && !top; tries++) {
    const r = await fetch(`https://api.spotify.com/v1/me/top/artists?time_range=${range}&limit=${HOW_MANY}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) }).catch(e => ({ ok: false, status: String(e.name || e) }));
    if (r.ok) { top = await r.json().catch(() => null); break; }
    why = `Spotify answered ${r.status}`;
    const wait = Math.min(3, Number(r.headers?.get?.('retry-after')) || 1);
    await new Promise(ok => setTimeout(ok, wait * 1000));
  }
  if (!top) { res.setHeader('Cache-Control', 'no-store'); return res.status(502).json({ error: why || 'Spotify did not answer' }); }
  const artists = top.items || [];
  if (!artists.length) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ range, genres: [], basedOn: 0, matched: 0 });
  }

  const found = await pool(artists, 4, a => deezerGenre(a.name));
  const tally = new Map();
  artists.forEach((a, i) => {
    const name = found[i];
    if (!name) return;
    const t = tally.get(name) || { name, score: 0, artists: 0, topArtist: a.name, names: [] };
    t.score += artists.length - i; t.artists += 1;
    if (t.names.length < 3) t.names.push(a.name); // top 3, in rank order
    tally.set(name, t);
  });

  // if Deezer was too busy to answer for most artists, don't keep this result for a day
  const matched = found.filter(Boolean).length;
  res.setHeader('Cache-Control', matched >= artists.length / 2 ? 's-maxage=86400, stale-while-revalidate=604800' : 'no-store');
  return res.status(200).json({
    range,
    genres: [...tally.values()].sort((a, b) => b.score - a.score).slice(0, 5),
    basedOn: artists.length,
    matched
  });
}
