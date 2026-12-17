import vm from 'node:vm'
import { Worker, workerData, parentPort } from 'node:worker_threads'

const BASE = 'https://comix.ws'
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
const TIMEOUT = 20000
const WORKER_TIMEOUT = 120000
const PROVIDER = 'comix'

let auth = { ua: '', cookie: '' }

function setAuth(next) {
  const ua = next?.ua || ''
  const cookie = next?.cookie || ''
  if (ua === auth.ua && cookie === auth.cookie) return
  auth = { ua, cookie }
  signer = null
}

function cookieHeader(raw) {
  const s = String(raw || '').trim()
  if (!s) return ''
  if (!s.includes('=')) return `cf_clearance=${s}`
  return s
    .split(';')
    .map((p) => {
      const t = p.trim()
      if (!t) return ''
      return t.includes('=') ? t : `cf_clearance=${t}`
    })
    .filter(Boolean)
    .join('; ')
}

function headers(extra) {
  const h = { 'User-Agent': auth.ua || UA, ...extra }
  const cookie = cookieHeader(auth.cookie)
  if (cookie) h.Cookie = cookie
  return h
}

function authRequired() {
  return Object.assign(new Error('AUTH_REQUIRED'), { status: 403 })
}

function safeTimers() {
  const st = setTimeout
  const si = setInterval
  return {
    setTimeout: (fn, delay, ...rest) =>
      typeof fn === 'function'
        ? st(() => {
            try {
              fn(...rest)
            } catch {}
          }, delay)
        : st(fn, delay),
    setInterval: (fn, delay, ...rest) =>
      typeof fn === 'function'
        ? si(() => {
            try {
              fn(...rest)
            } catch {}
          }, delay)
        : si(fn, delay),
    clearTimeout,
    clearInterval,
  }
}

function browserSandbox(cfg) {
  const el = () => ({
    style: { setProperty() {} },
    setAttribute() {},
    appendChild() {},
    removeChild() {},
    cloneNode: () => el(),
    classList: { add() {}, remove() {} },
    getContext: () => null,
    parentNode: { appendChild() {} },
    content: cfg,
    getAttribute: (a) => (a === 'content' ? cfg : null),
  })
  const metaEl = el()
  const store = () => {
    const m = new Map()
    return {
      getItem: (k) => m.get(k) ?? null,
      setItem: (k, v) => m.set(k, String(v)),
      removeItem: (k) => m.delete(k),
    }
  }
  class XHR {
    constructor() {
      this.readyState = 0
      this.status = 0
    }
    open() {
      this.readyState = 1
    }
    setRequestHeader() {}
    send() {
      this.status = 0
    }
    addEventListener() {}
    removeEventListener() {}
    getAllResponseHeaders() {
      return ''
    }
    getResponseHeader() {
      return null
    }
    abort() {}
  }
  class NoWorker {
    constructor() {
      throw new Error('no worker')
    }
    postMessage() {}
  }
  const sandbox = {
    console,
    crypto: globalThis.crypto,
    TextEncoder,
    TextDecoder,
    atob,
    btoa,
    URL,
    URLSearchParams,
    Blob,
    FormData,
    Headers,
    Request,
    Response,
    AbortController,
    fetch: globalThis.fetch,
    performance,
    queueMicrotask,
    ...safeTimers(),
    localStorage: store(),
    sessionStorage: store(),
    navigator: {
      userAgent: auth.ua || UA,
      appCodeName: 'Mozilla',
      appName: 'Netscape',
      appVersion: '5.0 (Windows NT 10.0; Win64; x64)',
      platform: 'Win32',
      vendor: 'Google Inc.',
      language: 'en-US',
      languages: ['en-US', 'en'],
      maxTouchPoints: 0,
      hardwareConcurrency: 8,
      deviceMemory: 8,
      sendBeacon: () => false,
    },
    location: new URL(BASE + '/'),
    document: {
      cookie: '',
      title: '',
      referrer: '',
      URL: BASE + '/',
      hidden: false,
      visibilityState: 'visible',
      head: el(),
      body: el(),
      documentElement: el(),
      createElement: () => el(),
      getElementsByTagName: (t) => (t === 'meta' ? [metaEl] : [el()]),
      querySelector: (s) =>
        String(s).includes('cfg') || String(s).includes('meta') ? metaEl : null,
      querySelectorAll: (s) => (String(s).includes('meta') ? [metaEl] : []),
      addEventListener() {},
      removeEventListener() {},
    },
    history: { replaceState() {}, pushState() {}, back() {} },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => {},
    addEventListener() {},
    removeEventListener() {},
    XMLHttpRequest: XHR,
    Worker: NoWorker,
    screen: { width: 1920, height: 1080, availWidth: 1920, availHeight: 1040, colorDepth: 24 },
    innerWidth: 1920,
    innerHeight: 1080,
    devicePixelRatio: 1,
    scrollTo() {},
    alert() {},
  }
  if (typeof DecompressionStream !== 'undefined') sandbox.DecompressionStream = DecompressionStream
  if (typeof CompressionStream !== 'undefined') sandbox.CompressionStream = CompressionStream
  sandbox.window = sandbox
  sandbox.globalThis = sandbox
  sandbox.self = sandbox
  return vm.createContext(sandbox)
}

function toExportsAssignment(code, globalName) {
  return code.replace(/export\{([^}]+)\};?/, (_m, body) => {
    const obj = body
      .split(',')
      .map((p) => {
        const [local, alias] = p.trim().split(/\s+as\s+/)
        return alias ? `${alias}:${local}` : local
      })
      .join(',')
    return `globalThis.${globalName}={${obj}};`
  })
}

async function fetchText(url) {
  const res = await fetch(url, {
    headers: headers(),
    signal: AbortSignal.timeout(TIMEOUT),
  })
  if (res.status === 403) throw authRequired()
  if (!res.ok) throw new Error(`Comix HTTP ${res.status}: ${url}`)
  return res.text()
}

let signer = null
async function initSigner() {
  if (signer) return signer
  const home = await fetchText(BASE + '/')
  const cfg = home.match(/<meta name="cfg" content="([^"]+)"/)?.[1]
  const securePath = home.match(/\/assets\/build\/[^"]*secure-[^"]+\.js/)?.[0]
  if (!cfg || !securePath) throw new Error('Comix boot assets not found')
  const src = await fetchText(BASE + securePath)
  const ctx = browserSandbox(cfg)
  vm.runInContext(toExportsAssignment(src, '__sec'), ctx, {
    filename: 'comix-secure.js',
    timeout: 15000,
  })
  let signFn = null
  let decryptFn = null
  const fake = {
    defaults: { baseURL: '/api/v1', headers: { common: { Accept: 'application/json' } } },
    getUri(c) {
      const base = c.baseURL || '/api/v1'
      const path = base.startsWith('http') ? new URL(base).pathname : base
      const tail = c.url.startsWith('http') ? new URL(c.url).pathname : c.url
      const u = new URL(BASE + path + tail)
      for (const [k, v] of Object.entries(c.params || {})) {
        if (v === undefined || v === null) continue
        if (Array.isArray(v)) {
          for (const item of v) {
            if (item !== undefined && item !== null) u.searchParams.append(`${k}[]`, String(item))
          }
        } else if (typeof v === 'object') {
          for (const [k2, v2] of Object.entries(v)) {
            if (v2 !== undefined && v2 !== null) u.searchParams.append(`${k}[${k2}]`, String(v2))
          }
        } else {
          u.searchParams.append(k, String(v))
        }
      }
      return u.toString()
    },
    interceptors: {
      request: {
        use(fn) {
          signFn = fn
          return 0
        },
        eject() {},
      },
      response: {
        use(ok) {
          decryptFn = ok
          return 0
        },
        eject() {},
      },
    },
  }
  ctx.__fake = fake
  vm.runInContext('__sec.r(__fake, function(){})', ctx, { timeout: 5000 })
  if (typeof signFn !== 'function' || typeof decryptFn !== 'function') {
    throw new Error('Comix signer interceptors not found')
  }
  ctx.__resFn = decryptFn
  signer = { signFn, decryptFn, getUri: fake.getUri, ctx }
  return signer
}

let lastChapterAt = 0
let chapterHits = 0
function chapterVParam() {
  const now = Date.now()
  let f = 0
  if (now - lastChapterAt > 5000) f |= 8
  if (chapterHits >= 3) f |= 1
  lastChapterAt = now
  chapterHits++
  return String(f)
}

async function api(path, params = {}) {
  const { signFn, getUri, ctx } = await initSigner()
  const tracked = /\/(?:manga\/[^/]+\/chapters|chapters\/\d+)/.test(path)
  let cfg = {
    url: path,
    baseURL: '/api/v1',
    method: 'get',
    params: tracked ? { ...params, v: chapterVParam() } : { ...params },
    headers: { Accept: 'application/json' },
  }
  let out = await signFn(cfg)
  if (out?.then) out = await out
  cfg = out || cfg
  const res = await fetch(getUri(cfg), {
    headers: headers({
      Accept: 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      'X-Rt': chapterHits >= 3 ? '1' : '0',
    }),
    signal: AbortSignal.timeout(TIMEOUT),
  })
  const buf = await res.arrayBuffer()
  const resHeaders = Object.fromEntries(res.headers.entries())
  if (res.status === 403 || res.status === 503) throw authRequired()
  if (!res.ok) throw new Error(`Comix HTTP ${res.status}: ${getUri(cfg)}`)
  if (resHeaders['x-enc']) {
    ctx.__bytes = new Uint8Array(buf)
    ctx.__hdrs = resHeaders
    ctx.__status = res.status
    ctx.__cfg = cfg
    let dec = vm.runInContext(
      '__resFn({data:new Uint8Array(__bytes).buffer,headers:__hdrs,status:__status,config:__cfg})',
      ctx,
      { timeout: 5000 }
    )
    if (dec?.then) dec = await dec
    return dec?.data !== undefined ? dec.data : dec
  }
  const parsed = JSON.parse(Buffer.from(buf).toString('utf8'))
  if (parsed?.error === 'captcha_required' || parsed?.challenge) throw authRequired()
  return parsed?.result ?? parsed
}

function abs(path) {
  if (!path) return ''
  return path.startsWith('http') ? path : `${BASE}${path}`
}

function toCard(m) {
  return {
    id: m.hid,
    provider: PROVIDER,
    title: m.title || `Manga ${m.id}`,
    cover: abs(m.poster?.large || m.poster?.medium || ''),
    status: m.status === 'releasing' ? 'Ongoing' : m.status === 'finished' ? 'Completed' : m.status,
    type: m.type || undefined,
    year: m.year ?? null,
    latestChapter: m.latestChapter ?? null,
    contentRating: m.contentRating,
  }
}

function names(v) {
  if (!Array.isArray(v)) return undefined
  const arr = v.map((x) => (typeof x === 'string' ? x : x?.title || x?.name || '')).filter(Boolean)
  return arr.join(', ') || undefined
}

function genreNames(v) {
  if (!Array.isArray(v)) return []
  return v
    .map((x) => (typeof x === 'string' ? x : x?.title || x?.name || ''))
    .filter(Boolean)
    .slice(0, 6)
}

const RATINGS = ['safe', 'suggestive', 'erotica', 'pornographic']
const TYPES = ['manga', 'manhwa', 'manhua', 'other']
const STATUSES = {
  releasing: 'releasing',
  ongoing: 'releasing',
  finished: 'finished',
  completed: 'finished',
  on_hiatus: 'on_hiatus',
  hiatus: 'on_hiatus',
  discontinued: 'discontinued',
  cancelled: 'discontinued',
}
const SORT_FIELDS = new Set([
  'relevance',
  'chapter_updated_at',
  'created_at',
  'title',
  'year',
  'score',
  'views_7d',
  'views_30d',
  'views_90d',
  'views_total',
  'follows_total',
])
const SORT_ALIASES = {
  popular: { views_7d: 'desc' },
  latest: { chapter_updated_at: 'desc' },
  rating: { score: 'desc' },
  followed: { follows_total: 'desc' },
}

function sortOrder(sort) {
  const s = String(sort || '').trim()
  if (!s) return null
  const m = /^([\w_]+):(asc|desc)$/i.exec(s)
  if (m && SORT_FIELDS.has(m[1])) return { [m[1]]: m[2].toLowerCase() }
  return SORT_ALIASES[s.toLowerCase()] || null
}

async function searchImpl(options) {
  const {
    query = '',
    page = 1,
    limit = 24,
    sort = '',
    status = '',
    type = '',
    ratings = ['safe'],
  } = options
  const keyword = query.trim()
  const rawRatings = Array.isArray(ratings) ? ratings : [ratings]
  const requested = [
    ...new Set(
      rawRatings.map((r) => String(r || '').toLowerCase()).filter((r) => RATINGS.includes(r))
    ),
  ]
  const contentRating = requested.length ? requested : ['safe']
  const params = { page, limit, content_rating: contentRating }
  if (keyword) params.keyword = keyword
  const order =
    keyword && (!sort || sort === 'popular')
      ? { relevance: 'desc' }
      : sortOrder(sort) || (keyword ? { relevance: 'desc' } : null)
  if (order) params.order = order
  const st = STATUSES[String(status || '').toLowerCase()]
  if (st) params.statuses = [st]
  const ty = String(type || '').toLowerCase()
  if (TYPES.includes(ty)) params.types = [ty]
  const env = await api('/manga', params)
  const items = (env?.items || [])
    .filter((m) => !m.contentRating || contentRating.includes(m.contentRating))
    .map(toCard)
  return { items, hasNext: !!env?.meta?.hasNext, total: env?.meta?.total ?? null }
}

async function fetchChapters(hid) {
  const seen = new Map()
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  for (let page = 1; page <= 60; page++) {
    if (page > 1) await sleep(700)
    let env = await api(`/manga/${hid}/chapters`, { page, limit: 100, language: 'en' })
    if (env?.error) {
      await sleep(3000)
      env = await api(`/manga/${hid}/chapters`, { page, limit: 100, language: 'en' })
    }
    for (const c of env?.items || []) {
      if (c.isVolumeRelease) continue
      const key = String(c.number)
      const prev = seen.get(key)
      if (!prev || (c.isOfficial && !prev.isOfficial)) seen.set(key, c)
    }
    if (!env?.meta?.hasNext) break
  }
  return [...seen.values()]
    .map((c) => ({
      id: String(c.id),
      provider: PROVIDER,
      mangaId: hid,
      number: String(c.number),
      title: c.name || undefined,
      volume: c.volume ? String(c.volume) : undefined,
      language: c.language,
      group: c.group?.name || undefined,
    }))
    .sort((a, b) => {
      const na = parseFloat(a.number)
      const nb = parseFloat(b.number)
      if (!Number.isNaN(na) && !Number.isNaN(nb) && na !== nb) return na - nb
      return a.number.localeCompare(b.number, undefined, { numeric: true })
    })
}

async function detailImpl(id) {
  const m = await api(`/manga/${id}`)
  if (!m?.hid) return null
  const card = toCard(m)
  const chapters = await fetchChapters(id)
  return {
    ...card,
    description: (m.synopsis || '').trim().slice(0, 2000) || undefined,
    author: names(m.authors),
    artist: names(m.artists),
    genres: genreNames(m.genres),
    chapters,
  }
}

async function pagesImpl(chapterId) {
  const data = await api(`/chapters/${chapterId}`)
  const items = data?.pages?.items || []
  return items.filter((p) => p.url).map((p) => `/api/image-proxy?url=${encodeURIComponent(p.url)}`)
}

function getFilters() {
  return {
    sortOptions: [
      { value: 'popular', label: 'Popular' },
      { value: 'latest', label: 'Latest' },
      { value: 'rating', label: 'Top Rated' },
      { value: 'followed', label: 'Most Followed' },
      { value: 'created_at:desc', label: 'Recently Added' },
      { value: 'views_total:desc', label: 'Most Viewed · all time' },
      { value: 'views_30d:desc', label: 'Most Viewed · 30 days' },
      { value: 'views_90d:desc', label: 'Most Viewed · 90 days' },
      { value: 'title:asc', label: 'Title (A–Z)' },
      { value: 'title:desc', label: 'Title (Z–A)' },
      { value: 'year:desc', label: 'Year (newest)' },
      { value: 'year:asc', label: 'Year (oldest)' },
    ],
    statusOptions: [
      { value: '', label: 'Any Status' },
      { value: 'releasing', label: 'Releasing' },
      { value: 'finished', label: 'Finished' },
      { value: 'on_hiatus', label: 'On Hiatus' },
      { value: 'discontinued', label: 'Discontinued' },
    ],
    typeOptions: [
      { value: '', label: 'All Types' },
      { value: 'manga', label: 'Manga' },
      { value: 'manhwa', label: 'Manhwa' },
      { value: 'manhua', label: 'Manhua' },
      { value: 'other', label: 'Other' },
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

const impl = { search: searchImpl, detail: detailImpl, pages: pagesImpl }
const inWorker = workerData?.mnProvider === PROVIDER

let worker = null
let workerSeq = 0
const pending = new Map()

function spawnWorker() {
  const w = new Worker(new URL(import.meta.url), {
    workerData: { mnProvider: PROVIDER },
  })
  w.on('message', (msg) => {
    const p = pending.get(msg?.id)
    if (!p) return
    pending.delete(msg.id)
    if (msg.__error) p.reject(new Error(msg.__error))
    else p.resolve(msg.result ?? null)
  })
  const die = (err) => {
    if (worker === w) worker = null
    for (const [id, p] of pending) {
      pending.delete(id)
      p.reject(err instanceof Error ? err : new Error('worker exited'))
    }
  }
  w.on('error', die)
  w.on('exit', (code) => die(new Error(`worker exited (${code})`)))
  return w
}

function callInWorker(op, args, auth) {
  return new Promise((resolve, reject) => {
    const id = ++workerSeq
    if (!worker) worker = spawnWorker()
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error('worker timeout'))
      const w = worker
      worker = null
      void w?.terminate()
    }, WORKER_TIMEOUT)
    pending.set(id, {
      resolve: (v) => {
        clearTimeout(timer)
        resolve(v)
      },
      reject: (e) => {
        clearTimeout(timer)
        reject(e)
      },
    })
    worker.postMessage({ id, op, args, auth })
  })
}

export default function createProvider(ctx) {
  const cache = ctx.cache
  const log = ctx.logger
  const readAuth = () => ({
    ua: ctx.request?.get?.('ua') || ctx.request?.get?.('comix_ua') || '',
    cookie: ctx.request?.get?.('cookie') || ctx.request?.get?.('comix_cookie') || '',
  })
  const run = (op) =>
    inWorker ? (args) => impl[op](args) : (args) => callInWorker(op, args, readAuth())

  async function search(options) {
    const {
      query = '',
      page = 1,
      limit = 24,
      sort = '',
      status = '',
      type = '',
      ratings = ['safe'],
    } = options
    const ratingKey =
      (Array.isArray(ratings) ? ratings : [ratings])
        .map((r) => String(r || '').toLowerCase())
        .sort()
        .join(',') || 'safe'
    const cacheKey = `comix-search-${query.trim().toLowerCase()}-${page}-${limit}-${sort}-${status}-${type}-${ratingKey}`
    const hit = cache.get(cacheKey)
    if (hit) return hit
    try {
      const result = await run('search')(options)
      if (!result) throw new Error('worker failed')
      cache.set(cacheKey, result, 300)
      return result
    } catch (err) {
      if (err?.message === 'AUTH_REQUIRED') throw err
      log.error({ err }, '[Comix] search failed')
      return { items: [], hasNext: false }
    }
  }

  async function getDetail(id) {
    const cacheKey = `comix-detail-${id}`
    const hit = cache.get(cacheKey)
    if (hit) return hit
    try {
      const detail = await run('detail')(id)
      if (!detail) throw new Error('worker failed')
      cache.set(cacheKey, detail, 600)
      return detail
    } catch (err) {
      if (err?.message === 'AUTH_REQUIRED') throw err
      log.error({ err, id }, '[Comix] detail failed')
      return null
    }
  }

  async function getChapters(id) {
    const detail = await getDetail(id)
    return detail?.chapters || []
  }

  async function getPages(chapterId) {
    const cacheKey = `comix-pages-${chapterId}`
    const hit = cache.get(cacheKey)
    if (hit) return hit
    try {
      const pages = await run('pages')(chapterId)
      if (!pages) throw new Error('worker failed')
      cache.set(cacheKey, pages, 1800)
      return pages
    } catch (err) {
      if (err?.message === 'AUTH_REQUIRED') throw err
      log.error({ err, chapterId }, '[Comix] pages failed')
      return []
    }
  }

  return {
    name: PROVIDER,
    search,
    getDetail,
    getChapters,
    getPages,
    getFilters,
  }
}

if (inWorker) {
  let queue = Promise.resolve()
  parentPort.on('message', (msg) => {
    queue = queue.then(async () => {
      setAuth(msg.auth)
      try {
        const result = await impl[msg.op](msg.args)
        parentPort.postMessage({ id: msg.id, result: result ?? null })
      } catch (err) {
        parentPort.postMessage({
          id: msg.id,
          __error: err?.message === 'AUTH_REQUIRED' ? 'AUTH_REQUIRED' : String(err?.stack || err),
        })
      }
    })
  })
}
