/**
 * Same-origin HTTP routes used by the Vault Browser client plugin.
 *
 * DSH's Client plugins cannot touch a Host service directly; these POST
 * routes expose the same public service methods over the page's authenticated
 * connection. They register only when the optional `connection` service is
 * present, so headless deployments keep working without an HTTP surface.
 * @module dsh-vault-index/routes
 */
import { toErrorInfo } from "./errors.js";
const ROUTE_PREFIX = '/api/vault-index';
export function registerVaultRoutes(ctx, service) {
    ctx.inject(['connection'], (routeCtx) => {
        const connection = routeCtx.get('connection');
        const register = connection?.fetch?.register;
        if (typeof register !== 'function')
            return;
        const bounded = register.bind(connection?.fetch);
        const routes = [
            route('/tree', async () => {
                const files = [];
                let cursor = null;
                for (let page = 0; page < 20; page++) {
                    const result = service.listFiles({ limit: 1000, cursor });
                    files.push(...result.items);
                    cursor = result.nextCursor;
                    if (cursor === null)
                        break;
                }
                return {
                    status: service.status,
                    files,
                    tags: service.getTags(),
                };
            }),
            route('/file', async (request) => {
                const body = await jsonBody(request);
                return service.readFile(requireString(body.path, 'path'));
            }),
            route('/write', async (request) => {
                const body = await jsonBody(request);
                if (typeof body.content !== 'string') {
                    throw new Error('missing content');
                }
                return service.writeFile(requireString(body.path, 'path'), body.content, {
                    ...(typeof body.expectedVersion === 'string'
                        ? { expectedVersion: body.expectedVersion }
                        : {}),
                    ...(body.create === true ? { create: true } : {}),
                });
            }),
            route('/resolve', async (request) => {
                const body = await jsonBody(request);
                const kind = body.kind === 'markdown' || body.kind === 'embed'
                    ? body.kind
                    : 'wiki';
                const target = typeof body.target === 'string' ? body.target : '';
                const from = typeof body.from === 'string' ? body.from : undefined;
                if (target === '' && from === undefined) {
                    throw new Error('missing target');
                }
                return service.resolveLink(target, from, kind);
            }),
            route('/refresh', async () => {
                await service.refresh();
                return { status: service.status };
            }),
            route('/meta', async (request) => {
                const body = await jsonBody(request);
                return service.getFile(requireString(body.path, 'path'));
            }),
            {
                path: `${ROUTE_PREFIX}/asset`,
                methods: ['GET'],
                requestBody: 'buffered',
                async fetch(request) {
                    try {
                        const url = new URL(request.url);
                        const path = url.searchParams.get('path') ?? '';
                        if (path === '')
                            return json({ ok: false, error: 'missing path' }, 400);
                        const asset = await service.readAsset(path);
                        return new Response(asset.bytes, {
                            status: 200,
                            headers: {
                                'content-type': asset.mime,
                                'content-length': String(asset.size),
                                'cache-control': 'no-store',
                            },
                        });
                    }
                    catch (error) {
                        return json({ ok: false, error: toErrorInfo(error) }, 404);
                    }
                },
            },
        ];
        routeCtx.effect(() => {
            const disposers = routes.map((item) => bounded(item));
            return () => {
                for (const disposer of disposers) {
                    if (typeof disposer === 'function')
                        disposer();
                }
            };
        }, 'vault-index: HTTP routes');
    });
}
function route(suffix, handler) {
    return {
        path: `${ROUTE_PREFIX}${suffix}`,
        methods: ['POST'],
        requestBody: 'buffered',
        async fetch(request) {
            try {
                const value = await handler(request);
                return json({ ok: true, value });
            }
            catch (error) {
                const info = toErrorInfo(error);
                return json({ ok: false, error: info });
            }
        },
    };
}
async function jsonBody(request) {
    try {
        const value = await request.json();
        return value !== null && typeof value === 'object'
            ? value
            : {};
    }
    catch {
        return {};
    }
}
function requireString(value, field) {
    if (typeof value !== 'string' || value === '') {
        throw new Error(`missing ${field}`);
    }
    return value;
}
function json(value, status = 200) {
    return Response.json(value, {
        status,
        headers: { 'cache-control': 'no-store' },
    });
}
