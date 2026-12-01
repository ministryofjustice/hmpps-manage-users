import { Router } from 'express'
import config from '../config'
import { createIpMatcher } from '../middleware/route/ipAllowListMiddleware'
import { Services } from '../services'

export default function menuRouter({ menuService }: Services): Router {
  const router = Router()
  const { enabled, ipAllowList } = config.restrictedRoutes
  const isAllowedIp = enabled ? createIpMatcher(ipAllowList) : () => true

  router.get('/', async (req, res) => {
    const { userRoles } = res.locals.user
    const message = await menuService.getBannerMessage(res.locals.user.token, userRoles)
    const ipAllowed = isAllowedIp(req.ip)
    const menuTiles = menuService.getTiles(userRoles, ipAllowed)
    const tilesHiddenForIp = !ipAllowed && menuService.getTiles(userRoles).length > menuTiles.length
    return res.render('pages/menu', { message, menuTiles, tilesHiddenForIp })
  })

  return router
}
