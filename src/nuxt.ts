import {addComponent, addImports, addPluginTemplate, defineNuxtModule, resolvePath} from '@nuxt/kit'
import type {NuxtModule} from '@nuxt/schema'

import type {PlayerOptions} from './types.ts'

export interface ModuleOptions extends Omit<PlayerOptions, 'posterUrl'> {
  /** A file whose default export is the `posterUrl` function: the config itself cannot carry one to the browser. */
  posterUrl?: string
}

const praxiloop: NuxtModule<ModuleOptions> = defineNuxtModule<ModuleOptions>({
  meta: {name: 'praxiloop', configKey: 'videoLoops', compatibility: {nuxt: '>=3.13.0'}},
  async setup({posterUrl, ...options}, nuxt) {
    nuxt.options.build.transpile.push('praxiloop')
    const file = posterUrl && (await resolvePath(posterUrl))
    addPluginTemplate({
      filename: 'praxiloop.mjs',
      getContents: () =>
        [
          `import {defineNuxtPlugin} from '#imports'`,
          `import {createVideoLoops} from 'praxiloop/vue'`,
          file ? `import posterUrl from ${JSON.stringify(file)}` : 'const posterUrl = undefined',
          `const options = ${JSON.stringify(options)}`,
          `export default defineNuxtPlugin((nuxt) => {`,
          `  nuxt.vueApp.use(createVideoLoops({...options, posterUrl}))`,
          `})`,
        ].join('\n'),
    })
    addComponent({name: 'VideoLoop', export: 'VideoLoop', filePath: 'praxiloop/vue'})
    addImports({name: 'useVideoLoops', from: 'praxiloop/vue'})
  },
})

export default praxiloop
