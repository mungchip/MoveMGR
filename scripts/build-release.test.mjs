import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./build-release.mjs', import.meta.url));

test('release checks reject embedded build paths without printing their values', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'movemgr-privacy-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const binary = join(directory, 'fixture.bin');
  const examples = [
    ["C:\\Users\\sample-user\\.cargo\\registry\\lib.rs", 'utf8'],
    ['C:/Users/sample-user/.cargo/registry/lib.rs', 'utf8'],
    ['/Users/sample-user/.cargo/registry/lib.rs', 'utf16le'],
  ];
  for (const [path, encoding] of examples) {
    writeFileSync(binary, Buffer.concat([Buffer.from([1]), Buffer.from(path, encoding)]));
    const result = spawnSync(process.execPath, [script, 'check', binary], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /found a build-machine path/);
    assert.doesNotMatch(result.stderr, /sample-user/);
  }
  writeFileSync(binary, '/build/cargo/registry/lib.rs');
  const result = spawnSync(process.execPath, [script, 'check', binary], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});
