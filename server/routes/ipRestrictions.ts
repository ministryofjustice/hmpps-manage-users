import paths from './paths'

export const collectPathPatterns = (node: unknown): string[] => {
  if (!node || (typeof node !== 'object' && typeof node !== 'function')) return []
  const { pattern } = node as { pattern?: unknown }
  if (typeof pattern === 'string') return [pattern]
  return Object.values(node).flatMap(collectPathPatterns)
}

// The part of a pattern before its first :param, e.g. /manage-external-users/:userId/details -> /manage-external-users
const staticPrefix = (pattern: string): string => {
  const segments = pattern.split('/').filter(segment => segment.length > 0)
  const firstParam = segments.findIndex(segment => segment.startsWith(':'))
  return `/${(firstParam === -1 ? segments : segments.slice(0, firstParam)).join('/')}`
}

const coversPath = (prefix: string, path: string): boolean => path === prefix || path.startsWith(`${prefix}/`)

// Routes mounted above the IP guard in routes/index.ts. Everything else is restricted.
const unrestrictedRoutes = [paths.externalUser]

export const unrestrictedPathPrefixes: string[] = [
  ...new Set(unrestrictedRoutes.flatMap(collectPathPatterns).map(staticPrefix)),
]
  .sort()
  .filter((prefix, _index, all) => !all.some(other => other !== prefix && coversPath(other, prefix)))

// Used for menu tiles and tests only; enforcement is by mount position in routes/index.ts
export const isUnrestrictedPath = (path: string): boolean => {
  const lowerCasePath = path.toLowerCase()
  return lowerCasePath === '/' || unrestrictedPathPrefixes.some(prefix => coversPath(prefix, lowerCasePath))
}
