import { expect, test } from '@playwright/test'
import manageUsersApi from '../mockApis/manageUsersApi'
import { login, resetStubs } from '../testUtils'
import { gotoSearchPage } from '../helpers/externalUser'
import { gotoListGroups } from '../helpers/groups'
import HomePage from '../pages/homePage'
import IpRestrictedPage from '../pages/ipRestrictedPage'
import AuthRole from '../../server/interfaces/authRole'
import paths from '../../server/routes/paths'

// feature.env enables the IP guard and only allows the loopback addresses the browser connects from.
// The app trusts one proxy hop, so this header makes the app see the request as coming from another IP.
const nonAllowedIp = '203.0.113.9'

const externalUserTiles = ['maintain_auth_users_link', 'create_auth_user_link']
const restrictedTiles = ['manage_groups_link', 'create_groups_link', 'view_roles_link', 'create_roles_link']
const rolesForAllTiles = [AuthRole.MAINTAIN_OAUTH_USERS, AuthRole.ROLES_ADMIN]

const restrictedPaths = [
  paths.dpsUser.search.pattern,
  paths.emailDomains.list.pattern,
  paths.groups.list.pattern,
  paths.roles.list.pattern,
  paths.crsGroups.select.pattern,
  paths.userAllowList.search.pattern,
]

test.describe('Restricted routes', () => {
  test.beforeEach(async () => {
    await manageUsersApi.stubNotificationBannerMessage('DPSMENU', '')
  })

  test.afterEach(async () => {
    await resetStubs()
  })

  test.describe('from an allowed network', () => {
    test('shows every tile for the user and no network message', async ({ page }) => {
      await login(page, { roles: rolesForAllTiles })

      await HomePage.verifyOnPage(page)
      await expect(page.getByTestId('restricted-network-message')).not.toBeVisible()
      await Promise.all(
        [...externalUserTiles, ...restrictedTiles].map(tile => expect(page.getByTestId(tile)).toBeVisible()),
      )
    })

    test('can use a page that is restricted to approved networks', async ({ page }) => {
      const groupListPage = await gotoListGroups(page, undefined, rolesForAllTiles)

      await expect(groupListPage.header).toBeVisible()
      await expect(page.getByTestId('ip-restricted-heading')).not.toBeVisible()
    })
  })

  test.describe('from a network that is not allowed', () => {
    test.use({ extraHTTPHeaders: { 'X-Forwarded-For': nonAllowedIp } })

    test('can still sign in and shows only the tiles that are open to everyone', async ({ page }) => {
      await login(page, { roles: rolesForAllTiles })

      const homePage = await HomePage.verifyOnPage(page)
      await homePage.verifyTileCount(externalUserTiles.length)
      await Promise.all(externalUserTiles.map(tile => expect(page.getByTestId(tile)).toBeVisible()))
      await Promise.all(restrictedTiles.map(tile => homePage.verifyTileNotShown(tile)))
      await expect(page.getByTestId('restricted-network-message')).toHaveText(
        'Some functions are only available from an approved network, so they are not shown here.',
      )
    })

    test('explains why there are no tiles, rather than saying there are no admin functions', async ({ page }) => {
      await login(page, { roles: [AuthRole.ROLES_ADMIN] })

      const homePage = await HomePage.verifyOnPage(page)
      await expect(homePage.tileList).not.toBeVisible()
      await expect(homePage.noAdminFunctionsMessage).not.toBeVisible()
      await expect(page.getByTestId('restricted-network-message')).toBeVisible()
    })

    test('keeps the no admin functions message for a user who has no admin roles at all', async ({ page }) => {
      await login(page)

      const homePage = await HomePage.verifyOnPage(page)
      await expect(homePage.noAdminFunctionsMessage).toBeVisible()
      await expect(page.getByTestId('restricted-network-message')).not.toBeVisible()
    })

    test('can still use the external user pages', async ({ page }) => {
      const searchPage = await gotoSearchPage(page)

      await expect(searchPage.header).toBeVisible()
      await expect(page.getByTestId('ip-restricted-heading')).not.toBeVisible()
    })

    for (const restrictedPath of restrictedPaths) {
      test(`is blocked from ${restrictedPath} with a 403 page that links back to the menu`, async ({ page }) => {
        await login(page, { roles: rolesForAllTiles })
        await HomePage.verifyOnPage(page)

        const response = await page.goto(restrictedPath)

        expect(response?.status()).toBe(403)
        const ipRestrictedPage = await IpRestrictedPage.verifyOnPage(page)
        await ipRestrictedPage.menuLink.click()
        await HomePage.verifyOnPage(page)
      })
    }

    test('is blocked from a page that does not exist (default deny) without being signed out', async ({ page }) => {
      await login(page, { roles: [AuthRole.MAINTAIN_OAUTH_USERS] })
      await HomePage.verifyOnPage(page)

      const response = await page.goto('/not-a-real-page')

      expect(response?.status()).toBe(403)
      await IpRestrictedPage.verifyOnPage(page)
      await page.goto('/')
      await HomePage.verifyOnPage(page)
    })
  })
})
