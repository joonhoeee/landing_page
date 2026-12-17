// Vercel serverless function: GET /api/steam-genres
// Your top 5 genres, weighted by hours played.
// Steam's library list has no genres, so this looks up your 20 most played games
// on the Steam store and adds up your hours for each genre they belong to.
// Uses the same STEAM_API_KEY and STEAM_ID as api/steam.js. The result is cached for a day.

const SKIP = new Set(['Free to Play', 'Free To Play', 'Early Access']); // labels, not genres
const TOP_GAMES = 20;

export default async function handler(req, res) {
  const key = process.env.STEAM_API_KEY;
  const id = process.env.STEAM_ID;
  if (!key || !id) return res.status(500).json({ error: 'STEAM_API_KEY or STEAM_ID is not set in Vercel.' });

  const owned = await fetch(`https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?key=${encodeURIComponent(key)}&steamid=${encodeURIComponent(id)}&include_appinfo=1&include_played_free_games=1&format=json`)
    .then(r => (r.ok ? r.json() : null)).catch(() => null);
  const games = (owned?.response?.games || [])
    .filter(g => g.playtime_forever > 0)
    .sort((a, b) => b.playtime_forever - a.playtime_forever)
    .slice(0, TOP_GAMES);
  if (!games.length) return res.status(200).json({ genres: [], note: 'No playtime found. Is "Game details" public?' });

  const details = await Promise.all(games.map(g =>
    fetch(`https://store.steampowered.com/api/appdetails?appids=${g.appid}&l=english`, { signal: AbortSignal.timeout(7000) })
      .then(r => (r.ok ? r.json() : null))
      .then(d => d?.[g.appid]?.data?.genres || [])
      .catch(() => [])
  ));

  const tally = {};
  games.forEach((g, i) => {
    for (const { description: name } of details[i]) {
      if (!name || SKIP.has(name)) continue;
      const t = (tally[name] ||= { name, minutes: 0, games: 0, topGame: g.name, names: [] });
      t.minutes += g.playtime_forever;
      if (t.names.length < 3) t.names.push(g.name); // top 3 by playtime
      t.games += 1; // games are sorted by playtime, so topGame stays the most played one
    }
  });

  const genres = Object.values(tally)
    .sort((a, b) => b.minutes - a.minutes)
    .slice(0, 5)
    .map(t => ({ name: t.name, hours: Math.round(t.minutes / 60), games: t.games, topGame: t.topGame, names: t.names }));

  res.setHeader('Cache-Control', 's-maxage=86400, stale-while-revalidate=604800');
  return res.status(200).json({ genres, basedOn: games.length });
}
