import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, relative, resolve, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = realpathSync.native(fileURLToPath(new URL('..', import.meta.url)));
const targetDirectory = join(projectRoot, 'src-tauri', 'target');
const windows = process.platform === 'win32';
const flagSeparator = '\x1f';
const accountPath = /(?:[A-Z]:[\\/]+(?:Users|Documents and Settings)[\\/]+|\/(?:Users|home)\/)[^\\/\s\0]+[\\/]/i;
const privateKey = /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/;
const token = /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{35,}|(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[A-Za-z0-9_-]{35}|sk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{28,}|xox[baprs]-[A-Za-z0-9-]{15,})\b/;

function pathRemaps() {
  const home = homedir();
  const roots = [
    [home, '/build/home'],
    [process.env.USERPROFILE, '/build/home'],
    [process.env.HOME, '/build/home'],
    [process.env.CARGO_HOME || join(home, '.cargo'), '/build/cargo'],
    [process.env.RUSTUP_HOME || join(home, '.rustup'), '/build/rustup'],
    [tmpdir(), '/build/temp'],
    [process.env.RUNNER_TEMP, '/build/temp'],
    [projectRoot, '/build/project'],
  ];
  const remaps = new Map();
  for (const [directory, alias] of roots) {
    if (!directory) continue;
    const absolute = resolve(directory);
    const paths = new Set([absolute]);
    if (existsSync(absolute)) paths.add(realpathSync.native(absolute));
    for (const path of paths) {
      const prefix = path.replace(/[\\/]+$/, '');
      if (prefix.length <= 2) continue;
      if (windows) {
        for (const separator of ['/', '\\']) {
          const variant = prefix.replace(/[\\/]/g, separator);
          remaps.set(variant + separator, alias + '/');
          if (win32.parse(variant).root.endsWith(separator)) {
            remaps.set(variant[0].toLowerCase() + variant.slice(1) + separator, alias + '/');
            remaps.set(variant[0].toUpperCase() + variant.slice(1) + separator, alias + '/');
          }
        }
      } else {
        remaps.set(prefix + '/', alias + '/');
      }
    }
  }
  // rustc uses the last matching prefix. Prefer a nested root to its parent.
  return [...remaps].sort(([a], [b]) => a.length - b.length);
}

function checkFile(file, remaps) {
  const bytes = readFileSync(file);
  const prefixes = remaps.map(([prefix]) => windows ? prefix.toLowerCase() : prefix);
  for (const content of [bytes.toString('utf8'), bytes.toString('utf16le'), bytes.subarray(1).toString('utf16le')]) {
    const text = windows ? content.toLowerCase() : content;
    if (accountPath.test(content) || prefixes.some((prefix) => text.includes(prefix))) {
      throw new Error('Release privacy check found a build-machine path.');
    }
    if (privateKey.test(content) || token.test(content)) {
      throw new Error('Release privacy check found a credential pattern.');
    }
  }
}

function checkMacBundle(bundle, remaps) {
  const allowed = new Set([
    'Contents/Info.plist',
    'Contents/MacOS/MoveMgr',
    'Contents/Resources/icon.icns',
    'Contents/_CodeSignature/CodeResources',
  ]);
  for (const entry of readdirSync(bundle, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue;
    const file = join(entry.parentPath, entry.name);
    if (!entry.isFile() || !allowed.has(relative(bundle, file))) {
      throw new Error('Release privacy check found an unexpected macOS bundle member.');
    }
    checkFile(file, remaps);
  }
}

function runNode(args, env = process.env) {
  const result = spawnSync(process.execPath, args, {
    cwd: projectRoot,
    env,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function main() {
  const mode = process.argv[2];
  const remaps = pathRemaps();
  if (mode === 'check' && process.argv[3]) {
    checkFile(process.argv[3], remaps);
    return;
  }
  const cli = join(projectRoot, 'node_modules', '@tauri-apps', 'cli', 'tauri.js');
  const platformArgs = {
    win32: ['--no-bundle', '--config', 'scripts/portable-build-config.json'],
    darwin: ['--target', 'universal-apple-darwin', '--bundles', 'app'],
  };
  if (mode !== 'build' || !platformArgs[process.platform]) {
    throw new Error('Use build on Windows or macOS, or check with a file path.');
  }
  const flags = (process.env.CARGO_ENCODED_RUSTFLAGS !== undefined
    ? process.env.CARGO_ENCODED_RUSTFLAGS.split(flagSeparator)
    : (process.env.RUSTFLAGS ?? process.env.CARGO_BUILD_RUSTFLAGS ?? '').split(' ')).filter(Boolean);
  flags.push('-Cstrip=debuginfo', ...remaps.map(([prefix, alias]) => `--remap-path-prefix=${prefix}=${alias}`));
  if (windows) runNode([join(projectRoot, 'node_modules', 'vite', 'bin', 'vite.js'), 'build']);
  runNode([cli, 'build', ...platformArgs[process.platform]], {
    ...process.env,
    CARGO_TARGET_DIR: targetDirectory,
    CARGO_ENCODED_RUSTFLAGS: flags.join(flagSeparator),
  });

  if (windows) {
    checkFile(join(targetDirectory, 'release', 'MoveMgr.exe'), remaps);
    checkFile(join(projectRoot, 'portable', 'PORTABLE_README.txt'), remaps);
  } else {
    const bundle = join(targetDirectory, 'universal-apple-darwin', 'release', 'bundle', 'macos', 'MoveMgr.app');
    checkMacBundle(bundle, remaps);
  }
  console.log('Release privacy check passed.');
}

main();
