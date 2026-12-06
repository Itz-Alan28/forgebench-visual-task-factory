'use strict';
const { inflateRawSync } = require('node:zlib');
const MAX_ARCHIVE_BYTES = 2 * 1024 * 1024;
const MAX_ENTRIES = 160;
const MAX_TEXT_FILES = 120;
const MAX_FILE_BYTES = 250 * 1024;
const MAX_TOTAL_TEXT_BYTES = 2 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set([
  '.js', '.cjs', '.mjs', '.jsx', '.ts', '.tsx', '.py', '.java', '.go', '.rs',
  '.php', '.rb', '.cs', '.cpp', '.cc', '.c', '.json', '.jsonl', '.md', '.txt', '.html',
  '.css', '.yml', '.yaml', '.toml', '.sh', '.sql', '.xml', '.ini'
]);
function crc32(buffer) {
  let crc = 0xFFFFFFFF;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xEDB88320 & -(crc & 1));
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}
function safeArchivePath(input) {
  const value = String(input || '').replace(/\\/g, '/');
  if (!value || value.includes('\0') || value.startsWith('/') || /^[a-zA-Z]:/.test(value)) return null;
  const segments = value.split('/');
  if (segments.some((part) => !part || part === '.' || part === '..')) return null;
  if (segments.some((part) => ['node_modules', '.git'].includes(part) || part.startsWith('.env'))) return null;
  return segments.join('/');
}
function parseZip(input) {
  const data = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (data.length < 22 || data.length > MAX_ARCHIVE_BYTES) throw new Error('ZIP archive must be between 22 bytes and 2 MB.');
  const searchStart = Math.max(0, data.length - 22 - 0xFFFF);
  let eocd = -1;
  for (let offset = data.length - 22; offset >= searchStart; offset -= 1) {
    if (data.readUInt32LE(offset) === 0x06054B50) { eocd = offset; break; }
  }
  if (eocd < 0) throw new Error('Invalid ZIP: end-of-central-directory record was not found.');
  const diskNumber = data.readUInt16LE(eocd + 4);
  const centralDisk = data.readUInt16LE(eocd + 6);
  const entriesOnDisk = data.readUInt16LE(eocd + 8);
  const entryCount = data.readUInt16LE(eocd + 10);
  const centralSize = data.readUInt32LE(eocd + 12);
  const centralOffset = data.readUInt32LE(eocd + 16);
  const commentLength = data.readUInt16LE(eocd + 20);
  if (diskNumber || centralDisk || entriesOnDisk !== entryCount) throw new Error('Multi-disk ZIP archives are not supported.');
  if (entryCount > MAX_ENTRIES) throw new Error(`ZIP contains too many entries (maximum ${MAX_ENTRIES}).`);
  if (entryCount === 0 || entryCount === 0xFFFF || centralSize === 0xFFFFFFFF || centralOffset === 0xFFFFFFFF) throw new Error('Empty or ZIP64  archives are not supported.');
  if (eocd + 22 + commentLength !== data.length || centralOffset + centralSize > eocd) throw new Error('ZIP directory bounds are invalid.');
  const files = [];
  const seen = new Set();
  let totalTextBytes = 0;
  let cursor = centralOffset;
  for (let index = 0; index < entryCount; index += 1) {
    if (cursor + 46 > data.length || data.readUInt32LE(cursor) !== 0x02014B50) throw new Error('ZIP central directory is malformed.');
    const madeBy = data.readUInt16LE(cursor + 4);
    const flags = data.readUInt16LE(cursor + 8);
    const method = data.readUInt16LE(cursor + 10);
    const expectedCrc = data.readUInt32LE(cursor + 16);
    const compressedSize = data.readUInt32LE(cursor + 20);
    const uncompressedSize = data.readUInt32LE(cursor + 24);
    const nameLength = data.readUInt16LE(cursor + 28);
    const extraLength = data.readUInt16LE(cursor + 30);
    const entryCommentLength = data.readUInt16LE(cursor + 32);
    const diskStart = data.readUInt16LE(cursor + 34);
    const externalAttributes = data.readUInt32LE(cursor + 38);
    const localOffset = data.readUInt32LE(cursor + 42);
    const recordEnd = cursor + 46 + nameLength + extraLength + entryCommentLength;
    if (recordEnd > centralOffset + centralSize) throw new Error('ZIP directory entry exceeds its declared bounds.');
    if (flags & 1) throw new Error('Encrypted ZIP entries are not supported.');
    if (flags & 0x40) throw new Error('Strongly encrypted ZIP entries are not supported.');
    if (![0, 8].includes(method)) throw new Error(`Unsupported ZIP compression method: ${method}.`);
    if (diskStart !== 0 || compressedSize === 0xFFFFFFFF || uncompressedSize === 0xFFFFFFFF || localOffset === 0xFFFFFFFF) throw new  Error('Split or ZIP64 entries are not supported.');
    const nameBytes = data.subarray(cursor + 46, cursor + 46 + nameLength);
    const entryName = nameBytes.toString(flags & 0x800 ? 'utf8' : 'utf8');
    const isDirectory = entryName.endsWith('/');
    const normalizedPath = safeArchivePath(isDirectory ? entryName.slice(0, -1) : entryName);
    if (!normalizedPath) throw new Error(`Unsafe ZIP path rejected: ${entryName}`);
    if (seen.has(normalizedPath)) throw new Error(`Duplicate ZIP path: ${normalizedPath}`);
    seen.add(normalizedPath);
    const hostSystem = (madeBy >>> 8) & 0xFF;
    const unixMode = (externalAttributes >>> 16) & 0xFFFF;
    const fileType = unixMode & 0xF000;
    if (hostSystem === 3 && fileType === 0xA000) throw new Error(`Symbolic links are not accepted: ${normalizedPath}`);
    if (hostSystem === 3 && fileType && ![0x8000, 0x4000].includes(fileType)) throw new Error(`Special files are not accepted:  ${normalizedPath}`);
    if (!isDirectory) {
      if (uncompressedSize > MAX_FILE_BYTES) throw new Error(`${normalizedPath} exceeds the 250 KB per-file limit.`);
      if (compressedSize > MAX_ARCHIVE_BYTES || (compressedSize > 0 && uncompressedSize / compressedSize > 250)) throw new Error(`Suspicious  compression ratio or size for ${normalizedPath}.`);
      if (localOffset + 30 > centralOffset || data.readUInt32LE(localOffset) !== 0x04034B50) throw new Error(`Invalid local header for  ${normalizedPath}.`);
      const localFlags = data.readUInt16LE(localOffset + 6);
      const localMethod = data.readUInt16LE(localOffset + 8);
      if ((localFlags & 1) || (localFlags & 0x40) || localMethod !== method) throw new Error(`ZIP local and central headers disagree for  ${normalizedPath}.`);
      const localNameLength = data.readUInt16LE(localOffset + 26);
      const localExtraLength = data.readUInt16LE(localOffset + 28);
      const localName = data.subarray(localOffset + 30, localOffset + 30 + localNameLength).toString('utf8');
      if (localName !== entryName) throw new Error(`ZIP local and central file names disagree for ${normalizedPath}.`);
      const payloadStart = localOffset + 30 + localNameLength + localExtraLength;
      const payloadEnd = payloadStart + compressedSize;
      if (payloadEnd > centralOffset || payloadStart < localOffset) throw new Error(`ZIP payload bounds are invalid for ${normalizedPath}.`);
      const extension = normalizedPath.includes('.') ? `.${normalizedPath.split('.').pop().toLowerCase()}` : '';
      if (ALLOWED_EXTENSIONS.has(extension)) {
        const compressed = data.subarray(payloadStart, payloadEnd);
        const contentBuffer = method === 0
          ? Buffer.from(compressed)
          : inflateRawSync(compressed, { maxOutputLength: MAX_FILE_BYTES + 1 });
        if (contentBuffer.length !== uncompressedSize || crc32(contentBuffer) !== expectedCrc) throw new Error(`ZIP integrity check failed for  ${normalizedPath}.`);
        if (contentBuffer.includes(0)) throw new Error(`Binary content is not supported: ${normalizedPath}`);
        const content = contentBuffer.toString('utf8');
        if (!Buffer.from(content, 'utf8').equals(contentBuffer)) throw new Error(`Text file is not valid UTF-8: ${normalizedPath}`);
        totalTextBytes += contentBuffer.length;
        if (totalTextBytes > MAX_TOTAL_TEXT_BYTES) throw new Error('Extracted text files exceed the 2 MB total limit.');
        files.push({ path: normalizedPath, content });
        if (files.length > MAX_TEXT_FILES) throw new Error(`ZIP contains more than ${MAX_TEXT_FILES} supported text files.`);
      }
    }
    cursor = recordEnd;
  }
  if (cursor !== centralOffset + centralSize) throw new Error('ZIP central directory size does not match its entries.');
  if (!files.length) throw new Error('No supported text source files were found in the ZIP.');
  const firstSegments = files.map((file) => file.path.split('/')[0]);
  const commonRoot = firstSegments[0];
  const commonDirectory = new Set(['src', 'app', 'lib', 'test', 'tests', 'public', 'server', 'docs', 'scripts', 'packages', '.github']);
  if (!commonDirectory.has(commonRoot) && files.every((file) => file.path.startsWith(`${commonRoot}/`))) {
    return files.map((file) => ({ ...file, path: file.path.slice(commonRoot.length + 1) }));
  }
  return files;
}
module.exports = { parseZip, safeArchivePath, crc32 };
