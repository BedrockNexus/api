import { honoMiddleware } from '@sentry/bun'
import { Hono } from 'hono'
import type { AppConfig } from './config'
import { loadAppConfig } from './config'
import { createArtifactValidationRoutes } from './routes/artifact-validate'

export function createWorkerApp(config: AppConfig = loadAppConfig()) {
	const app = new Hono()
	// Route names, request spans and error capture for Sentry. Bun has no
	// runtime hook, so Hono is instrumented by hand; first, so it sees all.
	app.use(honoMiddleware(app))
	app.get('/health', (c) =>
		c.json({ status: 'healthy', service: 'artifact-validator' }),
	)
	app.route(
		'/artifact-validate',
		createArtifactValidationRoutes({
			apiKey: config.apiKey,
			allowedHosts: config.artifactAllowedHosts,
		}),
	)
	app.notFound((c) => c.json({ error: 'Not found' }, 404))
	return app
}
