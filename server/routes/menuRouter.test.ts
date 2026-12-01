import type { Express } from 'express'
import request from 'supertest'
import config from '../config'
import { appWithAllRoutes } from './testutils/appSetup'
import { userWithRoles } from './testutils/routerTestHelpers'
import AuthRole from '../interfaces/authRole'
import { HttpStatusCode } from '../utils/utils'

const menuService = { getBannerMessage: jest.fn(), getTiles: jest.fn() }

let app: Express

const appWithMenu = () =>
  appWithAllRoutes({
    services: { menuService } as never,
    userSupplier: () => userWithRoles([AuthRole.MAINTAIN_ACCESS_ROLES]),
  })

beforeEach(() => {
  menuService.getBannerMessage.mockResolvedValue('')
  menuService.getTiles.mockReturnValue([])
  app = appWithMenu()
})

afterEach(() => {
  jest.restoreAllMocks()
  jest.resetAllMocks()
})

describe('GET menu', () => {
  it('renders the menu using the user roles', async () => {
    const res = await request(app).get('/')

    expect(res.status).toBe(HttpStatusCode.OK)
    expect(res.text).toContain('Manage user accounts')
    expect(menuService.getBannerMessage).toHaveBeenCalledWith(expect.any(String), ['MAINTAIN_ACCESS_ROLES'])
    expect(menuService.getTiles).toHaveBeenCalledWith(['MAINTAIN_ACCESS_ROLES'], true)
    expect(res.text).not.toContain('data-qa="restricted-network-message"')
  })

  it('shows the banner message when there is one', async () => {
    menuService.getBannerMessage.mockResolvedValue('Planned maintenance tonight')

    const res = await request(app).get('/')

    expect(res.text).toContain('data-qa="banner-message"')
    expect(res.text).toContain('Planned maintenance tonight')
  })

  it('shows a message when the user has no admin functions', async () => {
    const res = await request(app).get('/')

    expect(res.text).toContain('data-qa="no-admin-functions-message"')
  })

  describe('when the IP allow-list is enabled', () => {
    const allTiles = [{ title: 'Search', description: 'Search', href: '/search-with-filter-dps-users', dataQa: 'a' }]
    const unrestrictedTiles = [{ title: 'Ext', description: 'Ext', href: '/search-external-users', dataQa: 'b' }]

    beforeEach(() => {
      jest.replaceProperty(config, 'restrictedRoutes', { enabled: true, ipAllowList: ['192.0.2.0/24'] })
      app = appWithMenu()
    })

    it('asks for every tile and shows no note when the request is from an allowed IP', async () => {
      menuService.getTiles.mockReturnValue(allTiles)

      const res = await request(app).get('/').set('X-Forwarded-For', '192.0.2.10')

      expect(menuService.getTiles).toHaveBeenCalledTimes(1)
      expect(menuService.getTiles).toHaveBeenCalledWith(['MAINTAIN_ACCESS_ROLES'], true)
      expect(res.text).not.toContain('data-qa="restricted-network-message"')
    })

    it('asks for the unrestricted tiles and shows a note when tiles were hidden', async () => {
      menuService.getTiles.mockImplementation((_roles: string[], ipAllowed = true) =>
        ipAllowed ? [...unrestrictedTiles, ...allTiles] : unrestrictedTiles,
      )

      const res = await request(app).get('/').set('X-Forwarded-For', '203.0.113.9')

      expect(res.status).toBe(HttpStatusCode.OK)
      expect(menuService.getTiles).toHaveBeenCalledWith(['MAINTAIN_ACCESS_ROLES'], false)
      expect(res.text).toContain('data-qa="restricted-network-message"')
      expect(res.text).toContain('Ext')
    })

    it('shows no note when nothing was hidden', async () => {
      menuService.getTiles.mockReturnValue(unrestrictedTiles)

      const res = await request(app).get('/').set('X-Forwarded-For', '203.0.113.9')

      expect(res.text).not.toContain('data-qa="restricted-network-message"')
    })

    it('shows the note instead of the no admin functions message when every tile was hidden', async () => {
      menuService.getTiles.mockImplementation((_roles: string[], ipAllowed = true) => (ipAllowed ? allTiles : []))

      const res = await request(app).get('/').set('X-Forwarded-For', '203.0.113.9')

      expect(res.text).toContain('data-qa="restricted-network-message"')
      expect(res.text).not.toContain('data-qa="no-admin-functions-message"')
    })
  })

  it('shows every tile when the IP allow-list is disabled, whatever the IP', async () => {
    jest.replaceProperty(config, 'restrictedRoutes', { enabled: false, ipAllowList: [] })
    app = appWithMenu()

    await request(app).get('/').set('X-Forwarded-For', '203.0.113.9')

    expect(menuService.getTiles).toHaveBeenCalledWith(['MAINTAIN_ACCESS_ROLES'], true)
  })
})
