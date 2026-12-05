import { createLl97PlanMiddleware } from '../server/ll97-plan.mjs';

// Board memo route on Vercel; the same middleware serves it in Vite.
const middleware = createLl97PlanMiddleware();
export default function handler(request, response) {
  return middleware(request, response, () => {
    response.statusCode = 404;
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ error: { message: 'API route not found.' } }));
  });
}
