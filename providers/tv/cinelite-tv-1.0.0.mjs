const API = 'https://api.mycinebackendfuckoff.site'
const SERVERS = [
  'vault',
  'neb',
  'vm',
  'vidly',
  'framex',
  'chill',
  'fbx',
  'ant',
  'cj',
  'driftly',
  'bb',
  'thugtv',
  'kisskh',
]

export default function createProvider(ctx) {
  const cache = ctx.cache
  const authRequired = () => Object.assign(new Error('AUTH_REQUIRED'), { status: 403 })

  function clearance() {
    const raw = ctx?.request?.get?.('cookie')?.trim() ?? ''
    const match = /cinelite_cf_clearance=([A-Za-z0-9_\-.]+)/.exec(raw)
    if (match) return match[1]
    return raw.includes('.') ? raw.split(/\s+/)[0] : ''
  }

  async function getJson(path, token, ua) {
    const res = await fetch(`${API}${path}`, {
      headers: { 'User-Agent': ua, 'x-cinelite-clearance': token },
      signal: AbortSignal.timeout(15000),
    }).catch(() => null)
    if (!res) return null
    if (res.status === 403) {
      const data = await res.json().catch(() => null)
      if (String(data?.code ?? '').startsWith('TURNSTILE')) throw authRequired()
      return null
    }
    if (!res.ok) return null
    return res.json().catch(() => null)
  }

  async function fetchSubtitles(id, media, token, ua) {
    const key = `cinelite_subs_${id}_${media.type}_${media.season || 1}_${media.episode || 1}`
    const cached = cache?.get(key)
    if (cached) return cached
    const params = new URLSearchParams({ id: String(id) })
    if (media.type === 'tv') {
      params.set('type', 'tv')
      params.set('season', String(media.season || 1))
      params.set('episode', String(media.episode || 1))
    }
    const data = await getJson(`/subtitles?${params}`, token, ua)
    const seen = new Set()
    const subtitles = []
    for (const sub of data?.subtitles ?? []) {
      const url = sub.vttUrl
        ? sub.vttUrl.startsWith('http')
          ? sub.vttUrl
          : `${API}${sub.vttUrl}`
        : sub.url
      const language = sub.language || sub.lang
      if (!url || !language) continue
      const dedupeKey = language.toLowerCase()
      if (seen.has(dedupeKey)) continue
      seen.add(dedupeKey)
      subtitles.push({ language, label: language, url })
    }
    if (subtitles.length) cache?.set(key, subtitles, 3600)
    return subtitles
  }

  async function fetchAudioTracks(url, cacheKey) {
    const cached = cache?.get(cacheKey)
    if (cached) return cached
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) }).catch(() => null)
    if (!res?.ok) return []
    const text = await res.text().catch(() => '')
    const tracks = []
    for (const line of text.split('\n')) {
      if (!line.startsWith('#EXT-X-MEDIA:TYPE=AUDIO')) continue
      tracks.push({
        language: line.match(/LANGUAGE="([^"]+)"/)?.[1] ?? 'unknown',
        label: line.match(/NAME="([^"]+)"/)?.[1] ?? 'Audio',
      })
    }
    if (tracks.length) cache?.set(cacheKey, tracks, 3600)
    return tracks
  }

  async function getSources(media, server) {
    const token = clearance()
    const ua = ctx?.request?.get?.('ua')?.trim()
    if (!token || !ua) throw authRequired()
    const id = Number(media.tmdbId)
    if (!id) return null
    const query =
      media.type === 'tv'
        ? `?id=${id}&type=tv&season=${media.season || 1}&episode=${media.episode || 1}&v=4`
        : `?id=${id}&v=4`
    const wanted = server ? String(server).toLowerCase() : ''
    const order = SERVERS.includes(wanted) ? [wanted] : SERVERS
    for (const serverId of order) {
      const data = await getJson(`/provider/${serverId}${query}`, token, ua)
      const sources = (data?.sources ?? []).filter((s) => s?.url)
      if (!sources.length) continue
      const [firstUrl] = sources.map((s) => s.url)
      const [subtitles, audioTracks] = await Promise.all([
        fetchSubtitles(media.tmdbId, media, token, ua),
        fetchAudioTracks(
          firstUrl,
          `cinelite_audio_${serverId}_${id}_${media.type}_${media.season || 1}_${media.episode || 1}`
        ),
      ])
      const height = (q) => Number(/(\d{3,4})/.exec(q || '')?.[1] || 0)
      const seen = new Set()
      const mapped = sources
        .map((s) => ({
          url: s.url,
          quality: s.quality || 'Auto',
          type: s.format === 'mp4' ? 'mp4' : 'hls',
        }))
        .filter((s) => {
          const key = `${s.quality}|${s.type}`
          if (seen.has(key)) return false
          seen.add(key)
          return true
        })
        .sort((a, b) => height(b.quality) - height(a.quality))
      return {
        sources: mapped,
        subtitles,
        audioTracks,
        server: serverId,
        servers: [...SERVERS],
        embedUrl: await getEmbedUrl(media),
      }
    }
    return null
  }

  async function getEmbedUrl(media) {
    const id = Number(media.tmdbId)
    if (!id) return null
    if (media.type === 'movie') return `https://embed.cinelite.st/${id}`
    return `https://embed.cinelite.st/${id}/${media.season || 1}/${media.episode || 1}`
  }

  return { name: 'cinelite-tv', servers: [...SERVERS], getSources, getEmbedUrl }
}
