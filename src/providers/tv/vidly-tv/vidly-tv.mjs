const SITE = 'https://vidly.pro'
const REFERER = `${SITE}/`
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const TR_SECRET = 'vY7#qL2!mZ9@wK4$'
const SERVERS = ['singularity', 'evion', 'prism', 'flux', 'nimbus', 'comet', 'citadel', 'ember']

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

function sealedStreams(text) {
  for (const match of text.matchAll(/v1\.[a-zA-Z0-9_-]+/g)) {
    try {
      const data = unseal(match[0])
      if (data?.streams?.length) return data
    } catch {}
  }
  return null
}

function embedUrl(media) {
  const tmdbId = Number(media.tmdbId)
  if (!tmdbId) return null
  if (media.type === 'movie') return `${SITE}/movie/${tmdbId}`
  const season = Number(media.season) || 1
  const episode = Number(media.episode) || 1
  return `${SITE}/tv/${tmdbId}/${season}/${episode}`
}

export default function createProvider(ctx) {
  async function getSources(media, server) {
    const tmdbId = Number(media.tmdbId)
    if (!tmdbId) return null
    const isMovie = media.type === 'movie'
    const season = Number(media.season) || 1
    const episode = Number(media.episode) || 1
    const pageUrl = embedUrl(media)
    try {
      const html = await ctx.fetchText(pageUrl, {
        headers: {
          'User-Agent': UA,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
          Referer: REFERER,
        },
      })
      if (!html) return null
      const data = sealedStreams(html)
      if (!data) return null
      let chosen = data
      const wanted = server ? String(server).toLowerCase() : ''
      const picked = wanted
        ? (data.servers || []).find(
            (s) => s.id === wanted || String(s.label || '').toLowerCase() === wanted
          )
        : null
      if (picked && picked.id !== data.provider?.id) {
        const token =
          html.match(/\\?"token\\?":\\?"([^"\\]+)\\?"/)?.[1] || html.match(/"token":"([^"]+)"/)?.[1]
        if (token) {
          const apiUrl = isMovie
            ? `${SITE}/api/sources?kind=movie&provider=${picked.id}&t=${encodeURIComponent(token)}&tmdb=${tmdbId}`
            : `${SITE}/api/sources?kind=tv&provider=${picked.id}&t=${encodeURIComponent(token)}&tmdb=${tmdbId}&s=${season}&e=${episode}`
          const body = await ctx.fetchText(apiUrl, {
            headers: { 'User-Agent': UA, Referer: pageUrl, Origin: SITE },
          })
          const alt = body?.startsWith('v1.') ? sealedStreams(body) : null
          if (alt?.streams?.length) chosen = alt
        }
      }
      const sources = chosen.streams
        .filter((stream) => stream?.url && /^https?:\/\//i.test(stream.url))
        .map((stream) => ({
          url: stream.url,
          quality: stream.quality || 'Auto',
          type: stream.type === 'hls' ? 'hls' : 'mp4',
        }))
      if (!sources.length) return null
      const subtitles = []
      for (const src of sources) {
        if (src.type !== 'hls' || subtitles.length > 0) continue
        try {
          const master = await ctx.fetchText(src.url, {
            headers: { 'User-Agent': UA, Referer: REFERER, Origin: SITE, Accept: '*/*' },
          })
          if (!master) continue
          for (const line of master.split('\n')) {
            if (!line.startsWith('#EXT-X-MEDIA:TYPE=SUBTITLES')) continue
            const language = line.match(/LANGUAGE="([^"]+)"/)?.[1] ?? 'unknown'
            const label = line.match(/NAME="([^"]+)"/)?.[1] ?? 'Subtitles'
            const uri = line.match(/URI="([^"]+)"/)?.[1]
            if (!uri) continue
            let url
            try {
              url = new URL(uri, src.url).href
            } catch {
              continue
            }
            if (!subtitles.some((s) => s.url === url)) subtitles.push({ language, label, url })
          }
        } catch {
          // ignore subtitle probe failures, keep sources
        }
      }
      return {
        sources,
        subtitles,
        referer: REFERER,
        server: chosen.provider?.id || (isMovie ? 'singularity' : 'evion'),
        servers: (data.servers || []).map((s) => s.id),
        embedUrl: pageUrl,
      }
    } catch (error) {
      ctx.logger.error(
        { err: error, tmdbId, mediaType: media.type, server },
        'Vidly getSources failed'
      )
      return null
    }
  }

  return {
    name: 'vidly-tv',
    servers: SERVERS,
    getSources,
    getEmbedUrl: async (media) => embedUrl(media),
  }
}
