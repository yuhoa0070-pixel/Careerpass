const fs = require('fs');
const path = require('path');

// News feed for /news. Combines:
//   1. CamboJA News (RSS)
//   2. News Today NTTV (sitemap -> each article's title / description / image)
//   3. TreyVisai's own posts from api/news-posts.json
// Only headline, a short excerpt, image and a link back to the original are exposed
// (News Today NTTV's robots.txt allows search-style excerpts with hyperlinks; no full articles).

const UA = 'TreyVisaiNewsBot/1.0 (+https://www.treyvisai.com)';
const CACHE_MS = 15 * 60 * 1000;
const MAX_ITEMS = 24;
const OWN_FILE = path.join(__dirname, 'news-posts.json');

const SOURCES = {
  cambojanews: { name: 'CamboJA News', url: 'https://cambojanews.com' },
  nttv: { name: 'News Today NTTV', url: 'https://newstodaynttv.com.kh' },
  treyvisai: { name: 'TreyVisai', url: 'https://www.treyvisai.com' }
};

let cache = null; // { at, items }

async function getText(url, ms = 8000) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'text/html,application/xml,text/xml,*/*' },
    redirect: 'follow',
    signal: AbortSignal.timeout(ms)
  });
  if (!res.ok) throw new Error(url + ' -> ' + res.status);
  return res.text();
}

function decodeEntities(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#039;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function plain(s, max) {
  const t = decodeEntities(s).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  return max && t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t;
}

// Only absolute https URLs, optionally pinned to a host suffix.
function safeUrl(u, hostSuffix) {
  try {
    const x = new URL(decodeEntities(u).trim());
    if (x.protocol !== 'https:') return '';
    if (hostSuffix && !(x.hostname === hostSuffix || x.hostname.endsWith('.' + hostSuffix))) return '';
    return x.href;
  } catch (e) {
    return '';
  }
}

function tag(block, name) {
  const m = block.match(new RegExp('<' + name + '[^>]*>([\\s\\S]*?)</' + name + '>', 'i'));
  return m ? m[1] : '';
}

function meta(html, prop) {
  const re1 = new RegExp('<meta[^>]+(?:property|name)=["\']' + prop + '["\'][^>]*content=["\']([^"\']*)["\']', 'i');
  const re2 = new RegExp('<meta[^>]+content=["\']([^"\']*)["\'][^>]*(?:property|name)=["\']' + prop + '["\']', 'i');
  const m = html.match(re1) || html.match(re2);
  return m ? decodeEntities(m[1]) : '';
}

async function fromCambojaNews() {
  const xml = await getText('https://cambojanews.com/feed/');
  const blocks = xml.split(/<item[\s>]/i).slice(1, 11);
  return blocks.map((b) => {
    const link = safeUrl(tag(b, 'link'), 'cambojanews.com');
    const title = plain(tag(b, 'title'), 160);
    if (!link || !title) return null;
    const body = tag(b, 'content:encoded') || tag(b, 'description');
    let image = '';
    const mc = b.match(/<media:content[^>]+url=["']([^"']+)["']/i) || b.match(/<enclosure[^>]+url=["']([^"']+)["']/i) || body.match(/<img[^>]+src=["']([^"']+)["']/i);
    if (mc) image = safeUrl(mc[1]);
    const d = new Date(plain(tag(b, 'pubDate')));
    return {
      id: 'cj_' + link,
      source: 'cambojanews',
      title,
      excerpt: plain(tag(b, 'description') || body, 190),
      image,
      url: link,
      date: isNaN(d) ? null : d.toISOString()
    };
  }).filter(Boolean);
}

async function fromNttv() {
  const sitemap = await getText('https://newstodaynttv.com.kh/sitemap.xml');
  // Article URLs are /<10-digit unix timestamp>; author pages live under /author/.
  const slugs = [...new Set([...sitemap.matchAll(/<loc>https:\/\/newstodaynttv\.com\.kh\/(\d{10})<\/loc>/g)].map((m) => m[1]))]
    .sort((a, b) => Number(b) - Number(a))
    .slice(0, 8);
  const out = await Promise.all(slugs.map(async (slug) => {
    try {
      const url = 'https://newstodaynttv.com.kh/' + slug;
      const html = await getText(url);
      const title = plain(meta(html, 'og:title'), 160);
      if (!title) return null;
      return {
        id: 'nt_' + slug,
        source: 'nttv',
        title,
        excerpt: plain(meta(html, 'og:description'), 190),
        image: safeUrl(meta(html, 'og:image'), 'newstodaynttv.com.kh'),
        url,
        date: new Date(Number(slug) * 1000).toISOString()
      };
    } catch (e) {
      return null;
    }
  }));
  return out.filter(Boolean);
}

function fromOwnPosts() {
  let list = [];
  try {
    list = JSON.parse(fs.readFileSync(OWN_FILE, 'utf8'));
  } catch (e) {
    return [];
  }
  if (!Array.isArray(list)) return [];
  return list.map((p, i) => {
    const title = plain(p && p.title, 160);
    if (!title) return null;
    const d = new Date(p.date);
    return {
      id: 'own_' + (p.id || i),
      source: 'treyvisai',
      title,
      excerpt: plain(p.excerpt, 300),
      image: p.image ? (String(p.image).startsWith('/') ? String(p.image) : safeUrl(p.image)) : '',
      url: p.url ? (String(p.url).startsWith('/') ? String(p.url) : safeUrl(p.url)) : '',
      date: isNaN(d) ? null : d.toISOString()
    };
  }).filter(Boolean);
}

async function build() {
  const results = await Promise.allSettled([fromCambojaNews(), fromNttv()]);
  const items = [...fromOwnPosts()];
  results.forEach((r) => { if (r.status === 'fulfilled') items.push(...r.value); });
  items.sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0));
  return {
    items: items.slice(0, MAX_ITEMS),
    ok: results.map((r) => r.status === 'fulfilled')
  };
}

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (req.method !== 'GET') {
    res.statusCode = 405;
    return res.end(JSON.stringify({ success: false, error: 'Method Not Allowed' }));
  }
  try {
    if (!cache || Date.now() - cache.at > CACHE_MS) {
      const fresh = await build();
      // Keep the last good result if every external source failed this time.
      if (fresh.items.length || !cache) cache = { at: Date.now(), items: fresh.items };
    }
  } catch (e) {
    if (!cache) cache = { at: Date.now(), items: [] };
  }
  res.setHeader('Cache-Control', 'public, s-maxage=900, stale-while-revalidate=3600');
  res.statusCode = 200;
  return res.end(JSON.stringify({ success: true, sources: SOURCES, count: cache.items.length, items: cache.items }));
};
