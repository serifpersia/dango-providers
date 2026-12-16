const SITE = 'https://vidly.pro'
const REFERER = `${SITE}/`
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const TR_SECRET = 'vY7#qL2!mZ9@wK4$'
const LANG_CODES = {
  english: 'en',
  japanese: 'ja',
  spanish: 'es',
  french: 'fr',
  german: 'de',
  italian: 'it',
  portuguese: 'pt',
  russian: 'ru',
  chinese: 'zh',
  korean: 'ko',
}

function unseal(payload) {
  if (!payload.startsWith('v1.')) throw new Error('bad sealed payload')
  const b64 = payload.slice(3).replace(/-/g, '+').replace(/_/g, '/')
  const raw = Buffer.from(b64.padEnd(b64.length + ((4 - (b64.length % 4)) % 4), '='), 'base64')
  const bytes = new Uint8Array(raw)
  const nonce = bytes.subarray(0, 12)
  const data = bytes.slice(12)
  let [s, n, l, a] = (() => {
    const keys = []
    for (let i = 0; i < 4; i++) {
      let h = (0x811c9dc5 ^ (0x9e3779b9 * i)) >>> 0
      for (const ch of TR_SECRET) h = Math.imul(h ^ ch.charCodeAt(0), 0x1000193) >>> 0
      for (const x of nonce) h = Math.imul(h ^ x, 0x1000193) >>> 0
      keys.push(h)
    }
    return keys
  })()
  let r = 0
  for (let i = 0; i < data.length; i++) {
    if ((3 & i) === 0) {
      l >>>= 0
      a >>>= 0
      let t = ((s >>>= 0) + (n >>>= 0)) | 0
      s = n ^ (n >>> 9)
      n = (l + (l << 3)) | 0
      l = ((l = (l << 21) | (l >>> 11)) + (t = (t + (a = (a + 1) | 0)) | 0)) | 0
      r = t >>> 0
    }
    data[i] ^= (r >>> ((3 & i) * 8)) & 255
  }
  return JSON.parse(new TextDecoder().decode(data))
}

function sealedStreams(html) {
  for (const match of html.matchAll(/v1\.[a-zA-Z0-9_-]+/g)) {
    try {
      const data = unseal(match[0])
      if (data?.streams?.length) return data
    } catch {}
  }
  return null
}

function parseVariants(master, base) {
  const lines = String(master).split(/\r?\n/)
  const variants = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line.startsWith('#EXT-X-STREAM-INF')) continue
    const res = /RESOLUTION=\d+x(\d+)/i.exec(line)
    const name = /NAME="([^"]+)"/i.exec(line)
    let j = i + 1
    while (j < lines.length && (!lines[j].trim() || lines[j].trim().startsWith('#'))) j++
    const uri = lines[j]?.trim()
    if (!uri) continue
    variants.push({
      url: new URL(uri, base).href,
      label: name?.[1] || (res ? `${res[1]}p` : 'Auto'),
      height: res ? Number(res[1]) : 0,
    })
  }
  return variants
}

export default function createProvider(ctx) {
  async function search(options) {
    const query = (options.query || '').trim()
    if (!query) return []
    try {
      const gql = `query ($q: String) {
        Page(page: 1, perPage: 20) {
          media(search: $q, type: ANIME) {
            id idMal title { romaji english native }
            coverImage { large } format seasonYear episodes
          }
        }
      }`
      const data = await ctx.anilist.request(gql, { q: query })
      return (data?.data?.Page?.media || []).map((m) => ({
        _id: String(m.id),
        id: String(m.id),
        name: m.title?.english || m.title?.romaji || m.title?.native || '',
        englishName: m.title?.english || undefined,
        nativeName: m.title?.native || undefined,
        names: {
          romaji: m.title?.romaji || undefined,
          english: m.title?.english || undefined,
          native: m.title?.native || undefined,
        },
        thumbnail: m.coverImage?.large || undefined,
        type: m.format || undefined,
        year: m.seasonYear ?? null,
        episodeCount: m.episodes ?? null,
      }))
    } catch (error) {
      ctx.logger.error({ err: error }, 'Vidly search failed')
      return []
    }
  }

  async function resolveShowId(title, romaji) {
    return ctx.resolveBestShowId(title, romaji, async (variant) => {
      const results = await search({ query: variant })
      return results.map((r) => ({ title: r.name, id: r.id }))
    })
  }

  async function getEpisodes(showId, _mode) {
    const id = String(showId).trim()
    if (!/^\d+$/.test(id)) return null
    const cacheKey = `vidly_eps_${id}`
    const cached = ctx.cache.get(cacheKey)
    if (cached) return cached
    try {
      const gql = `query ($id: Int) {
        Media(id: $id, type: ANIME) {
          episodes status nextAiringEpisode { episode }
        }
      }`
      const data = await ctx.anilist.request(gql, { id: Number(id) })
      const media = data?.data?.Media
      if (!media) return null
      let count = media.episodes || 0
      if (!count) {
        count =
          media.status === 'RELEASING'
            ? Math.max(1, (media.nextAiringEpisode?.episode ?? 13) - 1)
            : 12
      }
      const result = {
        episodes: Array.from({ length: count }, (_, i) => String(i + 1)),
        description: '',
      }
      ctx.cache.set(cacheKey, result, 86400)
      return result
    } catch (error) {
      ctx.logger.error({ err: error, showId }, 'Vidly getEpisodes failed')
      return null
    }
  }

  async function expandLinks(masterUrl, proxy, headers) {
    try {
      const master = await ctx.fetchText(masterUrl, { headers })
      return parseVariants(master || '', masterUrl)
        .sort((a, b) => b.height - a.height)
        .map((v) => ({
          resolutionStr: v.label,
          link: proxy(v.url),
          hls: true,
          headers: { Referer: REFERER, 'User-Agent': UA },
        }))
    } catch {
      return []
    }
  }

  async function getStreamUrls(showId, episodeNumber, mode = 'sub') {
    const id = String(showId).trim()
    const ep = String(episodeNumber).trim()
    if (!/^\d+$/.test(id) || !/^\d+$/.test(ep)) return null
    const audio = mode === 'dub' ? 'dub' : 'sub'
    const cacheKey = `vidly_stream_${id}_${ep}_${audio}`
    const cached = ctx.cache.get(cacheKey)
    if (cached) return cached
    try {
      const pageUrl = `${SITE}/anime/${id}/${ep}/${audio}`
      const html = await ctx.fetchText(pageUrl, {
        headers: {
          'User-Agent': UA,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
          Referer: REFERER,
        },
      })
      const data = html ? sealedStreams(html) : null
      if (!data) return null
      const proxy = (url) => `${ctx.proxyUrl(url, REFERER)}&ua=${encodeURIComponent(UA)}`
      const label = data.provider?.label || (audio === 'dub' ? 'Katana Dub' : 'Katana Sub')
      const streamHeaders = { 'User-Agent': UA, Referer: REFERER, Origin: SITE }
      const sources = await Promise.all(
        data.streams
          .filter((stream) => stream?.url && /^https?:\/\//i.test(stream.url))
          .map(async (stream, i) => {
            const seen = new Set()
            const subtitles = (stream.subtitles || [])
              .filter((sub) => sub?.url && /^https?:\/\//i.test(sub.url))
              .map((sub) => {
                const word = String(sub.lang || sub.label || '')
                  .split(/[\s(]/)[0]
                  .toLowerCase()
                return {
                  language: LANG_CODES[word] || word || 'en',
                  label: sub.label || sub.lang || 'Subtitle',
                  url: sub.url,
                }
              })
              .filter((sub) => (seen.has(sub.language) ? false : (seen.add(sub.language), true)))
            const links = await expandLinks(stream.url, proxy, streamHeaders)
            return {
              sourceName: `Vidly - ${label}${i > 0 ? ` #${i + 1}` : ''}`,
              type: 'player',
              links: links.length
                ? links
                : [
                    {
                      resolutionStr: stream.quality || 'Auto',
                      link: proxy(stream.url),
                      hls: true,
                      headers: { Referer: REFERER, 'User-Agent': UA },
                    },
                  ],
              subtitles,
              actualEpisodeNumber: ep,
            }
          })
      )
      if (!sources.length) return null
      ctx.cache.set(cacheKey, sources, 1800)
      return sources
    } catch (error) {
      ctx.logger.error({ err: error, showId, episodeNumber, mode }, 'Vidly getStreamUrls failed')
      return null
    }
  }

  return { name: 'Vidly', search, getEpisodes, getStreamUrls, resolveShowId }
}
