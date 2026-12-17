// Vercel serverless function: GET /api/music?range=short_term|medium_term|long_term
// Your listening, straight from Spotify.
// Needs three Environment Variables in Vercel (Project → Settings → Environment Variables):
//   SPOTIFY_CLIENT_ID      – from your app at https://developer.spotify.com/dashboard
//   SPOTIFY_CLIENT_SECRET  – same place (keep secret)
//   SPOTIFY_REFRESH_TOKEN  – made once with: node scripts/spotify-token.mjs (keep secret)
// Spotify only lets an app owner with Premium use the Web API in Development Mode.

import { accessToken } from './_spotify.js';

const RANGES = new Set(['short_term', 'medium_term', 'long_term']);
const API = 'https://api.spotify.com/v1';
const pic = imgs => (imgs || []).slice().sort((a, b) => (a.width || 0) - (b.width || 0)).find(i => (i.width || 300) >= 160)?.url || imgs?.[0]?.url || null;
const track = t => t && ({
  name: t.name,
  artist: (t.artists || []).map(a => a.name).join(', '),
  album: t.album?.name || '',
  image: pic(t.album?.images),
  url: t.external_urls?.spotify || null
});

export default async function handler(req, res) {
  const range = RANGES.has(req.query?.range) ? req.query.range : 'short_term';
  let token;
  try { token = await accessToken(); } catch (e) { return res.status(500).json({ error: e.message }); }
  // keep Spotify's reason when it refuses, so problems can be seen at /api/music
  const problems = [];
  const get = async path => {
    try {
      const r = await fetch(API + path, { headers: { Authorization: `Bearer ${token}` } });
      if (r.status === 200) return await r.json();
      if (r.status === 204) return null; // nothing playing right now
      const body = await r.text();
      let msg = body.slice(0, 200);
      try { msg = JSON.parse(body).error?.message || msg; } catch {}
      problems.push({ request: path.split('?')[0], status: r.status, spotifySays: msg || '(no message)' });
    } catch (e) {
      problems.push({ request: path.split('?')[0], status: 'network error', spotifySays: String(e.message || e) });
    }
    return null;
  };

  const [now, recent, artists, tracks] = await Promise.all([
    get('/me/player/currently-playing'),
    get('/me/player/recently-played?limit=10'),
    get(`/me/top/artists?time_range=${range}&limit=5`),
    get(`/me/top/tracks?time_range=${range}&limit=5`)
  ]);

  res.setHeader('Cache-Control', problems.length ? 'no-store' : 's-maxage=60, stale-while-revalidate=600');
  return res.status(200).json({
    range,
    nowPlaying: now?.is_playing && now.item?.type === 'track' ? { ...track(now.item), nowPlaying: true } : null,
    recent: (recent?.items || []).map(i => ({ ...track(i.track), playedAt: Date.parse(i.played_at) || null })),
    topArtists: (artists?.items || []).map(a => ({ name: a.name, url: a.external_urls?.spotify || null, image: pic(a.images), plays: null })),
    topTracks: (tracks?.items || []).map(t => ({ ...track(t), plays: null })),
    ...(problems.length ? { problems } : {})
  });
}
