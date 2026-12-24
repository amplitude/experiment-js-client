// Only the calls made by the locked Lerna, pacote, and node-gyp releases.
// Yarn installs the real tar under this private adapter.
const { Duplex, Readable } = require('node:stream');
const { finished } = require('node:stream/promises');
const tar = require('tar');

function create(options, files) {
  const archive = tar.create(options, files);
  return options.file ? archive : Readable.fromWeb(archive);
}

function extract(options) {
  if (options.file || options.input) return tar.extract(options);

  // node-gyp pipes through a checksum transform. Even if the archive ends
  // early, keep consuming through EOF before reporting success.
  const sink = Duplex.from(async (chunks) => {
    const source = Readable.from(chunks, { objectMode: false });
    try {
      await tar.extract({
        ...options,
        input: source.iterator({ destroyOnReturn: false }),
      });
      await finished(source.resume(), { cleanup: true });
    } finally {
      source.destroy();
    }
  });
  // pacote waits for the old extractor's 'end' event, not 'finish'.
  sink.once('finish', () => sink.emit('end'));
  return sink;
}

module.exports = { create, c: create, extract, x: extract, list: tar.list };
