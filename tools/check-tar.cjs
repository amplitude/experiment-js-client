const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { once } = require('node:events');
const { createWriteStream } = require('node:fs');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { createServer } = require('node:http');
const { createRequire } = require('node:module');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { pipeline } = require('node:stream/promises');
const test = require('node:test');

const lerna = createRequire(require.resolve('lerna'));
const tar = lerna('tar');
const manifest = JSON.stringify({ name: 'fixture', version: '1.0.0' });

async function fixture(t) {
  const cwd = await mkdtemp(join(tmpdir(), 'experiment-tar-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await writeFile(join(cwd, 'package.json'), manifest);
  return cwd;
}

test('all consumers reach the pinned upstream archive implementation', () => {
  for (const entry of [
    require.resolve('lerna'),
    require.resolve('node-gyp'),
    require.resolve('pacote'),
    lerna.resolve('pacote'),
  ]) {
    const consumer = createRequire(entry);
    const adapter = createRequire(consumer.resolve('tar'));
    assert.equal(consumer('tar/package.json').name, 'tar-compat');
    assert.equal(adapter('tar/package.json').name, 'tar');
    assert.equal(adapter('tar/package.json').version, '8.1.9');
  }
});

test('Lerna can stream a package and list its entries', async (t) => {
  const cwd = await fixture(t);
  const file = join(cwd, 'release.tgz');
  const entries = [];
  await pipeline(
    tar.create({ cwd, portable: true, prefix: 'package/', gzip: true }, [
      './package.json',
    ]),
    createWriteStream(file),
  );
  await tar.list({
    file,
    strip: 1,
    onentry: (entry) => entries.push([entry.path, entry.size]),
  });
  assert.deepEqual(entries, [['package/package.json', manifest.length]]);
});

for (const entry of new Set([
  lerna.resolve('pacote'),
  require.resolve('pacote'),
])) {
  const local = createRequire(entry);
  const pacote = require(entry);
  test(`pacote ${
    local('../package.json').version
  } packs, extracts and checks integrity`, async (t) => {
    const cwd = await fixture(t);
    const options = {
      Arborist: local('@npmcli/arborist'),
      ignoreScripts: true,
      offline: true,
      cache: join(cwd, 'cache'),
    };
    const bytes = await pacote.tarball(cwd, options);
    const file = join(cwd, 'package.tgz');
    await writeFile(file, bytes);
    const dest = join(cwd, 'out');
    await pacote.extract(file, dest, options);
    assert.equal(await readFile(join(dest, 'package.json'), 'utf8'), manifest);
    await assert.rejects(
      pacote.extract(file, dest, {
        ...options,
        integrity: 'sha512-' + Buffer.alloc(64).toString('base64'),
      }),
      { code: 'EINTEGRITY' },
    );
  });
}

test(
  'node-gyp installs headers from a file and a checksummed stream',
  {
    skip: process.platform === 'win32',
    timeout: 15000,
  },
  async (t) => {
    const cwd = await fixture(t);
    const version = process.versions.node;
    const filename = `node-v${version}-headers.tar.gz`;
    const file = join(cwd, filename);
    await writeFile(join(cwd, 'node.h'), 'header');
    await tar.create({ cwd, file, gzip: true, prefix: 'node/' }, [
      'node.h',
      'package.json',
    ]);
    const bytes = await readFile(file);
    const digest = createHash('sha256').update(bytes).digest('hex');
    const server = createServer((req, res) => {
      if (req.url.endsWith('/SHASUMS256.txt'))
        res.end(`${digest}  ${filename}\n`);
      else res.end(bytes);
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());
    for (const mode of ['local', 'stream']) {
      const gyp = require('node-gyp')();
      gyp.devDir = join(cwd, mode);
      gyp.opts = {
        'dist-url': `http://127.0.0.1:${server.address().port}`,
        noproxy: '127.0.0.1',
      };
      if (mode === 'local') gyp.opts.tarball = file;
      await gyp.commands.install([version]);
      const dir = join(gyp.devDir, version);
      assert.equal(await readFile(join(dir, 'node.h'), 'utf8'), 'header');
      await assert.rejects(readFile(join(dir, 'package.json')), {
        code: 'ENOENT',
      });
    }
  },
);

test(
  'stream extraction waits for trailing data and reports a late error',
  { timeout: 5000 },
  async (t) => {
    const cwd = await fixture(t);
    const file = join(cwd, 'archive.tar');
    await tar.create({ cwd, file, prefix: 'package/' }, ['package.json']);
    const archive = await readFile(file);
    let drained = false;
    async function* padded() {
      yield archive;
      await new Promise((resolve) => setImmediate(resolve));
      yield Buffer.alloc(128 * 1024);
      drained = true;
    }
    await pipeline(padded(), tar.extract({ cwd }));
    assert.equal(drained, true);
    await assert.rejects(
      pipeline(async function* () {
        yield* padded();
        throw new Error('checksum failed');
      }, tar.extract({ cwd })),
      /checksum failed/,
    );
  },
);

test('invalid input fails extraction instead of emitting success', async (t) => {
  const cwd = await fixture(t);
  const sink = tar.extract({ cwd, strict: true });
  sink.on('end', () => assert.fail('unexpected extraction success'));
  await assert.rejects(pipeline([Buffer.from('invalid archive')], sink));
});
