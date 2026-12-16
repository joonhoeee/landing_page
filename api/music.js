// Vercel serverless function: GET /api/music?period=7day|1month|12month
// Your listening from Last.fm (connect Spotify to Last.fm so every song is recorded).
// Needs two Environment Variables in Vercel (Project → Settings → Environment Variables):
//   LASTFM_API_KEY – from https://www.last.fm/api/account/create (keep secret)
//   LASTFM_USER    – your Last.fm username

const API = 'https://ws.audioscrobbler.com/2.0/';
const PERIODS = new Set(['7day', '1month', '12month']);
// Last.fm returns this grey star picture when it has no real image
const BLANK = '2a96cbd8b46e442fc41c2b86b821562f';
const img = arr => {
  const url = (arr || []).find(i => i.size === 'extralarge')?.['#text'] || (arr || []).at(-1)?.['#text'] || '';
  return url && !url.includes(BLANK) ? url : null;
};

export default async function handler(req, res) {
  const key = process.env.LASTFM_API_KEY;
  const user = process.env.LASTFM_USER;
  if (!key || !user) return res.status(500).json({ error: 'LASTFM_API_KEY or LASTFM_USER is not set in Vercel.' });
  const period = PERIODS.has(req.query?.period) ? req.query.period : '1month';
  const call = (method, extra = '') =>
    fetch(`${API}?method=${method}&user=${encodeURIComponent(user)}&api_key=${encodeURIComponent(key)}&format=json${extra}`)
      .then(r => (r.ok ? r.json() : null)).catch(() => null);

  const [recent, artists, tracks, albums, info] = await Promise.all([
    call('user.getrecenttracks', '&limit=11'),
    call('user.gettopartists', `&period=${period}&limit=5`),
    call('user.gettoptracks', `&period=${period}&limit=5`),
    call('user.gettopalbums', `&period=${period}&limit=12`),
    call('user.getinfo')
  ]);
  if (!recent && !artists && !info) return res.status(502).json({ error: 'Could not reach Last.fm.' });

  const recentList = (recent?.recenttracks?.track || []).map(t => ({
    name: t.name,
    artist: t.artist?.['#text'] || t.artist?.name || '',
    album: t.album?.['#text'] || '',
    image: img(t.image),
    url: t.url,
    nowPlaying: t['@attr']?.nowplaying === 'true',
    playedAt: t.date?.uts ? Number(t.date.uts) * 1000 : null
  }));
  // artist pictures on Last.fm are mostly blank, so borrow the cover of that artist's top album
  const albumArt = {};
  for (const a of albums?.topalbums?.album || []) {
    const name = a.artist?.name, pic = img(a.image);
    if (name && pic && !albumArt[name]) albumArt[name] = pic;
  }

  res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=600');
  return res.status(200).json({
    period,
    user: info?.user ? { name: info.user.name, url: info.user.url, scrobbles: Number(info.user.playcount) || 0, since: Number(info.user.registered?.unixtime) * 1000 || null } : null,
    nowPlaying: recentList.find(t => t.nowPlaying) || null,
    recent: recentList.filter(t => !t.nowPlaying).slice(0, 10),
    topArtists: (artists?.topartists?.artist || []).map(a => ({ name: a.name, plays: Number(a.playcount), url: a.url, image: albumArt[a.name] || null })),
    topTracks: (tracks?.toptracks?.track || []).map(t => ({ name: t.name, artist: t.artist?.name || '', plays: Number(t.playcount), url: t.url }))
  });
}
