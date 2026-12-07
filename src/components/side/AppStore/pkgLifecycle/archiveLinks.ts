// JSH's zip entry API drops Unix attributes. Inspect the central directory
// before extracting an extension, while the link's original type is available.
export const ARCHIVE_LINKS = `
function checkZipModes(bytes) {
    let end = bytes.length - 22;
    const limit = Math.max(0, end - 65535);
    for (; end >= limit; end--) {
        if (bytes.readUInt32LE(end) === 0x06054b50 && end + 22 + bytes.readUInt16LE(end + 20) === bytes.length) break;
    }
    if (end < limit) throw Error("Invalid ZIP directory");
    let count = bytes.readUInt16LE(end + 10), offset = bytes.readUInt32LE(end + 16);
    if (count === 65535 || offset === 0xffffffff) {
        const uint64 = pos => bytes.readUInt32LE(pos) + bytes.readUInt32LE(pos + 4) * 0x100000000;
        const zip64 = uint64(end - 12);
        if (bytes.readUInt32LE(zip64) !== 0x06064b50) throw Error("Invalid ZIP64 directory");
        count = uint64(zip64 + 32);
        offset = uint64(zip64 + 48);
    }
    for (let i = 0; i < count; i++) {
        if (bytes.readUInt32LE(offset) !== 0x02014b50) throw Error("Invalid ZIP member");
        const type = bytes.readUInt32LE(offset + 38) >>> 28;
        if (type && type !== 8 && type !== 4) throw Error("Non-regular ZIP member");
        offset += 46 + bytes.readUInt16LE(offset + 28) + bytes.readUInt16LE(offset + 30) + bytes.readUInt16LE(offset + 32);
    }
}
`;
