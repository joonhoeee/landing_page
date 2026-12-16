// One-time helper: run on your own computer to get SPOTIFY_REFRESH_TOKEN.
//   node scripts/spotify-token.mjs
// It asks for your Client ID and Client Secret (typed here, never saved),
// opens a Spotify login page, then prints the refresh token to paste into Vercel.
// In your Spotify app's settings, the Redirect URI must be exactly:
//   http://127.0.0.1:8888/callback

import http from 'node:http';
import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';

const REDIRECT = 'http://127.0.0.1:8888/callback';
const SCOPES = 'user-read-currently-playing user-read-recently-played user-top-read';

const rl = readline.createInterface({ input: stdin, output: stdout });
const id = (await rl.question('Spotify Client ID: ')).trim();
const secret = (await rl.question('Spotify Client Secret: ')).trim();
rl.close();

const state = Math.random().toString(36).slice(2);
const url = 'https://accounts.spotify.com/authorize?' + new URLSearchParams({ response_type: 'code', client_id: id, scope: SCOPES, redirect_uri: REDIRECT, state });
console.log('\nOpen this link in your browser and click Agree:\n\n' + url + '\n\nWaiting for Spotify…');

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, REDIRECT);
  if (u.pathname !== '/callback') { res.writeHead(404).end(); return; }
  if (u.searchParams.get('state') !== state || !u.searchParams.get('code')) {
    res.end('Login failed: ' + (u.searchParams.get('error') || 'unexpected answer') + '. Close this tab and run the script again.');
    console.log('\nLogin failed.'); server.close(); return;
  }
  const r = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { Authorization: 'Basic ' + Buffer.from(`${id}:${secret}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: u.searchParams.get('code'), redirect_uri: REDIRECT })
  });
  const d = await r.json().catch(() => ({}));
  if (!d.refresh_token) {
    res.end('Spotify did not give a token. Check the terminal.');
    console.log('\nSpotify said:', d); server.close(); return;
  }
  res.end('Done! Go back to the terminal and copy your refresh token. You can close this tab.');
  console.log('\nYour SPOTIFY_REFRESH_TOKEN (paste it into Vercel, nowhere else):\n\n' + d.refresh_token + '\n');
  server.close();
});
server.listen(8888, '127.0.0.1');
