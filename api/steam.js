// Vercel serverless function: GET /api/steam
// Returns your Steam profile, what you're playing now, recent games and all-time most played.
// Needs two Environment Variables in Vercel (Project → Settings → Environment Variables):
//   STEAM_API_KEY  – from https://steamcommunity.com/dev/apikey (keep secret)
//   STEAM_ID       – your 17-digit SteamID64
// Your Steam profile's "Game details" must be set to Public.

const API = 'https://api.steampowered.com';
const hours = mins => Math.round((mins || 0) / 6) / 10;
const cover = appid => `https://cdn.cloudflare.steamstatic.com/steam/apps/${appid}/header.jpg`;
const store = appid => `https://store.steampowered.com/app/${appid}`;
const STATES = ['Offline', 'Online', 'Busy', 'Away', 'Snooze', 'Looking to trade', 'Looking to play'];

export default async function handler(req, res) {
  const key = process.env.STEAM_API_KEY;
  const id = process.env.STEAM_ID;
  if (!key || !id) return res.status(500).json({ error: 'STEAM_API_KEY or STEAM_ID is not set in Vercel.' });
  const q = `key=${encodeURIComponent(key)}&steamid=${encodeURIComponent(id)}&format=json`;
  const get = url => fetch(url).then(r => (r.ok ? r.json() : null)).catch(() => null);

  const [summary, recent, owned] = await Promise.all([
    get(`${API}/ISteamUser/GetPlayerSummaries/v2/?key=${encodeURIComponent(key)}&steamids=${encodeURIComponent(id)}`),
    get(`${API}/IPlayerService/GetRecentlyPlayedGames/v1/?${q}&count=6`),
    get(`${API}/IPlayerService/GetOwnedGames/v1/?${q}&include_appinfo=1&include_played_free_games=1`)
  ]);
  if (!summary && !recent && !owned) return res.status(502).json({ error: 'Could not reach Steam.' });

  const p = summary?.response?.players?.[0];
  const ownedGames = owned?.response?.games || [];
  const game = g => ({ name: g.name, appid: g.appid, recentHours: hours(g.playtime_2weeks), totalHours: hours(g.playtime_forever), cover: cover(g.appid), link: store(g.appid) });

  res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=3600');
  return res.status(200).json({
    profile: p ? {
      name: p.personaname,
      avatar: p.avatarfull,
      url: p.profileurl,
      status: STATES[p.personastate] || 'Offline',
      nowPlaying: p.gameextrainfo ? { name: p.gameextrainfo, appid: p.gameid, cover: p.gameid ? cover(p.gameid) : null, link: p.gameid ? store(p.gameid) : null } : null
    } : null,
    stats: owned ? {
      gamesOwned: owned.response?.game_count ?? ownedGames.length,
      totalHours: Math.round(ownedGames.reduce((t, g) => t + (g.playtime_forever || 0), 0) / 60)
    } : null,
    recent: (recent?.response?.games || []).map(game),
    mostPlayed: [...ownedGames].filter(g => g.playtime_forever > 0).sort((a, b) => b.playtime_forever - a.playtime_forever).slice(0, 6).map(game)
  });
}
