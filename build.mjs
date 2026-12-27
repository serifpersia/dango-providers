import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const KIND_ORDER = ['anime', 'asmr', 'music', 'manga', 'tv', 'hentai', 'adult']
const KIND_SET = new Set(KIND_ORDER)
const FIELD_ORDER = [
  'id',
  'label',
  'version',
  'entry',
  'sha256',
  'embedBase',
  'minDango',
  'mature',
  'kind',
  'sub',
  'tier',
  'modes',
  'browse',
  'proxy',
  'image',
  'auth',
  'enabledByDefault',
]
const DERIVED = new Set(['id', 'kind', 'entry', 'sha256'])
const META_FIELDS = new Set(FIELD_ORDER.filter((key) => !DERIVED.has(key)).concat('draft'))
const VERSION_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.[0-9]$/
const LOOSE_VERSION_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const ID_RE = /^[a-z0-9][a-z0-9-]*$/
const PROXY_KEYS = new Set([
  'hosts',
  'suffixes',
  'mirrors',
  'referer',
  'origin',
  'originFromReferer',
  'scrape',
  'cfCookie',
  'embedPatch',
])

export function nextVersion(version) {
  if (!VERSION_RE.test(version)) {
    throw new Error(
      `Invalid provider version ${version}: use major.minor.patch with patch 0-9; 1.0.9 is followed by 1.1.0`
    )
  }
  const [major, minor, patch] = version.split('.').map(Number)
  return patch < 9 ? `${major}.${minor}.${patch + 1}` : `${major}.${minor + 1}.0`
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function rel(root, file) {
  return path.relative(root, file).split(path.sep).join('/')
}

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function validateProxy(proxy, label) {
  if (proxy === undefined) return
  if (!isPlainObject(proxy)) throw new Error(`${label}: proxy must be an object`)
  for (const key of Object.keys(proxy)) {
    if (!PROXY_KEYS.has(key)) throw new Error(`${label}: unknown proxy field "${key}"`)
  }
  for (const key of ['hosts', 'suffixes', 'mirrors']) {
    if (proxy[key] === undefined) continue
    if (
      !Array.isArray(proxy[key]) ||
      proxy[key].length === 0 ||
      !proxy[key].every((v) => typeof v === 'string' && v)
    ) {
      throw new Error(`${label}: proxy.${key} must be a non-empty string array`)
    }
    for (const value of proxy[key]) {
      if (value !== value.trim().toLowerCase()) {
        throw new Error(`${label}: proxy.${key} values must be lowercase without whitespace`)
      }
    }
  }
  for (const suffix of proxy.suffixes ?? []) {
    if (!suffix.startsWith('.') || suffix.length < 2) {
      throw new Error(`${label}: proxy.suffixes values must start with ".".`)
    }
  }
  for (const key of ['referer', 'origin']) {
    if (proxy[key] !== undefined && !/^https:\/\/[^/\s]+/i.test(String(proxy[key]))) {
      throw new Error(`${label}: proxy.${key} must be an https URL`)
    }
  }
  for (const key of ['originFromReferer', 'scrape', 'cfCookie', 'embedPatch']) {
    if (proxy[key] !== undefined && typeof proxy[key] !== 'boolean') {
      throw new Error(`${label}: proxy.${key} must be boolean`)
    }
  }
}

function validateProxyOverlaps(providers) {
  const claims = []
  for (const provider of providers) {
    const proxy = provider.proxy
    if (!proxy) continue
    for (const value of proxy.hosts ?? []) claims.push({ id: provider.id, type: 'host', value })
    for (const value of proxy.suffixes ?? [])
      claims.push({ id: provider.id, type: 'suffix', value })
  }
  const overlaps = (a, b) => {
    if (a.type === 'host' && b.type === 'host') return a.value === b.value
    if (a.type === 'suffix' && b.type === 'suffix') {
      return a.value.endsWith(b.value) || b.value.endsWith(a.value)
    }
    const host = a.type === 'host' ? a : b
    const suffix = a.type === 'suffix' ? a : b
    return host.value.endsWith(suffix.value)
  }
  for (let i = 0; i < claims.length; i++) {
    for (let j = i + 1; j < claims.length; j++) {
      if (claims[i].id === claims[j].id || !overlaps(claims[i], claims[j])) continue
      throw new Error(
        `Proxy rules overlap between ${claims[i].id} (${claims[i].value}) and ${claims[j].id} (${claims[j].value})`
      )
    }
  }
}

function validateMeta(kind, id, meta, sourcePath, metaPath, root) {
  const label = rel(root, metaPath)
  if (!isPlainObject(meta)) throw new Error(`${label}: metadata must be an object`)
  for (const key of Object.keys(meta)) {
    if (!META_FIELDS.has(key)) throw new Error(`${label}: unknown field "${key}"`)
  }
  if (typeof meta.label !== 'string' || !meta.label.trim()) {
    throw new Error(`${label}: label must be a non-empty string`)
  }
  if (typeof meta.version !== 'string' || !VERSION_RE.test(meta.version)) {
    throw new Error(
      `${label}: version must be major.minor.patch with patch 0-9; 1.0.9 is followed by 1.1.0`
    )
  }
  if (meta.draft !== undefined && typeof meta.draft !== 'boolean') {
    throw new Error(`${label}: draft must be boolean`)
  }
  if (meta.mature !== undefined && typeof meta.mature !== 'boolean') {
    throw new Error(`${label}: mature must be boolean`)
  }
  if (meta.enabledByDefault !== undefined && typeof meta.enabledByDefault !== 'boolean') {
    throw new Error(`${label}: enabledByDefault must be boolean`)
  }
  if (meta.minDango !== undefined) {
    if (typeof meta.minDango !== 'string' || !LOOSE_VERSION_RE.test(meta.minDango)) {
      throw new Error(`${label}: minDango must be major.minor.patch`)
    }
  }
  if (meta.sub !== undefined && !['soft', 'hard', 'mixed'].includes(meta.sub)) {
    throw new Error(`${label}: sub must be soft|hard|mixed`)
  }
  if (meta.tier !== undefined && !['direct', 'embed', 'cookie'].includes(meta.tier)) {
    throw new Error(`${label}: tier must be direct|embed|cookie`)
  }
  if (meta.modes !== undefined) {
    if (
      !Array.isArray(meta.modes) ||
      !meta.modes.every((mode) => mode === 'sub' || mode === 'dub') ||
      new Set(meta.modes).size !== meta.modes.length
    ) {
      throw new Error(`${label}: modes must be a duplicate-free array of sub|dub`)
    }
  }
  if (meta.embedBase !== undefined) {
    if (typeof meta.embedBase !== 'string' || !/^https:\/\/[^/]+/i.test(meta.embedBase.trim())) {
      throw new Error(`${label}: embedBase must be an https URL`)
    }
    if (fs.existsSync(sourcePath)) {
      throw new Error(`${label}: embedBase providers must not have a module file`)
    }
  } else if (!fs.existsSync(sourcePath)) {
    throw new Error(`${label}: missing module ${rel(root, sourcePath)}`)
  }
  validateProxy(meta.proxy, label)
  if (!meta.draft && !KIND_SET.has(kind)) {
    throw new Error(`${label}: kind must be ${KIND_ORDER.join('|')}`)
  }
}

function readOrder(root) {
  const orderPath = path.join(root, 'src', 'providers', 'order.json')
  if (!fs.existsSync(orderPath)) return []
  let order
  try {
    order = JSON.parse(fs.readFileSync(orderPath, 'utf8'))
  } catch (e) {
    throw new Error(`src/providers/order.json: invalid JSON (${e.message})`)
  }
  if (!Array.isArray(order) || !order.every((id) => typeof id === 'string' && ID_RE.test(id))) {
    throw new Error('src/providers/order.json: must be an array of provider ids')
  }
  if (new Set(order).size !== order.length) {
    throw new Error('src/providers/order.json: duplicate provider id')
  }
  return order
}

function readProviders(root) {
  const sourceRoot = path.join(root, 'src', 'providers')
  if (!fs.existsSync(sourceRoot)) return { active: [], drafts: [] }
  const active = []
  const drafts = []
  const seen = new Set()
  for (const kindEntry of fs
    .readdirSync(sourceRoot, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))) {
    if (kindEntry.isFile() && kindEntry.name === 'order.json') continue
    if (!kindEntry.isDirectory())
      throw new Error(`Unexpected entry in src/providers: ${kindEntry.name}`)
    const kind = kindEntry.name
    const dir = path.join(sourceRoot, kind)
    const providerDirs = fs
      .readdirSync(dir, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name))
    for (const providerDir of providerDirs) {
      if (!providerDir.isDirectory()) {
        throw new Error(`Unexpected entry in src/providers/${kind}: ${providerDir.name}`)
      }
      const id = providerDir.name
      if (!ID_RE.test(id)) throw new Error(`Invalid provider id from directory: ${id}`)
      if (seen.has(id)) throw new Error(`Duplicate provider id: ${id}`)
      seen.add(id)
      const providerPath = path.join(dir, id)
      const metaPath = path.join(providerPath, `${id}.json`)
      if (!fs.existsSync(metaPath)) {
        throw new Error(`${rel(root, providerPath)}: missing metadata ${id}.json`)
      }
      const sourcePath = path.join(providerPath, `${id}.mjs`)
      let meta
      try {
        meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'))
      } catch (e) {
        throw new Error(`${rel(root, metaPath)}: invalid JSON (${e.message})`)
      }
      validateMeta(kind, id, meta, sourcePath, metaPath, root)
      if (meta.draft) {
        drafts.push({ kind, id, meta })
        continue
      }
      active.push({ kind, id, meta, metaPath, sourcePath })
    }
  }
  return { active, drafts }
}

async function buildArtifact(root, provider, outName) {
  const bytes = fs.readFileSync(provider.sourcePath)
  const esbuild = await import('esbuild')
  const result = await esbuild.build({
    absWorkingDir: root,
    entryPoints: [provider.sourcePath],
    outfile: outName,
    bundle: true,
    write: false,
    metafile: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    logLevel: 'silent',
  })
  if (result.outputFiles?.length !== 1) {
    throw new Error(
      `${provider.id}: expected one bundled output, got ${result.outputFiles?.length ?? 0}`
    )
  }
  const entryKey = Object.keys(result.metafile.inputs).find(
    (key) => path.resolve(root, key) === path.resolve(provider.sourcePath)
  )
  const imports = entryKey ? (result.metafile.inputs[entryKey].imports ?? []) : []
  if (imports.every((item) => item.external && item.path.startsWith('node:'))) return bytes
  return Buffer.from(result.outputFiles[0].contents)
}

function registryEntry(provider, artifact) {
  const raw = {
    ...provider.meta,
    id: provider.id,
    kind: provider.kind,
    entry: artifact.entry,
    sha256: artifact.sha256,
  }
  delete raw.draft
  if (raw.embedBase !== undefined) raw.embedBase = raw.embedBase.trim().replace(/\/+$/, '')
  const entry = {}
  for (const key of FIELD_ORDER) {
    if (raw[key] !== undefined) entry[key] = raw[key]
  }
  return entry
}

function listArtifacts(root) {
  const providersRoot = path.join(root, 'providers')
  if (!fs.existsSync(providersRoot)) return []
  const files = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.isFile() && entry.name.endsWith('.mjs')) files.push(rel(root, full))
    }
  }
  walk(providersRoot)
  return files.sort()
}

export async function buildProviders(root, { check = false } = {}) {
  const { active, drafts } = readProviders(root)
  const errors = []
  const artifacts = []
  const providerEntries = []

  for (const provider of active) {
    let bytes
    let entry
    let sha
    if (provider.meta.embedBase !== undefined) {
      entry = undefined
      sha = undefined
    } else {
      entry = `providers/${provider.kind}/${provider.id}-${provider.meta.version}.mjs`
      try {
        bytes = await buildArtifact(root, provider, `${provider.id}-${provider.meta.version}.mjs`)
      } catch (e) {
        throw new Error(`${provider.id}: build failed: ${e.message}`)
      }
      sha = sha256(bytes)
      artifacts.push({ ...provider, entry, bytes, sha256: sha })
    }
    providerEntries.push({ provider, entry, sha256: sha })
  }

  const order = readOrder(root)
  const orderRank = new Map(order.map((id, index) => [id, index]))
  const ordered = providerEntries
    .map((item) => ({
      ...item,
      registry: registryEntry(item.provider, { entry: item.entry, sha256: item.sha256 }),
    }))
    .sort((a, b) => {
      const aRank = orderRank.get(a.provider.id)
      const bRank = orderRank.get(b.provider.id)
      if (aRank !== undefined || bRank !== undefined) {
        if (aRank === undefined) return 1
        if (bRank === undefined) return -1
        return aRank - bRank
      }
      const kindDiff = KIND_ORDER.indexOf(a.provider.kind) - KIND_ORDER.indexOf(b.provider.kind)
      if (kindDiff !== 0) return kindDiff
      return a.provider.id.localeCompare(b.provider.id)
    })

  const providers = ordered.map((item) => item.registry)
  validateProxyOverlaps(providers)

  const expected = new Map(artifacts.map((artifact) => [artifact.entry, artifact]))
  const existingFiles = listArtifacts(root)
  const extra = existingFiles.filter((file) => !expected.has(file))

  const registryPath = path.join(root, 'registry.json')
  let existingRegistry = null
  if (fs.existsSync(registryPath)) {
    try {
      existingRegistry = JSON.parse(fs.readFileSync(registryPath, 'utf8'))
    } catch (e) {
      throw new Error(`registry.json: invalid JSON (${e.message})`)
    }
  }

  if (check) {
    for (const artifact of artifacts) {
      const target = path.join(root, artifact.entry)
      if (!fs.existsSync(target)) {
        errors.push(`missing generated module: ${artifact.entry}`)
      } else if (!fs.readFileSync(target).equals(artifact.bytes)) {
        errors.push(
          `${artifact.id}: ${artifact.entry} differs from source; bump the provider version`
        )
      }
    }
    for (const file of extra) errors.push(`unreferenced generated module: ${file}`)
    if (!existingRegistry) {
      errors.push('missing registry.json; run npm run build')
    } else if (JSON.stringify(existingRegistry.providers) !== JSON.stringify(providers)) {
      errors.push('registry.json providers are out of date; run npm run build')
    }
    if (errors.length) throw new Error(`Check failed:\n${errors.map((e) => `  - ${e}`).join('\n')}`)
    return {
      registry: existingRegistry,
      providers,
      changed: false,
      written: [],
      removed: [],
      drafts,
    }
  }

  for (const artifact of artifacts) {
    const target = path.join(root, artifact.entry)
    if (fs.existsSync(target) && !fs.readFileSync(target).equals(artifact.bytes)) {
      throw new Error(
        `${artifact.id}: ${artifact.entry} already exists with different bytes; bump the provider version with npm run release -- ${artifact.id}`
      )
    }
  }

  const written = []
  for (const artifact of artifacts) {
    const target = path.join(root, artifact.entry)
    if (!fs.existsSync(target)) {
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.writeFileSync(target, artifact.bytes)
      written.push(artifact.entry)
    }
  }
  const removed = []
  for (const file of extra) {
    fs.rmSync(path.join(root, file))
    removed.push(file)
  }

  const previousProviders = Array.isArray(existingRegistry?.providers)
    ? existingRegistry.providers
    : []
  const changed = JSON.stringify(previousProviders) !== JSON.stringify(providers)
  const version = changed
    ? (Number.isSafeInteger(existingRegistry?.version) ? existingRegistry.version : 0) + 1
    : Number.isSafeInteger(existingRegistry?.version)
      ? existingRegistry.version
      : 1
  const updatedAt =
    changed || !existingRegistry?.updatedAt
      ? new Date().toISOString().replace(/\.\d+Z$/, 'Z')
      : existingRegistry.updatedAt
  const registry = { version, updatedAt, providers }
  const raw = JSON.stringify(registry, null, 2) + '\n'
  const currentRaw = fs.existsSync(registryPath) ? fs.readFileSync(registryPath, 'utf8') : null
  let registryWritten = false
  if (currentRaw !== raw) {
    fs.writeFileSync(registryPath, raw)
    registryWritten = true
  }
  return { registry, providers, changed, written, removed, registryWritten, drafts }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2)
  const unknown = args.filter((arg) => arg !== '--check')
  if (unknown.length) {
    console.error('Usage: node build.mjs [--check]')
    process.exit(2)
  }
  const root = fileURLToPath(new URL('.', import.meta.url))
  try {
    const result = await buildProviders(root, { check: args.includes('--check') })
    if (args.includes('--check')) {
      console.log(`Verified ${result.providers.length} providers`)
    } else {
      console.log(
        `Built ${result.providers.length} providers (registry v${result.registry.version}, ${result.written.length} written, ${result.removed.length} removed)`
      )
    }
  } catch (e) {
    console.error(e?.message ?? e)
    process.exit(1)
  }
}
