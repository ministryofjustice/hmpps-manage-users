import { BlockList, isIP } from 'node:net'
import { RequestHandler } from 'express'
import logger from '../../../logger'

export type IpMatcher = (ip?: string) => boolean

const maxPrefixLength = { ipv4: 32, ipv6: 128 }

const addressFamily = (address: string): 'ipv4' | 'ipv6' | undefined => {
  const version = isIP(address)
  if (version === 4) return 'ipv4'
  if (version === 6) return 'ipv6'
  return undefined
}

// Accepts bare IPs and CIDR ranges and throws on anything else, so a bad list fails at startup
export const createIpMatcher = (entries: string[]): IpMatcher => {
  const blockList = new BlockList()
  entries.forEach(entry => {
    const [address, prefix, ...rest] = entry.split('/')
    const family = addressFamily(address)
    if (!family || rest.length > 0) {
      throw new Error(`Invalid IP allow-list entry: '${entry}'`)
    }
    if (prefix === undefined) {
      blockList.addAddress(address, family)
      return
    }
    if (!/^\d{1,3}$/.test(prefix) || Number(prefix) > maxPrefixLength[family]) {
      throw new Error(`Invalid prefix length in IP allow-list entry: '${entry}'`)
    }
    blockList.addSubnet(address, Number(prefix), family)
  })

  return ip => {
    if (!ip) return false
    const family = addressFamily(ip)
    // ::ffff:a.b.c.d is checked as ipv6, which is what lets it match an IPv4 rule
    return family !== undefined && blockList.check(ip, family)
  }
}

export default function ipAllowListMiddleware({
  enabled,
  ipAllowList,
}: {
  enabled: boolean
  ipAllowList: string[]
}): RequestHandler {
  const isAllowed = createIpMatcher(ipAllowList)

  if (!enabled) {
    return (_req, _res, next) => next()
  }
  if (ipAllowList.length === 0) {
    throw new Error('RESTRICTED_ROUTES_IP_ALLOW_LIST must not be empty when RESTRICTED_ROUTES_ENABLED is true')
  }

  return (req, res, next) => {
    if (isAllowed(req.ip)) {
      return next()
    }
    logger.warn(`Blocked ${req.method} ${req.originalUrl} for ${res.locals.user?.username} from ${req.ip}`)
    // Rendered directly: errorHandler signs the user out on a 403
    return res.status(403).render('pages/ipRestricted')
  }
}
