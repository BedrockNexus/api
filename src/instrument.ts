import { init } from '@sentry/bun'

// Preloaded (`bun --preload ./src/instrument.ts`) so Sentry starts before any
// other module. Without SENTRY_DSN nothing is sent. The API and the artifact
// validator share one Sentry project; the `service` tag tells them apart.
const isWorker = process.argv.some((arg) => arg.endsWith('worker.ts'))
const isProduction = process.env.NODE_ENV === 'production'

init({
	dsn: process.env.SENTRY_DSN,
	environment:
		process.env.SENTRY_ENVIRONMENT ?? process.env.NODE_ENV ?? 'development',
	// No IP addresses, user details or cookies (see the Hub privacy policy);
	// the project also has IP storage turned off in Sentry.
	dataCollection: { userInfo: false, cookies: false },
	// Every trace locally, 10% in production.
	tracesSampleRate: isProduction ? 0.1 : 1.0,
	initialScope: {
		tags: { service: isWorker ? 'artifact-validator' : 'api' },
	},
})
