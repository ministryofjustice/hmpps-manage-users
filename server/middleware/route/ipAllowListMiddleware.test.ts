import type { NextFunction, Request, Response } from 'express'
import ipAllowListMiddleware, { createIpMatcher } from './ipAllowListMiddleware'

const allowed = ['192.0.2.5', '198.51.100.0/24', '2001:db8::/32']

describe('createIpMatcher', () => {
  const matches = createIpMatcher(allowed)

  it.each([
    ['an exact IPv4 address', '192.0.2.5'],
    ['an IPv4 address in a range', '198.51.100.200'],
    ['an IPv6 address in a range', '2001:db8:1::1'],
    ['an IPv4-mapped IPv6 address of an exact IPv4 entry', '::ffff:192.0.2.5'],
    ['an IPv4-mapped IPv6 address in an IPv4 range', '::ffff:198.51.100.9'],
  ])('allows %s', (_description, ip) => {
    expect(matches(ip)).toBe(true)
  })

  it.each([
    ['an IPv4 address outside every entry', '192.0.2.6'],
    ['an IPv4 address next to a range', '198.51.101.1'],
    ['an IPv6 address outside every range', '2001:db9::1'],
    ['an IPv4-mapped IPv6 address that is not allowed', '::ffff:203.0.113.1'],
    ['a missing address', undefined],
    ['an empty address', ''],
    ['something that is not an IP', 'not-an-ip'],
  ])('blocks %s', (_description, ip) => {
    expect(matches(ip)).toBe(false)
  })

  it('blocks everything when the list is empty', () => {
    expect(createIpMatcher([])('192.0.2.5')).toBe(false)
  })

  it.each(['not-an-ip', '192.0.2.5/33', '2001:db8::/129', '192.0.2.0/-1', '192.0.2.0/24/8', '192.0.2.0/', '192.0.2'])(
    'throws for the invalid entry %s',
    entry => {
      expect(() => createIpMatcher([entry])).toThrow(/allow-list entry/)
    },
  )
})

describe('ipAllowListMiddleware', () => {
  const next = jest.fn() as jest.MockedFunction<NextFunction>
  const render = jest.fn()
  const status = jest.fn()
  const res = { locals: { user: { username: 'user1' } }, status, render } as unknown as Response

  const request = (ip?: string) => ({ ip, method: 'GET', originalUrl: '/search-with-filter-dps-users' }) as Request

  beforeEach(() => {
    status.mockReturnValue(res)
  })

  afterEach(() => {
    jest.resetAllMocks()
  })

  it('lets an allowed IP through', () => {
    ipAllowListMiddleware({ enabled: true, ipAllowList: allowed })(request('198.51.100.7'), res, next)

    expect(next).toHaveBeenCalledWith()
    expect(render).not.toHaveBeenCalled()
  })

  it.each(['203.0.113.1', undefined, 'not-an-ip'])('renders the blocked page with a 403 for %s', ip => {
    ipAllowListMiddleware({ enabled: true, ipAllowList: allowed })(request(ip), res, next)

    expect(status).toHaveBeenCalledWith(403)
    expect(render).toHaveBeenCalledWith('pages/ipRestricted')
    expect(next).not.toHaveBeenCalled()
  })

  it('lets everything through when disabled, even for an IP that is not allowed', () => {
    ipAllowListMiddleware({ enabled: false, ipAllowList: allowed })(request('203.0.113.1'), res, next)

    expect(next).toHaveBeenCalledWith()
    expect(render).not.toHaveBeenCalled()
  })

  it.each([
    { description: 'an empty list', ipAllowList: [] },
    { description: 'an invalid list', ipAllowList: ['192.0.2.5', 'oops'] },
  ])('lets everything through when disabled with $description', ({ ipAllowList }) => {
    ipAllowListMiddleware({ enabled: false, ipAllowList })(request('203.0.113.1'), res, next)

    expect(next).toHaveBeenCalledWith()
    expect(render).not.toHaveBeenCalled()
  })

  it('throws at startup when enabled with an empty list', () => {
    expect(() => ipAllowListMiddleware({ enabled: true, ipAllowList: [] })).toThrow(/must not be empty/)
  })

  it('throws at startup for an invalid entry when enabled', () => {
    expect(() => ipAllowListMiddleware({ enabled: true, ipAllowList: ['192.0.2.5', 'oops'] })).toThrow(
      /allow-list entry/,
    )
  })
})
