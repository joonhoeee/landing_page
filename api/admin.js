// Admin panel backend. The browser sends the password with every request.
// Saving makes one commit to GitHub (content.json + any new pictures);
// Vercel then redeploys the site by itself.
//
// Vercel environment variables:
//   ADMIN_PASSWORD  the password you type on /admin
//   GITHUB_TOKEN    fine-grained token: only this repo, "Contents: Read and write"
//   GITHUB_REPO     optional, defaults to joonhoeee/landing_page
import { createHash, timingSafeEqual } from 'node:crypto';

const REPO = process.env.GITHUB_REPO || 'joonhoeee/landing_page';
const BRANCH = 'main';
const LISTS = ['games', 'art', 'watch', 'read', 'listen'];
const PIC = /^(watch|pics|photos)\/[a-z0-9][a-z0-9-]{0,80}\.(webp|jpg|jpeg|png)$/;
const MAX_PIC = 2_500_000; // bytes, after base64 decoding

const sha = s => createHash('sha256').update(String(s)).digest();
const okPassword = p => {
  const want = process.env.ADMIN_PASSWORD;
  return !!want && typeof p === 'string' && timingSafeEqual(sha(p), sha(want));
};

async function gh(path, opts = {}) {
  const r = await fetch(`https://api.github.com/repos/${REPO}${path}`, {
    ...opts,
    headers: {
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'site-admin',
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const why = r.status === 401 ? 'GitHub did not accept GITHUB_TOKEN (expired or mistyped?)'
      : r.status === 403 || r.status === 404 ? `GitHub refused: the token needs "Contents: Read and write" on ${REPO}`
      : `GitHub said ${r.status}: ${data.message || 'unknown error'}`;
    throw new Error(why);
  }
  return data;
}

// ---- checking what the browser sends, so nothing odd ends up on the site ----
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const pic = v => (typeof v === 'string' && PIC.test(v) ? v : '');
const url = v => {
  v = str(v, 300);
  return /^(https?:\/\/|mailto:)[^\s"'<>]+$/i.test(v) ? v : '';
};
function clean(c) {
  if (!c || typeof c !== 'object') throw new Error('Nothing to save');
  const out = {};
  for (const k of LISTS) {
    out[k] = (Array.isArray(c[k]) ? c[k] : []).slice(0, 60).map(x => {
      const o = { t: str(x?.t, 120) };
      const note = str(x?.note, 400), tag = str(x?.tag, 30), bg = pic(x?.bg);
      if (note) o.note = note;
      if (tag) o.tag = tag;
      if (bg) o.bg = bg;
      if (x?.fav) o.fav = 1;
      return o;
    }).filter(o => o.t);
  }
  out.genres = {};
  for (const k of ['music', 'games']) {
    const g = c.genres?.[k] || {};
    out.genres[k] = {
      mode: ['auto', 'custom', 'hidden'].includes(g.mode) ? g.mode : 'auto',
      list: (Array.isArray(g.list) ? g.list : []).slice(0, 5)
        .map(x => ({ name: str(x?.name, 40), note: str(x?.note, 120) })).filter(x => x.name)
    };
  }
  out.photos = (Array.isArray(c.photos) ? c.photos : []).slice(0, 100)
    .map(x => ({ src: pic(x?.src), alt: str(x?.alt, 200) })).filter(o => o.src);
  out.links = (Array.isArray(c.links) ? c.links : []).slice(0, 20)
    .map(x => ({ label: str(x?.label, 40), text: str(x?.text, 120), url: url(x?.url) }))
    .filter(o => o.label);
  return out;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' });
  if (!process.env.ADMIN_PASSWORD || !process.env.GITHUB_TOKEN)
    return res.status(500).json({ error: 'Admin is not set up yet: add ADMIN_PASSWORD and GITHUB_TOKEN in Vercel, then redeploy.' });

  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
  if (!okPassword(body.password)) {
    await new Promise(r => setTimeout(r, 1500)); // slow down guessing
    return res.status(401).json({ error: 'Wrong password' });
  }

  try {
    if (body.action === 'load') {
      const f = await gh(`/contents/content.json?ref=${BRANCH}`);
      return res.json({ content: JSON.parse(Buffer.from(f.content, 'base64').toString('utf8')) });
    }

    if (body.action === 'save') {
      const content = clean(body.content);
      const files = [{ path: 'content.json', content: JSON.stringify(content, null, 1) + '\n', encoding: 'utf-8' }];
      for (const u of Array.isArray(body.uploads) ? body.uploads.slice(0, 20) : []) {
        if (!PIC.test(u?.path || '') || typeof u.data !== 'string') throw new Error('Bad picture upload');
        if (Buffer.byteLength(u.data, 'base64') > MAX_PIC) throw new Error(`Picture too big: ${u.path}`);
        files.push({ path: u.path, content: u.data, encoding: 'base64' });
      }

      // one commit with every file
      const ref = await gh(`/git/ref/heads/${BRANCH}`);
      const parent = await gh(`/git/commits/${ref.object.sha}`);
      const tree = [];
      for (const f of files) {
        const blob = await gh('/git/blobs', { method: 'POST', body: JSON.stringify({ content: f.content, encoding: f.encoding }) });
        tree.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.sha });
      }
      const newTree = await gh('/git/trees', { method: 'POST', body: JSON.stringify({ base_tree: parent.tree.sha, tree }) });
      const commit = await gh('/git/commits', {
        method: 'POST',
        body: JSON.stringify({ message: 'Update content from the admin page', tree: newTree.sha, parents: [ref.object.sha] }),
      });
      await gh(`/git/refs/heads/${BRANCH}`, { method: 'PATCH', body: JSON.stringify({ sha: commit.sha }) });
      return res.json({ ok: true, content });
    }

    return res.status(400).json({ error: 'Unknown action' });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
}
