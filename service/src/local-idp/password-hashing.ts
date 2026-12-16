import crypto from 'node:crypto'
import util from 'node:util'

const pbkdf2_promise = util.promisify(crypto.pbkdf2)

/**
 * The PBKDF2 digest algorithms that can verify a password hash.
 */
export const PasswordHashDigest = Object.freeze({
  /**
   * Legacy Mage local authentication derived keys with SHA-1 and did not store the digest in the serialized hash, so
   * a serialized hash without a digest uses SHA-1.
   */
  Legacy: 'sha1',
  Current: 'sha512',
})
export type PasswordHashDigest = typeof PasswordHashDigest[keyof typeof PasswordHashDigest]

const supportedDigests: ReadonlySet<string> = new Set(Object.values(PasswordHashDigest))

export type PasswordHash = {
  salt: string
  derivedKey: string
  derivedKeyLength: number
  iterations: number
  digest: PasswordHashDigest
}

/**
 * Serialize a password hash object into a string comprising all the information
 * necessary to verify a password.  The string contains the salt, derived key,
 * derived key length, number of iterations, and digest algorithm.
 */
export function serializeHashedPassword(hashed: PasswordHash): string {
  return `${hashed.salt}::${hashed.derivedKey}::${hashed.derivedKeyLength}::${hashed.iterations}::${hashed.digest}`
}

/**
 * Deserialize a string into a password object.
 * The info is salt, derivedKey, derivedKey length, number of iterations, and digest algorithm.  A hash without a
 * digest algorithm is a {@link PasswordHashDigest.Legacy legacy} hash.
 */
export function parseHashedPassword(hashed: string): PasswordHash {
  const items = hashed.split('::')
  return {
    salt: items[0],
    derivedKey: items[1],
    derivedKeyLength: parseInt(items[2], 10),
    iterations: parseInt(items[3], 10),
    digest: (items.length > 4 ? items[4] : PasswordHashDigest.Legacy) as PasswordHashDigest,
  }
}

export type PasswordHashSpec = {
  iterations: number
  saltLength: number
  derivedKeyLength: number
}

export const defaultPasswordHashSpec = Object.freeze<PasswordHashSpec>({
  iterations: 12000,
  saltLength: 128,
  derivedKeyLength: 256,
})

export class PasswordHashUtil {

  readonly #iterations: number
  readonly #saltLength: number
  readonly #derivedKeyLength: number

  constructor(spec: Partial<PasswordHashSpec> = defaultPasswordHashSpec) {
    this.#iterations = spec.iterations || defaultPasswordHashSpec.iterations
    this.#saltLength = spec.saltLength || defaultPasswordHashSpec.saltLength
    this.#derivedKeyLength = spec.derivedKeyLength || defaultPasswordHashSpec.derivedKeyLength
  }

  /**
   * Hash a password using Node crypto's PBKDF2
   * Description here: http://en.wikipedia.org/wiki/PBKDF2
   * Number of iterations are saved in case we change the setting in the future
   */
  async hashPassword(password: string): Promise<PasswordHash> {
    const salt = crypto.randomBytes(this.#saltLength).toString('base64')
    const digest = PasswordHashDigest.Current
    const derivedKey = await pbkdf2_promise(password, salt, this.#iterations, this.#derivedKeyLength, digest)
    return {
      salt,
      iterations: this.#iterations,
      derivedKeyLength: this.#derivedKeyLength,
      derivedKey: derivedKey.toString('base64'),
      digest,
    }
  }

  /**
   * Compare a password to a password hash
   */
  async validPassword(password: string, serializedHash: string): Promise<boolean> {
    if (!serializedHash) {
      return false
    }
    const hash = parseHashedPassword(serializedHash)
    if (!hash.salt || !hash.derivedKey || !hash.iterations || !hash.derivedKeyLength || !supportedDigests.has(hash.digest)) {
      throw new Error('invalid password hash')
    }
    const testHash = await pbkdf2_promise(password, hash.salt, hash.iterations, hash.derivedKeyLength, hash.digest)
    const storedKey = Buffer.from(hash.derivedKey, 'base64')
    if (storedKey.length !== testHash.length) {
      return false
    }
    return crypto.timingSafeEqual(testHash, storedKey)
  }

  /**
   * Return true if the given hash does not use the current digest algorithm, or the iterations and derived key length
   * of this util's spec, so the password should be hashed again the next time the plain text password is available,
   * such as after a successful authentication.
   */
  needsRehash(serializedHash: string): boolean {
    const hash = parseHashedPassword(serializedHash)
    return hash.digest !== PasswordHashDigest.Current ||
      hash.iterations !== this.#iterations ||
      hash.derivedKeyLength !== this.#derivedKeyLength
  }
}

export const defaultHashUtil = new PasswordHashUtil()
