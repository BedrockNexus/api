type Schema = Record<string, unknown>

const string: Schema = { type: 'string' }
const nullableString: Schema = { type: ['string', 'null'] }
const nullableInteger: Schema = { type: ['integer', 'null'] }
const integer: Schema = { type: 'integer' }
const number: Schema = { type: 'number' }
const timestamp: Schema = { format: 'date-time', type: ['string', 'null'] }
const stringList: Schema = { items: string, type: 'array' }

const CONTENT_SORTS = [
	'downloads',
	'trending',
	'updated',
	'newest',
	'rating',
	'saved',
]
const UPDATE_SECTIONS = ['addons', 'resource-packs', 'plugins', 'mods']
const MOD_TARGETS = ['client', 'server']
const RESOLUTIONS = [
	'8x',
	'16x',
	'32x',
	'64x',
	'128x',
	'256x',
	'512x',
	'custom',
]

/** Adds properties that are not always present. */
function withOptional(schema: Schema, properties: Record<string, Schema>) {
	return {
		...schema,
		properties: {
			...(schema.properties as Record<string, Schema>),
			...properties,
		},
	}
}

function ref(name: string): Schema {
	return { $ref: `#/components/schemas/${name}` }
}

function object(properties: Record<string, Schema>): Schema {
	return { properties, required: Object.keys(properties), type: 'object' }
}

function nullableRef(name: string): Schema {
	return { oneOf: [{ type: 'null' }, ref(name)] }
}

function arrayOf(schema: Schema): Schema {
	return { items: schema, type: 'array' }
}

function dataOf(schema: Schema): Schema {
	return object({ data: schema })
}

function listOf(schema: Schema): Schema {
	return dataOf(arrayOf(schema))
}

function pageOf(schema: Schema): Schema {
	return object({ data: arrayOf(schema), pagination: ref('Pagination') })
}

function parameter(
	name: string,
	description: string,
	schema: Schema = string,
): Schema {
	return { description, in: 'query', name, schema }
}

function repeatable(name: string, description: string, values?: string[]) {
	return parameter(name, `${description} Repeat to match any of several.`, {
		items: values ? { enum: values, type: 'string' } : string,
		type: 'array',
	})
}

function enumeration(name: string, description: string, values: string[]) {
	return parameter(name, description, { enum: values, type: 'string' })
}

function reference(description: string): Schema {
	return {
		description,
		in: 'path',
		name: 'reference',
		required: true,
		schema: string,
	}
}

const contentReference = reference('The `id` (preferred) or current `slug`.')
const serverReference = reference(
	'The `id` (preferred), address or current `slug`.',
)
const versionPath: Schema = {
	description: 'A version string, or `latest` for the newest release.',
	in: 'path',
	name: 'version',
	required: true,
	schema: string,
}

const searchParameter = parameter(
	'q',
	'Search text. Results come by relevance and `sort` is ignored.',
)
const listParameters = [
	parameter('limit', 'Page size, 1 to 48. Defaults to 24.', integer),
	parameter(
		'cursor',
		'`pagination.nextCursor` from the previous page. Cursors are opaque.',
	),
	searchParameter,
]

function get(
	summary: string,
	body: Schema,
	parameters: Schema[] = [],
	errors: string[] = ['429', '503'],
) {
	return {
		get: {
			parameters,
			responses: {
				'200': {
					content: { 'application/json': { schema: body } },
					description: 'Success',
				},
				...Object.fromEntries(
					errors.map((status) => [
						status,
						{ $ref: `#/components/responses/${status}` },
					]),
				),
			},
			summary,
		},
	}
}

function downloadRoute(extraParameters: Schema[] = []) {
	return {
		get: {
			summary: 'Issue a fresh download redirect',
			description:
				'Rechecks public availability and counts at most once per requester per release per day. A redirect is not proof of completed transfer. Responses are never cached. HEAD is rejected without counting.',
			parameters: [contentReference, versionPath, ...extraParameters],
			responses: {
				'307': {
					description: 'Temporary redirect to the release file',
					headers: {
						Location: { schema: string },
						'Cache-Control': { schema: string },
					},
				},
				...Object.fromEntries(
					['404', '409', '410', '429', '503'].map((status) => [
						status,
						{
							description:
								status === '429'
									? 'Rate limited; see Retry-After'
									: 'Download unavailable',
							content: { 'application/json': { schema: ref('Error') } },
						},
					]),
				),
			},
		},
	}
}

const LIST_ERRORS = ['400', '429', '503']
const ITEM_ERRORS = ['404', '429', '503']

const reviewParameters = [
	enumeration('sort', 'Defaults to recent.', ['recent', 'rating']),
	parameter('limit', 'How many reviews, 1 to 50. Defaults to 20.', integer),
]
const reviewsBody = object({
	data: arrayOf(ref('Review')),
	summary: ref('ReviewSummary'),
})

/** The endpoints add-ons and resource packs have in common. */
function contentPaths(
	path: string,
	name: string,
	plural: string,
	summary: string,
	detail: string,
	extraParameters: Schema[] = [],
) {
	return {
		[path]: get(
			`Search and browse published ${plural}`,
			pageOf(ref(summary)),
			[
				...listParameters,
				enumeration('sort', 'Defaults to downloads.', CONTENT_SORTS),
				repeatable('category', 'Category slug.'),
				repeatable('gameVersion', 'Supported Minecraft version.'),
				...extraParameters,
			],
			LIST_ERRORS,
		),
		[`${path}/{reference}`]: get(
			`A published ${name}`,
			dataOf(ref(detail)),
			[contentReference],
			ITEM_ERRORS,
		),
		[`${path}/{reference}/releases/{version}/download`]: downloadRoute(),
		[`${path}/{reference}/releases`]: get(
			`A ${name}'s public releases, newest first`,
			listOf(ref('ContentRelease')),
			[contentReference],
			ITEM_ERRORS,
		),
		[`${path}/{reference}/releases/{version}`]: get(
			`One public release of a ${name}`,
			dataOf(ref('ContentRelease')),
			[contentReference, versionPath],
			ITEM_ERRORS,
		),
		[`${path}/{reference}/gallery`]: get(
			`A ${name}'s screenshots, in the creator's order`,
			listOf(ref('GalleryImage')),
			[contentReference],
			ITEM_ERRORS,
		),
		[`${path}/{reference}/reviews`]: get(
			`A ${name}'s reviews and rating summary`,
			reviewsBody,
			[contentReference, ...reviewParameters],
			['400', ...ITEM_ERRORS],
		),
	}
}

const links = {
	discord: nullableString,
	donation: nullableString,
	issues: nullableString,
	website: nullableString,
	wiki: nullableString,
}

const contentSummaryProperties = {
	bannerUrl: nullableString,
	categories: arrayOf(ref('CategorySummary')),
	gameVersions: stringList,
	iconUrl: nullableString,
	id: string,
	latestVersion: nullableString,
	latestVersionAt: timestamp,
	name: string,
	publishedAt: timestamp,
	slug: string,
	stats: object({
		averageRating: number,
		downloads: integer,
		favourites: {
			description: 'Older name for `followers`; the same number.',
			type: 'integer',
		},
		followers: integer,
		reviews: integer,
	}),
	summary: string,
	tags: stringList,
	updatedAt: timestamp,
	url: { description: 'Page on BedrockNexus.', type: 'string' },
}

const contentDetailProperties = {
	credits: arrayOf(object({ name: string, role: string, url: nullableString })),
	description: { description: 'Markdown.', type: 'string' },
	license: nullableString,
	licenseCustom: nullableString,
	links: object({ ...links, source: nullableString }),
	owner: nullableRef('Owner'),
}

const addonMetadata: Schema = {
	oneOf: [
		{ type: 'null' },
		object({
			behaviorPackIncluded: { type: 'boolean' },
			dependencies: arrayOf(object({ name: string, url: nullableString })),
			experimentalFeaturesRequired: { type: 'boolean' },
			resourcePackIncluded: { type: 'boolean' },
		}),
	],
}

const resourcePackMetadata: Schema = {
	oneOf: [
		{ type: 'null' },
		object({
			contentTypes: stringList,
			resolution: { enum: RESOLUTIONS, type: 'string' },
		}),
	],
}

const pluginSummaryProperties = {
	categories: arrayOf(ref('CategorySummary')),
	iconUrl: nullableString,
	id: {
		description: 'Stable public ID, such as `p_j465gg`.',
		type: 'string',
	},
	latestVersion: nullableString,
	latestVersionAt: timestamp,
	license: nullableString,
	name: string,
	owner: nullableRef('Owner'),
	publishedAt: timestamp,
	slug: string,
	software: object({ name: string, slug: string }),
	stats: object({ averageRating: number, reviews: integer }),
	summary: string,
	updatedAt: timestamp,
	url: { description: 'Page on BedrockNexus.', type: 'string' },
}

const { software: _software, ...pluginSharedProperties } =
	pluginSummaryProperties

const modSummaryProperties = {
	...pluginSharedProperties,
	loader: object({
		name: string,
		slug: string,
		websiteUrl: nullableString,
	}),
	runsOn: {
		description:
			'Where the newest version runs: `client` (the game) and/or `server` (Bedrock Dedicated Server). Each is its own build.',
		items: { enum: MOD_TARGETS, type: 'string' },
		type: 'array',
	},
}

const modFileSchema = object({
	downloadUrl: string,
	fileName: string,
	fileSize: integer,
	sha256: string,
	target: { enum: MOD_TARGETS, type: 'string' },
})

const releaseProperties = {
	changelog: { description: 'Markdown.', type: 'string' },
	downloadUrl: {
		description:
			'BedrockNexus download route, which redirects to the file. Null if the release has no file. Do not store the redirect target.',
		type: ['string', 'null'],
	},
	fileName: nullableString,
	fileSize: nullableInteger,
	gameVersions: stringList,
	publishedAt: timestamp,
	sha256: {
		description:
			'SHA-256 of the file. Verify downloads against it. Null only for add-ons and resource packs released before checksums were recorded.',
		type: ['string', 'null'],
	},
	version: string,
}

const compatibilityProperties = {
	minEngineVersion: {
		description:
			'The highest `min_engine_version` in the pack manifests. Read from the file; not a gameplay test. Null for plugins and older releases.',
		type: ['string', 'null'],
	},
	breakingChanges: {
		description:
			'The publisher says this release can break worlds or packs made for an earlier one.',
		type: 'boolean',
	},
}

const serverSummaryProperties = {
	address: object({ host: string, port: integer }),
	bannerUrl: nullableString,
	categories: arrayOf(ref('CategorySummary')),
	gameVersions: stringList,
	id: string,
	languages: stringList,
	listed: {
		description:
			'False once the server has been offline for 14 days. It is then left out of `/v1/servers`, and returns on its next successful check.',
		type: 'boolean',
	},
	logoUrl: nullableString,
	name: string,
	publishedAt: timestamp,
	region: nullableString,
	slug: string,
	stats: object({
		averageRating: number,
		favourites: {
			description: 'Older name for `followers`; the same number.',
			type: 'integer',
		},
		followers: integer,
		reviews: integer,
	}),
	status: object({
		maxPlayers: nullableInteger,
		online: {
			description: 'Null until the server has been checked.',
			type: ['boolean', 'null'],
		},
		players: integer,
	}),
	summary: string,
	tags: stringList,
	updatedAt: timestamp,
	url: { description: 'Page on BedrockNexus.', type: 'string' },
	verified: { type: 'boolean' },
}

function errorResponse(description: string) {
	return {
		content: { 'application/json': { schema: ref('Error') } },
		description,
	}
}

export const catalogOpenApiDocument = {
	components: {
		responses: {
			'400': errorResponse('A query parameter is invalid.'),
			'404': errorResponse('The resource does not exist or is not public.'),
			'429': errorResponse('Rate limit exceeded.'),
			'503': errorResponse('The catalog is temporarily unavailable.'),
		},
		schemas: {
			AddonDetail: object({
				...contentSummaryProperties,
				...contentDetailProperties,
				metadata: addonMetadata,
			}),
			AddonSummary: object({
				...contentSummaryProperties,
				metadata: addonMetadata,
			}),
			GameVersion: object({
				name: {
					description:
						'As shown on the site, and what `gameVersion` filters match.',
					type: 'string',
				},
				version: {
					description: 'The Minecraft version alone, such as `1.26.60`.',
					type: 'string',
				},
			}),
			Update: object({
				found: {
					description:
						'False if the item does not exist, is not public, or is in another section.',
					type: 'boolean',
				},
				id: string,
				installedVersion: nullableString,
				latestVersion: nullableString,
				release: {
					description: 'The newest public release, if any.',
					oneOf: [
						{ type: 'null' },
						withOptional(
							object({
								...releaseProperties,
								...compatibilityProperties,
								dependencies: arrayOf(ref('Dependency')),
							}),
							{
								files: {
									...arrayOf(ref('ModFile')),
									description:
										'Mods only: the game and server builds. Download the one for where the mod runs.',
								},
							},
						),
					],
				},
				section: { enum: UPDATE_SECTIONS, type: 'string' },
				slug: nullableString,
				updateAvailable: {
					description:
						'True if a version was sent and the newest release has a different one.',
					type: 'boolean',
				},
			}),
			Category: object({
				description: nullableString,
				name: string,
				slug: string,
			}),
			CategorySummary: object({ name: string, slug: string }),
			ContentRelease: object({
				...releaseProperties,
				...compatibilityProperties,
				downloads: integer,
			}),
			Dependency: object({
				kind: {
					description:
						'`required`: install it too. `optional`: works with it. `incompatible`: do not install both.',
					enum: ['required', 'optional', 'incompatible'],
					type: 'string',
				},
				source: {
					description:
						'`manifest`: read from the pack manifest. `creator`: declared by the publisher.',
					enum: ['creator', 'manifest'],
					type: 'string',
				},
				section: {
					description: 'Set when the dependency is a BedrockNexus listing.',
					enum: [...UPDATE_SECTIONS, null],
					type: ['string', 'null'],
				},
				id: nullableString,
				name: nullableString,
				url: {
					description: 'External link, for dependencies not on BedrockNexus.',
					type: ['string', 'null'],
				},
				packUuid: {
					description:
						'A pack the manifest needs that no public listing contains.',
					type: ['string', 'null'],
				},
				packVersion: nullableString,
			}),
			PackLookup: object({
				uuid: string,
				found: { type: 'boolean' },
				section: {
					enum: ['addons', 'resource-packs', null],
					type: ['string', 'null'],
				},
				id: nullableString,
				slug: nullableString,
				name: nullableString,
				url: { description: 'Page on BedrockNexus.', type: ['string', 'null'] },
			}),
			Error: object({
				error: object({
					code: {
						description:
							'INVALID_PARAMETER, NOT_FOUND, RATE_LIMITED, CATALOG_UNAVAILABLE or INTERNAL_ERROR.',
						type: 'string',
					},
					message: string,
				}),
			}),
			GalleryImage: object({ caption: nullableString, url: string }),
			Review: object({
				author: {
					oneOf: [
						{ type: 'null' },
						object({
							displayName: nullableString,
							imageUrl: nullableString,
							url: {
								description: 'Profile on BedrockNexus.',
								type: ['string', 'null'],
							},
						}),
					],
				},
				content: string,
				createdAt: timestamp,
				edited: { type: 'boolean' },
				helpful: integer,
				rating: { maximum: 5, minimum: 1, type: 'integer' },
				reply: {
					description: "The creator's or owner's reply.",
					oneOf: [
						{ type: 'null' },
						object({ content: string, createdAt: timestamp }),
					],
				},
			}),
			ReviewSummary: object({
				averageRating: number,
				distribution: {
					additionalProperties: integer,
					description: 'Reviews per star rating, keyed "1" to "5".',
					type: 'object',
				},
				total: integer,
			}),
			ServerStatus: object({
				checkedAt: timestamp,
				lastOnlineAt: timestamp,
				latencyMs: nullableInteger,
				maxPlayers: nullableInteger,
				online: {
					description: 'Null until the first check.',
					type: ['boolean', 'null'],
				},
				players: integer,
				uptimePercent: {
					description: 'Share of recent checks that found it online.',
					type: ['number', 'null'],
				},
				version: nullableString,
			}),
			Owner: object({
				displayName: nullableString,
				imageUrl: nullableString,
				slug: nullableString,
				type: { enum: ['user', 'organization'], type: 'string' },
			}),
			Pagination: object({
				hasMore: {
					description:
						'Keep requesting while true. A page can be short, or empty, while more results remain.',
					type: 'boolean',
				},
				nextCursor: nullableString,
			}),
			PluginDetail: object({
				...pluginSummaryProperties,
				description: { description: 'Markdown.', type: 'string' },
				licenseCustom: nullableString,
				links: object(links),
				repository: object({
					defaultBranch: string,
					fullName: string,
					url: string,
				}),
			}),
			PluginRelease: object({
				...releaseProperties,
				buildLogsUrl: nullableString,
				commitSha: nullableString,
				githubReleaseUrl: nullableString,
				verifiedBuild: {
					description: 'Built by the unmodified managed workflow.',
					type: 'boolean',
				},
			}),
			PluginSummary: object(pluginSummaryProperties),
			ModDetail: object({
				...modSummaryProperties,
				description: { description: 'Markdown.', type: 'string' },
				licenseCustom: nullableString,
				links: object(links),
				repository: object({
					defaultBranch: string,
					fullName: string,
					url: string,
				}),
			}),
			ModFile: modFileSchema,
			ModLoader: object({
				description: string,
				modCount: integer,
				name: string,
				repositoryUrl: nullableString,
				slug: string,
				targets: {
					items: { enum: MOD_TARGETS, type: 'string' },
					type: 'array',
				},
				websiteUrl: string,
			}),
			ModRelease: object({
				...releaseProperties,
				buildLogsUrl: nullableString,
				commitSha: nullableString,
				files: {
					...arrayOf(ref('ModFile')),
					description:
						'The game (`client`) and server builds. The top-level file is the first of them.',
				},
				githubReleaseUrl: nullableString,
				verifiedBuild: {
					description: 'Built by the unmodified managed workflow.',
					type: 'boolean',
				},
			}),
			ModSummary: object(modSummaryProperties),
			ResourcePackDetail: object({
				...contentSummaryProperties,
				...contentDetailProperties,
				metadata: resourcePackMetadata,
			}),
			ResourcePackSummary: object({
				...contentSummaryProperties,
				metadata: resourcePackMetadata,
			}),
			ServerDetail: object({
				...serverSummaryProperties,
				description: { description: 'Markdown.', type: 'string' },
				links: object({
					discord: nullableString,
					store: nullableString,
					website: nullableString,
					wiki: nullableString,
				}),
				owner: nullableRef('Owner'),
				software: {
					description: 'Declared by the server owner.',
					oneOf: [{ type: 'null' }, object({ name: string, slug: string })],
				},
			}),
			ServerSoftware: object({
				description: string,
				logoUrl: nullableString,
				name: string,
				repositoryUrl: nullableString,
				slug: string,
				websiteUrl: nullableString,
			}),
			ServerSummary: object(serverSummaryProperties),
		},
	},
	info: {
		description:
			'Read-only public data for launchers, bots and community sites. Timestamps are ISO 8601 in UTC, and missing optional values are null.',
		title: 'BedrockNexus Catalog API',
		version: '1.0.0',
	},
	openapi: '3.1.0',
	paths: {
		...contentPaths(
			'/v1/addons',
			'add-on',
			'add-ons',
			'AddonSummary',
			'AddonDetail',
		),
		...contentPaths(
			'/v1/resource-packs',
			'resource pack',
			'resource packs',
			'ResourcePackSummary',
			'ResourcePackDetail',
			[repeatable('resolution', 'Pack resolution.', RESOLUTIONS)],
		),
		'/v1/addon-categories': get('Add-on categories', listOf(ref('Category'))),
		'/v1/game-versions': get(
			'Minecraft versions shown in version pickers',
			listOf(ref('GameVersion')),
		),
		'/v1/openapi.json': get('This document', { type: 'object' }, [], ['429']),
		'/v1/mod-categories': get(
			'Mod categories',
			listOf(ref('Category')),
			[],
			ITEM_ERRORS,
		),
		'/v1/mod-loaders': get(
			'Mod loaders mods are published for',
			listOf(ref('ModLoader')),
			[],
			ITEM_ERRORS,
		),
		'/v1/mods': get(
			'Search and browse published mods',
			pageOf(ref('ModSummary')),
			[
				...listParameters,
				enumeration('sort', 'Defaults to latest.', ['latest', 'rating']),
				repeatable(
					'category',
					'Category slug. Results filtered this way, or by runsOn, are not paginated and stop at `limit`.',
				),
				repeatable(
					'runsOn',
					'Where the mod runs: `client` (the game) or `server`.',
					MOD_TARGETS,
				),
			],
			['400', '404', '429', '503'],
		),
		'/v1/mods/{reference}': get(
			'A published mod',
			dataOf(ref('ModDetail')),
			[contentReference],
			ITEM_ERRORS,
		),
		'/v1/mods/{reference}/releases/{version}/download': downloadRoute([
			enumeration(
				'target',
				'The game (`client`) or `server` build. Defaults to the first file, the game build when there is one.',
				MOD_TARGETS,
			),
		]),
		'/v1/mods/{reference}/releases': get(
			"A mod's published releases, newest first (at most 50)",
			listOf(ref('ModRelease')),
			[contentReference],
			ITEM_ERRORS,
		),
		'/v1/mods/{reference}/releases/{version}': get(
			'One published release of a mod',
			dataOf(ref('ModRelease')),
			[contentReference, versionPath],
			ITEM_ERRORS,
		),
		'/v1/plugin-categories': get(
			'Plugin categories',
			listOf(ref('Category')),
			[],
			ITEM_ERRORS,
		),
		'/v1/plugins': get(
			'Search and browse published plugins',
			pageOf(ref('PluginSummary')),
			[
				...listParameters,
				enumeration('sort', 'Defaults to latest.', ['latest', 'rating']),
				repeatable(
					'category',
					'Category slug. Results filtered this way, or by several software, are not paginated and stop at `limit`.',
				),
				repeatable('software', 'Server software slug.'),
			],
			['400', '404', '429', '503'],
		),
		'/v1/plugins/{reference}': get(
			'A published plugin',
			dataOf(ref('PluginDetail')),
			[contentReference],
			ITEM_ERRORS,
		),
		'/v1/plugins/{reference}/releases/{version}/download': downloadRoute(),
		'/v1/plugins/{reference}/releases': get(
			"A plugin's published releases, newest first (at most 50)",
			listOf(ref('PluginRelease')),
			[contentReference],
			ITEM_ERRORS,
		),
		'/v1/plugins/{reference}/releases/{version}': get(
			'One published release of a plugin',
			dataOf(ref('PluginRelease')),
			[contentReference, versionPath],
			ITEM_ERRORS,
		),
		'/v1/resource-pack-categories': get(
			'Resource pack categories',
			listOf(ref('Category')),
		),
		'/v1/server-categories': get('Server gamemodes', listOf(ref('Category'))),
		'/v1/server-software': get(
			'Server software owners can declare',
			listOf(ref('ServerSoftware')),
		),
		'/v1/servers': get(
			'Search and browse published servers',
			pageOf(ref('ServerSummary')),
			[
				...listParameters,
				enumeration('sort', 'Defaults to players.', [
					'players',
					'trending',
					'rating',
					'newest',
					'saved',
				]),
				enumeration('status', 'Only servers with this live status.', [
					'online',
					'offline',
				]),
				parameter('software', 'Server software slug.'),
				repeatable('category', 'Gamemode slug.'),
				repeatable('gameVersion', 'Minecraft version the owner lists.'),
				repeatable('region', 'Region.'),
			],
			LIST_ERRORS,
		),
		'/v1/updates': {
			post: {
				requestBody: {
					content: {
						'application/json': {
							schema: object({
								items: {
									items: {
										properties: {
											id: {
												description: 'The `id` (preferred) or current `slug`.',
												type: 'string',
											},
											section: { enum: UPDATE_SECTIONS, type: 'string' },
											version: {
												description: 'The installed version, if any.',
												type: 'string',
											},
										},
										required: ['id', 'section'],
										type: 'object',
									},
									maxItems: 100,
									minItems: 1,
									type: 'array',
								},
							}),
						},
					},
					required: true,
				},
				responses: {
					'200': {
						content: { 'application/json': { schema: listOf(ref('Update')) } },
						description: 'One result per item, in request order.',
					},
					'400': { $ref: '#/components/responses/400' },
					'429': { $ref: '#/components/responses/429' },
					'503': { $ref: '#/components/responses/503' },
				},
				summary: 'The newest release of up to 100 installed items',
			},
		},
		'/v1/packs/lookup': {
			post: {
				requestBody: {
					content: {
						'application/json': {
							schema: object({
								uuids: {
									description: 'Pack header UUIDs from installed manifests.',
									items: { type: 'string' },
									maxItems: 100,
									minItems: 1,
									type: 'array',
								},
							}),
						},
					},
					required: true,
				},
				responses: {
					'200': {
						content: {
							'application/json': { schema: listOf(ref('PackLookup')) },
						},
						description:
							'One result per UUID, in request order. A UUID belongs to the listing that published it first.',
					},
					'400': { $ref: '#/components/responses/400' },
					'429': { $ref: '#/components/responses/429' },
					'503': { $ref: '#/components/responses/503' },
				},
				summary: 'Which listings up to 100 installed packs came from',
			},
		},
		'/v1/servers/{reference}': get(
			'A published server, with its latest status',
			dataOf(ref('ServerDetail')),
			[serverReference],
			ITEM_ERRORS,
		),
		'/v1/servers/{reference}/status': get(
			"A server's latest ping",
			dataOf(ref('ServerStatus')),
			[serverReference],
			ITEM_ERRORS,
		),
		'/v1/servers/{reference}/gallery': get(
			"A server's screenshots, in the owner's order",
			listOf(ref('GalleryImage')),
			[serverReference],
			ITEM_ERRORS,
		),
		'/v1/servers/{reference}/reviews': get(
			"A server's reviews and rating summary",
			reviewsBody,
			[serverReference, ...reviewParameters],
			['400', ...ITEM_ERRORS],
		),
	},
} as const
