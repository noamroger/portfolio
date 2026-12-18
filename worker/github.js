// GET /api/github: neutral, aggregated GitHub activity for the site.
//
// No database: the final JSON is kept in the Cloudflare cache of each data
// center (Cache API), with the time it was fetched. Younger than FRESH_SECONDS,
// it is served as it is. Older, it is still served and a refresh starts in the
// background, so a visitor only waits for GitHub when that data center has no
// copy at all (first visit after a deploy or an eviction). Browsers never keep
// it (no-store): a phone tab reopened days later must not show an old date.
//
// The GitHub token (GITHUB_TOKEN, a Worker secret) never leaves the server and
// private repositories are only ever counted: their name, URL and description
// are dropped before anything is cached.

const FRESH_SECONDS = 10 * 60;
// How long the cache keeps a copy at all: a stale copy beats no data when
// GitHub is down or the token expired.
const KEEP_SECONDS = 7 * 24 * 60 * 60;
// After a failed refresh, no new attempt from this isolate before this delay,
// so a GitHub outage or a bad token cannot burn the token's quota.
const RETRY_SECONDS = 2 * 60;
const RECENT_COUNT = 5;
const TOP_LANGUAGES = 5;

// Repositories Noam owns: counts, languages and the date of their last push.
// Plus every repository he committed to over the last year, owned or not
// (a contribution to someone else's project, a fork): without them, a week
// of work on another person's repository leaves "last push" days behind.
// The date of his own latest commit there needs his node id, hence $id.
const QUERY = `
query($id: ID!) {
	viewer {
		contributionsCollection {
			contributionCalendar { totalContributions }
			commitContributionsByRepository(maxRepositories: 25) {
				repository {
					nameWithOwner
					url
					isPrivate
					owner { login }
					primaryLanguage { name }
					defaultBranchRef {
						target {
							... on Commit {
								history(first: 1, author: { id: $id }) { nodes { committedDate } }
							}
						}
					}
				}
				contributions(first: 1, orderBy: { field: OCCURRED_AT, direction: DESC }) { nodes { occurredAt } }
			}
		}
		repositories(first: 100, ownerAffiliations: OWNER, orderBy: { field: PUSHED_AT, direction: DESC }) {
			totalCount
			nodes {
				name
				nameWithOwner
				url
				isPrivate
				isFork
				parent { nameWithOwner }
				pushedAt
				primaryLanguage { name }
				languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
					edges { size node { name } }
				}
			}
		}
	}
}`;

async function graphql(token, query, variables) {
	const response = await fetch('https://api.github.com/graphql', {
		method: 'POST',
		headers: {
			Authorization: `Bearer ${token}`,
			'Content-Type': 'application/json',
			'User-Agent': 'noamroger.fr portfolio',
		},
		body: JSON.stringify({ query, variables }),
	});
	if (!response.ok) {
		// 401: wrong or expired token. 403: token without access, or rate limit.
		throw new Error(`GitHub answered HTTP ${response.status}`);
	}
	return response.json();
}

const latest = (...dates) => dates.filter(Boolean).sort().at(-1) ?? null;

async function fetchStats(token) {
	const me = await graphql(token, 'query { viewer { id login } }');
	const id = me.data?.viewer?.id;
	if (!id) throw new Error(me.errors?.[0]?.message ?? 'Empty GitHub answer');
	const login = me.data.viewer.login;

	const { data, errors } = await graphql(token, QUERY, { id });
	// GraphQL can answer with partial data and a list of errors (for example a
	// field the token may not read): use what came back as long as it is usable.
	if (!data?.viewer?.repositories) throw new Error(errors?.[0]?.message ?? 'Empty GitHub answer');
	if (errors?.length) console.warn('GitHub partial answer:', errors.map((error) => error.message).join('; '));

	const { repositories, contributionsCollection } = data.viewer;
	const owned = repositories.nodes;
	// Forks carry the code of their upstream: they count as activity, never
	// in the repository totals or the languages.
	const sources = owned.filter((repo) => !repo.isFork);

	// Bytes of code per language, across every repository.
	const bytes = new Map();
	for (const repo of sources) {
		for (const { size, node } of repo.languages?.edges ?? []) {
			bytes.set(node.name, (bytes.get(node.name) ?? 0) + size);
		}
	}
	const totalBytes = [...bytes.values()].reduce((sum, size) => sum + size, 0) || 1;
	const languages = [...bytes.entries()]
		.sort((a, b) => b[1] - a[1])
		.slice(0, TOP_LANGUAGES)
		.map(([name, size]) => ({ name, percent: Math.round((size / totalBytes) * 1000) / 10 }));

	const privateCount = sources.filter((repo) => repo.isPrivate).length;

	// Last activity per repository: the last push for his own, his own last
	// commit for the others (the push date of someone else's repository says
	// nothing about him). Without read access to the commits, the day of the
	// contribution is the fallback.
	const activity = new Map();
	for (const repo of owned) {
		activity.set(repo.nameWithOwner, {
			name: repo.name,
			url: repo.url,
			private: repo.isPrivate,
			language: repo.primaryLanguage?.name ?? null,
			pushedAt: repo.pushedAt,
		});
	}
	for (const { repository: repo, contributions } of contributionsCollection?.commitContributionsByRepository ?? []) {
		if (!repo) continue;
		// occurredAt only gives the day (GitHub sets it to midnight, Pacific
		// time, so 08:00 UTC): a made-up hour that can land after the real
		// commit. It is only used when the exact commit date is out of reach.
		const exact = repo.defaultBranchRef?.target?.history?.nodes?.[0]?.committedDate ?? null;
		const known = activity.get(repo.nameWithOwner);
		if (known) {
			// His own repository: its push date is exact already.
			known.pushedAt = latest(known.pushedAt, exact);
			continue;
		}
		const committedAt = exact ?? contributions?.nodes?.[0]?.occurredAt ?? null;
		activity.set(repo.nameWithOwner, {
			name: repo.owner?.login === login ? repo.nameWithOwner.split('/')[1] : repo.nameWithOwner,
			url: repo.url,
			private: repo.isPrivate,
			language: repo.primaryLanguage?.name ?? null,
			pushedAt: committedAt,
		});
	}
	// A fork and the project it was made for are one piece of work: keep the
	// project, with the latest of the two dates.
	for (const repo of owned) {
		const parent = repo.isFork && activity.get(repo.parent?.nameWithOwner);
		const fork = activity.get(repo.nameWithOwner);
		if (!parent || !fork) continue;
		parent.pushedAt = latest(parent.pushedAt, fork.pushedAt);
		activity.delete(repo.nameWithOwner);
	}
	const recent = [...activity.values()]
		.filter((repo) => repo.pushedAt)
		.sort((a, b) => b.pushedAt.localeCompare(a.pushedAt));

	return {
		updatedAt: new Date().toISOString(),
		repos: {
			total: sources.length,
			public: sources.length - privateCount,
			private: privateCount,
		},
		languageCount: bytes.size,
		languages,
		lastPushAt: recent[0]?.pushedAt ?? null,
		contributionsYear: contributionsCollection?.contributionCalendar?.totalContributions ?? 0,
		recent: recent.slice(0, RECENT_COUNT).map((repo) => ({
			// Private repositories stay anonymous.
			name: repo.private ? null : repo.name,
			url: repo.private ? null : repo.url,
			private: repo.private,
			language: repo.language,
			pushedAt: repo.pushedAt,
		})),
	};
}

const now = () => Math.floor(Date.now() / 1000);
const FETCHED_AT = 'X-Fetched-At';
const cacheKeyOf = (request) => new Request(new URL('/api/github', request.url).toString());

// One refresh at a time per isolate, and a pause after a failure.
let refreshing = null;
let failedAt = 0;

/** Asks GitHub, caches the result and returns it. Null on failure. */
function refresh(env, cacheKey) {
	if (refreshing) return refreshing;
	if (now() - failedAt < RETRY_SECONDS) return Promise.resolve(null);
	refreshing = (async () => {
		try {
			if (!env.GITHUB_TOKEN) throw new Error('GITHUB_TOKEN is not set as a runtime secret of this Worker');
			const body = JSON.stringify(await fetchStats(env.GITHUB_TOKEN));
			const response = new Response(body, {
				headers: {
					'Content-Type': 'application/json; charset=utf-8',
					'Cache-Control': `public, s-maxage=${KEEP_SECONDS}`,
					[FETCHED_AT]: String(now()),
				},
			});
			await caches.default.put(cacheKey, response.clone());
			return response;
		} catch (error) {
			failedAt = now();
			// The message never contains the token: it is the HTTP status or
			// GitHub's own error text.
			console.error('GitHub stats failed:', String(error?.message ?? error));
			return null;
		} finally {
			refreshing = null;
		}
	})();
	return refreshing;
}

// What leaves for the browser is never stored there, and keeps no internal header.
function forBrowser(stored) {
	const response = new Response(stored.body, stored);
	response.headers.set('Cache-Control', 'no-store');
	response.headers.delete(FETCHED_AT);
	return response;
}

export async function handleGitHubStats(request, env, ctx) {
	if (request.method !== 'GET' && request.method !== 'HEAD') {
		return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
	}

	const cacheKey = cacheKeyOf(request);
	const cached = await caches.default.match(cacheKey);
	if (cached) {
		const age = now() - Number(cached.headers.get(FETCHED_AT) ?? 0);
		if (age > FRESH_SECONDS) ctx.waitUntil(refresh(env, cacheKey));
		return forBrowser(cached);
	}

	const fresh = await refresh(env, cacheKey);
	if (fresh) return forBrowser(fresh);

	// No data (missing token, GitHub down): the page hides the blocks. A 200
	// on purpose: a browser logs every 4xx/5xx fetch in the visitor's console,
	// and this is not theirs to see.
	return forBrowser(Response.json({ error: 'unavailable' }));
}
