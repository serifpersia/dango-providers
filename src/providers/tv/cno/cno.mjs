import vm from 'node:vm'

const CNO = 'https://cno.to'
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
const HEADERS = { 'User-Agent': UA, Referer: `${CNO}/` }
const TIMEOUT = 10000

let gateCache = { token: null, exp: 0 }

async function gateToken() {
  if (gateCache.token && gateCache.exp - Date.now() / 1000 > 3600) return gateCache.token
  const cb = `__p${Math.random().toString(36).slice(2, 12)}`
  const res = await fetch(`${CNO}/api/s/21/pass.js?c=${cb}&_=${Date.now().toString(36)}`, {
    headers: HEADERS,
    signal: AbortSignal.timeout(TIMEOUT),
  })
  if (!res.ok) return null
  const code = await res.text()
  let token = null
  const element = (tag) => ({
    tagName: String(tag).toUpperCase(),
    nodeName: String(tag).toUpperCase(),
    nodeType: 1,
    childNodes: [],
    canPlayType: function () {
      return ''
    },
    style: {},
    dataset: {},
  })
  const sandbox = { console, setTimeout, clearTimeout }
  sandbox.window = sandbox
  sandbox.self = sandbox
  sandbox[cb] = (tok) => {
    token = tok
  }
  sandbox.document = {
    createElement: element,
    documentElement: { nodeType: 1, nodeName: 'HTML' },
    nodeType: 9,
    cookie: '',
  }
  sandbox.navigator = { userAgent: UA, platform: 'Win32' }
  sandbox.location = new URL(`${CNO}/`)
  const ctx = vm.createContext(sandbox)
  try {
    vm.runInContext(code, ctx, { filename: 'pass.js', timeout: 1000 })
  } catch {
    return null
  }
  if (!token || !/^[0-9a-z]{6,8}\.[\w-]{12}\.[\w-]{16}$/.test(token)) return null
  gateCache = { token, exp: parseInt(token.split('.')[0], 36) || 0 }
  return token
}

function apiPath(media) {
  const id = String(media.tmdbId)
  return media.type === 'movie'
    ? `movie/${id}`
    : `tv/${id}/episode/${media.season || 1}/${media.episode || 1}`
}

function subsKey(media) {
  const id = String(media.tmdbId)
  return media.type === 'movie'
    ? `movie/${id}`
    : `tv/${id}/${media.season || 1}/${media.episode || 1}`
}

async function sourceList(media) {
  try {
    const res = await fetch(`${CNO}/api/${apiPath(media)}`, {
      headers: { ...HEADERS, Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT),
    })
    if (!res.ok) return null
    const data = await res.json()
    return Array.isArray(data?.sources) ? data.sources : null
  } catch {
    return null
  }
}

function fallbackEmbed(media) {
  const id = String(media.tmdbId)
  if (media.type === 'movie') return `https://cinesrc.st/embed/movie/${id}?autoplay=true`
  return `https://cinesrc.st/embed/tv/${id}?s=${media.season || 1}&e=${
    media.episode || 1
  }&autoplay=true&autonext=false`
}

async function player1Embed(media, list) {
  const sources = list || (await sourceList(media))
  const hit = (sources || []).find((s) => s.kind === 'embed' && s.label === 'Player 1')
  return hit?.url || fallbackEmbed(media)
}

async function subtitles(media) {
  try {
    const key = subsKey(media)
    const res = await fetch(`${CNO}/api/subs/list/${key}`, {
      headers: { ...HEADERS, Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT),
    })
    if (!res.ok) return []
    const data = await res.json()
    return (data?.files || [])
      .filter((f) => f.id || f.url)
      .map((f) => ({
        language: f.lang || 'und',
        label: f.label || f.lang || 'Sub',
        url: f.url || `${CNO}/api/subs/file/${key}/${f.id}.vtt`,
      }))
  } catch {
    return []
  }
}

export default function createProvider(_ctx) {
  async function getEmbedUrl(media) {
    if (!/^\d+$/.test(String(media?.tmdbId ?? ''))) return null
    return player1Embed(media)
  }

  async function getSources(media, server) {
    const tmdb = String(media?.tmdbId ?? '')
    if (!/^\d+$/.test(tmdb)) return null
    if (server && server !== 'Server 21') return null
    const list = await sourceList(media)
    const src = (list || []).find(
      (s) => s.kind === 'hls' && (s.family === 21 || /^server/i.test(s.label || ''))
    )
    if (!src?.url) return null
    const token = await gateToken()
    if (!token) return null
    const playlistUrl = new URL(src.url, CNO).href
    const gated = `${playlistUrl}${playlistUrl.includes('?') ? '&' : '?'}g=${token}`
    try {
      const res = await fetch(gated, {
        headers: HEADERS,
        signal: AbortSignal.timeout(TIMEOUT),
      })
      if (!res.ok) return null
      const body = await res.text()
      if (!body.includes('#EXTM3U')) return null
      const sources = []
      const seen = new Set()
      const lines = body.split('\n')
      for (let i = 0; i < lines.length; i++) {
        if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue
        const uri = lines
          .slice(i + 1)
          .map((l) => l.trim())
          .find((l) => l && !l.startsWith('#'))
        if (!uri) continue
        const url = new URL(uri, gated).href
        if (seen.has(url)) continue
        seen.add(url)
        const height = parseInt(lines[i].match(/RESOLUTION=\d+x(\d+)/)?.[1] ?? '', 10)
        sources.push({ url, quality: height ? `${height}p` : 'Auto', type: 'hls' })
      }
      if (!sources.length) sources.push({ url: gated, quality: 'Auto', type: 'hls' })
      sources.sort((a, b) => parseInt(b.quality, 10) - parseInt(a.quality, 10))
      return {
        sources,
        subtitles: await subtitles(media),
        referer: `${CNO}/`,
        server: src.label || 'Server 21',
        embedUrl: await player1Embed(media, list),
      }
    } catch {
      return null
    }
  }

  return { name: 'cno', servers: ['Server 21'], getSources, getEmbedUrl }
}
