/** Buffer de bytes little-endian com helpers para montar formatos binários. */
export class ByteWriter {
  private buf: number[] = [];

  get length(): number {
    return this.buf.length;
  }

  u8(v: number): this {
    this.buf.push(v & 0xff);
    return this;
  }

  u16(v: number): this {
    return this.u8(v).u8(v >> 8);
  }

  u32(v: number): this {
    return this.u8(v).u8(v >> 8).u8(v >> 16).u8(v >>> 24);
  }

  u64(v: bigint | number): this {
    let n = BigInt.asUintN(64, BigInt(v));
    for (let i = 0; i < 8; i++) {
      this.u8(Number(n & 0xffn));
      n >>= 8n;
    }
    return this;
  }

  bytes(data: ArrayLike<number>): this {
    for (let i = 0; i < data.length; i++) this.u8(data[i]!);
    return this;
  }

  zeros(count: number): this {
    for (let i = 0; i < count; i++) this.buf.push(0);
    return this;
  }

  /** String ASCII terminada em zero. */
  cstr(s: string): this {
    for (let i = 0; i < s.length; i++) this.u8(s.charCodeAt(i));
    return this.u8(0);
  }

  /** Preenche com zeros até o comprimento ser múltiplo de `alignment`. */
  align(alignment: number): this {
    while (this.buf.length % alignment !== 0) this.buf.push(0);
    return this;
  }

  patch32(offset: number, v: number): void {
    this.buf[offset] = v & 0xff;
    this.buf[offset + 1] = (v >> 8) & 0xff;
    this.buf[offset + 2] = (v >> 16) & 0xff;
    this.buf[offset + 3] = (v >>> 24) & 0xff;
  }

  toUint8Array(): Uint8Array {
    return Uint8Array.from(this.buf);
  }
}

/** Codifica uma string como UTF-16LE terminada em zero (para APIs "W" do Windows). */
export const utf16z = (s: string): Uint8Array => Uint8Array.from(Buffer.from(s + "\0", "utf16le"));

export const alignUp = (value: number, alignment: number): number =>
  Math.ceil(value / alignment) * alignment;
