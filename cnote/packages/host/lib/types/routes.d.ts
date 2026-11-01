/**
 * Same-origin HTTP routes used by the Vault Browser client plugin.
 *
 * DSH's Client plugins cannot touch a Host service directly; these POST
 * routes expose the same public service methods over the page's authenticated
 * connection. They register only when the optional `connection` service is
 * present, so headless deployments keep working without an HTTP surface.
 * @module dsh-vault-index/routes
 */
import type { VaultHostContext } from './context.js';
import type { VaultIndexService } from './api.js';
export declare function registerVaultRoutes(ctx: VaultHostContext, service: VaultIndexService): void;
