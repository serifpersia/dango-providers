import assert from 'node:assert/strict'
import { test } from 'node:test'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { buildProviders, nextVersion } from './build.mjs'
import { validateRelease } from './check-release.mjs'
import { prepareRelease } from './release.mjs'
import { buildQueryVariants, pickBestMatch, rankByTitleMatch } from './src/lib/title-matching.mjs'
import {
  validateMangaDetail,
  validateMangaPages,
  validateMangaSearchResult,
  validateTvSources,
  validateVideoStreams,
} from './validate.mjs'

const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex')

function makeRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-build-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  return root
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n')
}

function addProvider(root, kind, id, source, meta = {}) {
  const dir = path.join(root, 'src', 'providers', kind, id)
  fs.mkdirSync(dir, { recursive: true })
  const sourcePath = path.join(dir, `${id}.mjs`)
  if (source !== undefined) fs.writeFileSync(sourcePath, source)
  const metaPath = path.join(dir, `${id}.json`)
  writeJson(metaPath, {
    label: id,
    version: '1.0.0',
    mature: false,
    enabledByDefault: true,
    ...meta,
  })
  return { sourcePath, metaPath }
}

test('release checks allow deleting superseded modules but reject referenced deletions, edits, reused versions, and skipped versions', () => {
  const previous = {
    version: 1,
    providers: [{ id: 'test', version: '1.0.0', sha256: 'old', entry: 'providers/test-1.0.0.mjs' }],
  }
  const next = {
    version: 2,
    providers: [{ id: 'test', version: '1.0.1', sha256: 'new', entry: 'providers/test-1.0.1.mjs' }],
  }
  validateRelease(previous, next, [])
  validateRelease(previous, next, [], ['providers/test-1.0.0.mjs'])
  assert.throws(
    () => validateRelease(previous, previous, [], ['providers/test-1.0.0.mjs']),
    /cannot delete/
  )
  validateRelease(previous, previous, [])
  assert.throws(() => validateRelease(previous, next, ['providers/test-1.0.0.mjs']), /immutable/)
  assert.throws(() => validateRelease(previous, { ...next, version: 1 }, []), /Bump/)
  assert.throws(
    () =>
      validateRelease(
        previous,
        { ...next, providers: [{ ...next.providers[0], version: '1.0.10' }] },
        []
      ),
    /patch must be 0-9/
  )
  assert.throws(
    () =>
      validateRelease(
        previous,
        { ...next, providers: [{ ...next.providers[0], version: '1.0.2' }] },
        []
      ),
    /next version must be 1\.0\.1/
  )
  assert.throws(
    () =>
      validateRelease(
        previous,
        { ...next, providers: [{ ...next.providers[0], version: '1.0.0' }] },
        []
      ),
    /new bytes require a new provider version/
  )
  validateRelease(previous, { ...next, providers: [{ ...next.providers[0], sha256: 'old' }] }, [])
  const renamed = {
    version: 2,
    providers: [{ ...previous.providers[0], entry: 'providers/anime/test-1.0.0.mjs' }],
  }
  validateRelease(previous, renamed, [], ['providers/test-1.0.0.mjs'])
  const prev9 = {
    version: 1,
    providers: [{ id: 'test', version: '1.0.9', sha256: 'old', entry: 'providers/test-1.0.9.mjs' }],
  }
  validateRelease(prev9, {
    version: 2,
    providers: [{ id: 'test', version: '1.1.0', sha256: 'new', entry: 'providers/test-1.1.0.mjs' }],
  })
  const embed = {
    version: 1,
    providers: [{ id: 'embed', version: '1.0.0', embedBase: 'https://a.test' }],
  }
  assert.throws(
    () =>
      validateRelease(embed, {
        version: 2,
        providers: [{ id: 'embed', version: '1.0.0', embedBase: 'https://b.test' }],
      }),
    /new embedBase/
  )
})

test('release check skips when the base commit has no registry.json', () => {
  const script = fileURLToPath(new URL('check-release.mjs', import.meta.url))
  const output = execFileSync(process.execPath, [script, '0'.repeat(40)], {
    encoding: 'utf8',
    cwd: fileURLToPath(new URL('.', import.meta.url)),
  })
  assert.match(output, /skipping release comparison/)
})

test('nextVersion only advances to the next patch and rolls 1.0.9 to 1.1.0', () => {
  assert.equal(nextVersion('1.0.0'), '1.0.1')
  assert.equal(nextVersion('1.0.8'), '1.0.9')
  assert.equal(nextVersion('1.0.9'), '1.1.0')
  assert.equal(nextVersion('1.1.9'), '1.2.0')
  assert.throws(() => nextVersion('1.0.10'), /patch 0-9/)
})

test('build generates canonical artifacts, prunes stale modules, and guards published bytes', async (t) => {
  const root = makeRoot(t)
  const source = "export default () => ({ name: 'demo' })\n"
  const demo = addProvider(root, 'anime', 'demo', source)
  addProvider(root, 'tv', 'embed', undefined, {
    embedBase: 'https://embed.test/',
    tier: 'embed',
  })
  addProvider(root, 'manga', 'draft', 'export default () => ({})\n', { draft: true })

  const first = await buildProviders(root)
  assert.equal(first.drafts.length, 1)
  assert.equal(first.registry.version, 1)
  assert.deepEqual(
    first.providers.map((provider) => provider.id),
    ['demo', 'embed']
  )
  const demoEntry = first.providers.find((provider) => provider.id === 'demo')
  assert.equal(demoEntry.entry, 'providers/anime/demo-1.0.0.mjs')
  assert.equal(demoEntry.sha256, sha(Buffer.from(source)))
  assert.equal(fs.readFileSync(path.join(root, demoEntry.entry), 'utf8'), source)
  const embedEntry = first.providers.find((provider) => provider.id === 'embed')
  assert.equal(embedEntry.embedBase, 'https://embed.test')
  assert.equal(embedEntry.entry, undefined)
  assert.equal(embedEntry.sha256, undefined)
  assert.equal(fs.existsSync(path.join(root, 'providers/manga/draft-1.0.0.mjs')), false)
  assert.ok(first.registry.updatedAt)

  await buildProviders(root, { check: true })
  const second = await buildProviders(root)
  assert.equal(second.changed, false)
  assert.equal(second.registry.version, 1)
  assert.equal(second.registry.updatedAt, first.registry.updatedAt)

  const registryPath = path.join(root, 'registry.json')
  const registryRaw = fs.readFileSync(registryPath, 'utf8')
  const staleRegistry = JSON.parse(registryRaw)
  staleRegistry.providers[0].label = 'Stale'
  fs.writeFileSync(registryPath, JSON.stringify(staleRegistry, null, 2) + '\n')
  await assert.rejects(
    buildProviders(root, { check: true }),
    /registry\.json providers are out of date/
  )
  fs.rmSync(registryPath)
  await assert.rejects(buildProviders(root, { check: true }), /missing registry\.json/)
  fs.writeFileSync(registryPath, registryRaw)

  const extra = path.join(root, 'providers/anime/old-1.0.0.mjs')
  fs.writeFileSync(extra, 'old\n')
  await assert.rejects(buildProviders(root, { check: true }), /unreferenced generated module/)
  await buildProviders(root)
  assert.equal(fs.existsSync(extra), false)

  fs.writeFileSync(demo.sourcePath, "export default () => ({ name: 'changed' })\n")
  await assert.rejects(buildProviders(root), /bump the provider version/)
  await assert.rejects(buildProviders(root, { check: true }), /differs from source/)

  fs.writeFileSync(demo.sourcePath, source)
  fs.writeFileSync(path.join(root, demoEntry.entry), source + '// tampered\n')
  await assert.rejects(buildProviders(root), /already exists with different bytes/)
  await assert.rejects(buildProviders(root, { check: true }), /differs from source/)
})

test('build preserves provider order from order.json', async (t) => {
  const root = makeRoot(t)
  addProvider(root, 'anime', 'z', 'export default () => ({})\n')
  addProvider(root, 'tv', 'a', undefined, { embedBase: 'https://embed.test', tier: 'embed' })
  writeJson(path.join(root, 'src', 'providers', 'order.json'), ['a', 'z'])
  const result = await buildProviders(root)
  assert.deepEqual(
    result.providers.map((provider) => provider.id),
    ['a', 'z']
  )
})

test('build bundles local imports and keeps node builtins external', async (t) => {
  const root = makeRoot(t)
  fs.mkdirSync(path.join(root, 'src', 'lib'), { recursive: true })
  fs.writeFileSync(path.join(root, 'src', 'lib', 'helper.mjs'), "export const greeting = 'hello'\n")
  const source =
    "import vm from 'node:vm'\nimport { greeting } from '../../../lib/helper.mjs'\nexport default () => ({ greeting, vm })\n"
  addProvider(root, 'anime', 'bundled', source)
  const result = await buildProviders(root)
  const entry = result.providers[0]
  const output = fs.readFileSync(path.join(root, entry.entry), 'utf8')
  assert.match(output, /from ["']node:vm["']/)
  assert.match(output, /hello/)
  assert.notEqual(entry.sha256, sha(Buffer.from(source)))
  await buildProviders(root, { check: true })
})

test('build rejects overlapping proxy rules across providers', async (t) => {
  const root = makeRoot(t)
  addProvider(root, 'anime', 'one', 'export default () => ({})\n', {
    proxy: { hosts: ['cdn.example.test'] },
  })
  addProvider(root, 'tv', 'two', 'export default () => ({})\n', {
    proxy: { suffixes: ['.example.test'] },
  })
  await assert.rejects(buildProviders(root), /Proxy rules overlap between one .* and two/)
})

test('prepareRelease bumps to the next version and rebuilds the registry', async (t) => {
  const root = makeRoot(t)
  const source = "export default () => ({ name: 'demo' })\n"
  const demo = addProvider(root, 'anime', 'demo', source)
  await buildProviders(root)
  assert.equal(fs.existsSync(path.join(root, 'providers/anime/demo-1.0.0.mjs')), true)

  await assert.rejects(prepareRelease(root, 'demo', '1.0.2'), /next version must be 1\.0\.1/)
  await assert.rejects(prepareRelease(root, 'missing'), /Unknown provider/)

  const released = await prepareRelease(root, 'demo')
  assert.equal(released.version, '1.0.1')
  assert.equal(released.entry, 'providers/anime/demo-1.0.1.mjs')
  assert.equal(JSON.parse(fs.readFileSync(demo.metaPath, 'utf8')).version, '1.0.1')
  assert.equal(fs.existsSync(path.join(root, 'providers/anime/demo-1.0.0.mjs')), false)
  assert.equal(fs.readFileSync(path.join(root, 'providers/anime/demo-1.0.1.mjs'), 'utf8'), source)
  const registry = JSON.parse(fs.readFileSync(path.join(root, 'registry.json'), 'utf8'))
  assert.equal(registry.version, 2)
  assert.equal(registry.providers[0].version, '1.0.1')
  await assert.rejects(prepareRelease(root, 'demo', '1.1.0'), /next version must be 1\.0\.2/)
  await prepareRelease(root, 'demo', '1.0.2')
  assert.equal(JSON.parse(fs.readFileSync(demo.metaPath, 'utf8')).version, '1.0.2')
})

test('title matching follows the host bigram and season-aware scoring', () => {
  const variants = buildQueryVariants('Re:Zero', 'Re:Zero kara Hajimeru Isekai Seikatsu')
  assert.deepEqual(variants.slice(0, 4), [
    'Re:Zero kara Hajimeru Isekai Seikatsu',
    'Re:Zero',
    'Re Zero',
    'Re Zero kara Hajimeru Isekai Seikatsu',
  ])
  assert.ok(variants.includes('Re Zero'))
  const exact = pickBestMatch(
    [{ title: 'Solo Leveling' }, { title: 'Other Show' }],
    ['Solo Leveling']
  )
  assert.equal(exact.item.title, 'Solo Leveling')
  assert.equal(exact.score, 1)
  assert.equal(pickBestMatch([{ title: 'Completely Different' }], ['Solo Leveling']), null)
  const seasons = [{ title: 'Mushoku Tensei Season 2' }, { title: 'Mushoku Tensei Season 3' }]
  assert.equal(
    pickBestMatch(seasons, ['Mushoku Tensei Season 2']).item.title,
    'Mushoku Tensei Season 2'
  )
  const ranked = rankByTitleMatch(
    [{ title: 'Other' }, { title: 'Solo Leveling' }],
    'Solo Leveling',
    (item) => [item.title]
  )
  assert.deepEqual(
    ranked.map((item) => item.title),
    ['Solo Leveling', 'Other']
  )
})

test('result shape validators enforce provider output contracts', () => {
  assert.deepEqual(
    validateVideoStreams([
      {
        sourceName: 'Provider - Server',
        type: 'player',
        links: [{ resolutionStr: '1080p', link: 'https://cdn.test/v.m3u8', hls: true }],
        subtitles: [{ language: 'en', label: 'English', url: 'https://cdn.test/en.vtt' }],
      },
    ]),
    []
  )
  assert.match(
    validateVideoStreams([{ sourceName: 'P', type: 'direct', links: [] }]).join('; '),
    /type must be player\|iframe.*links must be a non-empty array/
  )
  assert.deepEqual(
    validateTvSources({
      sources: [{ url: 'https://cdn.test/v.m3u8', quality: '1080p', type: 'hls' }],
      audioTracks: [{ language: 'en', label: 'English' }],
    }),
    []
  )
  assert.match(
    validateTvSources({ sources: [{ url: 'x', quality: '1080p', type: 'dash' }] }).join('; '),
    /type must be hls\|mp4\|iframe/
  )
  assert.deepEqual(
    validateMangaSearchResult({ items: [{ id: '1', title: 'A' }], hasNext: false }),
    []
  )
  assert.match(
    validateMangaSearchResult({ items: [{ id: 1 }], hasNext: false }).join('; '),
    /items\[0\]/
  )
  assert.deepEqual(
    validateMangaDetail({ id: '1', title: 'A', chapters: [{ id: 'c1', number: '1' }] }),
    []
  )
  assert.match(validateMangaDetail({ id: '1', title: 'A', chapters: {} }).join('; '), /chapters/)
  assert.deepEqual(validateMangaPages(['https://cdn.test/1.jpg']), [])
  assert.match(validateMangaPages(['https://cdn.test/1.jpg', 2]).join('; '), /pages\[1\]/)
})

test('EmbedMaster contains upstream script loops and keeps its host responsive', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-worker-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const registry = JSON.parse(fs.readFileSync(new URL('registry.json', import.meta.url), 'utf8'))
  const embed = registry.providers.find((p) => p.id === 'embedmaster' && p.entry)
  assert.ok(embed, 'embedmaster entry missing from registry')
  const moduleUrl = new URL(embed.entry, import.meta.url).href
  const cfg = { feedUrl: 'https://fixture/feed', scrapeToken: 'token', resolveUrl: '/resolve' }
  const plain = `__EM_PLAYER__=${JSON.stringify(cfg)};`
  const bytes = Buffer.from(plain, 'utf8').map((byte, i) => byte ^ ((3 + i) & 255))
  const html = `<script>var a="${bytes.toString('base64')}",b=[2],c=1;var d=atob(</script>`
  for (const script of ['while(true){}', 'function EMFetch(){while(true){}}']) {
    const preload = `globalThis.fetch=async(url)=>{
      if(String(url).includes('em-crypto')) return new Response(${JSON.stringify(script)});
      if(String(url).includes('/feed')) return new Response(JSON.stringify({type:'server',source_url:'source',source_name:'Premium VidSpark'}));
      if(String(url).includes('/movie/')) return {ok:true,url:'https://fixture/page'};
      return new Response(${JSON.stringify(html)});
    };`
    const entry = path.join(root, 'check.mjs')
    fs.writeFileSync(
      entry,
      `
        const {default:create}=await import(${JSON.stringify(moduleUrl)});
        let ticks=0;
        const timer=setInterval(()=>ticks++,20);
        const result=await create().getSources({tmdbId:1,type:'movie'});
        clearInterval(timer);
        console.log(JSON.stringify({result,ticks}));
      `
    )
    const result = execFileSync(
      process.execPath,
      ['--import', `data:text/javascript,${encodeURIComponent(preload)}`, entry],
      { encoding: 'utf8', timeout: 8000 }
    )
    const parsed = JSON.parse(result.trim())
    assert.equal(parsed.result, null)
    assert.ok(parsed.ticks >= 5, 'upstream loops must not block the host event loop')
  }
})
