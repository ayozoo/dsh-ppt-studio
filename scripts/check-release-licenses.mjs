import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build as buildClient } from 'esbuild'
import { build as buildWeb } from 'vite'
import { allowedLicense, buildOnlyExceptions } from './check-licenses.mjs'
import { clientBuildOptions } from './build-client.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const readJson = path => JSON.parse(readFileSync(path, 'utf8'))
const hash = data => createHash('sha256').update(data).digest('hex')
const exceptionReference = new RegExp(
  `(?<![\\w-])(?:${[...buildOnlyExceptions.keys()].join('|')})(?![\\w-])`,
)
const modulePath = /^(?<dir>.*\/node_modules\/(?:@[^/]+\/)?[^/]+)(?:\/|$)/
const sourceFile = /\.(?:[cm]?js|[cm]?ts|jsx|tsx|css|html|json|map|node|wasm)$/i
const npm = (args, options) =>
  execFileSync('npm', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], ...options })

function assertClean(value, description) {
  const match = exceptionReference.exec(value)
  if (match) throw new Error(`Build-only package ${match[0]} in ${description}.`)
}

function files(directory) {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => join(entry.parentPath, entry.name))
    .sort()
}

function buildOnlySourceHashes() {
  const sources = new Map()
  for (const name of buildOnlyExceptions.keys()) {
    const directory = join(root, 'node_modules', name)
    if (!existsSync(directory)) continue
    for (const file of files(directory)) {
      if (!sourceFile.test(file)) continue
      const bytes = readFileSync(file)
      if (bytes.length >= 64) sources.set(hash(bytes), `${name}/${relative(directory, file)}`)
    }
  }
  return sources
}

function inspectRelease(archiveRoot, consumerRoot) {
  const releasedFiles = files(archiveRoot)
  const sources = buildOnlySourceHashes()
  for (const path of releasedFiles) {
    const name = relative(archiveRoot, path)
    assertClean(name, `published path ${name}`)
    if (!sourceFile.test(name)) continue
    const bytes = readFileSync(path)
    const copied = sources.get(hash(bytes))
    if (copied) throw new Error(`Build-only source ${copied} copied into ${name}.`)
    if (/\.(?:[cm]?js|[cm]?ts|jsx|tsx|css|html|map)$/i.test(name)) {
      assertClean(bytes.toString('utf8'), `distributed source or module reference ${name}`)
    }
  }

  const release = readJson(join(archiveRoot, 'package.json'))
  for (const section of ['dependencies', 'optionalDependencies', 'peerDependencies', 'bundledDependencies', 'bundleDependencies']) {
    assertClean(JSON.stringify(release[section] ?? {}), `published package.json ${section}`)
  }
  const { packages } = readJson(join(consumerRoot, 'package-lock.json'))
  for (const path of files(join(consumerRoot, 'node_modules'))) {
    const name = relative(consumerRoot, path)
    assertClean(name, `production install path ${name}`)
  }
  const production = []
  for (const [location, entry] of Object.entries(packages)) {
    if (!location) continue
    const manifest = readJson(join(consumerRoot, location, 'package.json'))
    assertClean(`${location}/${manifest.name}`, `production install ${location}`)
    if (entry.dev || !allowedLicense(entry.license) || !allowedLicense(manifest.license) || entry.license !== manifest.license) {
      throw new Error(`Production license rejected for ${manifest.name}: ${manifest.license}.`)
    }
    production.push(`${manifest.name}@${manifest.version} ${manifest.license}`)
  }
  if (production.length === 0) throw new Error('Production installation is empty.')
  return { production, archiveFiles: releasedFiles.map(path => relative(archiveRoot, path)) }
}

async function checkBundleProvenance(archiveRoot, scratch) {
  const actualWeb = join(archiveRoot, 'dist/web')
  const web = await buildWeb({
    root: join(root, 'web'),
    build: { write: false },
    logLevel: 'silent',
  })
  const webOutputs = [web].flat().flatMap(build => build.output)
  const webModules = new Set()
  for (const item of webOutputs) {
    const rebuilt = item.type === 'chunk' ? item.code : item.source
    const shipped = readFileSync(join(actualWeb, item.fileName))
    if (!Buffer.from(rebuilt).equals(shipped)) throw new Error(`Rebuilt web bundle differs from the archive: ${item.fileName}.`)
    if (item.type !== 'chunk') continue
    for (const id of Object.keys(item.modules)) webModules.add(id)
    for (const id of [...item.imports, ...item.dynamicImports]) assertClean(id, `web chunk ${item.fileName}`)
  }
  for (const path of files(join(actualWeb, 'assets'))) {
    if (!webOutputs.some(item => item.fileName === relative(actualWeb, path))) {
      throw new Error(`Undeclared web asset ${relative(actualWeb, path)}.`)
    }
  }

  const client = await buildClient({ ...clientBuildOptions, absWorkingDir: root, metafile: true, write: false })
  if (!Buffer.from(client.outputFiles[0].contents).equals(readFileSync(join(archiveRoot, 'dist/client.js')))) {
    throw new Error('Rebuilt Client bundle differs from the archive.')
  }
  const clientModules = Object.keys(client.metafile.inputs)
  const runtimePackages = new Set()
  for (const id of [...webModules, ...clientModules]) {
    assertClean(id, 'bundle module provenance')
    const path = resolve(root, id.replace(/^\0/, ''))
    const directory = modulePath.exec(path)?.groups?.dir
    if (!directory || runtimePackages.has(directory)) continue
    const manifest = readJson(join(directory, 'package.json'))
    if (!allowedLicense(manifest.license)) {
      throw new Error(`Bundled runtime license rejected for ${manifest.name}: ${manifest.license}.`)
    }
    runtimePackages.add(directory)
  }

  const hostOutput = join(scratch, 'host-rebuilt')
  execFileSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'),
    '-p', 'host/tsconfig.build.json', '--outDir', hostOutput], { cwd: root, stdio: 'inherit' })
  const archivedHost = join(archiveRoot, 'dist/host')
  const hostModules = files(hostOutput).map(path => relative(hostOutput, path))
  if (files(archivedHost).length !== hostModules.length) throw new Error('Host archive file count differs from compiler output.')
  for (const name of hostModules) {
    if (!readFileSync(join(hostOutput, name)).equals(readFileSync(join(archivedHost, name)))) {
      throw new Error(`Rebuilt Host module differs from the archive: ${name}.`)
    }
  }

  return {
    webOutputs: webOutputs.map(item => item.fileName).sort(),
    webModules: [...webModules].map(id => id.replaceAll(root, './')).sort(),
    clientModules: clientModules.sort(),
    hostModules,
    runtimePackages: [...runtimePackages].map(path => {
      const { name, version, license } = readJson(join(path, 'package.json'))
      return { name, version, license }
    }).sort((a, b) => a.name.localeCompare(b.name)),
  }
}

async function main() {
  const [flag, first, second, extra] = process.argv.slice(2)
  if (flag === '--inspect' && first && second && !extra) {
    const proof = inspectRelease(resolve(first), resolve(second))
    console.log(`Release inspection passed: ${proof.archiveFiles.length} archive files and ${proof.production.length} production packages.`)
    return
  }
  if (flag && !(flag === '--evidence' && first && !second)) {
    throw new Error('Usage: node scripts/check-release-licenses.mjs [--evidence directory | --inspect extracted-package consumer-root]')
  }
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'dsh-ppt-release-')))
  try {
    const [pack] = JSON.parse(npm(['pack', '--json', '--pack-destination', scratch], { cwd: root }))
    const archive = join(scratch, pack.filename)
    execFileSync('tar', ['-xf', archive, '-C', scratch])
    const unpacked = join(scratch, 'package')
    const consumer = join(scratch, 'consumer')
    mkdirSync(consumer)
    const installOutput = npm(['install', '--omit=dev', '--offline', '--ignore-scripts',
      '--no-audit', '--no-fund', archive], { cwd: consumer })
    const tree = JSON.parse(npm(['ls', '--omit=dev', '--all', '--json'], { cwd: consumer }))
    const proof = inspectRelease(unpacked, consumer)
    const provenance = await checkBundleProvenance(unpacked, scratch)
    const archiveSha256 = hash(readFileSync(archive))
    if (first) {
      const evidence = resolve(first)
      mkdirSync(evidence, { recursive: true })
      copyFileSync(archive, join(evidence, pack.filename))
      writeFileSync(join(evidence, 'release-proof.json'), `${JSON.stringify({ archiveSha256, ...proof, ...provenance, installOutput, tree }, null, 2)}\n`)
    }
    console.log(`npm pack: ${pack.filename}, ${proof.archiveFiles.length} files, SHA-256 ${archiveSha256}.`)
    console.log(`Offline production install: ${proof.production.join(', ')}.`)
    console.log(`Release bundles matched: ${provenance.webOutputs.length} Web outputs, ${provenance.webModules.length} Web modules, ${provenance.clientModules.length} Client inputs, ${provenance.hostModules.length} Host modules.`)
    console.log(`Release license isolation passed for all ${buildOnlyExceptions.size} build-only packages.`)
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

try {
  await main()
} catch (error) {
  console.error(`Release license check failed: ${error.message}`)
  process.exitCode = 1
}
