import { expect, type Locator, type Page } from '@playwright/test'
import AbstractPage from './abstractPage'

export default class IpRestrictedPage extends AbstractPage {
  readonly header: Locator

  readonly menuLink: Locator

  private constructor(page: Page) {
    super(page)
    this.header = page.getByTestId('ip-restricted-heading')
    this.menuLink = this.link('Return to the menu')
  }

  static async verifyOnPage(page: Page): Promise<IpRestrictedPage> {
    const ipRestrictedPage = new IpRestrictedPage(page)
    await expect(ipRestrictedPage.header).toBeVisible()
    await expect(ipRestrictedPage.header).toHaveText('This page is not available from your network')
    return ipRestrictedPage
  }
}
