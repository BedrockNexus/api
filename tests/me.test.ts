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
