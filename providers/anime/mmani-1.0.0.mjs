const BASE = 'https://mmani.com'
const PLAY_BASE = 'https://play.anien.top'
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
const FALLBACK_KEY = '20821feefa3cd385c5850cc8'

export default function createProvider(ctx) {
  const cache = ctx.cache
  const log = ctx.logger

  async function getKey() {
    const cached = cache.get('mmani_req_key')
    if (cached) return cached
    try {
      const res = await fetch(`${BASE}/`, {
        headers: { 'User-Agent': UA, Accept: 'text/html' },
        signal: AbortSignal.timeout(15000),
      })
      const html = await res.text()
      const key = html.match(/window\.fetch,\s*["']([0-9a-f]+)["']/)?.[1]
      if (key) {
        cache.set('mmani_req_key', key, 86400)
        return key
      }
    } catch {}
    return FALLBACK_KEY
  }

  async function api(query) {
    const key = await getKey()
    const res = await fetch(`${BASE}/ajax.php?${query}`, {
      headers: {
        'User-Agent': UA,
        Accept: 'application/json, text/plain, */*',
        'X-KF-Req': key,
        Referer: `${BASE}/`,
      },
      signal: AbortSignal.timeout(20000),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return res.json()
  }

  function isBlocked(item) {
    const tags = `${item.postanigenres || ''},${item.postseasontype || ''}`
    return /(?:^|,\s*)hentai(?:,|$)/i.test(tags) || /uncensored/i.test(String(item.postname || ''))
  }

  async function lookupBlocked(anilistId) {
    const cacheKey = `mmani_adult_${anilistId}`
    const cached = cache.get(cacheKey)
    if (cached !== undefined) return cached
    try {
      const data = await api(`search&keyword=${encodeURIComponent(anilistId)}&page=1&limit=5`)
      const item = (data?.data || []).find((i) => String(i.anilist) === String(anilistId))
      const adult = item ? isBlocked(item) : false
      cache.set(cacheKey, adult, 86400)
      return adult
    } catch {
      return false
    }
  }

  function toShow(item) {
    const id = Number(item.anilist)
    if (!id) return null
    return {
      _id: String(id),
      id: String(id),
      anilistId: id,
      name: item.postname,
      englishName: item.postname,
      thumbnail: item.ani_cover_large || undefined,
      type: item.anitypes || undefined,
      year: item.postyear ? Number(item.postyear) || null : null,
      genres: item.postanigenres
        ? item.postanigenres
            .split(',')
            .map((g) => g.trim())
            .filter(Boolean)
            .map((name) => ({ name }))
        : undefined,
    }
  }

  async function search(options) {
    try {
      const query = (options.query || '').trim()
      if (!query) return []
      const page = options.page && options.page > 0 ? options.page : 1
      const data = await api(`search&keyword=${encodeURIComponent(query)}&page=${page}&limit=20`)
      if (data?.status !== 'success') return []
      return (data.data || [])
        .filter((i) => !isBlocked(i))
        .map(toShow)
        .filter(Boolean)
    } catch (error) {
      log.error({ error }, 'MMani search failed')
      return []
    }
  }

  function episodeNumber(value) {
    const raw = String(value ?? '').trim()
    const num = Number(raw)
    return raw !== '' && Number.isFinite(num) ? String(num) : raw
  }

  function compareEpisodes(a, b) {
    const na = parseFloat(a)
    const nb = parseFloat(b)
    const fa = Number.isFinite(na)
    const fb = Number.isFinite(nb)
    if (fa && fb) return na - nb
    if (fa) return -1
    if (fb) return 1
    return String(a).localeCompare(String(b))
  }

  function pickServers(servers, mode) {
    const isDub = (sv) => /dub/i.test(String(sv.server_name || ''))
    const matched = servers.filter((sv) => (mode === 'dub' ? isDub(sv) : !isDub(sv)))
    return matched.length ? matched : servers
  }

  async function getServers(anilistId) {
    const cacheKey = `mmani_eps_${anilistId}`
    const cached = cache.get(cacheKey)
    if (cached) return cached
    const data = await api(`episodes&epid=${encodeURIComponent(anilistId)}`)
    const servers = Array.isArray(data) ? data : []
    if (servers.length) cache.set(cacheKey, servers, 3600)
    return servers
  }

  async function getEpisodes(showId, mode = 'sub') {
    try {
      const id = String(showId || '').trim()
      if (!/^\d+$/.test(id)) return null
      if (await lookupBlocked(id)) return null
      const servers = await getServers(id)
      if (!servers.length) return null
      const seen = new Map()
      for (const sv of pickServers(servers, mode)) {
        for (const ep of sv.server_data || []) {
          const number = episodeNumber(ep.slug ?? ep.name)
          if (!number || seen.has(number)) continue
          seen.set(number, ep.name)
        }
      }
      if (!seen.size) return null
      return {
        episodes: [...seen.keys()].sort(compareEpisodes),
        description: '',
      }
    } catch (error) {
      log.error({ error, showId, mode }, 'MMani getEpisodes failed')
      return null
    }
  }

  async function resolvePlay(playUrl) {
    const cacheKey = `mmani_play_${playUrl}`
    const cached = cache.get(cacheKey)
    if (cached !== undefined) return cached
    try {
      const res = await fetch(playUrl, {
        headers: { 'User-Agent': UA, Referer: `${PLAY_BASE}/` },
        signal: AbortSignal.timeout(20000),
      })
      if (!res.ok) return null
      const html = await res.text()
      const raw = html.match(/window\.PLAYER_CONFIG\s*=\s*(\{[\s\S]*?\})\s*;?\s*<\/script>/i)?.[1]
      if (!raw) return null
      const cfg = JSON.parse(raw)
      if (!cfg.videoUrl) return null
      const url = new URL(cfg.videoUrl, res.url || playUrl).href
      const subtitles = (cfg.tracks || [])
        .filter((t) => t?.file && (!t.kind || /caption|sub/i.test(t.kind)))
        .map((t) => ({
          language: /english/i.test(t.label || '') ? 'en' : t.label || 'en',
          label: t.label || 'English',
          url: t.file,
        }))
      const result = { url, subtitles }
      cache.set(cacheKey, result, 600)
      return result
    } catch {
      return null
    }
  }

  async function getStreamUrls(showId, episode, mode = 'sub') {
    try {
      const id = String(showId || '').trim()
      if (!/^\d+$/.test(id)) return null
      if (await lookupBlocked(id)) return null
      const target = episodeNumber(episode)
      const cacheKey = `mmani_stream_${id}_${target}_${mode}`
      const cached = cache.get(cacheKey)
      if (cached) return cached

      const servers = await getServers(id)
      if (!servers.length) return null

      const results = []
      for (const sv of pickServers(servers, mode)) {
        const ep = (sv.server_data || []).find(
          (e) => episodeNumber(e.slug) === target || episodeNumber(e.name) === target
        )
        if (!ep?.link) continue
        let entries
        try {
          entries = await api(`eplink&data=${encodeURIComponent(ep.link)}`)
        } catch {
          continue
        }
        for (const entry of Array.isArray(entries) ? entries : []) {
          if (!entry?.link) continue
          const play = await resolvePlay(entry.link)
          if (!play?.url) continue
          const quality = String(entry.link).match(/(2160|1440|1080|720|480|360)p/)?.[1]
          results.push({
            sourceName: `MMani ${entry.server || sv.server_name || 'Server'} (${mode.toUpperCase()})`,
            links: [
              {
                resolutionStr: quality ? `${quality}p` : 'Auto',
                link: play.url,
                hls: true,
                headers: { Referer: `${PLAY_BASE}/` },
              },
            ],
            subtitles: play.subtitles,
            type: 'player',
            actualEpisodeNumber: target,
          })
        }
      }

      if (!results.length) return null
      cache.set(cacheKey, results, 1800)
      return results
    } catch (error) {
      log.error({ error, showId, episode, mode }, 'MMani getStreamUrls failed')
      return null
    }
  }

  async function resolveShowId(title, romaji) {
    return ctx.resolveBestShowId(title, romaji, async (variant) => {
      const results = await search({ query: variant })
      return results.map((r) => ({ title: r.name || '', id: r.id || '' }))
    })
  }

  function isDirectId(showId) {
    return /^\d+$/.test(String(showId || '').trim())
  }

  return {
    name: 'MMani',
    search,
    getEpisodes,
    getStreamUrls,
    resolveShowId,
    isDirectId,
  }
}
