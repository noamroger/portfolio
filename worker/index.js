// Entry point of the Worker: decides who answers a request, nothing more.
//
// - Redirects between the domains (hosts.js): noamroger.fr to www, the former
//   noamroger.fr/en/… addresses to noamroger.dev. Decided here, before
//   anything of the site is looked at.
// - /api/github: neutral GitHub totals for the pages, cached 10 min (github.js).
// - A few endpoints for visitors who come with curl (ops.js).
// - Everything else: the static Astro build, French on www.noamroger.fr and
//   English on noamroger.dev (site.js).

import { handleGitHubStats } from './github.js';
import { withSecurityHeaders } from './headers.js';
import { FRENCH, redirectOf, siteOf } from './hosts.js';
import { handleOps } from './ops.js';
import { serveSite } from './site.js';

export default {
	async fetch(request, env, ctx) {
		const url = new URL(request.url);

		const redirect = redirectOf(url);
		if (redirect) return withSecurityHeaders(Response.redirect(redirect.href, 301), siteOf(redirect.hostname));

		// Null on a preview (workers.dev, localhost): served like the French
		// site, with the English pages left under /en.
		const site = siteOf(url.hostname);
		const secured = (response) => withSecurityHeaders(response, site ?? FRENCH);

		if (url.pathname === '/api/github') return secured(await handleGitHubStats(request, env, ctx));

		const ops = await handleOps(request, env, url, site ?? FRENCH);
		if (ops) return secured(ops);

		return serveSite(request, env, url, site);
	},
};
