import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { format, resolveConfig } from 'prettier'
import { buildProviders, nextVersion } from './build.mjs'

export async function prepareRelease(root, id, version) {
  const sourceRoot = path.join(root, 'src', 'providers')
  let metaPath = null
  if (fs.existsSync(sourceRoot)) {
    for (const kind of fs.readdirSync(sourceRoot, { withFileTypes: true })) {
      if (!kind.isDirectory()) continue
      const candidate = path.join(sourceRoot, kind.name, id, `${id}.json`)
      if (fs.existsSync(candidate)) {
        metaPath = candidate
        break
      }
    }
  }
  assert.ok(metaPath, `Unknown provider: ${id}`)
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'))
  const expected = nextVersion(meta.version)
  const targetVersion = version ?? expected
  assert.match(
    targetVersion,
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.[0-9]$/,
    'Use major.minor.patch with patch 0-9; 1.0.9 is followed by 1.1.0'
  )
  assert.equal(
    targetVersion,
    expected,
    `${id}: next version must be ${expected}; patch must be 0-9 and 1.0.9 is followed by 1.1.0`
  )
  const original = fs.readFileSync(metaPath, 'utf8')
  meta.version = targetVersion
  const config = (await resolveConfig(metaPath)) || {}
  const output = await format(JSON.stringify(meta), { ...config, parser: 'json' })
  fs.writeFileSync(metaPath, output)
  let result
  try {
    result = await buildProviders(root)
  } catch (e) {
    fs.writeFileSync(metaPath, original)
    throw e
  }
  const entry = result.providers.find((provider) => provider.id === id)
  return entry ?? { id, version: targetVersion, ...meta }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const root = fileURLToPath(new URL('.', import.meta.url))
  const [, , id, version] = process.argv
  assert.ok(id, 'Usage: node release.mjs <provider-id> [new-version]')
  const entry = await prepareRelease(root, id, version)
  console.log(
    `Released ${entry.id} ${entry.version} (${entry.entry ?? entry.embedBase ?? 'draft'}). Run npm run check.`
  )
}
