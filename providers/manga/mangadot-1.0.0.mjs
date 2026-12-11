export default function createProvider(ctx) {
  const cache = ctx.cache
  const log = ctx.logger

  const BASE = 'https://mangadot.net'
  const UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

  async function getJson(url) {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: 'application/json' },
      signal: AbortSignal.timeout(20000),
    })
    if (!res.ok) throw new Error(`MangaDot HTTP ${res.status}: ${url}`)
    return res.json()
  }

  function abs(path) {
    if (!path) return ''
    return path.startsWith('http') ? path : `${BASE}${path}`
  }

  function names(v) {
    if (!v) return undefined
    if (typeof v === 'string') return v || undefined
    const arr = (Array.isArray(v) ? v : [])
      .map((x) => (typeof x === 'string' ? x : x?.name || ''))
      .filter(Boolean)
    return arr.join(', ') || undefined
  }

  function toCard(m) {
    return {
      id: String(m.id),
      provider: 'mangadot',
      title: m.title || m.title_romanized || `Manga ${m.id}`,
      cover: abs(m.photo),
      status: m.status || undefined,
      year: m.year ?? null,
      genres: (m.genres || []).slice(0, 6),
      contentRating: m.content_rating,
    }
  }

  function normStatus(s) {
    const v = String(s || '').toLowerCase()
    return v === 'releasing' ? 'ongoing' : v
  }

  async function search(options) {
    const { query = '', page = 1, limit = 24, status = '', ratings = ['safe'] } = options
    const params = new URLSearchParams()
    if (query.trim()) params.set('search', query.trim())
    if (page > 1) params.set('page', String(page))
    const cacheKey = `manga-dot-search-${params.toString()}-${status}-${ratings.join(',')}`
    const cached = cache.get(cacheKey)
    if (cached) return cached
    try {
      const data = await getJson(`${BASE}/api/search?${params.toString()}`)
      const allowAdult = ratings.includes('erotica') || ratings.includes('pornographic')
      let list = (data.manga_list || []).filter((m) => allowAdult || !m.is_adult)
      if (status) {
        const wanted = status.toLowerCase()
        list = list.filter((m) => normStatus(m.status) === wanted)
      }
      const items = list.map(toCard).slice(0, limit)
      const pag = data.pagination || {}
      const result = {
        items,
        hasNext: (pag.current_page ?? page) < (pag.total_pages ?? page),
        total: pag.total_results ?? null,
      }
      cache.set(cacheKey, result, 300)
      return result
    } catch (err) {
      log.error({ err }, '[MangaDot] search failed')
      return { items: [], hasNext: false }
    }
  }

  async function getChaptersRaw(id) {
    const rows = await getJson(`${BASE}/api/manga/${id}/chapters/list`)
    const list = Array.isArray(rows) ? rows : []
    const en = list.filter((c) => c.language === 'en')
    const pool = en.length ? en : list
    const seen = new Map()
    for (const c of pool) {
      const key = String(c.chapter_number)
      if (!seen.has(key)) seen.set(key, c)
    }
    return [...seen.values()]
      .map((c) => {
        const rawTitle = (c.chapter_title || '').trim()
        const title = rawTitle.replace(/^chapter\s*[\d.]+\s*:?\s*/i, '').trim() || undefined
        return {
          id: String(c.id),
          provider: 'mangadot',
          mangaId: id,
          number: String(c.chapter_number),
          title,
          volume: c.volume_number != null ? String(c.volume_number) : undefined,
          language: c.language,
          pages: c.page_count,
          group: c.group_name || undefined,
        }
      })
      .sort((a, b) => {
        const na = parseFloat(a.number)
        const nb = parseFloat(b.number)
        if (!Number.isNaN(na) && !Number.isNaN(nb) && na !== nb) return na - nb
        return a.number.localeCompare(b.number, undefined, { numeric: true })
      })
  }

  async function getDetail(id) {
    const cacheKey = `manga-dot-detail-${id}`
    const cached = cache.get(cacheKey)
    if (cached) return cached
    try {
      const data = await getJson(`${BASE}/api/manga/${id}`)
      const m = data.manga
      if (!m) return null
      const card = toCard(m)
      const chapters = await getChaptersRaw(id)
      const detail = {
        ...card,
        description: (m.description || '').trim().slice(0, 2000) || undefined,
        author: names(m.authors),
        artist: names(m.artists),
        chapters,
      }
      cache.set(cacheKey, detail, 600)
      return detail
    } catch (err) {
      log.error({ err, id }, '[MangaDot] detail failed')
      return null
    }
  }

  async function getChapters(id) {
    const detail = await getDetail(id)
    return detail?.chapters || []
  }

  async function getPages(chapterId) {
    const cacheKey = `manga-dot-pages-${chapterId}`
    const cached = cache.get(cacheKey)
    if (cached) return cached
    try {
      const res = await fetch(`${BASE}/chapter/${chapterId}?source=user`, {
        headers: {
          'User-Agent': UA,
          Referer: `${BASE}/`,
          Accept: 'text/html',
        },
        signal: AbortSignal.timeout(20000),
      })
      if (!res.ok) throw new Error(`MangaDot HTTP ${res.status}: chapter ${chapterId}`)
      const html = await res.text()
      const found = new Set()
      for (const m of html.matchAll(/\/chapters\/[^\s"'<>\\]+?\.(?:jpg|jpeg|png|webp|avif)/gi)) {
        found.add(m[0])
      }
      const pages = [...found]
        .sort((a, b) => {
          const pa = a.match(/\/(\d+)\.[a-z]+$/i)
          const pb = b.match(/\/(\d+)\.[a-z]+$/i)
          const na = pa ? parseInt(pa[1], 10) : 0
          const nb = pb ? parseInt(pb[1], 10) : 0
          return na - nb || a.localeCompare(b)
        })
        .map((p) => abs(p))
      cache.set(cacheKey, pages, 1800)
      return pages
    } catch (err) {
      log.error({ err, chapterId }, '[MangaDot] pages failed')
      return []
    }
  }

  function getFilters() {
    return {
      sortOptions: [{ value: 'latest', label: 'Latest' }],
      statusOptions: [
        { value: '', label: 'Any Status' },
        { value: 'ongoing', label: 'Ongoing' },
        { value: 'completed', label: 'Completed' },
      ],
      ratingOptions: [
        { value: 'safe', label: 'Safe' },
        { value: 'suggestive', label: 'Suggestive' },
        { value: 'erotica', label: 'Erotica' },
        { value: 'pornographic', label: 'Pornographic' },
      ],
      safeRatingOptions: [{ value: 'safe', label: 'Safe' }],
    }
  }

  return {
    name: 'mangadot',
    search,
    getDetail,
    getChapters,
    getPages,
    getFilters,
  }
}
