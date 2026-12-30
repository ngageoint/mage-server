import stream from 'node:stream'

export class BufferWriteable extends stream.Writable {

  #bytes: Buffer = Buffer.alloc(0)

  constructor(opts?: stream.WritableOptions) {
    super({
      ...opts,
      write: (chunk: any, encoding: BufferEncoding, callback: (err?: any) => void) => {
        this.#bytes = Buffer.concat([ this.#bytes, chunk ])
        callback()
      }
    })
  }

  get bytes() {
    return this.#bytes
  }
}
