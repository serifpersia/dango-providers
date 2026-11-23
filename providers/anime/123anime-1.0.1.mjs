export default function createProvider(ctx) {
  const cache = ctx.cache
  const log = ctx.logger
  const BASE = 'https://123animehub.cc'
  const UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

  async function fetchText(url, headers = {}) {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, ...headers },
      signal: AbortSignal.timeout(30000),
    })
    if (!res.ok) throw new Error(`Status ${res.status}`)
    return res.text()
  }

  async function search(options) {
    const query = (options.query || '').trim()
    if (!query) return []
    try {
      const url = `${BASE}/ajax/film/search?sort=year%3Adesc&keyword=${encodeURIComponent(query)}`
      const res = await fetch(url, {
        headers: {
          'User-Agent': UA,
          'X-Requested-With': 'XMLHttpRequest',
          Referer: `${BASE}/home`,
        },
        signal: AbortSignal.timeout(30000),
      })
      if (!res.ok) return []
      const data = await res.json()
      const $ = ctx.cheerio.load(data.html || '')
      const out = []
      $('.item').each((_, el) => {
        const a = $(el).find('a.name, a[href^="/anime/"]').first()
        const href = a.attr('href') || ''
        const slug = href.split('/anime/')[1]?.split(/[?#/]/)[0]
        if (!slug) return
        const name = a.text().trim() || $(el).find('img').attr('alt') || slug
        const thumb = $(el).find('img').attr('data-src') || $(el).find('img').attr('src') || ''
        const info = $(el).find('.info p').text()
        const epMatch = info.match(/EP\s*(\d+)/i)
        const count = epMatch ? Number(epMatch[1]) : 0
        const eps = Array.from({ length: count > 0 ? count : 0 }, (_, i) => String(i + 1))
        out.push({
          _id: slug,
          id: slug,
          name,
          englishName: name,
          thumbnail: thumb.startsWith('http') ? thumb : `${BASE}${thumb}`,
          availableEpisodesDetail: { sub: eps, dub: eps },
        })
      })
      return out
    } catch (error) {
      log.error({ err: error }, '123Anime search failed')
      return []
    }
  }

  async function getEpisodes(showId, mode) {
    try {
      const cacheKey = `123anime_eps_${showId}_${mode || 'any'}`
      const cached = cache.get(cacheKey)
      if (cached) return cached
      const seen = new Set()
      const q = ['1']
      const found = []
      while (q.length && found.length < 500) {
        const ep = q.shift()
        if (seen.has(ep)) continue
        seen.add(ep)
        let html
        try {
          html = await fetchText(`${BASE}/anime/${showId}/episode/${ep}`, {
            Referer: `${BASE}/anime/${showId}`,
          })
        } catch {
          continue
        }
        found.push(ep)
        const $ = ctx.cheerio.load(html)
        $(`a[href*="/anime/${showId}/episode/"]`).each((_, a) => {
          const m = ($(a).attr('href') || '').match(/episode\/(\d+)/)
          if (m && !seen.has(m[1])) q.push(m[1])
        })
      }
      const episodes = found
        .map((e) => Number(e))
        .filter((n) => Number.isFinite(n))
        .sort((a, b) => a - b)
        .map((n) => String(n))
      const result = episodes.length ? { episodes, description: '' } : null
      if (result) cache.set(cacheKey, result, 3600)
      return result
    } catch (error) {
      log.error({ err: error, showId, mode }, '123Anime getEpisodes failed')
      return null
    }
  }

  async function extractDirect(target) {
    try {
      const part = target.split('/embed-3/')[1]?.split(/[?#]/)[0]
      if (!part) return null
      const html = await fetchText(`https://play2.echovideo.ru/hs/${part}`, { Referer: target })
      const m = html.match(/id="sources"[^>]*>[\s\S]*?({[\s\S]*?})\s*<\/div>/i)
      if (!m) return null
      let src = JSON.parse(m[1].replace(/&quot;/g, '"')).sources
      if (!src) return null
      src = src.replace(/\\\//g, '/')
      const res = await fetch(src, {
        headers: { 'User-Agent': UA, Referer: 'https://play2.echovideo.ru/' },
        signal: AbortSignal.timeout(15000),
      })
      if (!res.ok) return [{ link: src, resolutionStr: 'auto' }]
      const text = await res.text()
      if (!text.includes('#EXTM3U')) return [{ link: src, resolutionStr: 'auto' }]
      const base = new URL(src)
      const lines = text.split(/\r?\n/)
      const links = []
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i].trim()
        if (!l.startsWith('#EXT-X-STREAM-INF')) continue
        const next = (lines[i + 1] || '').trim()
        if (!next || next.startsWith('#')) continue
        const name = l.match(/NAME="([^"]+)"/i)?.[1]
        const reso = l.match(/RESOLUTION=\d+x(\d+)/i)?.[1]
        const label = name ? (name.endsWith('p') ? name : `${name}p`) : reso ? `${reso}p` : 'auto'
        const u = new URL(next, base).href
        links.push({
          link: u.includes('.m3u8') ? u : u + (u.includes('?') ? '&' : '?') + 'fmt=.m3u8',
          resolutionStr: label,
        })
      }
      if (links.length) return links
      const variant = lines.map((l) => l.trim()).find((l) => l && !l.startsWith('#'))
      const u = variant ? new URL(variant, base).href : src
      return [
        {
          link: u.includes('.m3u8') ? u : u + (u.includes('?') ? '&' : '?') + 'fmt=.m3u8',
          resolutionStr: 'auto',
        },
      ]
    } catch {
      return null
    }
  }

  async function getStreamUrls(showId, episodeNumber, mode) {
    try {
      const ep = String(Number(episodeNumber) || episodeNumber)
      const ts = ep.padStart(3, '0')
      const infoUrl = `${BASE}/ajax/episode/info?epr=${encodeURIComponent(`${showId}/1/10`)}&ts=${encodeURIComponent(ts)}`
      const res = await fetch(infoUrl, {
        headers: {
          'User-Agent': UA,
          'X-Requested-With': 'XMLHttpRequest',
          Referer: `${BASE}/anime/${showId}/episode/${ep}`,
        },
        signal: AbortSignal.timeout(30000),
      })
      if (!res.ok) return null
      const data = await res.json()
      const target = data.target || data.link || data.url
      if (!target) return null
      const part = target.split('/embed-3/')[1]?.split(/[?#]/)[0]
      const direct = await extractDirect(target)
      const out = []
      if (direct)
        out.push({
          sourceName: '123AnimeHub (Hard Sub)',
          type: 'player',
          links: direct.map((d) => ({
            resolutionStr: d.resolutionStr,
            link: d.link,
            hls: true,
            headers: { Referer: 'https://play2.echovideo.ru/' },
          })),
        })
      if (part) {
        try {
          const sb = await fetchText(`https://play2.echovideo.ru/sbv2/${part}`, { Referer: target })
          const iframe = sb.match(/<iframe[^>]+src=["']([^"']+)["']/i)?.[1]
          if (iframe)
            out.push({
              sourceName: '123AnimeHub (Soft Sub)',
              type: 'iframe',
              links: [{ resolutionStr: 'iframe', link: iframe, hls: false }],
            })
        } catch {}
      }
      if (out.length) return out
      return [
        {
          sourceName: data.name || '123AnimeHub',
          type: 'iframe',
          links: [{ resolutionStr: 'auto', link: target, hls: false }],
        },
      ]
    } catch (error) {
      log.error({ err: error, showId, episodeNumber, mode }, '123Anime getStreamUrls failed')
      return null
    }
  }

  async function resolveShowId(title, romaji, mode) {
    return ctx.resolveBestShowId(title, romaji, async (variant) => {
      const results = await search({ query: variant })
      let candidates = results.map((r) => ({
        title: r.name || r.englishName || '',
        id: r.id || r._id || '',
      }))
      if (mode === 'dub')
        candidates = candidates.filter((c) => /-dub$|dub/i.test(c.id) || /dub/i.test(c.title))
      if (mode === 'sub')
        candidates = candidates.filter((c) => !/-dub$|\(dub\)/i.test(c.id + c.title))
      return candidates.length
        ? candidates
        : results.map((r) => ({ title: r.name || '', id: r.id || '' }))
    })
  }

  return { name: '123Anime', search, getEpisodes, getStreamUrls, resolveShowId }
}
