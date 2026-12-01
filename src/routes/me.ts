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
 * Signed-in routes for the desktop app (BedrockNexus/app): who is signed in,
 * their library and their friends. The app sends a short-lived Convex token
 * from the Hub as `Authorization: Bearer`, and every call runs in Convex as
 * that user, so nothing here decides who may see what.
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

const FRIENDS = {
	acceptRequest: 'functions/social/friends:acceptRequest',
	block: 'functions/social/friends:block',
	cancelRequest: 'functions/social/friends:cancelRequest',
	declineRequest: 'functions/social/friends:declineRequest',
	disconnect: 'functions/social/friends:disconnect',
	getSettings: 'functions/social/friends:getSettings',
	heartbeat: 'functions/social/friends:heartbeat',
	listBlocked: 'functions/social/friends:listBlocked',
	listRequests: 'functions/social/friends:listRequests',
	listWithStatus: 'functions/social/friends:listWithStatus',
	removeFriend: 'functions/social/friends:removeFriend',
	sendRequest: 'functions/social/friends:sendRequest',
	unblock: 'functions/social/friends:unblock',
	updateSettings: 'functions/social/friends:updateSettings',
} as const

const USER_ID = /^[A-Za-z0-9_-]{1,64}$/
const SESSION_ID = /^[A-Za-z0-9_-]{8,64}$/
// Bedrock version numbers such as 1.26.65 or 1.26.70.22.
const GAME_VERSION = /^\d{1,3}(\.\d{1,5}){1,3}$/
const MAX_BODY_BYTES = 4096
const MAX_USERNAME_LENGTH = 64
const MAX_SESSION_TOKEN_LENGTH = 256

interface FriendUserDoc {
	displayName: string
	imageUrl: string | null
	userId: string
	username: string
}

interface FriendServerDoc {
	host: string
	iconUrl: string | null
	id: string
	name: string
	port: number
}

interface GameVersionDoc {
	edition: 'release' | 'preview'
	version: string
}

interface FriendDoc {
	since: number
	status: {
		game: GameVersionDoc | null
		lastOnlineAt: number | null
		online: boolean
		playing: boolean
		server: FriendServerDoc | null
	}
	user: FriendUserDoc
}

interface PendingDoc {
	createdAt: number
	user: FriendUserDoc
}

interface FriendSettingsDoc {
	appearOffline: boolean
	shareServer: boolean
}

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
		readonly status: 400 | 401 | 404 | 413 | 503,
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

function readUserId(c: Context) {
	const userId = c.req.param('userId') ?? ''
	if (!USER_ID.test(userId)) {
		throw new MeError(404, 'NOT_FOUND', 'No one has that account.')
	}
	return userId
}

/** A small JSON object body; anything else is a 400. */
async function readBody(c: Context): Promise<Record<string, unknown>> {
	const text = await c.req.text()
	if (text.length > MAX_BODY_BYTES) {
		throw new MeError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large')
	}
	let body: unknown
	try {
		body = JSON.parse(text)
	} catch {
		throw new MeError(400, 'INVALID_BODY', 'Request body must be JSON')
	}
	if (typeof body !== 'object' || body === null || Array.isArray(body)) {
		throw new MeError(400, 'INVALID_BODY', 'Request body must be a JSON object')
	}
	return body as Record<string, unknown>
}

function invalid(message: string) {
	return new MeError(400, 'INVALID_PARAMETER', message)
}

function optionalBoolean(body: Record<string, unknown>, key: string) {
	const value = body[key]
	if (value === undefined) {
		return undefined
	}
	if (typeof value !== 'boolean') {
		throw invalid(`${key}: must be a boolean`)
	}
	return value
}

const iso = (time: number) => new Date(time).toISOString()

function toFriendUser(user: FriendUserDoc, hubUrl: string) {
	return {
		displayName: user.displayName,
		id: user.userId,
		imageUrl: user.imageUrl,
		url: new URL(
			`/user/${encodeURIComponent(user.username)}`,
			hubUrl,
		).toString(),
		username: user.username,
	}
}

/** The game version the app reports; optional, and null when not playing. */
function readGame(value: unknown): GameVersionDoc | null {
	if (value === undefined || value === null) {
		return null
	}
	const { edition, version } = value as Record<string, unknown>
	if (
		(edition !== 'release' && edition !== 'preview') ||
		typeof version !== 'string' ||
		!GAME_VERSION.test(version)
	) {
		throw invalid('game: must be { edition: release | preview, version }')
	}
	return { edition, version }
}

function toFriend(friend: FriendDoc, hubUrl: string) {
	const { game, lastOnlineAt, online, playing, server } = friend.status
	return {
		since: iso(friend.since),
		status: {
			game: game ? { edition: game.edition, version: game.version } : null,
			lastOnlineAt: lastOnlineAt === null ? null : iso(lastOnlineAt),
			online,
			playing,
			server: server
				? {
						address: { host: server.host, port: server.port },
						iconUrl: server.iconUrl,
						id: server.id,
						name: server.name,
					}
				: null,
		},
		user: toFriendUser(friend.user, hubUrl),
	}
}

function toPending(pending: PendingDoc, hubUrl: string) {
	return {
		createdAt: iso(pending.createdAt),
		user: toFriendUser(pending.user, hubUrl),
	}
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

	// --- Friends ---------------------------------------------------------------

	app.get('/friends', async (c) => {
		const friends = await run<FriendDoc[]>(
			c,
			'query',
			FRIENDS.listWithStatus,
			{},
		)
		return c.json({ data: friends.map((friend) => toFriend(friend, hubUrl)) })
	})

	app.get('/friends/requests', async (c) => {
		const requests = await run<{
			incoming: PendingDoc[]
			outgoing: PendingDoc[]
		}>(c, 'query', FRIENDS.listRequests, {})
		return c.json({
			data: {
				incoming: requests.incoming.map((entry) => toPending(entry, hubUrl)),
				outgoing: requests.outgoing.map((entry) => toPending(entry, hubUrl)),
			},
		})
	})

	app.post('/friends/requests', async (c) => {
		const { username } = await readBody(c)
		if (
			typeof username !== 'string' ||
			!username.trim() ||
			username.length > MAX_USERNAME_LENGTH
		) {
			throw invalid('username: is required')
		}
		const result = await run<{
			status: 'sent' | 'accepted' | 'friends'
			user: FriendUserDoc
		}>(c, 'mutation', FRIENDS.sendRequest, { username })
		return c.json({
			data: { status: result.status, user: toFriendUser(result.user, hubUrl) },
		})
	})

	/** A change about one person, answered with what it did. */
	const userAction = (path: string, status: string) => async (c: Context) => {
		const userId = readUserId(c)
		await run<null>(c, 'mutation', path, { userId })
		return c.json({ data: { status } })
	}
	app.post(
		'/friends/requests/:userId/accept',
		noBody,
		userAction(FRIENDS.acceptRequest, 'friends'),
	)
	app.post(
		'/friends/requests/:userId/decline',
		noBody,
		userAction(FRIENDS.declineRequest, 'declined'),
	)
	app.delete(
		'/friends/requests/:userId',
		noBody,
		userAction(FRIENDS.cancelRequest, 'cancelled'),
	)

	app.get('/friends/settings', async (c) => {
		const settings = await run<FriendSettingsDoc>(
			c,
			'query',
			FRIENDS.getSettings,
			{},
		)
		return c.json({ data: settings })
	})

	app.put('/friends/settings', async (c) => {
		const body = await readBody(c)
		const settings = await run<FriendSettingsDoc>(
			c,
			'mutation',
			FRIENDS.updateSettings,
			{
				appearOffline: optionalBoolean(body, 'appearOffline'),
				shareServer: optionalBoolean(body, 'shareServer'),
			},
		)
		return c.json({ data: settings })
	})

	app.delete(
		'/friends/:userId',
		noBody,
		userAction(FRIENDS.removeFriend, 'removed'),
	)

	app.get('/blocks', async (c) => {
		const blocked = await run<PendingDoc[]>(c, 'query', FRIENDS.listBlocked, {})
		return c.json({ data: blocked.map((entry) => toPending(entry, hubUrl)) })
	})
	app.put('/blocks/:userId', noBody, userAction(FRIENDS.block, 'blocked'))
	app.delete(
		'/blocks/:userId',
		noBody,
		userAction(FRIENDS.unblock, 'unblocked'),
	)

	// The app's keepalive: once a minute, and when the game starts, stops or
	// joins a server from the app.
	app.put('/presence', async (c) => {
		const { game, playing, serverId, sessionId } = await readBody(c)
		if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId)) {
			throw invalid('sessionId: must be 8 to 64 letters, digits, - or _')
		}
		if (typeof playing !== 'boolean') {
			throw invalid('playing: must be a boolean')
		}
		if (
			serverId !== undefined &&
			serverId !== null &&
			(typeof serverId !== 'string' || serverId.length > MAX_ID_LENGTH)
		) {
			throw invalid('serverId: is not valid')
		}
		const result = await run<{ intervalMs: number; sessionToken: string }>(
			c,
			'mutation',
			FRIENDS.heartbeat,
			{ game: readGame(game), playing, serverId: serverId ?? null, sessionId },
		)
		return c.json({ data: result })
	})

	app.post('/presence/disconnect', async (c) => {
		const { sessionToken } = await readBody(c)
		if (
			typeof sessionToken !== 'string' ||
			!sessionToken ||
			sessionToken.length > MAX_SESSION_TOKEN_LENGTH
		) {
			throw invalid('sessionToken: is required')
		}
		await run<null>(c, 'mutation', FRIENDS.disconnect, { sessionToken })
		return c.json({ data: { status: 'offline' } })
	})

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
					{
						error: {
							code: 'NOT_FOUND',
							message: data.message ?? 'Item not found',
						},
					},
					404,
				)
			}
			// Refused for a reason the person can act on (friends).
			if (data.code === 'INVALID_REQUEST' && data.message) {
				return c.json(
					{ error: { code: 'INVALID_REQUEST', message: data.message } },
					400,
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
