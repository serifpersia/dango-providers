import vm from 'node:vm'
import { Worker, workerData, parentPort } from 'node:worker_threads'

const BASE = 'https://mangafire.to'
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
const TIMEOUT = 20000
const WORKER_TIMEOUT = 120000
const PROVIDER = 'mangafire'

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

function browserSandbox(extra) {
  const el = () => ({
    style: { setProperty() {} },
    setAttribute() {},
    appendChild() {},
    removeChild() {},
    cloneNode: () => el(),
    classList: { add() {}, remove() {} },
    getContext: () => null,
    parentNode: { appendChild() {} },
  })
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
  const timers = safeTimers()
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
    ...timers,
    localStorage: store(),
    sessionStorage: store(),
    navigator: {
      userAgent: UA,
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
      getElementsByTagName: () => [el()],
      querySelector: () => null,
      querySelectorAll: () => [],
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
    ...extra,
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
    headers: { 'User-Agent': UA },
    signal: AbortSignal.timeout(TIMEOUT),
  })
  if (!res.ok) throw new Error(`MangaFire HTTP ${res.status}: ${url}`)
  return res.text()
}

let signer = null
async function initSigner() {
  if (signer) return signer
  const home = await fetchText(BASE + '/')
  const cfg = home.match(/window\.__config\s*=\s*"([^"]+)"/)?.[1]
  const build = home.match(/window\.__build\s*=\s*"([^"]+)"/)?.[1]
  const urls = [...home.matchAll(/https:\/\/s\.mfcdn\.nl\/build\/[^"]+\.js/g)].map((m) => m[0])
  const runtimeUrl = urls.find((u) => u.includes('rolldown-runtime'))
  const polyfillUrl = urls.find((u) => u.includes('polyfill'))
  if (!cfg || !runtimeUrl || !polyfillUrl) throw new Error('MangaFire boot assets not found')
  const [runtimeSrc, polySrc] = await Promise.all([fetchText(runtimeUrl), fetchText(polyfillUrl)])
  const ctx = browserSandbox({ __config: cfg, __build: build })
  const runtime = `(function(){"use strict";${toExportsAssignment(runtimeSrc, '__rt')}})()`
  vm.runInContext(runtime, ctx, { filename: 'mf-runtime.js', timeout: 5000 })
  const poly = toExportsAssignment(
    polySrc.replace(/import\{n as e\}from"[^"]+";?/, 'const e=globalThis.__rt.n;'),
    '__mf'
  )
  vm.runInContext(`(function(){"use strict";${poly}})()`, ctx, {
    filename: 'mf-polyfill.js',
    timeout: 15000,
  })
  const exp = ctx.__mf
  if (typeof exp?.a !== 'function' || typeof exp?.r !== 'function') {
    throw new Error('MangaFire signer exports not found')
  }
  ctx.__sign = exp.a
  ctx.__decrypt = exp.r
  signer = { ctx }
  return signer
}

function getUri(c) {
  const u = c.url.startsWith('http') ? new URL(c.url) : new URL(BASE + '/api/v2' + c.url)
  for (const [k, v] of Object.entries(c.params || {})) {
    if (v === undefined) continue
    if (Array.isArray(v)) for (const x of v) u.searchParams.append(k, String(x))
    else u.searchParams.set(k, String(v))
  }
  return u.toString()
}

async function api(path, params = {}) {
  const { ctx } = await initSigner()
  ctx.__cfg = {
    url: path,
    method: 'get',
    params: { ...params },
    headers: { Accept: 'application/json' },
  }
  ctx.__getUri = getUri
  let out = vm.runInContext('__sign(__cfg, __getUri)', ctx, { timeout: 5000 })
  if (out?.then) out = await out
  const res = await fetch(out.url, {
    headers: { 'User-Agent': UA, ...(out.headers || {}) },
    signal: AbortSignal.timeout(TIMEOUT),
  })
  const buf = await res.arrayBuffer()
  const headers = Object.fromEntries(res.headers.entries())
  ctx.__bytes = new Uint8Array(buf)
  ctx.__hdrs = headers
  ctx.__status = res.status
  let dec = vm.runInContext(
    '__decrypt({data:new Uint8Array(__bytes).buffer,headers:__hdrs,status:__status})',
    ctx,
    { timeout: 5000 }
  )
  if (dec?.then) dec = await dec
  return dec?.data !== undefined ? dec.data : dec
}

function toCard(m) {
  return {
    id: String(m.id),
    provider: PROVIDER,
    title: m.title || `Manga ${m.id}`,
    cover: m.poster?.large || m.poster?.medium || '',
    status: m.status || undefined,
    type: m.type || undefined,
    year: m.year ?? null,
    latestChapter: m.latest_chapter ?? null,
    contentRating: m.content_rating,
  }
}

function names(v) {
  if (!v) return undefined
  if (typeof v === 'string') return v || undefined
  const arr = (Array.isArray(v) ? v : [])
    .map((x) => (typeof x === 'string' ? x : x?.name || x?.title || ''))
    .filter(Boolean)
  return arr.join(', ') || undefined
}

function genreNames(v) {
  if (!Array.isArray(v)) return []
  return v
    .map((x) => (typeof x === 'string' ? x : x?.name || x?.title || ''))
    .filter(Boolean)
    .slice(0, 6)
}

function htmlText(html) {
  return (html || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const SORT_ORDER = {
  latest: ['order[chapter_updated_at]', 'desc'],
  popular: ['order[rank]', 'asc'],
  followed: ['order[follows_total]', 'desc'],
  rating: ['order[score]', 'desc'],
  trending: ['order[trending]', 'desc'],
}
const STATUS_MAP = {
  ongoing: 'releasing',
  completed: 'finished',
  hiatus: 'on_hiatus',
  cancelled: 'discontinued',
}
const TYPE_MAP = { manga: 'manga', manhwa: 'manhwa', manhua: 'manhua', other: 'other' }

const FIRE_FILTERS = {
  sortOptions: [
    { value: 'popular', label: 'Popular' },
    { value: 'latest', label: 'Latest' },
    { value: 'rating', label: 'Top Rated' },
    { value: 'followed', label: 'Most Followed' },
  ],
  statusOptions: [
    { value: '', label: 'Any Status' },
    { value: 'ongoing', label: 'Ongoing' },
    { value: 'completed', label: 'Completed' },
    { value: 'hiatus', label: 'Hiatus' },
    { value: 'cancelled', label: 'Cancelled' },
  ],
  ratingOptions: [
    { value: 'safe', label: 'Safe' },
    { value: 'suggestive', label: 'Suggestive' },
    { value: 'erotica', label: 'Erotica' },
    { value: 'pornographic', label: 'Pornographic' },
  ],
  safeRatingOptions: [{ value: 'safe', label: 'Safe' }],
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
  const params = { page, limit: Math.min(Math.max(limit, 1), 50), with_total: 1 }
  if (query.trim()) params.keyword = query.trim()
  const order = SORT_ORDER[sort]
  if (order) params[order[0]] = order[1]
  else if (query.trim()) params['order[relevance]'] = 'desc'
  const st = STATUS_MAP[String(status).toLowerCase()]
  if (st) params['statuses[]'] = [st]
  const ty = TYPE_MAP[String(type).toLowerCase()]
  if (ty) params['types[]'] = [ty]
  if (ratings?.length) params['content_ratings[]'] = ratings
  const env = await api('/titles', params)
  const items = (env?.data || []).map(toCard)
  const meta = env?.meta || {}
  return {
    items,
    hasNext: meta.has_more ?? (meta.page ?? page) < (meta.last_page ?? page),
    total: meta.total ?? null,
  }
}

async function fetchChapters(hid) {
  const seen = new Map()
  for (let page = 1; page <= 50; page++) {
    const env = await api(`/titles/${encodeURIComponent(hid)}/chapters`, {
      language: 'en',
      page,
      limit: 100,
      with_total: 1,
    })
    const rows = env?.data || []
    for (const c of rows) {
      const key = String(c.number)
      const prev = seen.get(key)
      if (!prev || (c.type === 'official' && prev.type !== 'official')) seen.set(key, c)
    }
    if (!env?.meta?.has_more) break
  }
  return [...seen.values()]
    .map((c) => ({
      id: String(c.id),
      provider: PROVIDER,
      mangaId: hid,
      number: String(c.number),
      title: c.name || undefined,
      volume: c.volume != null ? String(c.volume) : undefined,
      language: c.language,
    }))
    .sort((a, b) => {
      const na = parseFloat(a.number)
      const nb = parseFloat(b.number)
      if (!Number.isNaN(na) && !Number.isNaN(nb) && na !== nb) return na - nb
      return a.number.localeCompare(b.number, undefined, { numeric: true })
    })
}

async function detailImpl(id) {
  const env = await api(`/titles/${encodeURIComponent(id)}`)
  const m = env?.data
  if (!m) return null
  const card = toCard(m)
  const chapters = await fetchChapters(id)
  return {
    ...card,
    description: htmlText(m.synopsis_html).slice(0, 2000) || undefined,
    author: names(m.authors),
    artist: names(m.artists),
    genres: genreNames(m.genres),
    chapters,
  }
}

async function pagesImpl(chapterId) {
  const env = await api(`/chapters/${encodeURIComponent(chapterId)}`)
  const items = env?.data?.pages?.items || []
  return items.map((p) => p.url).filter(Boolean)
}

const impl = { search: searchImpl, detail: detailImpl, pages: pagesImpl }
const inWorker = workerData?.mnProvider === PROVIDER

function callInWorker(op, args) {
  return new Promise((done) => {
    const worker = new Worker(new URL(import.meta.url), {
      workerData: { mnProvider: PROVIDER, op, args },
    })
    const timer = setTimeout(() => finish(null), WORKER_TIMEOUT)
    let finished = false
    function finish(value) {
      if (finished) return
      finished = true
      clearTimeout(timer)
      void worker.terminate()
      done(value)
    }
    worker.once('message', finish)
    worker.once('error', () => finish(null))
    worker.once('exit', () => finish(null))
  })
}

export default function createProvider(ctx) {
  const cache = ctx.cache
  const log = ctx.logger
  const run = (op) => (inWorker ? (args) => impl[op](args) : (args) => callInWorker(op, args))

  async function search(options) {
    const { query = '', page = 1, sort = '', status = '', type = '', ratings = ['safe'] } = options
    const cacheKey = `mangafire-search-${query.trim().toLowerCase()}-${page}-${sort}-${status}-${type}-${ratings.join(',')}`
    const hit = cache.get(cacheKey)
    if (hit) return hit
    try {
      const result = await run('search')(options)
      if (!result) throw new Error('worker failed')
      cache.set(cacheKey, result, 300)
      return result
    } catch (err) {
      log.error({ err }, '[MangaFire] search failed')
      return { items: [], hasNext: false }
    }
  }

  async function getDetail(id) {
    const cacheKey = `mangafire-detail-${id}`
    const hit = cache.get(cacheKey)
    if (hit) return hit
    try {
      const detail = await run('detail')(id)
      if (!detail) throw new Error('worker failed')
      cache.set(cacheKey, detail, 600)
      return detail
    } catch (err) {
      log.error({ err, id }, '[MangaFire] detail failed')
      return null
    }
  }

  async function getChapters(id) {
    const detail = await getDetail(id)
    return detail?.chapters || []
  }

  async function getPages(chapterId) {
    const cacheKey = `mangafire-pages-${chapterId}`
    const hit = cache.get(cacheKey)
    if (hit) return hit
    try {
      const pages = await run('pages')(chapterId)
      if (!pages) throw new Error('worker failed')
      cache.set(cacheKey, pages, 1800)
      return pages
    } catch (err) {
      log.error({ err, chapterId }, '[MangaFire] pages failed')
      return []
    }
  }

  return {
    name: PROVIDER,
    search,
    getDetail,
    getChapters,
    getPages,
    getFilters: () => FIRE_FILTERS,
  }
}

if (inWorker) {
  const { op, args } = workerData
  impl[op](args).then(
    (result) => parentPort.postMessage(result ?? null),
    () => parentPort.postMessage(null)
  )
}
