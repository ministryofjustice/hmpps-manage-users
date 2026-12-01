import { Router } from 'express'

import config from '../config'
import ipAllowListMiddleware from '../middleware/route/ipAllowListMiddleware'
import type { Services } from '../services'
import menuRouter from './menuRouter'
import dpsUserRouter from './dpsUser'
import emailDomainsRouter from './emailDomains'
import groupsRouter from './groups'
import rolesRouter from './roles'
import crsGroupsRouter from './crsGroups'
import externalUserRouter from './externalUser'
import userAllowListRouter from './userAllowList'
import bulkUserRolesRouter from './bulkUserRoles'

export default function routes(services: Services): Router {
  const router = Router()

  // Routers mounted above the IP guard are open to everyone. If one is added or moved here, update
  // unrestrictedRoutes in ipRestrictions.ts and ingress.unrestricted_paths in the helm values (see their tests).
  router.use(menuRouter(services))
  router.use(externalUserRouter(services))

  // Default-deny: every router mounted below this line is only available from the allowed IPs
  router.use(ipAllowListMiddleware(config.restrictedRoutes))

  router.use(dpsUserRouter(services))
  router.use(emailDomainsRouter(services))
  router.use(groupsRouter(services))
  router.use(rolesRouter(services))
  router.use(crsGroupsRouter(services))
  router.use(userAllowListRouter(services))
  router.use(bulkUserRolesRouter(services))

  return router
}
