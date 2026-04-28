import writeFileAtomic from 'write-file-atomic'

export class StoreWriteError extends Error {
  readonly code = 'STORAGE_WRITE_FAILED' as const
  declare readonly cause: string

  constructor(message: string, cause: string) {
    super(message, { cause })
    this.name = 'StoreWriteError'
  }
}

export function writeJsonSync(filePath: string, value: unknown): void {
  writeFileAtomic.sync(filePath, JSON.stringify(value, null, 2), 'utf8')
}
