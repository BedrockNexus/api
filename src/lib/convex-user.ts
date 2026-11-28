import { ConvexQueryError, ConvexUnavailableError } from './convex-query'

const REQUEST_TIMEOUT_MS = 8000
const TRAILING_SLASH_PATTERN = /\/+$/

/** Convex refused the token, or the function says nobody is signed in. */
export class ConvexUnauthenticatedError extends Error {}

/** A Convex function ran as the user and threw a ConvexError. */
export class ConvexUserError extends Error {
	constructor(
		readonly data: unknown,
		message: string,
	) {
		super(message)
	}
}

export type ConvexUserCall = <Result>(
	kind: 'query' | 'mutation',
	path: string,
	args: Record<string, unknown>,
	token: string,
) => Promise<Result>

function errorCode(data: unknown) {
	return typeof data === 'object' && data !== null
		? (data as { code?: unknown }).code
		: undefined
}

/**
 * Calls public Convex functions as a signed-in user, with the short-lived
 * Convex token the Hub issued for their session (`/api/auth/convex/token`).
 * Convex checks the token; this API never sees the session itself.
 */
export function createConvexUserCall(convexUrl: string): ConvexUserCall {
	const base = convexUrl.replace(TRAILING_SLASH_PATTERN, '')

	return async <Result>(
		kind: 'query' | 'mutation',
		path: string,
		args: Record<string, unknown>,
		token: string,
	) => {
		let response: Response
		let body: {
			errorData?: unknown
			errorMessage?: string
			status?: string
			value?: Result
		}
		try {
			response = await fetch(`${base}/api/${kind}`, {
				body: JSON.stringify({ args, format: 'json', path }),
				headers: {
					Authorization: `Bearer ${token}`,
					'Content-Type': 'application/json',
				},
				method: 'POST',
				redirect: 'error',
				signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
			})
		} catch (error) {
			throw new ConvexUnavailableError(`Could not call ${path}`, {
				cause: error,
			})
		}
		// Convex answers an expired or forged token before running anything.
		if (response.status === 401 || response.status === 403) {
			throw new ConvexUnauthenticatedError('Convex refused the token')
		}
		try {
			body = (await response.json()) as typeof body
		} catch (error) {
			throw new ConvexUnavailableError(`Unexpected response from ${path}`, {
				cause: error,
			})
		}

		if (body?.status === 'success') {
			return body.value as Result
		}
		if (body?.status === 'error') {
			if (errorCode(body.errorData) === 'UNAUTHENTICATED') {
				throw new ConvexUnauthenticatedError('Not signed in')
			}
			if (body.errorData !== undefined) {
				throw new ConvexUserError(
					body.errorData,
					body.errorMessage ?? `${path} failed`,
				)
			}
			throw new ConvexQueryError(`${path} failed: ${body.errorMessage}`)
		}
		throw new ConvexUnavailableError(`Unexpected response from ${path}`)
	}
}
