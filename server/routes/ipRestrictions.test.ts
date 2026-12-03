import type { Express } from 'express'
import request from 'supertest'
import config from '../config'
import { appWithAllRoutes } from './testutils/appSetup'
import { userWithRoles } from './testutils/routerTestHelpers'
import paths from './paths'
import { collectPathPatterns, isUnrestrictedPath, unrestrictedPathPrefixes } from './ipRestrictions'

const allowedIp = '192.0.2.10'
const blockedIp = '203.0.113.9'
const blockedPageMarker = 'data-qa="ip-restricted-heading"'

// Every key of paths must be classified here, so adding a feature forces a decision on whether it is IP restricted.
// An unrestricted feature must be mounted above the IP guard in routes/index.ts and added to unrestricted_paths in the
// helm values.
const restrictedFeatures: (keyof typeof paths)[] = [
  'dpsUser',
  'emailDomains',
  'groups',
  'roles',
  'crsGroups',
  'userAllowList',
  'bulkUserRoles',
]
const unrestrictedFeatures: (keyof typeof paths)[] = ['externalUser']

const withDummyParams = (pattern: string) => pattern.replace(/:[A-Za-z]+/g, 'x')

const patternsFor = (features: (keyof typeof paths)[]) =>
  features.flatMap(feature => collectPathPatterns(paths[feature]).map(withDummyParams))

describe('IP restricted routes', () => {
  let app: Express

  beforeEach(() => {
    jest.replaceProperty(config, 'restrictedRoutes', { enabled: true, ipAllowList: ['192.0.2.0/24'] })
    app = appWithAllRoutes({ userSupplier: () => userWithRoles([]) })
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('classifies every feature in paths exactly once', () => {
    expect([...restrictedFeatures, ...unrestrictedFeatures].sort()).toEqual(Object.keys(paths).sort())
  })

  describe.each(patternsFor(restrictedFeatures))('restricted path %s', path => {
    it('shows the blocked page with a 403 from an IP that is not allowed', async () => {
      const res = await request(app).get(path).set('X-Forwarded-For', blockedIp)

      expect(res.status).toBe(403)
      expect(res.text).toContain(blockedPageMarker)
    })

    it('is not blocked from an allowed IP', async () => {
      const res = await request(app).get(path).set('X-Forwarded-For', allowedIp)

      expect(res.text).not.toContain(blockedPageMarker)
    })

    it('is not classed as unrestricted', () => {
      expect(isUnrestrictedPath(path)).toBe(false)
    })
  })

  describe.each(patternsFor(unrestrictedFeatures))('unrestricted path %s', path => {
    // Some paths only handle POST, and a few (e.g. the user root) are just URL prefixes with no route of their own
    it('is not blocked from an IP that is not allowed, for the methods the app handles', async () => {
      await Promise.all(
        (['get', 'post'] as const).map(async method => {
          const fromAllowedIp = await request(app)[method](path).set('X-Forwarded-For', allowedIp)
          if (fromAllowedIp.status === 404) return
          const fromBlockedIp = await request(app)[method](path).set('X-Forwarded-For', blockedIp)
          expect(fromBlockedIp.text).not.toContain(blockedPageMarker)
        }),
      )
    })

    it('is classed as unrestricted', () => {
      expect(isUnrestrictedPath(path)).toBe(true)
    })
  })

  it.each(['/create-external-user', '/search-external-users'])('has a handler for %s above the guard', async path => {
    const res = await request(app).get(path).set('X-Forwarded-For', blockedIp)

    expect(res.status).not.toBe(404)
    expect(res.text).not.toContain(blockedPageMarker)
  })

  it('does not block the menu from an IP that is not allowed', async () => {
    const menuService = { getBannerMessage: jest.fn().mockResolvedValue(''), getTiles: jest.fn().mockReturnValue([]) }
    const appWithMenu = appWithAllRoutes({
      services: { menuService } as never,
      userSupplier: () => userWithRoles([]),
    })

    const res = await request(appWithMenu).get('/').set('X-Forwarded-For', blockedIp)

    expect(res.status).toBe(200)
    expect(isUnrestrictedPath('/')).toBe(true)
  })

  it('blocks a POST to a restricted path from an IP that is not allowed', async () => {
    const res = await request(app)
      .post(withDummyParams(paths.dpsUser.manage.deactivate.pattern))
      .set('X-Forwarded-For', blockedIp)

    expect(res.status).toBe(403)
    expect(res.text).toContain(blockedPageMarker)
  })

  it('blocks an unknown path from an IP that is not allowed (default-deny)', async () => {
    const res = await request(app).get('/some-new-feature').set('X-Forwarded-For', blockedIp)

    expect(res.status).toBe(403)
    expect(res.text).toContain(blockedPageMarker)
  })

  it('treats a path that only shares a prefix with an unrestricted path as restricted', () => {
    expect(isUnrestrictedPath('/search-external-usersx')).toBe(false)
    expect(isUnrestrictedPath('/manage-external-users')).toBe(true)
    expect(isUnrestrictedPath('/MANAGE-EXTERNAL-USERS/abc/details')).toBe(true)
  })
})

describe('unrestrictedPathPrefixes', () => {
  it('is the static start of every externalUser path, without duplicates or paths covered by another entry', () => {
    expect(unrestrictedPathPrefixes).toEqual([
      '/create-external-user',
      '/manage-external-users',
      '/search-external-users',
    ])
  })
})

describe('IP restrictions when the guard is disabled', () => {
  it('does not block a restricted path', async () => {
    jest.replaceProperty(config, 'restrictedRoutes', { enabled: false, ipAllowList: [] })
    const app = appWithAllRoutes({ userSupplier: () => userWithRoles([]) })

    const res = await request(app).get('/search-with-filter-dps-users').set('X-Forwarded-For', blockedIp)

    expect(res.text).not.toContain(blockedPageMarker)
  })
})
