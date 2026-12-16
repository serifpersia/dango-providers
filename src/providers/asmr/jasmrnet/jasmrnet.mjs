const BASE = 'https://www.jasmr.net'
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

function abs(url) {
  if (!url) return ''
  if (/^https?:\/\//i.test(url)) return url
  return `${BASE}${url.startsWith('/') ? '' : '/'}${url}`
}

function parseJsonish(v, fallback) {
  if (v == null) return fallback
  if (typeof v !== 'string') return v
  try {
    return JSON.parse(v)
  } catch {
    return fallback
  }
}

function pickTitle(t) {
  if (!t) return ''
  if (typeof t === 'string') return t
  return t.english || t.japanese || t.chinese || t.korean || t.spanish || ''
}

function ageToAdult(age) {
  const a = String(age || '').toLowerCase()
  return a === 'r18'
}

function ageToRating(age) {
  const a = String(age || '').toLowerCase()
  if (a === 'r18') return 'R-18'
  if (a === 'r15') return 'R-15'
  if (a === 'all') return 'SFW'
  return ''
}

function mapSort(sort) {
  switch (String(sort || '')) {
    case 'latest':
    case 'oldest':
      return 'dateDescending'
    case 'popular':
    case 'popular_recent':
    case 'popular_week':
    case 'popular_month':
    case 'popular_6_months':
    case 'popular_year':
      return 'viewsDescending'
    case 'comments':
    case 'comments_week':
    case 'comments_month':
    case 'comments_year':
      return 'likesDescending'
    case 'title_asc':
    case 'title_desc':
    case 'random':
      return 'dateDescending'
    default:
      return 'dateDescending'
  }
}

function mapAge(rating) {
  switch (String(rating || '').toLowerCase()) {
    case 'sfw':
    case 'all-ages':
      return { r18: false, r15: false, all: true }
    case 'r-15':
    case 'r15':
      return { r18: false, r15: true, all: false }
    case 'r-18':
    case 'r18':
      return { r18: true, r15: false, all: false }
    default:
      return { r18: true, r15: true, all: true }
  }
}

export default function createProvider(ctx) {
  const cache = ctx.cache
  const log = ctx.logger

  async function fetchJson(url) {
    const res = await fetch(url, {
      headers: {
        'User-Agent': UA,
        Accept: 'application/json,text/plain,*/*',
        Referer: `${BASE}/`,
      },
      signal: AbortSignal.timeout(30000),
    })
    const text = await res.text()
    let json
    try {
      json = JSON.parse(text)
    } catch {
      throw new Error(`Invalid JSON: ${url}`)
    }
    if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}: ${url}`)
    if (json && typeof json === 'object' && 'error' in json && json.error) {
      throw new Error(typeof json.error === 'string' ? json.error : JSON.stringify(json.error))
    }
    return json
  }

  function toProxyImage(url) {
    if (!url) return ''
    return `/api/image-proxy?url=${encodeURIComponent(abs(url))}&referer=${encodeURIComponent(BASE + '/')}`
  }

  function toProxyAudio(url) {
    if (!url) return ''
    return `/api/proxy?url=${encodeURIComponent(abs(url))}&referer=${encodeURIComponent(BASE + '/')}`
  }

  function toShow(item) {
    const rjCode = String(item.rjCode || item.code || '').toUpperCase()
    const title = pickTitle(item.title) || rjCode
    const circle = parseJsonish(item.circle, item.circle)
    const circleName =
      typeof circle === 'string' ? circle : circle?.romaji || circle?.kana || circle?.name || ''
    const tags = parseJsonish(item.tags, [])
    const tagNames = Array.isArray(tags)
      ? tags
          .map((t) => (typeof t === 'string' ? t : t?.english || t?.japanese || ''))
          .filter(Boolean)
      : []
    const thumb = abs(item.image || item.thumbnail || '')
    return {
      _id: rjCode,
      id: rjCode,
      name: title,
      englishName: typeof item.title === 'object' ? item.title.english || title : title,
      nativeName: typeof item.title === 'object' ? item.title.japanese || title : title,
      thumbnail: toProxyImage(thumb),
      description: [
        circleName ? `Circle: ${circleName}` : '',
        tagNames.length ? `Tags: ${tagNames.slice(0, 8).join(', ')}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
      type: 'TV',
      rating: ageToRating(item.ageRating),
      isAdult: ageToAdult(item.ageRating),
      availableEpisodesDetail: { sub: ['1'], dub: [] },
      availableEpisodes: { sub: 1 },
    }
  }

  async function browse({ query = '', page = 1, sort = 'latest', rating = '' } = {}) {
    try {
      const p = Math.max(1, Number(page) || 1)
      const limit = 24
      const age = mapAge(rating)
      const u = new URL(`${BASE}/api/v1/search`)
      u.searchParams.set('search', String(query || '').trim())
      u.searchParams.set('page', String(p))
      u.searchParams.set('limit', String(limit))
      u.searchParams.set('r18', String(age.r18))
      u.searchParams.set('r15', String(age.r15))
      u.searchParams.set('all', String(age.all))
      u.searchParams.set('type', 'video')
      u.searchParams.set('date', 'alltime')
      u.searchParams.set('min', '0')
      u.searchParams.set('max', '6000')
      u.searchParams.set('tracks', 'false')
      u.searchParams.set('exclude', '')
      u.searchParams.set('sort', mapSort(sort))
      const cacheKey = `jasmrnet_browse_${u.searchParams.toString()}`
      const cached = cache.get(cacheKey)
      if (cached) return cached
      const json = await fetchJson(u.href)
      const results = Array.isArray(json?.results) ? json.results : []
      const total = Number(json?.totalCount || 0)
      const shows = results.map(toShow).filter((s) => s.id)
      const hasNext = total ? p * limit < total : results.length >= limit
      const out = { shows, hasNext }
      cache.set(cacheKey, out, 300)
      return out
    } catch (error) {
      log.error({ error }, '[JAsmrNet] browse failed')
      return { shows: [], hasNext: false }
    }
  }

  async function search(options) {
    const { shows } = await browse(options)
    return shows
  }

  async function getWork(rjCodeRaw) {
    const rjCode = String(rjCodeRaw || '')
      .trim()
      .toUpperCase()
    if (!/^RJ\d{5,}$/i.test(rjCode)) return null
    const cacheKey = `jasmrnet_work_${rjCode}`
    const cached = cache.get(cacheKey)
    if (cached) return cached
    const json = await fetchJson(`${BASE}/api/v1/videos?code=${encodeURIComponent(rjCode)}`)
    if (json) cache.set(cacheKey, json, 1800)
    return json
  }

  async function getEpisodes(showId) {
    try {
      const work = await getWork(showId)
      if (!work) return null
      const descObj = parseJsonish(work.description, work.description)
      const description = typeof descObj === 'string' ? descObj : pickTitle(descObj) || ''
      return { episodes: ['1'], description }
    } catch (error) {
      log.error({ error, showId }, '[JAsmrNet] getEpisodes failed')
      return null
    }
  }

  async function getStreamUrls(showId) {
    try {
      const work = await getWork(showId)
      if (!work?.source) return null
      return [
        {
          sourceName: 'JASMR',
          links: [{ resolutionStr: 'Audio', link: toProxyAudio(work.source), hls: false }],
          type: 'player',
          actualEpisodeNumber: '1',
        },
      ]
    } catch (error) {
      log.error({ error, showId }, '[JAsmrNet] getStreamUrls failed')
      return null
    }
  }

  async function getImages(showId) {
    try {
      const work = await getWork(showId)
      const images = parseJsonish(work?.images, [])
      return (Array.isArray(images) ? images : [])
        .map((img) => abs(typeof img === 'string' ? img : img?.source || img?.url || ''))
        .filter(Boolean)
        .slice(0, 30)
        .map(toProxyImage)
    } catch (error) {
      log.error({ error, showId }, '[JAsmrNet] getImages failed')
      return []
    }
  }

  async function getChapters(showId) {
    try {
      const work = await getWork(showId)
      const tracks = parseJsonish(work?.tracks, [])
      let t = 0
      const chapters = []
      for (const tr of Array.isArray(tracks) ? tracks : []) {
        const label = pickTitle(tr?.title) || `Track ${chapters.length + 1}`
        chapters.push({ time: t, label })
        t += Math.max(0, Number(tr?.length || 0))
      }
      return chapters
    } catch (error) {
      log.error({ error, showId }, '[JAsmrNet] getChapters failed')
      return []
    }
  }

  async function resolveShowId(title, romaji) {
    return ctx.resolveBestShowId(title, romaji, async (variant) => {
      const results = await search({ query: variant, page: 1, limit: 12 })
      return results.map((r) => ({ title: r.name || r.englishName || '', id: r.id || r._id || '' }))
    })
  }

  async function getFilters() {
    return {
      sortGroups: [
        {
          label: 'Sort',
          options: [
            { value: 'latest', label: 'Latest' },
            { value: 'popular', label: 'Most Viewed' },
            { value: 'comments', label: 'Most Liked' },
          ],
        },
      ],
      ratingOptions: [
        { value: '', label: 'All' },
        { value: 'sfw', label: 'All Ages' },
        { value: 'r-15', label: 'R-15' },
        { value: 'r-18', label: 'R-18' },
      ],
      safeRatingOptions: [{ value: 'sfw', label: 'All Ages' }],
      ratingLabel: 'Rating',
    }
  }

  return {
    name: 'JASMR',
    search,
    getEpisodes,
    getStreamUrls,
    resolveShowId,
    browse,
    getImages,
    getChapters,
    getFilters,
  }
}
