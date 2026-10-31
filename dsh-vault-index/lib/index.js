/**
 * DSH Host plugin `dsh-vault-index`.
 *
 * Registers the `vaultIndex` Cordis service and keeps its configuration,
 * watcher and storage lifecycle tied to the owning plugin fiber.
 * @module dsh-vault-index
 */
import { Config as ConfigSchema } from "./config.js";
import { registerVaultRoutes } from "./routes.js";
import { VaultIndexServiceImpl } from "./service.js";
export { ConfigSchema as Config };
export * from "./api.js";
export { VaultIndexError } from "./errors.js";
export const name = 'cnote-index';
export const inject = ['fs', 'storageDomain'];
export function apply(ctx, config) {
    // The service registers itself as `ctx.vaultIndex` in its constructor.
    const service = new VaultIndexServiceImpl(ctx, config);
    registerVaultRoutes(ctx, service);
    ctx.on('loader/volatile-update', () => {
        service.onConfigUpdate();
    });
    ctx.effect(() => () => service.dispose(), 'vault-index/lifecycle');
    void service.start().catch((error) => {
        ctx.logger('cnote-index').warn('vault-index start failed: %s', error instanceof Error ? error.message : String(error));
    });
}
