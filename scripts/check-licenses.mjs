import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const runtimeLicenses = new Set([
  'MIT',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'ISC',
]);
const developmentLicenses = new Set([...runtimeLicenses, 'BSD', '0BSD']);
export const buildOnlyExceptions = new Map([
  ['caniuse-lite', { version: '1.0.30001832', license: 'CC-BY-4.0', dev: true }],
  ['graceful-fs', { version: '4.2.12', license: 'BlueOak-1.0.0', dev: true }],
  ['lightningcss', { version: '1.33.0', license: 'MPL-2.0', dev: true }],
  ['lightningcss-android-arm64', { version: '1.33.0', license: 'MPL-2.0', dev: true }],
  ['lightningcss-darwin-arm64', { version: '1.33.0', license: 'MPL-2.0', dev: true }],
  ['lightningcss-darwin-x64', { version: '1.33.0', license: 'MPL-2.0', dev: true }],
  ['lightningcss-freebsd-x64', { version: '1.33.0', license: 'MPL-2.0', dev: true }],
  ['lightningcss-linux-arm-gnueabihf', { version: '1.33.0', license: 'MPL-2.0', dev: true }],
  ['lightningcss-linux-arm64-gnu', { version: '1.33.0', license: 'MPL-2.0', dev: true }],
  ['lightningcss-linux-arm64-musl', { version: '1.33.0', license: 'MPL-2.0', dev: true }],
  ['lightningcss-linux-x64-gnu', { version: '1.33.0', license: 'MPL-2.0', dev: true }],
  ['lightningcss-linux-x64-musl', { version: '1.33.0', license: 'MPL-2.0', dev: true }],
  ['lightningcss-win32-arm64-msvc', { version: '1.33.0', license: 'MPL-2.0', dev: true }],
  ['lightningcss-win32-x64-msvc', { version: '1.33.0', license: 'MPL-2.0', dev: true }],
]);
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

export function allowedLicense(expression, dev = false) {
  const allowed = dev === true ? developmentLicenses : runtimeLicenses;
  return (
    typeof expression === 'string' &&
    expression.split(/ (?:AND|OR) /).every((license) => allowed.has(license))
  );
}

function checkLicenses() {
  const lock = readJson(resolve(root, 'package-lock.json'));
  if (lock.lockfileVersion !== 3 || !lock.packages || Array.isArray(lock.packages)) {
    throw new Error('Expected an npm v3 lockfile with package metadata.');
  }

  const problems = [];
  let checked = 0;
  let installed = 0;
  let exceptions = 0;
  const packages = new Map(Object.entries(lock.packages));
  for (const [path, entry] of packages) {
    if (!path.split('/').includes('node_modules')) continue;
    if (path.split('/').some((part) => part === '..' || part === '.') || path.includes('\\')) {
      problems.push(`Invalid package path: ${path}`);
      continue;
    }
    if (entry.link) {
      const workspace = packages.get(entry.resolved);
      if (
        !workspace ||
        !lock.packages[""].workspaces.includes(entry.resolved) ||
        entry.resolved.split('/').includes('..')
      ) {
        problems.push(`${path}: package link must point to a locked local workspace`);
      }
      continue;
    }
    checked += 1;
    const packageName = path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length);
    const rule = buildOnlyExceptions.get(packageName);
    if (rule) {
      if (entry.dev === rule.dev && entry.version === rule.version && entry.license === rule.license) {
        exceptions += 1;
      } else {
        problems.push(`${path}@${entry.version}: expected build-only exception ${rule.version} / ${rule.license} / dev: true`);
      }
    } else if (!allowedLicense(entry.license, entry.dev)) {
      problems.push(
        `${path}@${entry.version}: lockfile license ${JSON.stringify(entry.license) ?? 'missing'}`,
      );
    }
    let manifest;
    try {
      manifest = readJson(resolve(root, path, 'package.json'));
    } catch (error) {
      // npm omits optional binaries for other platforms. They are still checked in the lockfile.
      if (!(entry.optional && error.code === 'ENOENT')) {
        problems.push(
          `${path}@${entry.version}: cannot read installed package.json (${error.message})`,
        );
      }
      continue;
    }
    installed += 1;
    if (manifest.name !== (entry.name ?? packageName) || manifest.version !== entry.version || manifest.license !== entry.license) {
      problems.push(`${path}@${entry.version}: installed name/version/license differs from lockfile`);
    }
    if (buildOnlyExceptions.has(manifest.name) && manifest.name !== packageName) {
      problems.push(`${path}@${entry.version}: build-only package installed under an alias`);
    }
  }

  if (checked === 0) problems.push('No third-party packages were found in the lockfile.');
  if (problems.length > 0) {
    console.error(`License check failed:\n${problems.map((problem) => `- ${problem}`).join('\n')}`);
    process.exitCode = 1;
    return;
  }
  console.log(
    `License check passed: ${checked} locked third-party entries, ${installed} installed manifests verified, ${exceptions} exact build-only exceptions.`,
  );
}

if (process.argv[1] && existsSync(process.argv[1]) &&
    realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    checkLicenses();
  } catch (error) {
    console.error(`License check failed: ${error.message}`);
    process.exitCode = 1;
  }
}
