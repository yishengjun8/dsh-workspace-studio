import { bootStudio } from './boot.js'

/* Only the slot registry is needed before the layout service can be published. The
   studio's own services are declared by its child plugin, so a slow or missing feature
   service can never hold the root layout hostage. */
export const inject = ['slots']
export function apply(ctx) {
  bootStudio(ctx)
}
