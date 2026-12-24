# MKissa Provider Maintenance & Troubleshooting Guide

Use this guide whenever the MKissa provider breaks due to upstream client updates.

---

## 1. How MKissa Architecture Works

Upstream MKissa uses a client-side crypto signing scheme for playback:

1. **Bootstrap**: Requests `/client-crypto/v1/bootstrap?buildId=<build>&k=k7` with headers:
   - `x-build-id`: `<build>`
   - `x-aa-boot`: `<signature>`
2. **Signature computation**:
   - `epoch = Math.floor(Date.now() / period)` (with a 24h `86400000` grace window around period rollover)
   - `intermediate = HMAC-SHA256(mask, intermediatePrefix)`
   - `signature = HMAC-SHA256(intermediate, signaturePayload).toString('hex')`
3. **Session Key Derivation**:
   - Upstream responds with `{ epoch, partB, k: "k7" }`.
   - `partB` is base64-decoded (32 bytes) and XOR'd byte-for-byte with `mask` to obtain the AES-GCM session key.
4. **GraphQL Queries & Decryption**:
   - Episode stream queries include an `aaReq` header (encrypted with the session key).
   - Encrypted responses in `tobeparsed` are decrypted using AES-GCM with the same session key.

When upstream updates, the **build ID**, **mask**, **period**, **intermediatePrefix**, and **signaturePayload** format can all change.

---

## 2. Fast Step-by-Step Fix Playbook

### Step 1: Find the Active Crypto Chunk

Run this script to locate which chunk contains MKissa's crypto logic:

```js
const html = await fetch('https://mkissa.to/anime', {
  headers: { 'User-Agent': 'Mozilla/5.0' },
}).then((r) => r.text())

const appUrl = html.match(
  /https:\/\/cdn\.mkissa\.net\/all\/mk\/_app\/immutable\/entry\/app\.[a-zA-Z0-9_-]+\.js/
)?.[0]
const appJs = await fetch(appUrl).then((r) => r.text())

const chunks = [...new Set(appJs.match(/chunks\/[a-zA-Z0-9._-]+\.js/g))]
for (const chunk of chunks) {
  const text = await fetch(`https://cdn.mkissa.net/all/mk/_app/immutable/${chunk}`).then((r) =>
    r.text()
  )
  if (text.includes('x-aa-boot') && text.includes('client-crypto')) {
    console.log('Found crypto chunk:', chunk)
    break
  }
}
```

---

### Step 2: Extract the Required Values

The obfuscated crypto section typically starts at `function fa(` (or the string-array/decoder block before `sT`/`fT`/`py`) and ends right before `const Gr=`. If function names were rotated by a new build, search the chunk for `x-aa-boot`, `client-crypto`, and `invalid_part_b` to locate the helper names (`hy`, `py`, `uT`, `dT`, `mT`, `_T`, `Jk`).

Run this extraction script in Node:

```js
import vm from 'vm'

const chunkUrl = 'https://cdn.mkissa.net/all/mk/_app/immutable/<FOUND_CHUNK>.js'
const text = await fetch(chunkUrl).then((r) => r.text())

const startIdx = text.indexOf('function fa(')
const endIdx = text.indexOf('const Gr=', startIdx)
let slice = text.slice(startIdx, endIdx)

// CRITICAL: Strip anti-tamper console protection to avoid hanging in Node
slice = slice.replace(/_T\(\);/g, ';/* anti-debug bypassed */;')

const sandbox = {
  ...globalThis,
  window: {
    location: {
      origin: 'https://mkissa.to',
      host: 'mkissa.to',
      hostname: 'mkissa.to',
      href: 'https://mkissa.to/',
    },
  },
  document: {},
  location: {
    origin: 'https://mkissa.to',
    host: 'mkissa.to',
    hostname: 'mkissa.to',
  },
  console: { log: () => {}, warn: () => {}, error: () => {} },
  TextEncoder: globalThis.TextEncoder,
  TextDecoder: globalThis.TextDecoder,
  crypto: globalThis.crypto,
  Jk: () => false, // Browser bot check: returning false produces the clean 32-byte mask
}

const ctx = vm.createContext(sandbox)
vm.runInContext(slice, ctx)

const buildId = String(ctx.hy())
const period = Number(ctx.mT())
const mask = [...ctx.py(buildId)]
const intermediateTemplate = ctx.uT(buildId) // e.g. 'nJ8T1biU:192' -> prefix is 'nJ8T1biU:'
const epoch = Math.floor(Date.now() / period)
const payloadTemplate = ctx.dT({
  buildId,
  group: 'mkissa',
  host: 'mkissa.to',
  epoch,
  lane: 'k7',
})

console.log('Build ID:', buildId)
console.log('Period (ms):', period)
console.log('Mask:', JSON.stringify(mask))
console.log('Intermediate template:', intermediateTemplate)
console.log('Payload template:', payloadTemplate)
```

---

### Step 3: Test Bootstrap Live

Before modifying code, verify the parameters return `HTTP 200`:

```js
import crypto from 'crypto'

const hmac = (key, msg) =>
  crypto.createHmac('sha256', Buffer.from(key)).update(Buffer.from(msg)).digest()

const intermediate = hmac(mask, intermediateTemplate)
const signature = hmac(intermediate, payloadTemplate).toString('hex')

const resp = await fetch(
  `https://api.mkissa.net/client-crypto/v1/bootstrap?buildId=${buildId}&k=k7`,
  {
    headers: {
      'User-Agent': 'Mozilla/5.0',
      Referer: 'https://mkissa.to/',
      Origin: 'https://mkissa.to',
      'x-build-id': buildId,
      'x-aa-boot': signature,
    },
  }
)

console.log('Status (must be 200):', resp.status)
console.log('Body:', await resp.text())
```

---

### Step 4: Apply the Provider Patch

Follow the repo workflow in `AGENTS.md`:

1. Edit `src/providers/anime/mkissa/mkissa.mjs` (never hand-edit generated `providers/` or `registry.json`):
   - Update `this.build = '<new-buildId>'`
   - Update `this.mask = [ ... ]`
   - Update `period` in `bootstrap()` if `mT()` changed
   - Update `bootstrap()` intermediate & signature templates to match `uT(...)` and `dT(...)`
2. Release the next patch version (never jump minor early):
   ```bash
   npm run release -- mkissa
   ```
   This bumps `src/providers/anime/mkissa/mkissa.json`, rebuilds the artifact + `registry.json`, and prunes the superseded module in `providers/anime/`.
3. Run the required checks and live probe:
   ```bash
   npm run check
   node probe.mjs mkissa --title "Naruto"
   ```
