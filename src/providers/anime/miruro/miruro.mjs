const BASE = 'https://miruro.cx'
const NATIVE_PREFIX = 'miruro:'
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
const TIMEOUT = 20000
const IDENTITY_TTL = 7 * 24 * 60 * 60

export default function createProvider(ctx) {
  const cache = ctx.cache
  const log = ctx.logger

  function unflatten(data) {
    if (!Array.isArray(data) || data.length === 0) return null
    const seen = new Map()
    function hydrate(index) {
      if (typeof index !== 'number' || index < 0) {
        if (index === -1) return undefined
        if (index === -2) return null
        if (index === -3) return NaN
        if (index === -4) return Infinity
        if (index === -5) return -Infinity
        if (index === -6) return -0
        return index
      }
      if (seen.has(index)) return seen.get(index)
      const raw = data[index]
      if (raw === null || typeof raw !== 'object') return raw
      if (Array.isArray(raw)) {
        if (raw[0] === 'Date' && typeof raw[1] === 'string') return raw[1]
        if (raw[0] === 'Set') {
          const out = raw.slice(1).map(hydrate)
          seen.set(index, out)
          return out
        }
        const arr = []
        seen.set(index, arr)
        for (let i = 0; i < raw.length; i++) arr.push(hydrate(raw[i]))
        return arr
      }
      const obj = {}
      seen.set(index, obj)
      for (const [k, v] of Object.entries(raw)) {
        obj[k] = hydrate(v)
      }
      return obj
    }
    return hydrate(0)
  }

  function parseSveltePayload(text) {
    const dataNodes = []
    const chunks = []
    for (const line of String(text || '').split('\n')) {
      const trimmed = line.trim()
      if (!trimmed) continue
      let parsed
      try {
        parsed = JSON.parse(trimmed)
      } catch {
        continue
      }
      if (parsed?.type === 'redirect') return { redirect: parsed.location, dataNodes, chunks }
      if (parsed?.type === 'data') {
        for (const node of parsed.nodes || []) {
          if (node?.type === 'data' && Array.isArray(node.data)) {
            const hydrated = unflatten(node.data)
            if (hydrated) dataNodes.push(hydrated)
          }
        }
      } else if (parsed?.type === 'chunk' && Array.isArray(parsed.data)) {
        const hydrated = unflatten(parsed.data)
        if (hydrated) chunks.push(hydrated)
      }
    }
    return { dataNodes, chunks }
  }

  async function fetchSvelte(path) {
    const res = await fetch(`${BASE}${path}`, {
      headers: {
        'User-Agent': UA,
        Accept: 'application/json, text/plain, */*',
      },
      signal: AbortSignal.timeout(TIMEOUT),
    })
    if (!res.ok) throw new Error(`Miruro HTTP ${res.status}: ${path}`)
    return parseSveltePayload(await res.text())
  }

  function toShow(item) {
    if (!item?.id) return null
    const english = item.title?.english || undefined
    const romaji = item.title?.romaji || undefined
    const name = english || romaji || item.title?.native || ''
    if (!name) return null
    const al = item.external_ids?.anilist?.[0]
    return {
      _id: `${NATIVE_PREFIX}${item.id}`,
      id: `${NATIVE_PREFIX}${item.id}`,
      anilistId: al && /^\d+$/.test(String(al)) ? Number(al) : undefined,
      name,
      englishName: english,
      names: { english, romaji },
      thumbnail: item.cover_url || undefined,
      type: item.format || undefined,
      year: item.season_year ?? null,
    }
  }

  async function search(options) {
    try {
      const query = String(options?.query || '').trim()
      if (!query) return []
      const payload = await fetchSvelte(`/search/__data.json?q=${encodeURIComponent(query)}`)
      const itemsNode = payload.dataNodes.find((n) => Array.isArray(n.items))
      return (itemsNode?.items || []).map(toShow).filter(Boolean)
    } catch (e) {
      log.error({ err: e.message }, 'Miruro search failed')
      return []
    }
  }

  async function resolveShowId(title, romaji) {
    return ctx.resolveBestShowId(title, romaji, async (variant) => {
      const results = await search({ query: variant })
      return results.map((r) => ({
        title: r.name || r.englishName || '',
        id: r.id || r._id || '',
      }))
    })
  }

  function isDirectId(showId) {
    return String(showId || '').startsWith(NATIVE_PREFIX)
  }

  async function resolveAnilistToMiruro(anilistId) {
    const key = `miruro_al_${anilistId}`
    const cached = cache.get(key)
    if (cached) return cached

    const res = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': UA },
      body: JSON.stringify({
        query: 'query ($id: Int) { Media(id: $id, type: ANIME) { title { romaji english } } }',
        variables: { id: Number(anilistId) },
      }),
      signal: AbortSignal.timeout(TIMEOUT),
    })
    if (!res.ok) return null
    const json = await res.json()
    const media = json?.data?.Media
    const title = media?.title?.english || media?.title?.romaji
    if (!title) return null

    const results = await search({ query: title })
    const exact = results.find((r) => r.anilistId === Number(anilistId))
    const chosen =
      exact?.id || (await resolveShowId(media?.title?.english || title, media?.title?.romaji))
    if (!chosen) return null
    const rawId = chosen.startsWith(NATIVE_PREFIX) ? chosen.slice(NATIVE_PREFIX.length) : chosen
    cache.set(key, rawId, IDENTITY_TTL)
    return rawId
  }

  async function resolveRawId(showId) {
    const s = String(showId || '').trim()
    if (!s) return null
    if (s.startsWith(NATIVE_PREFIX)) return s.slice(NATIVE_PREFIX.length)
    if (/^\d+$/.test(s)) return resolveAnilistToMiruro(s)
    return s
  }

  async function fetchWatchData(rawId, ep = '1') {
    const slugKey = `miruro_slug_${rawId}`
    const cachedSlug = cache.get(slugKey)
    const initialPath = cachedSlug
      ? `${cachedSlug}/__data.json?ep=${encodeURIComponent(ep)}`
      : `/watch/${encodeURIComponent(rawId)}/x/__data.json?ep=${encodeURIComponent(ep)}`

    let payload = await fetchSvelte(initialPath)
    if (payload.redirect) {
      const basePath = payload.redirect.split('?')[0]
      cache.set(slugKey, basePath, IDENTITY_TTL)
      const dataPath = payload.redirect.replace(/(\?|$)/, '/__data.json$1')
      payload = await fetchSvelte(dataPath)
    }

    const episodesChunk = payload.chunks.find((c) => Array.isArray(c.episodes))
    const tracksChunk = payload.chunks.find((c) => Array.isArray(c.tracks))
    return {
      episodes: episodesChunk?.episodes || [],
      tracks: tracksChunk?.tracks || [],
    }
  }

  async function getEpisodes(showId) {
    try {
      const rawId = await resolveRawId(showId)
      if (!rawId) return null
      const cacheKey = `miruro_eps_${rawId}`
      const cached = cache.get(cacheKey)
      if (cached) return cached

      const { episodes } = await fetchWatchData(rawId, '1')
      if (!episodes.length) return null

      const details = episodes
        .map((ep) => ({
          number: String(ep.number),
          title: ep.title && !/^episode\s+[\d.]+$/i.test(ep.title) ? ep.title : undefined,
        }))
        .sort((a, b) => Number(a.number) - Number(b.number))

      const result = {
        episodes: details.map((d) => d.number),
        availableEpisodesDetail: details,
        description: '',
      }
      cache.set(cacheKey, result, 3600)
      return result
    } catch (e) {
      log.error({ err: e.message, showId }, 'Miruro getEpisodes failed')
      return null
    }
  }

  function qualityNum(value) {
    const m = String(value || '').match(/(360|480|720|1080|2160)/)
    return m ? parseInt(m[1], 10) : 0
  }

  function serverLabel(name) {
    const cleaned = String(name || '')
      .replace(/[0-9a-f]{16,}-?/gi, '')
      .replace(/^-+|-+$/g, '')
    const parts = cleaned.split('-').filter(Boolean).slice(0, 2)
    return parts.join('-') || 'auto'
  }

  function serverRank(provider, server) {
    const name = String(provider || '').toLowerCase()
    const base = name === 'bee' ? 0 : name === 'hop' ? 1 : 2
    return base * 10 + (/vault/i.test(String(server || '')) ? 1 : 0)
  }

  async function expandHls(link) {
    if (!link.hls || link.resolutionStr !== 'Auto') return [link]
    try {
      const res = await fetch(link.link, {
        headers: { 'User-Agent': UA, Accept: '*/*', ...(link.headers || {}) },
        signal: AbortSignal.timeout(TIMEOUT),
      })
      if (!res.ok) return [link]
      const body = await res.text()
      const params = new URLSearchParams({ url: link.link })
      if (link.headers?.Referer) params.set('referer', link.headers.Referer)
      if (link.headers?.Origin) params.set('origin', link.headers.Origin)
      const variants = []
      let index = -1
      for (const line of body.split(/\r?\n/)) {
        const trimmed = line.trim()
        if (!trimmed.startsWith('#EXT-X-STREAM-INF')) continue
        index++
        const q = qualityNum(trimmed.match(/RESOLUTION=\d+x(\d+)/)?.[1])
        if (!q) continue
        const variantParams = new URLSearchParams(params)
        variantParams.set('variant', String(index))
        variants.push({
          resolutionStr: `${q}p`,
          link: `/api/proxy?${variantParams}`,
          hls: true,
          headers: link.headers,
        })
      }
      if (!variants.length) return [link]
      variants.sort((a, b) => qualityNum(b.resolutionStr) - qualityNum(a.resolutionStr))
      return [...variants, { ...link, link: `/api/proxy?${params}` }]
    } catch {
      return [link]
    }
  }

  function normalizeSubtitles(list) {
    if (!Array.isArray(list)) return undefined
    const seen = new Set()
    const out = []
    for (const s of list) {
      if (!s?.file || seen.has(s.file)) continue
      seen.add(s.file)
      const label = s.label || s.language || 'English'
      const lang =
        /english/i.test(label) || /^en(-|$)/i.test(s.language || '') ? 'en' : s.language || label
      out.push({ language: lang, label, url: s.file })
    }
    return out.length ? out : undefined
  }

  async function getStreamUrls(showId, episodeNumber, mode = 'sub') {
    try {
      const rawId = await resolveRawId(showId)
      const ep = String(episodeNumber || '').trim()
      if (!rawId || !ep) return null

      const cacheKey = `miruro_stream_${rawId}_${ep}_${mode}`
      const cached = cache.get(cacheKey)
      if (cached) return cached

      const { tracks } = await fetchWatchData(rawId, ep)
      const wanted = mode === 'dub' ? ['dub'] : ['ssub', 'sub']

      const sources = []
      for (const kind of wanted) {
        const track = tracks.find((t) => t?.track === kind)
        if (!track) continue
        for (const prov of track.providers || []) {
          const subtitles = normalizeSubtitles(prov.subtitles)
          for (const srv of prov.servers || []) {
            const streams = (srv.streams || []).filter((s) => s?.url)
            if (!streams.length) continue
            const headers = {}
            if (srv.headers?.Referer) headers.Referer = srv.headers.Referer
            if (srv.headers?.Origin) headers.Origin = srv.headers.Origin
            const base = streams
              .map((s) => {
                const q = qualityNum(s.quality || s.resolution)
                return {
                  resolutionStr: q ? `${q}p` : 'Auto',
                  quality: q,
                  link: s.url,
                  hls: s.format === 'hls' || /\.m3u8(?:[?#]|$)/i.test(s.url),
                  headers: Object.keys(headers).length ? headers : undefined,
                }
              })
              .sort((a, b) => b.quality - a.quality)
              .map(({ quality: _q, ...rest }) => rest)
            const links = (await Promise.all(base.map(expandHls))).flat()

            sources.push({
              sourceName: `Miruro · ${prov.provider || 'stream'} · ${serverLabel(srv.server)} (${kind.toUpperCase()})`,
              links,
              subtitles,
              type: 'player',
              actualEpisodeNumber: ep,
              _rank: serverRank(prov.provider, srv.server),
            })
          }
        }
        if (sources.length) break
      }

      if (!sources.length) return null
      sources.sort((a, b) => a._rank - b._rank)
      for (const source of sources) delete source._rank
      cache.set(cacheKey, sources, 1800)
      return sources
    } catch (e) {
      log.error({ err: e.message, showId, episodeNumber }, 'Miruro getStreamUrls failed')
      return null
    }
  }

  return {
    name: 'miruro',
    search,
    getEpisodes,
    getStreamUrls,
    resolveShowId,
    isDirectId,
  }
}
