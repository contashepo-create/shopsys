import { afterEach, describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { create } from 'tar'

const require = createRequire(import.meta.url)
const run = promisify(execFile)
const tempDirs: string[] = []
const servers: Server[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))))
  await Promise.all(tempDirs.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

// Real Windows CI builds native SQLite and Electron; this isolated test exercises
// node-gyp's streamed tar extraction and checksum failure without outside network.
describe.skipIf(process.platform === 'win32')('node-gyp / tar 8 compatibility', () => {
  async function fixture(badChecksum: boolean) {
    const root = await mkdtemp(join(tmpdir(), 'shopsys-gyp-tar-'))
    tempDirs.push(root)
    const version = '99.0.0'
    const header = join(root, `node-v${version}`, 'include', 'node')
    await mkdir(header, { recursive: true })
    await writeFile(join(header, 'node.h'), '/* test header */\n')
    await writeFile(join(header, 'common.gypi'), '{}\n')
    const archive = join(root, 'headers.tar.gz')
    await create({ file: archive, gzip: true, cwd: root }, [`node-v${version}`])
    const bytes = await readFile(archive)
    const digest = badChecksum ? '0'.repeat(64) : createHash('sha256').update(bytes).digest('hex')
    const server = createServer((req, res) => {
      if (req.url?.endsWith('headers.tar.gz')) { res.writeHead(200); res.end(bytes); return }
      if (req.url?.endsWith('SHASUMS256.txt')) { res.writeHead(200); res.end(`${digest}  node-v${version}-headers.tar.gz\n`); return }
      res.writeHead(404); res.end()
    })
    servers.push(server)
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
    const port = (server.address() as { port: number }).port
    return { root, version, url: `http://127.0.0.1:${port}`, binary: require.resolve('node-gyp/bin/node-gyp.js') }
  }

  it('downloads streamed headers and waits for extraction before installing them', async () => {
    const f = await fixture(false)
    await run(process.execPath, [f.binary, 'install', `--target=${f.version}`, `--dist-url=${f.url}`, `--devdir=${join(f.root, 'dev')}`], { timeout: 15_000 })
    expect(await readFile(join(f.root, 'dev', f.version, 'include', 'node', 'node.h'), 'utf8')).toBe('/* test header */\n')
  }, 20_000)

  it('rejects mismatched header checksums rather than installing an unverified archive', async () => {
    const f = await fixture(true)
    await expect(run(process.execPath, [f.binary, 'install', `--target=${f.version}`, `--dist-url=${f.url}`, `--devdir=${join(f.root, 'dev')}`], { timeout: 15_000 })).rejects.toThrow(/checksum|not match/i)
    await expect(readFile(join(f.root, 'dev', f.version, 'include', 'node', 'node.h'))).rejects.toThrow()
  }, 20_000)
})
