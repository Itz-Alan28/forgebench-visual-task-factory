'use strict';
const { deflateRawSync } = require('node:zlib');
const { crc32, safeArchivePath } = require('./zip-import');
function dosDateTime(date = new Date()) {
  const year = Math.max(1980, date.getFullYear());
  const time = ((date.getHours() & 31) << 11) | ((date.getMinutes() & 63) << 5) | (Math.floor(date.getSeconds() / 2) & 31);
  const day = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, day };
}
function createZipArchive(entries, options = {}) {
  if (!Array.isArray(entries) || entries.length < 1 || entries.length > 128) throw new Error('ZIP export needs between 1 and 128 files.');
  const date = options.date instanceof Date ? options.date : new Date();
  const stamp = dosDateTime(date);
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  let totalBytes = 0;
  const seen = new Set();
  for (const entry of entries) {
    const name = safeArchivePath(entry?.path);
    if (!name || name.endsWith('/')) throw new Error(`Unsafe ZIP export path: ${entry?.path}`);
    if (seen.has(name)) throw new Error(`Duplicate ZIP export path: ${name}`);
    seen.add(name);
    const nameBytes = Buffer.from(name, 'utf8');
    if (nameBytes.length > 0xFFFF) throw new Error('ZIP file path is too long.');
    const source = Buffer.isBuffer(entry.content) ? entry.content : Buffer.from(String(entry.content ?? ''), 'utf8');
    totalBytes += source.length;
    if (totalBytes > (options.maxTotalBytes || 10 * 1024 * 1024)) throw new Error('ZIP export exceeds the 10 MB bundle limit.');
    const compressed = deflateRawSync(source, { level: 6 });
    const checksum = crc32(source);
    const local = Buffer.alloc(30 + nameBytes.length);
    local.writeUInt32LE(0x04034B50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(8, 8); // Deflate
    local.writeUInt16LE(stamp.time, 10);
    local.writeUInt16LE(stamp.day, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(source.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    nameBytes.copy(local, 30);
    localParts.push(local, compressed);
    const central = Buffer.alloc(46 + nameBytes.length);
    central.writeUInt32LE(0x02014B50, 0);
    central.writeUInt16LE(0x0314, 4); // Unix, ZIP 2.0
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(stamp.time, 12);
    central.writeUInt16LE(stamp.day, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(source.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBytes.copy(central, 46);
    centralParts.push(central);
    offset += local.length + compressed.length;
  }
  const centralDirectory = Buffer.concat(centralParts);
  const localData = Buffer.concat(localParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054B50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(localData.length, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([localData, centralDirectory, end]);
}
module.exports = { createZipArchive };
