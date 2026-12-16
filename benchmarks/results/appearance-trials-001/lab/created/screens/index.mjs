import { defineScreen, ElementType } from '@rickcedwhat/playwright-smart-vision'

export const desktop = defineScreen({
  name: 'desktop',
  baseDir: './screens/desktop',
  elements: [{ name: 'appearanceLab', template: 'lab.png' }],
})

export const lab = defineScreen({
  name: 'lab',
  baseDir: './screens/lab',
  elements: [
    { name: 'chooseLoading', template: 'loading.png' },
    { name: 'chooseModern', template: 'modern.png' },
    { name: 'chooseDark', template: 'dark.png' },
    { name: 'connection', template: 'green.png' },
    {
      name: 'save',
      type: ElementType.BUTTON,
      variants: {
        ready: { template: 'ready.png', enabled: true },
        loading: { template: ['loading.classic.png', 'loading.modern.png'], enabled: false },
      },
    },
    { name: 'heading', template: ['heading.light.png', 'heading.dark.png'] },
    { name: 'projectName', template: ['project.light.png', 'project.dark.png'] },
  ],
  themes: {
    dark: { heading: 'dark', projectName: 'dark' },
    light: { heading: 'light', projectName: 'light' },
  },
})
