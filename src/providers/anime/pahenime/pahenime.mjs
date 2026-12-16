const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
const BASE = 'https://pahenime.com'

function headers(referer = `${BASE}/`) {
  return {
    'User-Agent': UA,
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'en-US,en;q=0.9',
    Origin: BASE,
    Referer: referer,
    'sec-fetch-dest': 'empty',
    'sec-fetch-mode': 'cors',
    'sec-fetch-site': 'same-origin',
  }
}

export default function createProvider(ctx) {
  const cache = ctx.cache
  const log = ctx.logger

  async function getJson(url, referer) {
    const res = await fetch(url, {
      headers: headers(referer),
      signal: AbortSignal.timeout(20000),
    })
    if (!res.ok) throw new Error(`Status ${res.status}`)
    return res.json()
  }

  async function postJson(url, body, referer) {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        ...headers(referer),
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    })
    if (!res.ok) throw new Error(`Status ${res.status}`)
    return res.json()
  }

  function toShow(item) {
    if (!item?.id) return null
    return {
      _id: item.id,
      id: item.id,
      name: item.english_title || item.name || '',
      englishName: item.english_title || undefined,
      names: { romaji: item.name || undefined, english: item.english_title || undefined },
      thumbnail: item.cover_image,
      type: item.format,
      year: item.season_year ?? null,
      episodeCount: item.total_episodes ?? null,
    }
  }

  async function search(options) {
    try {
      const query = (options.query || '').trim()
      if (!query) return []
      const data = await postJson(`${BASE}/api/catalog/find`, { q: query })
      return (Array.isArray(data) ? data : []).map(toShow).filter(Boolean)
    } catch (error) {
      log.error({ err: error }, 'Pahenime search failed')
      return []
    }
  }

  async function resolveShowId(title, romaji) {
    return ctx.resolveBestShowId(title, romaji, async (variant) => {
      const results = await search({ query: variant })
      return results.map((r) => ({ title: r.name || r.englishName || '', id: r.id }))
    })
  }

  function normalizeEpisodes(episodes) {
    const byNumber = new Map()
    for (const ep of episodes || []) {
      const raw = String(ep.episode_number ?? '').trim()
      const m = raw.match(/^(\d+(?:\.\d+)?)(v\d+)?$/i)
      if (!m || !ep.id) continue
      const num = String(parseFloat(m[1]))
      const existing = byNumber.get(num)
      if (!existing || (existing.raw.includes('v') && !raw.includes('v'))) {
        byNumber.set(num, { number: num, id: ep.id, raw })
      }
    }
    const sorted = [...byNumber.values()].sort(
      (a, b) => parseFloat(a.number) - parseFloat(b.number)
    )
    const first = sorted.length ? parseFloat(sorted[0].number) : 0
    if (Number.isInteger(first) && first > 1) {
      for (const ep of sorted) ep.number = String(parseFloat(ep.number) - (first - 1))
    }
    return sorted
  }

  async function loadEpisodes(showId) {
    const cacheKey = `pahenime_eps_${showId}`
    const cached = cache.get(cacheKey)
    if (cached) return cached
    const data = await getJson(`${BASE}/api/anime/${encodeURIComponent(showId)}`)
    const episodes = normalizeEpisodes(data.episodes)
    cache.set(cacheKey, episodes, 3600)
    return episodes
  }

  async function getEpisodes(showId, _mode) {
    try {
      const episodes = await loadEpisodes(showId)
      if (!episodes.length) return null
      return { episodes: episodes.map((e) => e.number), description: '' }
    } catch (error) {
      log.error({ err: error, showId }, 'Pahenime getEpisodes failed')
      return null
    }
  }

  async function getStreamUrls(showId, episodeNumber, mode = 'sub') {
    try {
      const epNum = String(parseFloat(episodeNumber))
      const cacheKey = `pahenime_stream_${showId}_${epNum}_${mode}`
      const cached = cache.get(cacheKey)
      if (cached) return cached

      const episodes = await loadEpisodes(showId)
      const ep = episodes.find((e) => e.number === epNum)
      if (!ep) return null

      const meta = await getJson(`${BASE}/stream/metadata/${ep.id}`, `${BASE}/player?id=${ep.id}`)
      const resolutions = meta?.resolutions || []
      const servers = meta?.servers || []
      if (!resolutions.length || !servers.length) return null

      const tracks = Array.isArray(meta.audioTracks) ? meta.audioTracks : []
      const wantedLang = mode === 'dub' ? 'eng' : 'jpn'
      const audioIndex = tracks.find((t) => t.lang === wantedLang)?.index ?? 0

      const links = []
      for (const res of resolutions) {
        const quality = typeof res === 'object' ? res.quality : String(res)
        if (!quality) continue
        try {
          const started = await postJson(
            `${BASE}/stream/start/${ep.id}`,
            {
              quality,
              audioIndex,
              serverUrl: servers[0].url || '',
            },
            `${BASE}/player?id=${ep.id}`
          )
          if (started?.streamUrl) {
            links.push({
              resolutionStr: quality,
              link: started.streamUrl,
              hls: true,
              headers: { Referer: `${BASE}/player?id=${ep.id}` },
            })
          }
        } catch {}
      }
      if (!links.length) return null

      const result = [
        {
          sourceName: `Pahenime (${mode.toUpperCase()})`,
          links,
          type: 'player',
          actualEpisodeNumber: epNum,
        },
      ]
      cache.set(cacheKey, result, 1800)
      return result
    } catch (error) {
      log.error({ err: error, showId, episodeNumber }, 'Pahenime getStreamUrls failed')
      return null
    }
  }

  return { name: 'Pahenime', search, getEpisodes, getStreamUrls, resolveShowId }
}
