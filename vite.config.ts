import { defineConfig, loadEnv } from 'vite';
import { createDiagnoseHandler } from './server/diagnose';
import { createHealthHandler } from './server/health';
import { createProposeHandler } from './server/propose';
import { createRefineHandler } from './server/refine';
import { createRunsHandler } from './server/runs';
import { createApiMiddleware } from './server/viteApi';

export default defineConfig(({ mode }) => {
  // Server-side only: loadEnv is never exposed through import.meta.env unless VITE_ prefixed.
  const fileEnv = loadEnv(mode, process.cwd(), '');
  const apiKey = process.env.FIREWORKS_API_KEY || fileEnv.FIREWORKS_API_KEY;
  const accessCode = process.env.DEMO_ACCESS_CODE || fileEnv.DEMO_ACCESS_CODE;
  const playtestCode = process.env.PLAYTEST_CODE || fileEnv.PLAYTEST_CODE;
  const env: Record<string, string | undefined> = {
    ...process.env,
    ...fileEnv,
    FIREWORKS_API_KEY: apiKey,
    DEMO_ACCESS_CODE: accessCode,
    PLAYTEST_CODE: playtestCode,
  };

  const apiRoutes = {
    '/api/health': createHealthHandler({ env }),
    '/api/diagnose': createDiagnoseHandler({ env }),
    '/api/propose': createProposeHandler({ env }),
    '/api/refine': createRefineHandler({ env }),
    '/api/runs': createRunsHandler({ env }),
  };

  return {
    plugins: [
      {
        name: 'rewind-api',
        configureServer(server) {
          server.middlewares.use(createApiMiddleware(apiRoutes));
        },
      },
    ],
  };
});
