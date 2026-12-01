import { describe, expect, test } from 'bun:test'
import { ConvexQueryError } from '../src/lib/convex-query'
import {
	ConvexUnauthenticatedError,
	type ConvexUserCall,
	ConvexUserError,
} from '../src/lib/convex-user'
import { createMeRoutes } from '../src/routes/me'

const HUB_URL = 'https://hub.example.test'
const TOKEN = 'convex.jwt.token'

interface Call {
	args: Record<string, unknown>
	kind: string
	path: string
	token: string
}

function setup(handler: (call: Call) => unknown) {
	const calls: Call[] = []
	const call: ConvexUserCall = async <Result>(
		kind: 'query' | 'mutation',
		path: string,
		args: Record<string, unknown>,
		token: string,
	) => {
		const entry = { args, kind, path, token }
		calls.push(entry)
		return (await handler(entry)) as Result
	}
	const app = createMeRoutes({ call, hubUrl: HUB_URL })
	const request = (path: string, init: RequestInit = {}) =>
		app.request(path, {
			...init,
			headers: { Authorization: `Bearer ${TOKEN}`, ...init.headers },
		})
	return { app, calls, request }
}

describe('/v1/me', () => {
	test('refuses requests without a token, before calling Convex', async () => {
		const { app, calls } = setup(() => {
			throw new Error('should not be called')
		})
		for (const headers of [{}, { Authorization: 'Basic abc' }] as const) {
			const response = await app.request('/', { headers })
			expect(response.status).toBe(401)
			expect(await response.json()).toEqual({
				error: { code: 'UNAUTHENTICATED', message: 'Sign in to BedrockNexus.' },
			})
		}
		expect(calls).toHaveLength(0)
	})

	test('returns the viewer with a profile link, uncached', async () => {
		const { calls, request } = setup(() => ({
			id: 'user1',
			imageUrl: null,
			name: 'Steve',
			username: 'steve',
		}))
		const response = await request('/')
		expect(response.status).toBe(200)
		expect(response.headers.get('Cache-Control')).toBe('private, no-store')
		expect(await response.json()).toEqual({
			data: {
				id: 'user1',
				imageUrl: null,
				name: 'Steve',
				url: `${HUB_URL}/user/steve`,
				username: 'steve',
			},
		})
		expect(calls).toEqual([
			{
				args: {},
				kind: 'query',
				path: 'functions/social/appLibrary:viewer',
				token: TOKEN,
			},
		])
	})

	test('turns a refused token into 401', async () => {
		const { request } = setup(() => {
			throw new ConvexUnauthenticatedError('nope')
		})
		const response = await request('/library')
		expect(response.status).toBe(401)
	})

	test('pages the library', async () => {
		const savedAt = Date.UTC(2026, 10, 1)
		const { calls, request } = setup(() => ({
			continueCursor: 'next',
			isDone: false,
			page: [
				{
					iconUrl: null,
					id: 'p1',
					name: 'Pack',
					ownerName: 'Alex',
					savedAt,
					section: 'resource-packs',
					summary: 'A pack',
				},
			],
		}))
		const response = await request('/library?limit=10&cursor=abc')
		expect(await response.json()).toEqual({
			data: [
				{
					iconUrl: null,
					id: 'p1',
					name: 'Pack',
					ownerName: 'Alex',
					savedAt: new Date(savedAt).toISOString(),
					section: 'resource-packs',
					summary: 'A pack',
				},
			],
			pagination: { hasMore: true, nextCursor: 'next' },
		})
		expect(calls[0]?.args).toEqual({
			paginationOpts: { cursor: 'abc', numItems: 10 },
		})
	})

	test('rejects bad paging input', async () => {
		const { request } = setup(() => {
			throw new ConvexQueryError('bad cursor')
		})
		expect((await request('/library?limit=500')).status).toBe(400)
		expect((await request('/library?cursor=broken')).status).toBe(400)
	})

	test('reads and sets saved state', async () => {
		const { calls, request } = setup(({ path, args }) =>
			path.endsWith(':getSaved') ? { saved: false } : { saved: args.saved },
		)
		const read = await request('/library/addons/abc')
		expect(await read.json()).toEqual({ data: { saved: false } })

		const put = await request('/library/addons/abc', { method: 'PUT' })
		expect(await put.json()).toEqual({ data: { saved: true } })
		const del = await request('/library/servers/xyz', { method: 'DELETE' })
		expect(await del.json()).toEqual({ data: { saved: false } })

		expect(calls.map(({ args, kind }) => [kind, args])).toEqual([
			['query', { id: 'abc', section: 'addons' }],
			['mutation', { id: 'abc', saved: true, section: 'addons' }],
			['mutation', { id: 'xyz', saved: false, section: 'servers' }],
		])
	})

	test('answers 404 for unknown sections and items', async () => {
		const { calls, request } = setup(({ kind }) => {
			if (kind === 'query') return null
			throw new ConvexUserError({ code: 'NOT_FOUND' }, 'gone')
		})
		expect((await request('/library/maps/abc')).status).toBe(404)
		expect(calls).toHaveLength(0)
		expect((await request('/library/addons/abc')).status).toBe(404)
		expect(
			(await request('/library/addons/abc', { method: 'PUT' })).status,
		).toBe(404)
		expect((await request('/nowhere')).status).toBe(404)
	})

	test('passes on rate limits with Retry-After', async () => {
		const { request } = setup(() => {
			throw new ConvexUserError(
				{ code: 'RATE_LIMITED', message: 'Slow down', retryAfterMs: 2500 },
				'limited',
			)
		})
		const response = await request('/library/addons/abc', { method: 'PUT' })
		expect(response.status).toBe(429)
		expect(response.headers.get('Retry-After')).toBe('3')
		expect(await response.json()).toEqual({
			error: { code: 'RATE_LIMITED', message: 'Slow down' },
		})
	})

	test('is unavailable without Convex configured', async () => {
		const app = createMeRoutes({ hubUrl: HUB_URL })
		const response = await app.request('/', {
			headers: { Authorization: `Bearer ${TOKEN}` },
		})
		expect(response.status).toBe(503)
	})
})

describe('/v1/me/friends', () => {
	const sam = {
		displayName: 'Sam',
		imageUrl: null,
		userId: 'user2',
		username: 'sam',
	}

	test('lists friends with status, as ISO dates and profile links', async () => {
		const { calls, request } = setup(() => [
			{
				since: Date.UTC(2026, 10, 1),
				status: {
					game: { edition: 'release', version: '1.26.65' },
					lastOnlineAt: null,
					online: true,
					playing: true,
					server: {
						host: 'play.example.com',
						iconUrl: null,
						id: 'server1',
						name: 'Example',
						port: 19132,
					},
				},
				user: sam,
			},
		])
		const response = await request('/friends')
		expect(response.status).toBe(200)
		expect(response.headers.get('Cache-Control')).toBe('private, no-store')
		expect(await response.json()).toEqual({
			data: [
				{
					since: '2026-11-01T00:00:00.000Z',
					status: {
						game: { edition: 'release', version: '1.26.65' },
						lastOnlineAt: null,
						online: true,
						playing: true,
						server: {
							address: { host: 'play.example.com', port: 19132 },
							iconUrl: null,
							id: 'server1',
							name: 'Example',
						},
					},
					user: {
						displayName: 'Sam',
						id: 'user2',
						imageUrl: null,
						url: 'https://hub.example.test/user/sam',
						username: 'sam',
					},
				},
			],
		})
		expect(calls[0]).toMatchObject({
			kind: 'query',
			path: 'functions/social/friends:listWithStatus',
			token: TOKEN,
		})
	})

	test('sends a request by username', async () => {
		const { calls, request } = setup(() => ({ status: 'sent', user: sam }))
		const response = await request('/friends/requests', {
			body: JSON.stringify({ username: 'sam' }),
			headers: { 'Content-Type': 'application/json' },
			method: 'POST',
		})
		expect(response.status).toBe(200)
		expect((await response.json()).data.status).toBe('sent')
		expect(calls[0]).toMatchObject({
			args: { username: 'sam' },
			kind: 'mutation',
			path: 'functions/social/friends:sendRequest',
		})
	})

	test('refuses bad bodies before calling Convex', async () => {
		const { calls, request } = setup(() => null)
		const post = (body: string) =>
			request('/friends/requests', { body, method: 'POST' })
		expect((await post('not json')).status).toBe(400)
		expect((await post('[]')).status).toBe(400)
		expect((await post('{}')).status).toBe(400)
		expect(
			(await post(JSON.stringify({ username: 'x'.repeat(65) }))).status,
		).toBe(400)
		expect((await post('x'.repeat(5000))).status).toBe(413)
		const beat = (body: unknown) =>
			request('/presence', { body: JSON.stringify(body), method: 'PUT' })
		expect((await beat({ sessionId: 'short', playing: true })).status).toBe(400)
		expect((await beat({ sessionId: 'session-one' })).status).toBe(400)
		expect(
			(await beat({ sessionId: 'session-one', playing: true, serverId: 5 }))
				.status,
		).toBe(400)
		expect(
			(
				await beat({
					sessionId: 'session-one',
					playing: true,
					game: { edition: 'beta', version: '1.26.65' },
				})
			).status,
		).toBe(400)
		expect(
			(
				await beat({
					sessionId: 'session-one',
					playing: true,
					game: { edition: 'release', version: 'latest' },
				})
			).status,
		).toBe(400)
		expect(
			(await request('/friends/bad%20id', { method: 'DELETE' })).status,
		).toBe(404)
		expect(calls).toHaveLength(0)
	})

	test('routes each change to its function', async () => {
		const { calls, request } = setup(() => null)
		const cases = [
			['POST', '/friends/requests/user2/accept', 'acceptRequest', 'friends'],
			['POST', '/friends/requests/user2/decline', 'declineRequest', 'declined'],
			['DELETE', '/friends/requests/user2', 'cancelRequest', 'cancelled'],
			['DELETE', '/friends/user2', 'removeFriend', 'removed'],
			['PUT', '/blocks/user2', 'block', 'blocked'],
			['DELETE', '/blocks/user2', 'unblock', 'unblocked'],
		] as const
		for (const [method, path, fn, status] of cases) {
			const response = await request(path, { method })
			expect(response.status).toBe(200)
			expect(await response.json()).toEqual({ data: { status } })
			expect(calls.at(-1)).toMatchObject({
				args: { userId: 'user2' },
				kind: 'mutation',
				path: `functions/social/friends:${fn}`,
			})
		}
	})

	test('beats and disconnects presence', async () => {
		const { calls, request } = setup(({ path }) =>
			path.endsWith(':heartbeat')
				? { intervalMs: 60000, sessionToken: 'token1' }
				: null,
		)
		const beat = await request('/presence', {
			body: JSON.stringify({
				game: { edition: 'preview', version: '1.26.70.22' },
				playing: true,
				serverId: 'server1',
				sessionId: 'session-one',
			}),
			method: 'PUT',
		})
		expect(await beat.json()).toEqual({
			data: { intervalMs: 60000, sessionToken: 'token1' },
		})
		expect(calls[0]?.args).toEqual({
			game: { edition: 'preview', version: '1.26.70.22' },
			playing: true,
			serverId: 'server1',
			sessionId: 'session-one',
		})
		const gone = await request('/presence/disconnect', {
			body: JSON.stringify({ sessionToken: 'token1' }),
			method: 'POST',
		})
		expect(gone.status).toBe(200)
		expect(calls[1]?.path).toBe('functions/social/friends:disconnect')
	})

	test('updates settings, passing only what was sent', async () => {
		const { calls, request } = setup(() => ({
			appearOffline: true,
			shareServer: true,
		}))
		const response = await request('/friends/settings', {
			body: JSON.stringify({ appearOffline: true }),
			method: 'PUT',
		})
		expect((await response.json()).data.appearOffline).toBe(true)
		expect(calls[0]?.args).toEqual({
			appearOffline: true,
			shareServer: undefined,
		})
		const bad = await request('/friends/settings', {
			body: JSON.stringify({ shareServer: 'yes' }),
			method: 'PUT',
		})
		expect(bad.status).toBe(400)
	})

	test('passes on refusals with their message', async () => {
		const { request } = setup(() => {
			throw new ConvexUserError(
				{ code: 'INVALID_REQUEST', message: "You can't add yourself." },
				'refused',
			)
		})
		const response = await request('/friends/requests', {
			body: JSON.stringify({ username: 'me' }),
			method: 'POST',
		})
		expect(response.status).toBe(400)
		expect(await response.json()).toEqual({
			error: { code: 'INVALID_REQUEST', message: "You can't add yourself." },
		})

		const missing = setup(() => {
			throw new ConvexUserError(
				{ code: 'NOT_FOUND', message: 'No one has that username.' },
				'gone',
			)
		})
		const notFound = await missing.request('/friends/requests', {
			body: JSON.stringify({ username: 'nobody' }),
			method: 'POST',
		})
		expect(notFound.status).toBe(404)
		expect((await notFound.json()).error.message).toBe(
			'No one has that username.',
		)
	})
})
