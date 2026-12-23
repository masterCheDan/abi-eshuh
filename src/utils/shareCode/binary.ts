/**
 * 分享码 v6 紧凑二进制原语：varint、zigzag、紧凑数值、UTF-8 字符串、CRC-32 与严格边界读写。
 * 所有读取操作均执行边界与规范性校验，防止截断、越界分配与恶意畸形载荷。
 */

const utf8Encoder = new TextEncoder()
const utf8Decoder = new TextDecoder('utf-8', { fatal: true })

export class BinaryDecodeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BinaryDecodeError'
  }
}

/* ── CRC-32 (IEEE 802.3) ── */

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    }
    table[i] = c >>> 0
  }
  return table
})()

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

/* ── Base64 (chunked, strict validation) ── */

const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/

export function bytesToBase64(bytes: Uint8Array): string {
  const chunks: string[] = []
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length))
    chunks.push(String.fromCharCode(...sub))
  }
  return btoa(chunks.join(''))
}

export function base64ToBytes(input: string, maxEncodedLength: number, maxDecodedBytes: number): Uint8Array | null {
  if (typeof input !== 'string') return null
  const trimmed = input.trim()
  if (!trimmed || trimmed.length > maxEncodedLength) return null
  if (trimmed.length % 4 !== 0 || !BASE64_PATTERN.test(trimmed)) return null
  try {
    const binary = atob(trimmed)
    if (binary.length > maxDecodedBytes) return null
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i)
    }
    return bytes
  } catch {
    return null
  }
}

/* ── ByteWriter ── */

export class ByteWriter {
  private readonly out: number[] = []
  private readonly f64Buf = new ArrayBuffer(8)
  private readonly f64View = new DataView(this.f64Buf)
  private readonly f64Bytes = new Uint8Array(this.f64Buf)

  writeByte(value: number): void {
    this.out.push(value & 0xff)
  }

  writeBytes(bytes: Uint8Array): void {
    for (let i = 0; i < bytes.length; i++) {
      this.out.push(bytes[i])
    }
  }

  writeUint32BE(value: number): void {
    this.out.push(
      (value >>> 24) & 0xff,
      (value >>> 16) & 0xff,
      (value >>> 8) & 0xff,
      value & 0xff,
    )
  }

  /** Unsigned LEB128 varint (supports 0 .. Number.MAX_SAFE_INTEGER without 32-bit truncation). */
  writeUvarint(value: number): void {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new Error(`Invalid uvarint value: ${value}`)
    }
    let v = value
    while (v >= 0x80) {
      this.out.push((v % 0x80) | 0x80)
      v = Math.floor(v / 0x80)
    }
    this.out.push(v)
  }

  /** Signed ZigZag + LEB128 varint. */
  writeSvarint(value: number): void {
    if (!Number.isSafeInteger(value)) {
      throw new Error(`Invalid svarint value: ${value}`)
    }
    // ZigZag: 0 -> 0, -1 -> 1, 1 -> 2, -2 -> 3, ...
    const encoded = value >= 0 ? value * 2 : (-value) * 2 - 1
    if (!Number.isSafeInteger(encoded)) {
      throw new Error(`Signed varint out of safe range: ${value}`)
    }
    this.writeUvarint(encoded)
  }

  /** Compact number: 0x00 + uvarint for non-negative safe integers, 0x01 + float64 BE otherwise. */
  writeCompactNumber(value: number): void {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(`Invalid finite number: ${value}`)
    }
    if (Number.isSafeInteger(value) && value >= 0) {
      this.writeByte(0x00)
      this.writeUvarint(value)
    } else {
      this.writeByte(0x01)
      this.f64View.setFloat64(0, value, false)
      this.writeBytes(this.f64Bytes)
    }
  }

  writeString(value: string, maxBytes: number): void {
    const encoded = utf8Encoder.encode(value)
    if (encoded.length > maxBytes) {
      throw new Error(`String exceeds max byte length (${encoded.length} > ${maxBytes})`)
    }
    this.writeUvarint(encoded.length)
    this.writeBytes(encoded)
  }

  toUint8Array(): Uint8Array {
    return Uint8Array.from(this.out)
  }
}

/* ── ByteReader ── */

export class ByteReader {
  private pos: number
  private readonly end: number
  private readonly bytes: Uint8Array
  private readonly view: DataView

  constructor(bytes: Uint8Array, start = 0, end = bytes.length) {
    this.bytes = bytes
    this.pos = start
    this.end = end
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  }

  get offset(): number {
    return this.pos
  }

  get remaining(): number {
    return this.end - this.pos
  }

  private ensure(count: number): void {
    if (count < 0 || this.pos + count > this.end) {
      throw new BinaryDecodeError('Unexpected end of binary payload')
    }
  }

  readByte(): number {
    this.ensure(1)
    return this.bytes[this.pos++]
  }

  readUint32BE(): number {
    this.ensure(4)
    const val = this.view.getUint32(this.pos, false)
    this.pos += 4
    return val
  }

  /** Unsigned LEB128 varint (rejects overlong/non-canonical encodings and >53-bit overflow). */
  readUvarint(): number {
    let result = 0
    let multiplier = 1
    for (let i = 0; i < 8; i++) {
      const byte = this.readByte()
      const low = byte & 0x7f
      // Reject overlong trailing zero byte (e.g. 0x80 0x00)
      if (i > 0 && byte === 0) {
        throw new BinaryDecodeError('Non-canonical overlong varint')
      }
      const next = result + low * multiplier
      if (!Number.isSafeInteger(next)) {
        throw new BinaryDecodeError('Varint exceeds safe integer range')
      }
      result = next
      if ((byte & 0x80) === 0) {
        return result
      }
      multiplier *= 128
    }
    throw new BinaryDecodeError('Varint too long')
  }

  readSvarint(): number {
    const encoded = this.readUvarint()
    if (encoded % 2 === 0) {
      return encoded / 2
    }
    return -((encoded + 1) / 2)
  }

  readCompactNumber(): number {
    const tag = this.readByte()
    if (tag === 0x00) {
      return this.readUvarint()
    }
    if (tag === 0x01) {
      this.ensure(8)
      const val = this.view.getFloat64(this.pos, false)
      this.pos += 8
      if (!Number.isFinite(val)) {
        throw new BinaryDecodeError('Non-finite float64 in payload')
      }
      return val
    }
    throw new BinaryDecodeError(`Invalid compact number tag: ${tag}`)
  }

  readString(maxBytes: number): string {
    const len = this.readUvarint()
    if (len > maxBytes) {
      throw new BinaryDecodeError(`String length ${len} exceeds limit ${maxBytes}`)
    }
    this.ensure(len)
    const slice = this.bytes.subarray(this.pos, this.pos + len)
    this.pos += len
    try {
      return utf8Decoder.decode(slice)
    } catch {
      throw new BinaryDecodeError('Invalid UTF-8 string in payload')
    }
  }

  assertEof(): void {
    if (this.pos !== this.end) {
      throw new BinaryDecodeError(`Trailing bytes in payload: ${this.end - this.pos}`)
    }
  }
}
