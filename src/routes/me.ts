import type { Context } from 'hono'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { ConvexQueryError, ConvexUnavailableError } from '../lib/convex-query'
import {
	ConvexUnauthenticatedError,
	type ConvexUserCall,
	ConvexUserError,
} from '../lib/convex-user'

/**
 * Signed-in routes for the desktop app (BedrockNexus/app): who is signed in
 * and their library. The app sends a short-lived Convex token from the Hub
 * as `Authorization: Bearer`, and every call runs in Convex as that user, so
 * nothing here decides who may see what.
 */

const SECTIONS = ['addons', 'resource-packs', 'servers', 'plugins'] as const
type Section = (typeof SECTIONS)[number]

const DEFAULT_PAGE_SIZE = 50
const MAX_PAGE_SIZE = 50
const MAX_CURSOR_LENGTH = 4096
const MAX_ID_LENGTH = 64
const MAX_TOKEN_LENGTH = 8192

const FUNCTIONS = {
	getSaved: 'functions/social/appLibrary:getSaved',
	list: 'functions/social/appLibrary:list',
	setSaved: 'functions/social/appLibrary:setSaved',
	viewer: 'functions/social/appLibrary:viewer',
} as const

interface ViewerDoc {
	id: string
	imageUrl: string | null
	name: string
	username: string | null
}

interface LibraryItemDoc {
	iconUrl: string | null
	id: string
	name: string
	ownerName: string | null
	savedAt: number
	section: Section
	summary: string
}

interface LibraryPage {
	continueCursor: string
	isDone: boolean
	page: LibraryItemDoc[]
}

class MeError extends Error {
	constructor(
		readonly status: 400 | 401 | 404 | 503,
		readonly code: string,
		message: string,
	) {
		super(message)
	}
}

const unauthenticated = () =>
	new MeError(401, 'UNAUTHENTICATED', 'Sign in to BedrockNexus.')

function readToken(c: Context) {
	const header = c.req.header('Authorization') ?? ''
	const match = /^Bearer\s+(\S+)$/i.exec(header.trim())
	const token = match?.[1]
	if (!token || token.length > MAX_TOKEN_LENGTH) {
		throw unauthenticated()
	}
	return token
}

function readItem(c: Context) {
	const section = c.req.param('section') as Section
	const id = c.req.param('id') ?? ''
	if (!SECTIONS.includes(section) || !id || id.length > MAX_ID_LENGTH) {
		throw new MeError(404, 'NOT_FOUND', 'Item not found')
	}
	return { id, section }
}

function readPagination(c: Context) {
	const rawLimit = c.req.query('limit')
	const limit = rawLimit === undefined ? DEFAULT_PAGE_SIZE : Number(rawLimit)
	if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) {
		throw new MeError(
			400,
			'INVALID_PARAMETER',
			`limit: must be between 1 and ${MAX_PAGE_SIZE}`,
		)
	}
	const cursor = c.req.query('cursor') || null
	if (cursor && cursor.length > MAX_CURSOR_LENGTH) {
		throw new MeError(400, 'INVALID_PARAMETER', 'cursor: is not valid')
	}
	return { cursor, limit }
}

function toLibraryItem(item: LibraryItemDoc) {
	return {
		iconUrl: item.iconUrl,
		id: item.id,
		name: item.name,
		ownerName: item.ownerName,
		savedAt: new Date(item.savedAt).toISOString(),
		section: item.section,
		summary: item.summary,
	}
}

export function createMeRoutes(options: {
	call?: ConvexUserCall
	hubUrl: string
}) {
	const { hubUrl } = options
	const app = new Hono()

	const run = async <Result>(
		c: Context,
		kind: 'query' | 'mutation',
		path: string,
		args: Record<string, unknown>,
	) => {
		const token = readToken(c)
		if (!options.call) {
			throw new MeError(
				503,
				'UNAVAILABLE',
				'Signed-in routes are not configured on this API instance',
			)
		}
		return await options.call<Result>(kind, path, args, token)
	}

	// Answers depend on who is asking; nothing may cache them.
	app.use('*', async (c, next) => {
		await next()
		c.header('Cache-Control', 'private, no-store')
		c.header('Vary', 'Authorization')
	})

	app.get('/', async (c) => {
		const viewer = await run<ViewerDoc>(c, 'query', FUNCTIONS.viewer, {})
		return c.json({
			data: {
				id: viewer.id,
				imageUrl: viewer.imageUrl,
				name: viewer.name,
				url: viewer.username
					? new URL(
							`/user/${encodeURIComponent(viewer.username)}`,
							hubUrl,
						).toString()
					: null,
				username: viewer.username,
			},
		})
	})

	app.get('/library', async (c) => {
		const { cursor, limit } = readPagination(c)
		let result: LibraryPage
		try {
			result = await run<LibraryPage>(c, 'query', FUNCTIONS.list, {
				paginationOpts: { cursor, numItems: limit },
			})
		} catch (error) {
			if (cursor && error instanceof ConvexQueryError) {
				throw new MeError(400, 'INVALID_PARAMETER', 'cursor: is not valid')
			}
			throw error
		}
		return c.json({
			data: result.page.map(toLibraryItem),
			pagination: {
				hasMore: !result.isDone,
				nextCursor: result.isDone ? null : result.continueCursor,
			},
		})
	})

	app.get('/library/:section/:id', async (c) => {
		const item = readItem(c)
		const state = await run<{ saved: boolean } | null>(
			c,
			'query',
			FUNCTIONS.getSaved,
			item,
		)
		if (!state) {
			throw new MeError(404, 'NOT_FOUND', 'Item not found')
		}
		return c.json({ data: { saved: state.saved } })
	})

	const setSaved = (saved: boolean) => async (c: Context) => {
		const item = readItem(c)
		const state = await run<{ saved: boolean }>(
			c,
			'mutation',
			FUNCTIONS.setSaved,
			{ ...item, saved },
		)
		return c.json({ data: { saved: state.saved } })
	}
	// The app sends no body; refuse large ones before reading anything.
	const noBody = bodyLimit({ maxSize: 1024 })
	app.put('/library/:section/:id', noBody, setSaved(true))
	app.delete('/library/:section/:id', noBody, setSaved(false))

	app.all('*', () => {
		throw new MeError(404, 'NOT_FOUND', 'Endpoint not found')
	})

	app.onError((error, c) => {
		c.header('Cache-Control', 'private, no-store')
		if (error instanceof MeError) {
			return c.json(
				{ error: { code: error.code, message: error.message } },
				error.status,
			)
		}
		if (error instanceof ConvexUnauthenticatedError) {
			const { code, message } = unauthenticated()
			return c.json({ error: { code, message } }, 401)
		}
		if (error instanceof ConvexUserError) {
			const data = (error.data ?? {}) as {
				code?: string
				message?: string
				retryAfterMs?: number
			}
			if (data.code === 'RATE_LIMITED') {
				const seconds = Math.max(1, Math.ceil((data.retryAfterMs ?? 0) / 1000))
				c.header('Retry-After', String(seconds))
				return c.json(
					{
						error: {
							code: 'RATE_LIMITED',
							message:
								data.message ?? 'Too many changes. Please try again later.',
						},
					},
					429,
				)
			}
			if (data.code === 'NOT_FOUND') {
				return c.json(
					{ error: { code: 'NOT_FOUND', message: 'Item not found' } },
					404,
				)
			}
		}

		console.error('Signed-in request failed', error)
		const unavailable =
			error instanceof ConvexUnavailableError ||
			error instanceof ConvexQueryError ||
			error instanceof ConvexUserError
		return c.json(
			{
				error: {
					code: unavailable ? 'UNAVAILABLE' : 'INTERNAL_ERROR',
					message: unavailable
						? 'BedrockNexus is temporarily unavailable'
						: 'Internal server error',
				},
			},
			unavailable ? 503 : 500,
		)
	})

	return app
}
