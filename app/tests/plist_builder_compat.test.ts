// Windows packager dependencies consume plist through CommonJS. Remove this
// override and test when upstream supports a fixed plist release itself.
import { describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

describe('Windows build dependency plist compatibility', () => {
  it('exposes the XML parser and builder to CommonJS consumers', () => {
    const plist = require('plist') as { build: (x: object) => string; parse: (s: string) => unknown }
    const original = { CFBundleIdentifier: 'example.test', enabled: true, values: ['value', 3] }
    expect(plist.parse(plist.build(original))).toEqual(original)
  })

  it('loads the CommonJS builder and signing dependencies', () => {
    expect(() => require('app-builder-lib/out/util/plist')).not.toThrow()
    expect(() => require('@electron/osx-sign')).not.toThrow()
  })
})
