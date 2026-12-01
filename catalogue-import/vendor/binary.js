class Bytes extends Uint8Array {
  static from(value) {
    return new Bytes(value);
  }

  readUIntLE(offset, size) {
    if (offset < 0 || size < 1 || offset + size > this.length) throw new RangeError('Invalid byte range');
    let value = 0;
    for (let i = size - 1; i >= 0; i--) value = value * 256 + this[offset + i];
    return value;
  }

  readUInt16LE(offset) { return this.readUIntLE(offset, 2); }

  readUIntBE(offset, size) {
    if (offset < 0 || size < 1 || offset + size > this.length) throw new RangeError('Invalid byte range');
    let value = 0;
    for (let i = 0; i < size; i++) value = value * 256 + this[offset + i];
    return value;
  }

  toString(encoding) {
    if (encoding !== 'hex') throw new TypeError('Expected hexadecimal encoding');
    return Array.from(this, byte => byte.toString(16).padStart(2, '0')).join('');
  }
}

export { Bytes as Buffer };
