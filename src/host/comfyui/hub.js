/**
 * Adapter between workspace-studio's authenticated API route table and the old
 * ComfyUI route handlers. The handlers were written against their own webServer
 * registrations; here a collector captures them once so every request reaches them
 * only after workspace-studio's method/trust checks have passed.
 */
import { mountComfyUIRoutes } from './routes.js'

const EXCLUDED_EXACT = new Set([
  '/comfyui/ping',
  '/comfyui/workflows/export',
  '/comfyui/workflows/export/last',
])

export function createComfyRouteHub(ctx, runtime) {
  const exact = new Map()
  const prefixes = []
  const collector = {
    register(route) {
      if (route.kind === 'exact') {
        if (!EXCLUDED_EXACT.has(route.path)) exact.set(route.path, route.handler)
      } else if (route.kind === 'prefix' && route.path !== '/comfyui/workflows/export') {
        prefixes.push(route)
      }
      return () => {}
    },
  }
  const facade = {
    get: name => name === 'webServer' ? collector : ctx.get(name),
    logger: ctx.logger,
  }
  mountComfyUIRoutes(facade, runtime)

  return {
    exactPaths: [...exact.keys()].sort(),
    async handle(request, response, url, apiPrefix) {
      const base = `${apiPrefix}/comfyui`
      if (!url.pathname.startsWith(base)) return false
      const suffix = url.pathname.slice(base.length)
      const legacyPath = `/comfyui${suffix}`
      const handler = exact.get(legacyPath)
      if (handler !== undefined) {
        await handler(request, response)
        return true
      }
      for (const route of prefixes) {
        if (url.pathname.startsWith(`${apiPrefix}${route.path}`)) {
          await route.handler(request, response)
          return true
        }
      }
      return false
    },
  }
}
