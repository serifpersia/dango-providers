const GQL_ENDPOINT = 'https://graphql.animethemes.moe/'
const SITE = 'https://animethemes.moe/'
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36'

const ENTITIES = ['anime', 'theme', 'artist', 'series', 'studio']
const SEARCH_PLURAL = {
  anime: 'anime',
  theme: 'themes',
  artist: 'artists',
  series: 'series',
  studio: 'studios',
}
const SEASONS = ['WINTER', 'SPRING', 'SUMMER', 'FALL']
const FORMATS = ['TV', 'TV_SHORT', 'MOVIE', 'OVA', 'ONA', 'SPECIAL']
const THEME_TYPES = ['OP', 'ED', 'IN']
const TYPE_ORDER = { OP: 0, IN: 1, ED: 2 }

const SORT_VALUES = {
  anime: [
    'TITLE_ROMAJI',
    'TITLE_ROMAJI_DESC',
    'YEAR',
    'YEAR_DESC',
    'SEASON',
    'SEASON_DESC',
    'CREATED_AT_DESC',
  ],
  theme: [
    'SONG_TITLE_ROMAJI',
    'SONG_TITLE_ROMAJI_DESC',
    'ANIME_YEAR',
    'ANIME_YEAR_DESC',
    'ANIME_SEASON',
    'ANIME_SEASON_DESC',
    'CREATED_AT_DESC',
  ],
  artist: ['NAME_MAIN', 'NAME_MAIN_DESC', 'CREATED_AT_DESC'],
  series: ['TITLE_ROMAJI', 'TITLE_ROMAJI_DESC', 'CREATED_AT_DESC'],
  studio: ['NAME', 'NAME_DESC', 'CREATED_AT_DESC'],
}

const DEFAULT_SORTS = {
  anime: ['TITLE_ROMAJI'],
  theme: ['SONG_TITLE_ROMAJI'],
  artist: ['NAME_MAIN'],
  series: ['TITLE_ROMAJI'],
  studio: ['NAME'],
}

const SORT_OPTIONS = {
  anime: [
    { value: '', label: 'Relevance' },
    { value: 'TITLE_ROMAJI', label: 'A -> Z' },
    { value: 'TITLE_ROMAJI_DESC', label: 'Z -> A' },
    { value: 'YEAR,SEASON,TITLE_ROMAJI', label: 'Old -> New' },
    { value: 'YEAR_DESC,SEASON_DESC,TITLE_ROMAJI', label: 'New -> Old' },
    { value: 'CREATED_AT_DESC', label: 'Last Added' },
  ],
  theme: [
    { value: '', label: 'Relevance' },
    { value: 'SONG_TITLE_ROMAJI', label: 'A -> Z' },
    { value: 'SONG_TITLE_ROMAJI_DESC', label: 'Z -> A' },
    { value: 'ANIME_YEAR,ANIME_SEASON,SONG_TITLE_ROMAJI', label: 'Old -> New' },
    { value: 'ANIME_YEAR_DESC,ANIME_SEASON_DESC,SONG_TITLE_ROMAJI', label: 'New -> Old' },
    { value: 'CREATED_AT_DESC', label: 'Last Added' },
  ],
  artist: [
    { value: '', label: 'Relevance' },
    { value: 'NAME_MAIN', label: 'A -> Z' },
    { value: 'NAME_MAIN_DESC', label: 'Z -> A' },
    { value: 'CREATED_AT_DESC', label: 'Last Added' },
  ],
  series: [
    { value: '', label: 'Relevance' },
    { value: 'TITLE_ROMAJI', label: 'A -> Z' },
    { value: 'TITLE_ROMAJI_DESC', label: 'Z -> A' },
    { value: 'CREATED_AT_DESC', label: 'Last Added' },
  ],
  studio: [
    { value: '', label: 'Relevance' },
    { value: 'NAME', label: 'A -> Z' },
    { value: 'NAME_DESC', label: 'Z -> A' },
    { value: 'CREATED_AT_DESC', label: 'Last Added' },
  ],
}

const ENTITY_FILTERS = {
  anime: ['firstLetter', 'season', 'year', 'format', 'sort'],
  theme: ['firstLetter', 'type', 'sort'],
  artist: ['firstLetter', 'sort'],
  series: ['firstLetter', 'sort'],
  studio: ['firstLetter', 'sort'],
}

const THEME_FIELDS = `
  id slug type sequence
  anime { slug year title { romaji english native } imagesV2 { link facet } }
  song { title { romaji native } staff { artist { name { main } } } }
  entries {
    id version episodes nsfw
    videos {
      nodes {
        id link basename resolution mimetype tags nc lyrics source
        audio { link basename mimetype }
      }
    }
  }
`

const SEARCH_QUERIES = {
  anime: `query AnimeSearch($search: String!, $page: Int!, $first: Int!, $filter: SearchAnimeFilterInput, $sort: [SearchAnimeSort!]) {
    search(search: $search, first: $first, page: $page) {
      anime(filter: $filter, sort: $sort) {
        data {
          id slug year season format
          title { romaji english native }
          imagesV2 { link facet }
        }
        pageInfo { hasNextPage total }
      }
    }
  }`,
  theme: `query ThemeSearch($search: String!, $page: Int!, $first: Int!, $filter: SearchThemeFilterInput, $sort: [SearchThemeSort!]) {
    search(search: $search, first: $first, page: $page) {
      themes(filter: $filter, sort: $sort) {
        data {
          id slug type sequence
          anime { slug year title { romaji english native } imagesV2 { link facet } }
          song { title { romaji native } }
        }
        pageInfo { hasNextPage total }
      }
    }
  }`,
  artist: `query ArtistSearch($search: String!, $page: Int!, $first: Int!, $filter: SearchArtistFilterInput, $sort: [SearchArtistSort!]) {
    search(search: $search, first: $first, page: $page) {
      artists(filter: $filter, sort: $sort) {
        data {
          id slug
          name { main native }
          imagesV2 { link facet }
        }
        pageInfo { hasNextPage total }
      }
    }
  }`,
  series: `query SeriesSearch($search: String!, $page: Int!, $first: Int!, $filter: SearchSeriesFilterInput, $sort: [SearchSeriesSort!]) {
    search(search: $search, first: $first, page: $page) {
      series(filter: $filter, sort: $sort) {
        data { id slug title { romaji } }
        pageInfo { hasNextPage total }
      }
    }
  }`,
  studio: `query StudioSearch($search: String!, $page: Int!, $first: Int!, $filter: SearchStudioFilterInput, $sort: [SearchStudioSort!]) {
    search(search: $search, first: $first, page: $page) {
      studios(filter: $filter, sort: $sort) {
        data {
          id slug name
          imagesV2 { link facet }
        }
        pageInfo { hasNextPage total }
      }
    }
  }`,
}

const SHUFFLE_QUERY = `query ThemeShuffle($first: Int!, $input: ThemeShuffleInput) {
  themeShuffle(first: $first, input: $input) {
    id slug type sequence
    anime { slug year title { romaji english native } imagesV2 { link facet } }
    song { title { romaji native } }
  }
}`

const ANIME_QUERY = `query Anime($slug: String!) {
  anime(slug: $slug) {
    id slug year season format synopsis
    title { romaji english native }
    imagesV2 { link facet }
    themes { ${THEME_FIELDS} }
  }
}`

const THEME_BY_ID_QUERY = `query ThemeById($ids: [Int!]) {
  themeConnection(pagination: { first: 1 }, filter: { idIn: $ids }) {
    nodes { ${THEME_FIELDS} }
  }
}`

const ARTIST_THEMES_QUERY = `query ArtistThemes($slug: String!) {
  artist(slug: $slug) {
    slug name { main native } information
    songStaff { song { themes { ${THEME_FIELDS} } } }
  }
}`

const SERIES_THEMES_QUERY = `query SeriesThemes($slug: String!) {
  series(slug: $slug) {
    slug title { romaji }
    anime { nodes { themes { ${THEME_FIELDS} } } }
  }
}`

const STUDIO_THEMES_QUERY = `query StudioThemes($slug: String!) {
  studio(slug: $slug) {
    slug name
    anime { nodes { themes { ${THEME_FIELDS} } } }
  }
}`

const YEARS_QUERY = `{ animeyears { year } }`

export default function createProvider(ctx) {
  const cache = ctx.cache
  const log = ctx.logger
  const proxyUrl = ctx.proxyUrl

  async function gql(query, variables) {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(GQL_ENDPOINT, {
        method: 'POST',
        headers: {
          'User-Agent': ctx.userAgent || UA,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(20000),
      })
      if (res.status === 429 && attempt < 3) {
        await res.body?.cancel().catch(() => {})
        const retryAfter = Number(res.headers.get('retry-after'))
        const delayMs =
          Number.isFinite(retryAfter) && retryAfter > 0
            ? Math.min(retryAfter, 5) * 1000
            : 1000 * (attempt + 1)
        await new Promise((resolve) => setTimeout(resolve, delayMs))
        continue
      }
      if (!res.ok) throw new Error(`AnimeThemes HTTP ${res.status}`)
      const json = await res.json()
      if (json.errors?.length) {
        const message = json.errors.map((error) => error.message).join('; ')
        if (!json.data) throw new Error(`AnimeThemes GraphQL: ${message}`)
        log.warn({ message }, '[AnimeThemes] GraphQL partial errors')
      }
      return json.data
    }
  }

  function coverOf(item) {
    const images = item?.imagesV2 ?? []
    const cover =
      images.find((image) => image?.facet === 'LARGE_COVER') ||
      images.find((image) => image?.facet === 'SMALL_COVER')
    return cover?.link || undefined
  }

  function mainTitle(title) {
    return title?.romaji || title?.english || title?.native || ''
  }

  function localizedTitle(title, language) {
    if (!title) return ''
    if (language === 'english') return title.english || title.romaji || title.native || ''
    if (language === 'native') return title.native || title.romaji || title.english || ''
    return title.romaji || title.english || title.native || ''
  }

  function themeDisplayName(theme, language) {
    const animeTitle = localizedTitle(theme.anime?.title, language) || theme.anime?.slug || ''
    const songTitle = localizedTitle(theme.song?.title, language)
    return [animeTitle, theme.slug, songTitle ? `- ${songTitle}` : ''].filter(Boolean).join(' ')
  }

  function toAnimeShow(anime) {
    const name = mainTitle(anime?.title) || anime?.slug
    return {
      _id: `anime:${anime.slug}`,
      id: `anime:${anime.slug}`,
      entity: 'anime',
      name,
      englishName: anime.title?.english || name,
      nativeName: anime.title?.native || undefined,
      thumbnail: coverOf(anime),
      type: anime.formatLocalized || anime.format || undefined,
      year: anime.year ?? undefined,
    }
  }

  function toThemeShow(theme) {
    const name = themeDisplayName(theme, 'romaji')
    const englishName = themeDisplayName(theme, 'english')
    const nativeName = themeDisplayName(theme, 'native')
    return {
      _id: `theme:${theme.id}`,
      id: `theme:${theme.id}`,
      entity: 'theme',
      name,
      englishName: englishName || name,
      nativeName: nativeName || name,
      thumbnail: coverOf(theme.anime),
      type: 'Theme',
      year: theme.anime?.year ?? undefined,
      animeSlug: theme.anime?.slug,
      themeSlug: theme.slug,
    }
  }

  function toArtistShow(artist) {
    return {
      _id: `artist:${artist.slug}`,
      id: `artist:${artist.slug}`,
      entity: 'artist',
      name: artist.name?.main || artist.slug,
      englishName: artist.name?.main || artist.slug,
      nativeName: artist.name?.native || undefined,
      thumbnail: coverOf(artist),
      type: 'Artist',
    }
  }

  function toSeriesShow(series) {
    const name = series.title?.romaji || series.slug
    return {
      _id: `series:${series.slug}`,
      id: `series:${series.slug}`,
      entity: 'series',
      name,
      englishName: name,
      type: 'Series',
    }
  }

  function toStudioShow(studio) {
    return {
      _id: `studio:${studio.slug}`,
      id: `studio:${studio.slug}`,
      entity: 'studio',
      name: studio.name || studio.slug,
      englishName: studio.name || studio.slug,
      thumbnail: coverOf(studio),
      type: 'Studio',
    }
  }

  const SHOW_MAPPERS = {
    anime: toAnimeShow,
    theme: toThemeShow,
    artist: toArtistShow,
    series: toSeriesShow,
    studio: toStudioShow,
  }

  function parseShowId(raw) {
    const value = String(raw || '').trim()
    const index = value.indexOf(':')
    if (index === -1) return { entity: 'anime', key: value }
    const entity = value.slice(0, index)
    const key = value.slice(index + 1)
    if (!ENTITIES.includes(entity) || !key) return { entity: 'anime', key: value }
    return { entity, key }
  }

  function themeArtists(theme) {
    return [
      ...new Set(
        (theme?.song?.staff ?? []).map((staff) => staff?.artist?.name?.main).filter(Boolean)
      ),
    ]
  }

  function themeLabel(theme) {
    return themeDisplayName(theme, 'romaji')
  }

  function themeDetail(theme) {
    const entries = theme.entries ?? []
    const playable = entries
      .flatMap((entry) => entry?.videos?.nodes ?? [])
      .filter((video) => video?.audio?.link || video?.link)
    const resolutions = playable
      .map((video) => Number(video?.resolution))
      .filter((value) => Number.isFinite(value) && value > 0)
    const episodes = [
      ...new Set(entries.map((entry) => String(entry?.episodes ?? '').trim()).filter(Boolean)),
    ]
    const sources = [...new Set(playable.map((video) => video?.source).filter(Boolean))]
    return {
      number: String(theme.id),
      title: themeLabel(theme),
      songTitle: mainTitle(theme.song?.title) || undefined,
      songNativeTitle: theme.song?.title?.native || undefined,
      animeTitle: mainTitle(theme.anime?.title) || theme.anime?.slug || undefined,
      animeEnglishTitle: theme.anime?.title?.english || undefined,
      animeNativeTitle: theme.anime?.title?.native || undefined,
      artists: themeArtists(theme),
      slug: theme.slug,
      type: theme.type,
      sequence: theme.sequence ?? undefined,
      episodes: episodes.length ? episodes.join(', ') : undefined,
      nsfw: entries.some((entry) => Boolean(entry?.nsfw)),
      resolution: resolutions.length ? Math.max(...resolutions) : undefined,
      source: sources.length ? sources.join('/') : undefined,
      nc: playable.some((video) => Boolean(video?.nc)),
      lyrics: playable.some((video) => Boolean(video?.lyrics)),
    }
  }

  function themePlayable(theme) {
    return (theme?.entries ?? []).some((entry) =>
      (entry?.videos?.nodes ?? []).some((video) => video?.audio?.link || video?.link)
    )
  }

  function collectThemes(lists) {
    const seen = new Set()
    const themes = []
    for (const list of lists) {
      for (const theme of list ?? []) {
        if (!theme?.id || seen.has(theme.id)) continue
        seen.add(theme.id)
        themes.push(theme)
      }
    }
    return themes.sort(
      (a, b) =>
        String(mainTitle(a.anime?.title)).localeCompare(String(mainTitle(b.anime?.title))) ||
        (TYPE_ORDER[a.type] ?? 9) - (TYPE_ORDER[b.type] ?? 9) ||
        (a.sequence ?? 0) - (b.sequence ?? 0) ||
        String(a.slug).localeCompare(String(b.slug))
    )
  }

  function currentSeason() {
    const now = new Date()
    const month = now.getMonth()
    const season = month < 3 ? 'WINTER' : month < 6 ? 'SPRING' : month < 9 ? 'SUMMER' : 'FALL'
    return { year: now.getFullYear(), season }
  }

  function normalizeLetter(value) {
    const letter = String(value || '')
      .trim()
      .toUpperCase()
    return /^[A-Z]$/.test(letter) ? letter : ''
  }

  function normalizeEnum(value, allowed) {
    const normalized = String(value || '')
      .trim()
      .toUpperCase()
    return allowed.includes(normalized) ? normalized : ''
  }

  function normalizeYear(value) {
    const year = Number(value)
    return Number.isInteger(year) && year > 1000 && year < 3000 ? year : null
  }

  function parseSort(value, entity) {
    const parts = String(value || '')
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)
    if (!parts.length) return null
    const allowed = SORT_VALUES[entity] ?? []
    return parts.every((part) => allowed.includes(part)) ? parts : null
  }

  function normalizeFirst(value) {
    const first = Number(value)
    if (!Number.isInteger(first)) return 24
    return Math.min(50, Math.max(1, first))
  }

  async function fetchAnime(slug) {
    const cacheKey = `animethemes_anime_${slug}`
    const cached = cache.get(cacheKey)
    if (cached) return cached
    const data = await gql(ANIME_QUERY, { slug })
    const anime = data?.anime ?? null
    if (anime) cache.set(cacheKey, anime, 3600)
    return anime
  }

  async function fetchThemeById(id) {
    const cacheKey = `animethemes_theme_${id}`
    const cached = cache.get(cacheKey)
    if (cached) return cached
    const numericId = Number(id)
    if (!Number.isInteger(numericId)) return null
    const data = await gql(THEME_BY_ID_QUERY, { ids: [numericId] })
    const theme = data?.themeConnection?.nodes?.[0] ?? null
    if (theme) cache.set(cacheKey, theme, 3600)
    return theme
  }

  async function fetchCollectionThemes(entity, slug) {
    const cacheKey = `animethemes_collection_${entity}_${slug}`
    const cached = cache.get(cacheKey)
    if (cached) return cached
    let info = null
    if (entity === 'artist') {
      const data = await gql(ARTIST_THEMES_QUERY, { slug })
      const artist = data?.artist
      if (artist) {
        info = {
          themes: collectThemes(
            (artist.songStaff ?? []).map((performance) => performance?.song?.themes ?? [])
          ),
          description: [artist.name?.main, artist.information].filter(Boolean).join('\n'),
        }
      }
    } else if (entity === 'series') {
      const data = await gql(SERIES_THEMES_QUERY, { slug })
      const series = data?.series
      if (series) {
        info = {
          themes: collectThemes((series.anime?.nodes ?? []).map((anime) => anime?.themes ?? [])),
          description: series.title?.romaji || series.slug,
        }
      }
    } else if (entity === 'studio') {
      const data = await gql(STUDIO_THEMES_QUERY, { slug })
      const studio = data?.studio
      if (studio) {
        info = {
          themes: collectThemes((studio.anime?.nodes ?? []).map((anime) => anime?.themes ?? [])),
          description: studio.name || studio.slug,
        }
      }
    }
    if (info) {
      info.themes = info.themes.filter(themePlayable)
      cache.set(cacheKey, info, 3600)
    }
    return info
  }

  async function rawThemes(entity, key) {
    if (entity === 'anime') {
      const anime = await fetchAnime(key)
      return anime?.themes ?? []
    }
    if (entity === 'theme') {
      const theme = await fetchThemeById(key)
      return theme ? [theme] : []
    }
    const info = await fetchCollectionThemes(entity, key)
    return info?.themes ?? []
  }

  async function showDescription(entity, key, themes) {
    if (entity === 'anime') {
      const anime = await fetchAnime(key)
      if (!anime) return ''
      return [
        mainTitle(anime.title) || anime.slug,
        anime.year ? `Year: ${anime.year}` : '',
        anime.season ? `Season: ${anime.season}` : '',
        anime.format ? `Format: ${anime.format}` : '',
        anime.synopsis
          ? String(anime.synopsis)
              .replace(/<[^>]+>/g, '')
              .trim()
          : '',
      ]
        .filter(Boolean)
        .join('\n')
    }
    if (entity === 'theme') {
      const theme = themes[0]
      if (!theme) return ''
      const songTitle = mainTitle(theme.song?.title)
      const artists = themeArtists(theme)
      const episodes = [
        ...new Set((theme.entries ?? []).map((entry) => entry?.episodes).filter(Boolean)),
      ]
      return [
        mainTitle(theme.anime?.title) || theme.anime?.slug || '',
        `${theme.slug}${songTitle ? ` - ${songTitle}` : ''}${artists.length ? ` by ${artists.join(', ')}` : ''}`,
        theme.anime?.year ? `Year: ${theme.anime.year}` : '',
        episodes.length ? `Episodes: ${episodes.join(', ')}` : '',
      ]
        .filter(Boolean)
        .join('\n')
    }
    const info = await fetchCollectionThemes(entity, key)
    return info?.description || ''
  }

  async function search(options = {}) {
    const result = await browse({ ...options, entity: 'anime' })
    return result.shows
  }

  async function browse(options = {}) {
    try {
      const first = normalizeFirst(options.first)
      if (options.shuffle) {
        const input = {}
        const type = normalizeEnum(options.type, THEME_TYPES)
        if (type) input.type = [type]
        const format = normalizeEnum(options.format, FORMATS)
        if (format) input.format = format
        const yearFrom = normalizeYear(options.yearFrom)
        if (yearFrom) input.yearGte = yearFrom
        const yearTo = normalizeYear(options.yearTo)
        if (yearTo) input.yearLte = yearTo
        const data = await gql(SHUFFLE_QUERY, {
          first,
          input: Object.keys(input).length ? input : undefined,
        })
        return {
          shows: (data?.themeShuffle ?? []).map(toThemeShow),
          hasNext: false,
        }
      }
      const entity = ENTITIES.includes(options.entity) ? options.entity : 'anime'
      const query = String(options.query || '').trim()
      const page = Math.max(1, Number.parseInt(options.page, 10) || 1)
      const letter = normalizeLetter(options.firstLetter)
      let season = normalizeEnum(options.season, SEASONS)
      let year = normalizeYear(options.year)
      if (options.currentSeason && entity === 'anime') {
        const current = currentSeason()
        season = current.season
        year = current.year
      }
      const format = normalizeEnum(options.format, FORMATS)
      const type = normalizeEnum(options.type, THEME_TYPES)
      const sort = parseSort(options.sort, entity)
      const cacheKey = `animethemes_browse_${JSON.stringify({
        entity,
        query,
        page,
        first,
        letter,
        season,
        year,
        format,
        type,
        sort,
      })}`
      const cached = cache.get(cacheKey)
      if (cached) return cached

      const filter = {}
      if (entity === 'anime') {
        if (letter) filter.titleRomajiPrefix = letter
        if (season) filter.season = season
        if (year) filter.year = year
        if (format) filter.format = format
      } else if (entity === 'theme') {
        if (letter) filter.songTitleRomajiPrefix = letter
        if (type) filter.type = type
      } else if (entity === 'artist') {
        if (letter) filter.nameMainPrefix = letter
      } else if (entity === 'series') {
        if (letter) filter.titleRomajiPrefix = letter
      } else if (entity === 'studio') {
        if (letter) filter.namePrefix = letter
      }

      let sortValues = sort
      if (!sortValues && !query) sortValues = DEFAULT_SORTS[entity]
      const data = await gql(SEARCH_QUERIES[entity], {
        search: query,
        page,
        first,
        filter,
        sort: sortValues || undefined,
      })
      const block = data?.search?.[SEARCH_PLURAL[entity]]
      const mapper = SHOW_MAPPERS[entity]
      const result = {
        shows: (block?.data ?? []).map(mapper).filter(Boolean),
        hasNext: Boolean(block?.pageInfo?.hasNextPage),
      }
      cache.set(cacheKey, result, 300)
      return result
    } catch (error) {
      log.error({ error: error?.message, options }, '[AnimeThemes] browse failed')
      return { shows: [], hasNext: false }
    }
  }

  async function resolveShowId(title, romaji) {
    try {
      return await ctx.resolveBestShowId(title, romaji, async (variant) => {
        const shows = await search({ query: variant })
        return shows.map((show) => ({ title: show.name || '', id: show.id }))
      })
    } catch (error) {
      log.error({ error: error?.message, title }, '[AnimeThemes] resolveShowId failed')
      return null
    }
  }

  async function getEpisodes(showId) {
    try {
      const { entity, key } = parseShowId(showId)
      if (!key) return null
      const cacheKey = `animethemes_episodes_${entity}_${key}`
      const cached = cache.get(cacheKey)
      if (cached) return cached
      const raw = await rawThemes(entity, key)
      const themes = collectThemes([raw]).filter(themePlayable)
      if (!themes.length) return null
      const description = await showDescription(entity, key, themes)
      const result = {
        episodes: themes.map((theme) => String(theme.id)),
        description,
        availableEpisodesDetail: themes.map(themeDetail),
      }
      cache.set(cacheKey, result, 3600)
      return result
    } catch (error) {
      log.error({ error: error?.message, showId }, '[AnimeThemes] getEpisodes failed')
      return null
    }
  }

  async function getStreamUrls(showId, episodeNumber) {
    try {
      const { entity, key } = parseShowId(showId)
      const episodeRaw = String(episodeNumber || '').trim()
      if (!key || !episodeRaw) return null
      const cacheKey = `animethemes_streams_${entity}_${key}_${episodeRaw.toLowerCase()}`
      const cached = cache.get(cacheKey)
      if (cached) return cached
      const episodeKey = episodeRaw.replace(/^theme:/i, '')
      let theme = null
      if (/^\d+$/.test(episodeKey)) theme = await fetchThemeById(episodeKey)
      if (!theme) {
        const themes = await rawThemes(entity, key)
        theme =
          themes.find(
            (item) =>
              String(item.id) === episodeKey ||
              String(item.slug).toLowerCase() === episodeKey.toLowerCase()
          ) || null
        if (!theme && /^\d+$/.test(episodeKey)) theme = themes[Number(episodeKey) - 1] || null
      }
      if (!theme) return null
      const songTitle = mainTitle(theme.song?.title)
      const artists = themeArtists(theme)
      const sources = []
      for (const entry of theme.entries ?? []) {
        const links = []
        const seen = new Set()
        for (const video of entry?.videos?.nodes ?? []) {
          const audioUrl = video?.audio?.link
          if (audioUrl && !seen.has(audioUrl)) {
            seen.add(audioUrl)
            links.push({ resolutionStr: 'Audio', link: proxyUrl(audioUrl, SITE), hls: false })
          }
          if (video?.link && !seen.has(video.link)) {
            seen.add(video.link)
            const quality = video.resolution ? `${video.resolution}p` : 'Video'
            const tags = video.tags ? ` ${video.tags}` : ''
            links.push({
              resolutionStr: `${quality}${tags}`,
              link: proxyUrl(video.link, SITE),
              hls: false,
            })
          }
        }
        if (!links.length) continue
        const version = Number(entry.version) > 1 ? ` v${entry.version}` : ''
        const label = [`${theme.slug}${version}`, songTitle, artists.join(', ')]
          .filter(Boolean)
          .join(' - ')
        sources.push({
          sourceName: `AnimeThemes ${label}`,
          links,
          type: 'player',
          actualEpisodeNumber: String(theme.id),
        })
      }
      if (!sources.length) return null
      cache.set(cacheKey, sources, 3600)
      return sources
    } catch (error) {
      log.error(
        { error: error?.message, showId, episodeNumber },
        '[AnimeThemes] getStreamUrls failed'
      )
      return null
    }
  }

  async function fetchYears() {
    const cached = cache.get('animethemes_years')
    if (cached) return cached
    try {
      const data = await gql(YEARS_QUERY)
      const years = [
        ...new Set(
          (data?.animeyears ?? [])
            .map((item) => Number(item?.year))
            .filter((year) => Number.isInteger(year))
        ),
      ].sort((a, b) => b - a)
      if (years.length) {
        cache.set('animethemes_years', years, 86400)
        return years
      }
    } catch (error) {
      log.warn({ error: error?.message }, '[AnimeThemes] years failed')
    }
    return []
  }

  async function getFilters() {
    const cached = cache.get('animethemes_filters')
    if (cached) return cached
    const years = await fetchYears()
    const currentYear = new Date().getFullYear() + 1
    const yearOptions = years.length
      ? years
      : Array.from({ length: currentYear - 1963 + 1 }, (_, index) => currentYear - index)
    const filters = {
      entities: [
        { value: 'anime', label: 'Anime' },
        { value: 'theme', label: 'Theme' },
        { value: 'artist', label: 'Artist' },
        { value: 'series', label: 'Series' },
        { value: 'studio', label: 'Studio' },
      ],
      firstLetterOptions: Array.from({ length: 26 }, (_, index) => String.fromCharCode(65 + index)),
      seasonOptions: [
        { value: 'WINTER', label: 'Winter' },
        { value: 'SPRING', label: 'Spring' },
        { value: 'SUMMER', label: 'Summer' },
        { value: 'FALL', label: 'Fall' },
      ],
      yearOptions,
      formatOptions: [
        { value: 'TV', label: 'TV' },
        { value: 'TV_SHORT', label: 'TV Short' },
        { value: 'MOVIE', label: 'Movie' },
        { value: 'OVA', label: 'OVA' },
        { value: 'ONA', label: 'ONA' },
        { value: 'SPECIAL', label: 'Special' },
      ],
      themeTypeOptions: [
        { value: 'OP', label: 'Opening' },
        { value: 'ED', label: 'Ending' },
      ],
      sortOptions: SORT_OPTIONS,
      filters: ENTITY_FILTERS,
      supportsShuffle: true,
      supportsCurrentSeason: true,
    }
    cache.set('animethemes_filters', filters, 3600)
    return filters
  }

  return {
    name: 'animethemes',
    search,
    browse,
    getEpisodes,
    getStreamUrls,
    resolveShowId,
    getFilters,
  }
}
