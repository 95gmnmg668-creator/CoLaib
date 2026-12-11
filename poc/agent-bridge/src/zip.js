// Minimal ZIP reader for GitHub Actions artifacts (no dependencies).
// Supports the two methods artifact archives use: stored (0) and deflate (8). Reads the central
// directory, so it does not trust local headers for sizes. Rejects anything else instead of guessing.

import { inflateRawSync } from 'node:zlib';

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const MAX_ENTRY_BYTES = 1024 * 1024; // artifacts read here are tiny text files
const MAX_TOTAL_BYTES = 1024 * 1024; // archive-wide budget, checked before inflating each entry
const MAX_ENTRIES = 16;

export function readZip(buffer) {
  const buf = Buffer.from(buffer);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i -= 1) {
    if (buf.readUInt32LE(i) === EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('not a zip archive');
  const count = buf.readUInt16LE(eocd + 10);
  if (count > MAX_ENTRIES) throw new Error(`zip has ${count} entries; at most ${MAX_ENTRIES} allowed`);
  let total = 0;
  let offset = buf.readUInt32LE(eocd + 16);
  const files = new Map();
  for (let n = 0; n < count; n += 1) {
    if (buf.readUInt32LE(offset) !== CENTRAL) throw new Error('corrupt zip central directory');
    const method = buf.readUInt16LE(offset + 10);
    const compressed = buf.readUInt32LE(offset + 20);
    const size = buf.readUInt32LE(offset + 24);
    const nameLength = buf.readUInt16LE(offset + 28);
    const extraLength = buf.readUInt16LE(offset + 30);
    const commentLength = buf.readUInt16LE(offset + 32);
    const localOffset = buf.readUInt32LE(offset + 42);
    const name = buf.toString('utf8', offset + 46, offset + 46 + nameLength);
    offset += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith('/')) continue;
    if (size > MAX_ENTRY_BYTES) throw new Error(`zip entry ${name} too large`);
    total += size;
    if (total > MAX_TOTAL_BYTES) throw new Error('zip expands beyond the archive-wide size budget');
    if (buf.readUInt32LE(localOffset) !== LOCAL) throw new Error('corrupt zip local header');
    const dataStart = localOffset + 30 + buf.readUInt16LE(localOffset + 26) + buf.readUInt16LE(localOffset + 28);
    const raw = buf.subarray(dataStart, dataStart + compressed);
    let data;
    if (method === 0) data = raw;
    else if (method === 8) data = inflateRawSync(raw, { maxOutputLength: size });
    else throw new Error(`unsupported zip method ${method} for ${name}`);
    if (data.length !== size) throw new Error(`zip entry ${name} has the wrong size`);
    files.set(name, data);
  }
  return files;
}
