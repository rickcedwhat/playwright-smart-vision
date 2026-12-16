import { createFixture, Strategies } from '@rickcedwhat/playwright-smart-vision'
import { desktop, crm, customer } from '../screens/crm.mjs'

const test = createFixture()
test.use({ actionStrategies: { fill: Strategies.Fill.clearAndType() } })

test('Save activates on first name entry and resets after Saving', async ({ page, vision }) => {
  await page.goto('/')
  await vision.screen(desktop).element('crm').dblclick()
  await vision.screen(crm).element('newCustomer').click()

  const form = vision.screen(customer)
  const save = form.element('save')
  const firstName = form.element('firstName')
  await save.toHaveVariant('disabled')
  await firstName.fill('Ada')
  await firstName.toHaveValue('Ada')
  await save.toBeEnabled()
  await save.click()
  await save.toHaveVariant('saving')
  await save.toHaveVariant('disabled')
})
