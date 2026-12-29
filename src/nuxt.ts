import {addComponent, addImports, addPluginTemplate, defineNuxtModule, resolvePath} from '@nuxt/kit'
import type {NuxtModule} from '@nuxt/schema'

import type {PlayerOptions} from './types.ts'

const FUNCTIONS = ['posterUrl', 'pickSource', 'distance'] as const
type FunctionOption = (typeof FUNCTIONS)[number]

/** Each option that is a function takes a file with it as default export: a config cannot carry one to the browser. */
export interface ModuleOptions
  extends Omit<PlayerOptions, FunctionOption>, Partial<Record<FunctionOption, string>> {}

const praxi: NuxtModule<ModuleOptions> = defineNuxtModule<ModuleOptions>({
  meta: {name: 'praxi', configKey: 'praxi', compatibility: {nuxt: '>=3.13.0'}},
  async setup({posterUrl, pickSource, distance, ...options}, nuxt) {
    nuxt.options.build.transpile.push('@brun-network/praxi')
    const given = {posterUrl, pickSource, distance}
    const imports: string[] = []
    const names: string[] = []
    for (const name of FUNCTIONS) {
      const path = given[name]
      if (!path) continue
      imports.push(`import ${name} from ${JSON.stringify(await resolvePath(path))}`)
      names.push(name)
    }
    addPluginTemplate({
      filename: 'praxi.mjs',
      getContents: () =>
        [
          `import {defineNuxtPlugin} from '#imports'`,
          `import {createPraxi} from '@brun-network/praxi/vue'`,
          ...imports,
          `const options = ${JSON.stringify(options)}`,
          `export default defineNuxtPlugin((nuxt) => {`,
          `  nuxt.vueApp.use(createPraxi({${['...options', ...names].join(', ')}}))`,
          `})`,
        ].join('\n'),
    })
    addComponent({name: 'PraxiVideo', export: 'PraxiVideo', filePath: '@brun-network/praxi/vue'})
    addImports({name: 'usePraxi', from: '@brun-network/praxi/vue'})
  },
})

export default praxi
