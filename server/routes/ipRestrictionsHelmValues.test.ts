import fs from 'node:fs'
import path from 'node:path'
import { parse } from 'yaml'
import { createIpMatcher } from '../middleware/route/ipAllowListMiddleware'
import { unrestrictedPathPrefixes } from './ipRestrictions'

const helmDir = path.join(__dirname, '../../helm_deploy')

type AllowlistEnv = { groups?: string[] } & Record<string, string | string[] | undefined>

type HelmValues = {
  'generic-service': {
    ingress?: { unrestricted_paths?: string[] }
    env?: Record<string, string | boolean>
    allowlist_envs?: Record<string, AllowlistEnv>
  }
}

const readValues = (file: string): HelmValues => parse(fs.readFileSync(path.join(helmDir, file), 'utf8'))

// A custom allow-list entry ends up in ModSecurity's @ipMatch list, which needs a single valid IP or CIDR with no spaces
const ipEntryProblems = (entry: unknown): string[] => {
  if (typeof entry !== 'string' || entry === '') return ['is not a non-empty string']
  const problems: string[] = []
  if (/\s/.test(entry)) problems.push('contains whitespace')
  if (entry.includes(',')) problems.push('contains a comma')
  try {
    createIpMatcher([entry])
  } catch (error) {
    problems.push((error as Error).message)
  }
  return problems
}

// Groups are names of the central ip groups (defined in another repo, so only their shape is checked here)
const allowlistProblems = (allowlist: AllowlistEnv): string[] => {
  const { groups = [], ...customEntries } = allowlist
  const problems: string[] = []
  if (!Array.isArray(groups) || groups.some(group => typeof group !== 'string' || group === '')) {
    problems.push('groups must be a list of group names')
  }
  if ((Array.isArray(groups) ? groups.length : 0) + Object.keys(customEntries).length === 0) {
    problems.push('has no groups or custom entries')
  }
  Object.entries(customEntries).forEach(([name, entry]) => {
    ipEntryProblems(entry).forEach(problem => problems.push(`${name} ${problem}`))
  })
  return problems
}

describe('helm values for restricted routes', () => {
  const baseIngress = readValues('hmpps-manage-users/values.yaml')['generic-service'].ingress
  const envFiles = fs.readdirSync(helmDir).filter(file => /^values-.+\.yaml$/.test(file))

  describe('unrestricted_paths', () => {
    const unrestrictedPaths = baseIngress?.unrestricted_paths ?? []

    it('includes every path prefix that is unrestricted in the app', () => {
      expect(unrestrictedPaths).toEqual(expect.arrayContaining(unrestrictedPathPrefixes))
    })

    // These are mounted before the routes in app.ts, so the app never restricts them, but the ingress rule would
    it.each([
      '/sign-in',
      '/sign-out',
      '/autherror',
      '/account-details',
      '/terms',
      '/switch-account',
      '/health',
      '/info',
      '/ping',
      '/assets',
      '/favicon.ico',
    ])('includes the sign in, health or static path %s', unrestrictedPath => {
      expect(unrestrictedPaths).toContain(unrestrictedPath)
    })

    it('has only lower case paths that start with a slash and have no trailing slash', () => {
      unrestrictedPaths.forEach(unrestrictedPath => {
        expect(unrestrictedPath).toMatch(/^\/\S*[^/\s]$/)
        expect(unrestrictedPath).toEqual(unrestrictedPath.toLowerCase())
      })
    })

    it('does not exempt a restricted app feature', () => {
      const restricted = ['/manage-groups', '/manage-roles', '/crs-group-selection', '/search-with-filter-dps-users']
      restricted.forEach(restrictedPath => expect(unrestrictedPaths).not.toContain(restrictedPath))
    })
  })

  describe.each(envFiles)('%s', file => {
    const { env, allowlist_envs: allowlistEnvs } = readValues(file)['generic-service']
    const allowlist = allowlistEnvs?.RESTRICTED_ROUTES_IP_ALLOW_LIST

    it('uses central groups and valid custom entries for the IP allow-list when one is set', () => {
      if (allowlist === undefined) return
      expect(allowlistProblems(allowlist)).toEqual([])
    })

    // allowlist_envs already makes this env var, so a second definition would be a conflicting duplicate
    it('does not also set the IP allow-list in env', () => {
      expect(env?.RESTRICTED_ROUTES_IP_ALLOW_LIST).toBeUndefined()
    })

    it('only enables the app guard when there is an IP allow-list', () => {
      if (String(env?.RESTRICTED_ROUTES_ENABLED) === 'true') {
        expect(allowlist).toBeDefined()
      }
    })
  })

  it('has no IP allow-list in the base values, so an environment has to opt in', () => {
    const baseValues = readValues('hmpps-manage-users/values.yaml')['generic-service']
    expect(baseValues.allowlist_envs?.RESTRICTED_ROUTES_IP_ALLOW_LIST).toBeUndefined()
    expect(baseValues.env?.RESTRICTED_ROUTES_ENABLED).toBeUndefined()
  })

  describe('allowlistProblems', () => {
    it('accepts groups, custom entries or both', () => {
      expect(allowlistProblems({ groups: ['prisons'] })).toEqual([])
      expect(allowlistProblems({ 'my-office': '192.0.2.10/32' })).toEqual([])
      expect(allowlistProblems({ groups: ['prisons'], 'my-office': '192.0.2.10/32' })).toEqual([])
    })

    it.each([
      ['nothing', {}],
      ['an empty group list', { groups: [] }],
      ['a group that is not a name', { groups: [''] }],
      ['groups that are not a list', { groups: 'prisons' as unknown as string[] }],
      ['an invalid custom entry', { 'my-office': '192.0.2.0/33' }],
      ['a custom entry list instead of one IP', { 'my-offices': '192.0.2.1,192.0.2.2' }],
    ])('rejects %s', (_description, allowlist) => {
      expect(allowlistProblems(allowlist)).not.toEqual([])
    })
  })

  describe('ipEntryProblems', () => {
    it.each(['192.0.2.1', '198.51.100.0/24', '2001:db8::/32'])('accepts %s', entry => {
      expect(ipEntryProblems(entry)).toEqual([])
    })

    it.each([
      ['a space', '192.0.2.1 '],
      ['a comma', '192.0.2.1,198.51.100.0/24'],
      ['an empty entry', ''],
      ['a non-string', 12],
    ])('rejects %s', (_description, entry) => {
      expect(ipEntryProblems(entry)).not.toEqual([])
    })

    it.each(['not-an-ip', '192.0.2.0/33', '192.0.2.0/'])('rejects the invalid entry %s', entry => {
      expect(ipEntryProblems(entry)).not.toEqual([])
    })
  })
})
