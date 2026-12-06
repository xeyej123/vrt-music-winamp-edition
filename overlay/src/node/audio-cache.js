const fs = require('fs');
const os = require('os');
const path = require('path');
const { pipeline, Transform } = require('stream');
const { promisify } = require('util');
const axios = require('axios');

const transfer = promisify(pipeline);
const MAX_TRACK_BYTES = 192 * 1024 * 1024;
const MAX_IDLE_FILES = 2;
const NETWORK_TIMEOUT_MS = 8000;
const DOWNLOAD_DEADLINE_MS = 35000;

function requestedRange(header, size) {
  if (!header) return { start: 0, end: size - 1, partial: false };
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || end < start) return null;
  return { start, end, partial: true };
}

function createAudioCache(resolveUrl, request = axios, timings = {}) {
  const networkTimeout = timings.networkTimeout ?? NETWORK_TIMEOUT_MS;
  const deadlineMs = timings.deadline ?? DOWNLOAD_DEADLINE_MS;
  const entries = new Map();
  const pendingDownloads = new Set();
  let directory;
  let serial = 0;
  let closed = false;
  let warming;

  function remove(entry) {
    entries.delete(entry.id);
    if (entry.file) void fs.promises.unlink(entry.file).catch(() => {});
  }

  function trim() {
    const idle = [...entries.values()].filter(entry => entry.ready && !entry.readers);
    while (idle.length > MAX_IDLE_FILES) remove(idle.shift());
  }

  async function download(entry) {
    if (!directory) directory = fs.promises.mkdtemp(path.join(os.tmpdir(), 'vrt-audio-'));
    entry.file = path.join(await directory, (++serial) + '.mp3');
    let lastError;
    for (let attempt = 0; attempt < 2 && !closed && !entry.cancelled; attempt++) {
      const cancel = axios.CancelToken.source();
      entry.cancel = cancel.cancel;
      const deadline = setTimeout(() => cancel.cancel('Audio transfer timed out'), deadlineMs);
      let idle;
      function resetIdle() {
        clearTimeout(idle);
        idle = setTimeout(() => cancel.cancel('Audio download stalled'), networkTimeout);
      }
      try {
        const url = await resolveUrl(entry.id);
        const response = await request({
          url, responseType: 'stream', timeout: networkTimeout, cancelToken: cancel.token,
          headers: { 'Accept-Encoding': 'identity' },
        });
        resetIdle();
        const expected = Number(response.headers['content-length']);
        let received = 0;
        const count = new Transform({
          transform(chunk, _, done) {
            resetIdle();
            received += chunk.length;
            done(received > MAX_TRACK_BYTES ? new Error('Audio exceeds cache limit') : null, chunk);
          },
        });
        await transfer(response.data, count, fs.createWriteStream(entry.file));
        if (!received || (expected > 0 && received !== expected)) throw new Error('Incomplete audio');
        entry.ready = true;
        return { file: entry.file, size: received };
      } catch (error) {
        lastError = error;
        await fs.promises.unlink(entry.file).catch(() => {});
      } finally {
        clearTimeout(deadline);
        clearTimeout(idle);
        entry.cancel = null;
      }
    }
    throw lastError || new Error('Audio cache closed');
  }

  function get(id) {
    let entry = entries.get(id);
    if (entry) {
      entries.delete(id);
      entries.set(id, entry);
      return entry;
    }
    entry = { id, readers: 0 };
    entries.set(id, entry);
    entry.data = download(entry);
    pendingDownloads.add(entry.data);
    entry.data.then(() => {
      pendingDownloads.delete(entry.data);
      trim();
    }, () => {
      pendingDownloads.delete(entry.data);
      if (entries.get(id) === entry) remove(entry);
    });
    return entry;
  }

  function prefetch(id) {
    if (!id || closed || warming || entries.has(id)) return;
    const entry = get(id);
    warming = entry;
    entry.data.then(clear, clear);
    function clear() { if (warming === entry) warming = null; }
  }

  async function serve(id, req, res) {
    if (closed) throw new Error('Audio cache closed');
    const entry = get(id);
    entry.readers++;
    let released = false;
    function release() {
      if (released) return;
      released = true;
      entry.readers--;
      if (!entry.readers && !entry.ready && warming !== entry) {
        entry.cancelled = true;
        entry.cancel?.('Player closed the request');
        if (entries.get(id) === entry) entries.delete(id);
      }
      trim();
    }
    res.once('close', release);
    try {
      const { file, size } = await entry.data;
      if (res.destroyed) return;
      const range = requestedRange(req.headers.range, size);
      if (!range) {
        res.writeHead(416, { 'Content-Range': 'bytes */' + size }).end();
        return;
      }
      const { start, end, partial } = range;
      const headers = {
        'Content-Type': 'audio/mpeg',
        'Content-Length': end - start + 1,
        'Accept-Ranges': 'bytes',
      };
      if (partial) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size;
      const source = req.method === 'HEAD' ? null : fs.createReadStream(file, { start, end });
      res.writeHead(partial ? 206 : 200, headers);
      if (source) await transfer(source, res);
      else res.end();
    } finally { release(); }
  }

  function close() {
    closed = true;
    entries.forEach(entry => {
      entry.cancelled = true;
      entry.cancel?.('Audio cache closed');
    });
    entries.clear();
    if (directory) return Promise.allSettled([...pendingDownloads])
      .then(() => directory)
      .then(async folder => {
        const files = await fs.promises.readdir(folder);
        await Promise.allSettled(files.map(name => fs.promises.unlink(path.join(folder, name))));
        await fs.promises.rmdir(folder);
      })
      .catch(() => {});
  }

  return { serve, prefetch, close };
}

module.exports = { createAudioCache };
