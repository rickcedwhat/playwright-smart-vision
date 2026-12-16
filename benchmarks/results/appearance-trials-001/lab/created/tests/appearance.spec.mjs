import { createFixture } from '@rickcedwhat/playwright-smart-vision'
import { desktop, lab } from '../screens/index.mjs'

const test = createFixture()

test('Appearance Lab shows a green connection, both loading labels and a complete dark preview', async ({ page, vision }) => {
  await page.goto('/')
  await vision.screen(desktop).element('appearanceLab').dblclick()

  const preview = vision.screen(lab)
  await preview.element('connection').toHaveAppearance('green')

  const save = preview.element('save')
  await preview.element('chooseLoading').click()
  await save.toHaveVariant('loading')
  await save.toHaveAppearance('classic')

  await preview.element('chooseModern').click()
  await save.toHaveVariant('loading')
  await save.toHaveAppearance('modern')

  await preview.element('chooseDark').click()
  await preview.toHaveTheme('dark')
})
