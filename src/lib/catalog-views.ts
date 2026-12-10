/**
 * The public catalog contract. Hub's public queries return whole documents,
 * including audit and moderation fields, so every response is built field by
 * field here: a field added to a Hub document stays private until it is added
 * to one of these views.
 */

const DEFAULT_BEDROCK_PORT = 19_132

export interface CategoryDoc {
	_id: string
	description?: string
	name: string
	slug: string
}

interface UserOwner {
	displayUsername?: string
	image?: string
	type: 'user'
	username?: string
}

interface OrganizationOwner {
	logo?: string | null
	name: string
	slug: string
	type: 'organization'
}

type OwnerDoc = OrganizationOwner | UserOwner | null | undefined

interface AddonMetadata {
	behaviorPackIncluded: boolean
	dependencies: Array<{ name: string; url?: string }>
	experimentalFeaturesRequired: boolean
	resourcePackIncluded: boolean
	type: 'addon'
}

interface ResourcePackMetadata {
	contentTypes: string[]
	resolution: string
	type: 'resource_pack'
}

/** An add-on or resource pack; Hub stores both in its `projects` table. */
export interface ContentDoc {
	_id: string
	averageRating?: number
	bannerUrl?: string | null
	categories?: CategoryDoc[]
	credits?: Array<{ name: string; role: string; url?: string }>
	description?: string
	discordUrl?: string
	donationUrl?: string
	favouriteCount?: number
	followerCount?: number
	iconUrl?: string | null
	issueTrackerUrl?: string
	latestVersion?: {
		createdAt: number
		fileName?: string
		fileSize?: number
		gameVersions?: string[]
		version: string
	} | null
	latestVersionAt?: number
	latestVersionString?: string
	license?: string
	licenseCustom?: string
	metadata?: AddonMetadata | ResourcePackMetadata
	name: string
	owner?: OwnerDoc
	publishedAt?: number
	reviewCount?: number
	slug: string
	sourceUrl?: string
	summary: string
	supportedGameVersions?: string[]
	tags?: string[]
	totalDownloads?: number
	type: string
	updatedAt?: number
	websiteUrl?: string
	wikiUrl?: string
}

export interface ContentReleaseDoc {
	_id: string
	changelog?: string
	createdAt: number
	downloads?: number
	fileName?: string
	fileSize?: number
	gameVersions?: string[]
	project?: { type: string; reference?: string }
	sha256?: string | null
	minEngineVersion?: string
	breakingChanges?: boolean
	version: string
}

export interface PluginCardDoc {
	categories?: Array<{ name: string; slug: string }>
	creator?: {
		avatarUrl?: string
		displayName: string
		username: string
	} | null
	iconUrl?: string
	latestVersion?: {
		publishedAt?: number
		verifiedBuild: boolean
		version: string
	} | null
	license?: string
	name: string
	organization?: { avatarUrl?: string; name: string; slug: string } | null
	publicId: string
	publishedAt?: number
	ratingAverage?: number
	ratingCount?: number
	slug: string
	// The section on Hub: /plugins or /mods.
	kind?: 'plugins' | 'mods'
	// A plugin's server software, or a mod's mod loader.
	platform?: {
		type: 'software' | 'loader'
		slug: string
		name: string
		websiteUrl?: string
	}
	// Mods: where the latest version runs.
	modTargets?: ModTarget[]
	// What Hub returned before `platform`; read only while both versions run.
	software?: { name: string; slug: string }
	summary: string
	updatedAt?: number
}

/** Where a mod build runs: the game (client) or Bedrock Dedicated Server. */
export type ModTarget = 'client' | 'server'

export interface PluginVersionDoc {
	changelog?: string
	minecraftVersion?: string
	normalizedVersion: string
	publishedAt?: number
	release?: {
		asset?: { name: string; sha256?: string; size: number } | null
		// Mods: the game and server builds.
		files?: { name: string; sha256: string; size: number; target: ModTarget }[]
		build?: { logsUrl?: string } | null
		commitSha?: string
		githubReleaseUrl?: string
		verifiedBuild?: boolean
	} | null
	version: string
}

export interface PluginDoc {
	description?: string
	licenseCustom?: string
	links?: {
		discord?: string
		donation?: string
		issues?: string
		website?: string
		wiki?: string
	}
	project: PluginCardDoc
	repository: { defaultBranch: string; fullName: string; htmlUrl: string }
	versions: PluginVersionDoc[]
}

export interface ServerDoc {
	_id: string
	averageRating?: number
	bannerUrl?: string | null
	categories?: CategoryDoc[]
	description?: string
	discordUrl?: string
	favouriteCount?: number
	followerCount?: number
	gameVersions?: string[]
	ipAddress: string
	language?: string[]
	logoUrl?: string | null
	maxPlayers?: number
	name: string
	online?: boolean
	owner?: OwnerDoc
	playerCount?: number
	port: number
	publishedAt?: number
	region?: string
	reviewCount?: number
	slug: string
	smallDescription: string
	software?: { name: string; slug: string } | null
	storeUrl?: string
	tags?: string[]
	updatedAt?: number
	offlineHiddenAt?: number
	verifiedAt?: number
	website?: string
	wikiUrl?: string
}

export interface GameVersionDoc {
	version: string
}

/** The newest release of one requested item, or null if it cannot be found. */
export interface DependencyDoc {
	kind: 'required' | 'optional' | 'incompatible'
	source: 'creator' | 'manifest'
	listing: { section: string; id: string } | null
	name: string | null
	url: string | null
	packUuid: string | null
	packVersion: string | null
}

export type LatestReleaseDoc = {
	id: string
	release: {
		downloadPath: string | null
		fileName: string | null
		fileSize: number | null
		gameVersions: string[]
		minEngineVersion?: string | null
		breakingChanges?: boolean
		dependencies?: DependencyDoc[]
		publishedAt: number | null
		sha256: string | null
		version: string
		// Mods: each target's build.
		files?: {
			downloadPath: string
			fileName: string
			fileSize: number
			sha256: string
			target: ModTarget
		}[]
	} | null
	slug: string
} | null

export type PackLookupDoc = {
	section: string
	id: string
	slug: string
	name: string
} | null

export interface SoftwareDoc {
	description?: string
	logoUrl?: string
	name: string
	repositoryUrl?: string
	slug: string
	websiteUrl?: string
}

function toTimestamp(epochMs: number | undefined) {
	return epochMs === undefined ? null : new Date(epochMs).toISOString()
}

function hubUrlFor(hubUrl: string, path: string) {
	return new URL(path, hubUrl).toString()
}

/** Resource packs stored before the rename still have the old type. */
export function toContentType(type: string) {
	return type === 'texture_pack' ? 'resource_pack' : type
}

function toMetadata(metadata: ContentDoc['metadata']) {
	if (metadata?.type === 'addon') {
		return {
			behaviorPackIncluded: metadata.behaviorPackIncluded,
			dependencies: metadata.dependencies.map(({ name, url }) => ({
				name,
				url: url ?? null,
			})),
			experimentalFeaturesRequired: metadata.experimentalFeaturesRequired,
			resourcePackIncluded: metadata.resourcePackIncluded,
		}
	}
	if (metadata?.type === 'resource_pack') {
		return {
			contentTypes: metadata.contentTypes,
			resolution: metadata.resolution,
		}
	}
	return null
}

function toOwner(owner: OwnerDoc) {
	if (owner?.type === 'organization') {
		return {
			displayName: owner.name,
			imageUrl: owner.logo ?? null,
			slug: owner.slug,
			type: owner.type,
		}
	}
	if (owner?.type === 'user') {
		return {
			displayName: owner.displayUsername ?? owner.username ?? null,
			imageUrl: owner.image ?? null,
			slug: owner.username ?? null,
			type: owner.type,
		}
	}
	return null
}

function toCategorySummary({ name, slug }: { name: string; slug: string }) {
	return { name, slug }
}

export function toCategoryView(category: CategoryDoc) {
	return {
		description: category.description ?? null,
		name: category.name,
		slug: category.slug,
	}
}

/** Hub links by stable ID, since slugs can be edited. */
function contentPagePath(type: string, id: string) {
	return type === 'addon' ? `/addons/a_${id}` : `/resource-packs/rp_${id}`
}

export function toContentSummary(content: ContentDoc, hubUrl: string) {
	return {
		bannerUrl: content.bannerUrl ?? null,
		categories: (content.categories ?? []).map(toCategorySummary),
		gameVersions: content.supportedGameVersions ?? [],
		iconUrl: content.iconUrl ?? null,
		id: content._id,
		latestVersion: content.latestVersionString ?? null,
		latestVersionAt: toTimestamp(content.latestVersionAt),
		metadata: toMetadata(content.metadata),
		name: content.name,
		publishedAt: toTimestamp(content.publishedAt),
		slug: content.slug,
		stats: {
			averageRating: content.averageRating ?? 0,
			downloads: content.totalDownloads ?? 0,
			// `favourites` is the older name; both now count followers.
			favourites: content.followerCount ?? content.favouriteCount ?? 0,
			followers: content.followerCount ?? content.favouriteCount ?? 0,
			reviews: content.reviewCount ?? 0,
		},
		summary: content.summary,
		tags: content.tags ?? [],
		updatedAt: toTimestamp(content.updatedAt),
		url: hubUrlFor(
			hubUrl,
			contentPagePath(toContentType(content.type), content._id),
		),
	}
}

export function toContentDetail(content: ContentDoc, hubUrl: string) {
	return {
		...toContentSummary(content, hubUrl),
		credits: (content.credits ?? []).map(({ name, role, url }) => ({
			name,
			role,
			url: url ?? null,
		})),
		description: content.description ?? '',
		license: content.license ?? null,
		licenseCustom: content.licenseCustom ?? null,
		links: {
			discord: content.discordUrl ?? null,
			donation: content.donationUrl ?? null,
			issues: content.issueTrackerUrl ?? null,
			source: content.sourceUrl ?? null,
			website: content.websiteUrl ?? null,
			wiki: content.wikiUrl ?? null,
		},
		owner: toOwner(content.owner),
	}
}

/** Launcher downloads stay on this API; Convex enforces availability and counting. */
export function toContentRelease(
	release: ContentReleaseDoc,
	apiUrl: string,
	section: string,
	reference: string,
) {
	return {
		changelog: release.changelog ?? '',
		downloads: release.downloads ?? 0,
		downloadUrl: hubUrlFor(
			apiUrl,
			`/v1/${section}/${encodeURIComponent(reference)}/releases/${encodeURIComponent(release.version)}/download`,
		),
		fileName: release.fileName ?? null,
		fileSize: release.fileSize ?? null,
		gameVersions: release.gameVersions ?? [],
		minEngineVersion: release.minEngineVersion ?? null,
		breakingChanges: release.breakingChanges ?? false,
		publishedAt: toTimestamp(release.createdAt),
		sha256: release.sha256 ?? null,
		version: release.version,
	}
}

function toPluginOwner({ creator, organization }: PluginCardDoc) {
	if (organization) {
		return {
			displayName: organization.name,
			imageUrl: organization.avatarUrl ?? null,
			slug: organization.slug,
			type: 'organization' as const,
		}
	}
	if (creator) {
		return {
			displayName: creator.displayName,
			imageUrl: creator.avatarUrl ?? null,
			slug: creator.username,
			type: 'user' as const,
		}
	}
	return null
}

/** The server software or mod loader, from either Hub version. */
function platformOf(plugin: PluginCardDoc) {
	return plugin.platform ?? plugin.software ?? { name: '', slug: '' }
}

export function toPluginSummary(plugin: PluginCardDoc, hubUrl: string) {
	return {
		categories: (plugin.categories ?? []).map(toCategorySummary),
		iconUrl: plugin.iconUrl ?? null,
		id: plugin.publicId,
		latestVersion: plugin.latestVersion?.version ?? null,
		latestVersionAt: toTimestamp(plugin.latestVersion?.publishedAt),
		license: plugin.license ?? null,
		name: plugin.name,
		owner: toPluginOwner(plugin),
		publishedAt: toTimestamp(plugin.publishedAt),
		slug: plugin.slug,
		software: {
			name: platformOf(plugin).name,
			slug: platformOf(plugin).slug,
		},
		stats: {
			averageRating: plugin.ratingAverage ?? 0,
			reviews: plugin.ratingCount ?? 0,
		},
		summary: plugin.summary,
		updatedAt: toTimestamp(plugin.updatedAt),
		url: hubUrlFor(hubUrl, `/plugins/${plugin.publicId}`),
	}
}

export function toPluginDetail(plugin: PluginDoc, hubUrl: string) {
	return {
		...toPluginSummary(plugin.project, hubUrl),
		description: plugin.description ?? '',
		licenseCustom: plugin.licenseCustom ?? null,
		links: {
			discord: plugin.links?.discord ?? null,
			donation: plugin.links?.donation ?? null,
			issues: plugin.links?.issues ?? null,
			website: plugin.links?.website ?? null,
			wiki: plugin.links?.wiki ?? null,
		},
		repository: {
			defaultBranch: plugin.repository.defaultBranch,
			fullName: plugin.repository.fullName,
			url: plugin.repository.htmlUrl,
		},
	}
}

/** The same shape as other releases, plus how the plugin's file was built. */
export function toPluginRelease(
	publicId: string,
	version: PluginVersionDoc,
	apiUrl: string,
) {
	const release = version.release
	const asset = release?.asset

	return {
		buildLogsUrl: release?.build?.logsUrl ?? null,
		changelog: version.changelog ?? '',
		commitSha: release?.commitSha ?? null,
		downloadUrl: asset
			? hubUrlFor(
					apiUrl,
					`/v1/plugins/${encodeURIComponent(publicId)}/releases/${encodeURIComponent(version.normalizedVersion)}/download`,
				)
			: null,
		fileName: asset?.name ?? null,
		fileSize: asset?.size ?? null,
		gameVersions: version.minecraftVersion ? [version.minecraftVersion] : [],
		githubReleaseUrl: release?.githubReleaseUrl ?? null,
		publishedAt: toTimestamp(version.publishedAt),
		sha256: asset?.sha256 ?? null,
		verifiedBuild: release?.verifiedBuild ?? false,
		version: version.version,
	}
}

/** A mod: like a plugin, but for a mod loader, with where it runs. */
export function toModSummary(mod: PluginCardDoc, hubUrl: string) {
	const { software: _software, ...summary } = toPluginSummary(mod, hubUrl)
	return {
		...summary,
		loader: {
			name: platformOf(mod).name,
			slug: platformOf(mod).slug,
			websiteUrl: mod.platform?.websiteUrl ?? null,
		},
		runsOn: mod.modTargets ?? [],
		url: hubUrlFor(hubUrl, `/mods/${mod.publicId}`),
	}
}

export function toModDetail(mod: PluginDoc, hubUrl: string) {
	const { software: _software, ...detail } = toPluginDetail(mod, hubUrl)
	return { ...detail, ...toModSummary(mod.project, hubUrl) }
}

/**
 * A mod release: its game and server builds are separate files, each with
 * its own download. The top-level file is the first one, the game build when
 * there is one.
 */
export function toModRelease(
	publicId: string,
	version: PluginVersionDoc,
	apiUrl: string,
) {
	const base = toPluginRelease(publicId, version, apiUrl)
	const downloadPath = `/v1/mods/${encodeURIComponent(publicId)}/releases/${encodeURIComponent(version.normalizedVersion)}/download`
	return {
		...base,
		downloadUrl: base.downloadUrl ? hubUrlFor(apiUrl, downloadPath) : null,
		files: (version.release?.files ?? []).map((file) => ({
			downloadUrl: hubUrlFor(apiUrl, `${downloadPath}?target=${file.target}`),
			fileName: file.name,
			fileSize: file.size,
			sha256: file.sha256,
			target: file.target,
		})),
	}
}

/** Hub links servers by address, leaving out the default Bedrock port. */
function serverPagePath({ ipAddress, port }: ServerDoc) {
	const host = ipAddress.trim().replace(/\.$/, '').toLowerCase()
	return `/server/${port === DEFAULT_BEDROCK_PORT ? host : `${host}:${port}`}`
}

export function toServerSummary(server: ServerDoc, hubUrl: string) {
	return {
		address: { host: server.ipAddress, port: server.port },
		bannerUrl: server.bannerUrl ?? null,
		categories: (server.categories ?? []).map(toCategorySummary),
		gameVersions: server.gameVersions ?? [],
		id: server._id,
		languages: server.language ?? [],
		listed: server.offlineHiddenAt === undefined,
		logoUrl: server.logoUrl ?? null,
		name: server.name,
		publishedAt: toTimestamp(server.publishedAt),
		region: server.region ?? null,
		slug: server.slug,
		stats: {
			averageRating: server.averageRating ?? 0,
			favourites: server.followerCount ?? server.favouriteCount ?? 0,
			followers: server.followerCount ?? server.favouriteCount ?? 0,
			reviews: server.reviewCount ?? 0,
		},
		status: {
			maxPlayers: server.maxPlayers ?? null,
			online: server.online ?? null,
			players: server.playerCount ?? 0,
		},
		summary: server.smallDescription,
		tags: server.tags ?? [],
		updatedAt: toTimestamp(server.updatedAt),
		url: hubUrlFor(hubUrl, serverPagePath(server)),
		verified: server.verifiedAt !== undefined,
	}
}

export function toServerDetail(server: ServerDoc, hubUrl: string) {
	return {
		...toServerSummary(server, hubUrl),
		description: server.description ?? '',
		links: {
			discord: server.discordUrl ?? null,
			store: server.storeUrl ?? null,
			website: server.website ?? null,
			wiki: server.wikiUrl ?? null,
		},
		owner: toOwner(server.owner),
		software: server.software
			? { name: server.software.name, slug: server.software.slug }
			: null,
	}
}

/**
 * `name` is what the site shows and what filters match, such as
 * "26.60 (1.26.60)". `version` is just the Minecraft version, for comparing.
 */
export function toGameVersionView({ version: name }: GameVersionDoc) {
	const version = /\(([^()]+)\)\s*$/.exec(name)?.[1] ?? name
	return { name, version: version.trim() }
}

export function toUpdateView(
	item: { id: string; section: string; version?: string },
	latest: LatestReleaseDoc,
	apiUrl: string,
) {
	const release = latest?.release
	return {
		found: latest !== null,
		id: latest?.id ?? item.id,
		installedVersion: item.version ?? null,
		latestVersion: release?.version ?? null,
		release: release
			? {
					downloadUrl: release.downloadPath
						? hubUrlFor(
								apiUrl,
								`/v1/${item.section}/${encodeURIComponent(latest?.id ?? item.id)}/releases/${encodeURIComponent(release.version)}/download`,
							)
						: null,
					fileName: release.fileName,
					fileSize: release.fileSize,
					gameVersions: release.gameVersions,
					minEngineVersion: release.minEngineVersion ?? null,
					breakingChanges: release.breakingChanges ?? false,
					dependencies: (release.dependencies ?? []).map((dependency) => ({
						kind: dependency.kind,
						source: dependency.source,
						section: dependency.listing?.section ?? null,
						id: dependency.listing?.id ?? null,
						name: dependency.name,
						url: dependency.url,
						packUuid: dependency.packUuid,
						packVersion: dependency.packVersion,
					})),
					publishedAt:
						release.publishedAt === null
							? null
							: toTimestamp(release.publishedAt),
					sha256: release.sha256,
					version: release.version,
					...(release.files
						? {
								files: release.files.map((file) => ({
									downloadUrl: hubUrlFor(
										apiUrl,
										`/v1/${item.section}/${encodeURIComponent(latest?.id ?? item.id)}/releases/${encodeURIComponent(release.version)}/download?target=${file.target}`,
									),
									fileName: file.fileName,
									fileSize: file.fileSize,
									sha256: file.sha256,
									target: file.target,
								})),
							}
						: {}),
				}
			: null,
		section: item.section,
		slug: latest?.slug ?? null,
		updateAvailable:
			item.version !== undefined &&
			release !== null &&
			release !== undefined &&
			release.version !== item.version,
	}
}

export function toPackLookupView(
	uuid: string,
	pack: PackLookupDoc,
	hubUrl: string,
) {
	return {
		uuid,
		found: pack !== null,
		section: pack?.section ?? null,
		id: pack?.id ?? null,
		slug: pack?.slug ?? null,
		name: pack?.name ?? null,
		url: pack
			? hubUrlFor(
					hubUrl,
					contentPagePath(
						pack.section === 'addons' ? 'addon' : 'resource_pack',
						pack.id,
					),
				)
			: null,
	}
}

export function toSoftwareView(software: SoftwareDoc) {
	return {
		description: software.description ?? '',
		logoUrl: software.logoUrl ?? null,
		name: software.name,
		repositoryUrl: software.repositoryUrl ?? null,
		slug: software.slug,
		websiteUrl: software.websiteUrl ?? null,
	}
}

export interface GalleryDoc {
	caption?: string
	fileName: string
	url: string
}

/** Screenshots, in the order the owner chose. */
export function toGalleryView(item: GalleryDoc) {
	return { caption: item.caption || null, url: item.url }
}

export interface ReviewDoc {
	authorReply?: { content: string; createdAt: number }
	content?: string
	createdAt: number
	helpfulCount?: number
	isEdited?: boolean
	rating: number
	updatedAt?: number
	user: {
		displayUsername?: string
		image?: string
		name?: string
		username?: string
	} | null
}

export interface ReviewStatsDoc {
	averageRating: number
	distribution: Record<string, number>
	totalReviews: number
}

/** Pictures saved inline as data URLs are too large to pass on. */
function publicImage(image: string | undefined) {
	return image && /^https?:\/\//.test(image) ? image : null
}

export function toReviewView(review: ReviewDoc, hubUrl: string) {
	const { user } = review
	return {
		author: user
			? {
					displayName:
						user.displayUsername || user.username || user.name || null,
					imageUrl: publicImage(user.image),
					url: user.username
						? hubUrlFor(hubUrl, `/user/${encodeURIComponent(user.username)}`)
						: null,
				}
			: null,
		content: review.content ?? '',
		createdAt: toTimestamp(review.createdAt),
		edited: review.isEdited ?? false,
		helpful: review.helpfulCount ?? 0,
		rating: review.rating,
		reply: review.authorReply
			? {
					content: review.authorReply.content,
					createdAt: toTimestamp(review.authorReply.createdAt),
				}
			: null,
	}
}

export function toReviewStatsView(stats: ReviewStatsDoc) {
	return {
		averageRating: stats.averageRating,
		distribution: Object.fromEntries(
			['1', '2', '3', '4', '5'].map((stars) => [
				stars,
				stats.distribution[stars] ?? 0,
			]),
		),
		total: stats.totalReviews,
	}
}

export interface ServerStatusDoc {
	checksTotal: number
	lastChecked: number
	lastOnline?: number
	latency?: number
	maxPlayers: number
	online: boolean
	playerCount: number
	uptimePercent: number
	version?: string
}

/** The latest ping. Null fields were not reported by the server. */
export function toServerStatusView(status: ServerStatusDoc | null) {
	if (!status) {
		return {
			checkedAt: null,
			lastOnlineAt: null,
			latencyMs: null,
			maxPlayers: null,
			online: null,
			players: 0,
			uptimePercent: null,
			version: null,
		}
	}
	return {
		checkedAt: toTimestamp(status.lastChecked),
		lastOnlineAt: toTimestamp(status.lastOnline),
		latencyMs:
			status.online && status.latency !== undefined
				? Math.round(status.latency)
				: null,
		maxPlayers: status.online ? status.maxPlayers : null,
		online: status.online,
		players: status.online ? status.playerCount : 0,
		uptimePercent:
			status.checksTotal > 0
				? Math.round(status.uptimePercent * 10) / 10
				: null,
		version: status.version ?? null,
	}
}
