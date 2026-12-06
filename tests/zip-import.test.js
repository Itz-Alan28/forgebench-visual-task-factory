const test = require('node:test');
const assert = require('node:assert/strict');
const { parseZip, crc32, safeArchivePath } = require('../server/zip-import');
function makeZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const content = Buffer.from(entry.content || '', 'utf8');
    const crc = crc32(content);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034B50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(content.length, 18);
    local.writeUInt32LE(content.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, name, content);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014B50, 0);
    central.writeUInt16LE(0x0314, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(content.length, 20);
    central.writeUInt32LE(content.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(0x81A40000, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, name);
    offset += local.length + name.length + content.length;
  }
  const centralData = Buffer.concat(centralParts);
  const localData = Buffer.concat(localParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054B50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralData.length, 12);
  end.writeUInt32LE(localData.length, 16);
  return Buffer.concat([localData, centralData, end]);
}
test('extracts valid text files from a ZIP archive', () => {
  const archive = makeZip([{ name: 'demo/src/cart.js', content: 'module.exports = {};\n' }, { name: 'demo/README.md', content: '# Demo\n' }]);
  assert.deepEqual(parseZip(archive), [
    { path: 'src/cart.js', content: 'module.exports = {};\n' },
    { path: 'README.md', content: '# Demo\n' }
  ]);
});
test('rejects ZIP path traversal and absolute paths', () => {
  assert.equal(safeArchivePath('../escape.js'), null);
  assert.equal(safeArchivePath('/etc/passwd'), null);
  assert.throws(() => parseZip(makeZip([{ name: '../escape.js', content: 'bad' }])), /Unsafe ZIP path/);
});
test('rejects secret and dependency paths', () => {
  assert.equal(safeArchivePath('.env'), null);
  assert.equal(safeArchivePath('node_modules/pkg/index.js'), null);
  assert.equal(safeArchivePath('src/cart.js'), 'src/cart.js');
});
test('rejects corrupted ZIP entry payloads', () => {
  const archive = makeZip([{ name: 'src/cart.js', content: 'safe' }]);
  const damaged = Buffer.from(archive);
  damaged[41] ^= 0x01;
  assert.throws(() => parseZip(damaged), /integrity check failed/);
});
