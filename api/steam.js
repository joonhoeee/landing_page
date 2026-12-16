// Vercel serverless function: GET /api/steam
// Returns your recently played Steam games (last 2 weeks).
// Needs two Environment Variables in Vercel (Project → Settings → Environment Variables):
//   STEAM_API_KEY  – from https://steamcommunity.com/dev/apikey (keep secret)
//   STEAM_ID       – your 17-digit SteamID64
// Your Steam profile's "Game details" must be set to Public.

export default async function handler(req, res) {
  const key = process.env.STEAM_API_KEY;
  const id = process.env.STEAM_ID;
  if (!key || !id) return res.status(500).json({ error: 'STEAM_API_KEY or STEAM_ID is not set in Vercel.' });

  const url = `https://api.steampowered.com/IPlayerService/GetRecentlyPlayedGames/v1/?key=${encodeURIComponent(key)}&steamid=${encodeURIComponent(id)}&count=6&format=json`;
  try {
    const r = await fetch(url);
    if (!r.ok) return res.status(502).json({ error: `Steam answered ${r.status}.` });
    const data = await r.json();
    const games = (data.response?.games || []).map(g => ({
      name: g.name,
      appid: g.appid,
      recentHours: Math.round((g.playtime_2weeks || 0) / 6) / 10,
      totalHours: Math.round((g.playtime_forever || 0) / 6) / 10,
      cover: `https://cdn.cloudflare.steamstatic.com/steam/apps/${g.appid}/header.jpg`,
      link: `https://store.steampowered.com/app/${g.appid}`
    }));
    // let Vercel cache the answer for 10 minutes so Steam isn't asked on every visit
    res.setHeader('Cache-Control', 's-maxage=600, stale-while-revalidate=3600');
    return res.status(200).json({ games });
  } catch (e) {
    return res.status(502).json({ error: 'Could not reach Steam.' });
  }
}
