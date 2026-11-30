// Inert Worker that anchors the Cloudflare Workers Builds connection for this repository. Workers Builds runs the
// release gates (scripts/ci-check.sh) on Cloudflare's machines, so pull requests never run on Unfold hosts.
// The Worker has no route and no workers.dev URL; it is not part of the plugin package.
export default { fetch: () => new Response('Not found', { status: 404 }) };
