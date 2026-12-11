import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const scanner = fileURLToPath(new URL('../check-licenses.mjs', import.meta.url))
const releaseScanner = fileURLToPath(new URL('../check-release-licenses.mjs', import.meta.url))
const exempt = { name: 'graceful-fs', version: '4.2.12', license: 'BlueOak-1.0.0', dev: true }

function json(path: string, value: unknown) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(value))
}

describe('M4 release license gates', () => {
  let fixture: string

  beforeEach(() => {
    fixture = mkdtempSync(join(tmpdir(), 'dsh-ppt-license-test-'))
  })

  afterEach(() => {
    rmSync(fixture, { recursive: true, force: true })
  })

  function checkLock(entry: { name: string, version: string, license: string, dev?: boolean }) {
    const script = join(fixture, 'scripts', 'check-licenses.mjs')
    mkdirSync(dirname(script))
    copyFileSync(scanner, script)
    const location = `node_modules/${entry.name}`
    json(join(fixture, 'package-lock.json'), { lockfileVersion: 3, packages: { '': {}, [location]: entry } })
    json(join(fixture, location, 'package.json'), entry)
    return spawnSync(process.execPath, [script], { encoding: 'utf8' })
  }

  it('accepts the exact registered build-time tuple', () => {
    expect(checkLock(exempt).status).toBe(0)
  })

  it.each([undefined, false])('rejects an exempt package with dev=%s', dev => {
    const result = checkLock({ ...exempt, dev })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('expected build-only exception')
  })

  it('rejects an exempt package at a different version', () => {
    const result = checkLock({ ...exempt, version: '4.2.13' })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('expected build-only exception')
  })

  it('rejects SPDX drift even when the replacement is globally allowed', () => {
    const result = checkLock({ ...exempt, license: 'MIT' })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('expected build-only exception')
  })

  it('rejects an unregistered non-whitelist development dependency', () => {
    const result = checkLock({ ...exempt, name: 'unregistered-build-tool' })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('lockfile license "BlueOak-1.0.0"')
  })

  it('rejects 0BSD in the production lock even when it was already allowed for ordinary development dependencies', () => {
    const result = checkLock({ name: 'ordinary-tool', version: '1.0.0', license: '0BSD', dev: false })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('lockfile license "0BSD"')
  })

  function createReleaseFixture() {
    const archive = join(fixture, 'package')
    const consumer = join(fixture, 'consumer')
    const plugin = { name: 'dsh-ppt-studio', version: '1.0.0', license: 'MIT' }
    json(join(archive, 'package.json'), plugin)
    json(join(consumer, 'node_modules', plugin.name, 'package.json'), plugin)
    json(join(consumer, 'package-lock.json'), { packages: { '': {}, [`node_modules/${plugin.name}`]: plugin } })
    const check = () => spawnSync(process.execPath, [releaseScanner, '--inspect', archive, consumer], { encoding: 'utf8' })
    return { archive, consumer, check }
  }

  it('rejects a build-only package in the published file tree', () => {
    const { archive, check } = createReleaseFixture()
    json(join(archive, 'dist/web/node_modules', exempt.name, 'package.json'), exempt)
    const result = check()
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('in published path')
  })

  it('rejects a build-only package in the production install tree', () => {
    const { consumer, check } = createReleaseFixture()
    json(join(consumer, 'node_modules', exempt.name, 'package.json'), exempt)
    const result = check()
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('in production install path')
  })

  it('rejects a build-only module reference in an emitted Client bundle', () => {
    const { archive, check } = createReleaseFixture()
    mkdirSync(join(archive, 'dist'))
    writeFileSync(join(archive, 'dist/client.js'), 'import "caniuse-lite"')
    const result = check()
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('in distributed source or module reference dist/client.js')
  })

  it('rejects a verbatim copy of a build-only source file with a different filename', () => {
    const { archive, check } = createReleaseFixture()
    mkdirSync(join(archive, 'dist'))
    const source = new URL('../../node_modules/graceful-fs/graceful-fs.js', import.meta.url)
    writeFileSync(join(archive, 'dist/unnamed.js'), readFileSync(source))
    const result = check()
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Build-only source graceful-fs/graceful-fs.js copied into dist/unnamed.js')
  })
})
