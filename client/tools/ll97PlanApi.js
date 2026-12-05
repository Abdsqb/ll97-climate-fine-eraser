import { createLl97PlanMiddleware } from '../../server/ll97-plan.mjs';

/** Mount the LL97 upgrade-plan API on the local development and preview origins. */
export function ll97PlanApi() {
  const mount = server => { server.middlewares.use(createLl97PlanMiddleware()); };
  return { name: 'll97-plan-api', configureServer: mount, configurePreviewServer: mount };
}
