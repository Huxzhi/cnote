/**
 * DSH Host plugin `dsh-vault-index`.
 *
 * Registers the `vaultIndex` Cordis service and keeps its configuration,
 * watcher and storage lifecycle tied to the owning plugin fiber.
 * @module dsh-vault-index
 */

import type {} from '@deepseek-ai/cordis-plugin-loader'
import type {} from '@deepseek-ai/dsh-fs'
import type {} from '@deepseek-ai/dsh-storage-domain'
import { Config as ConfigSchema } from './config.ts'
import type { Config as VaultIndexConfig } from './config.ts'
import type { VaultHostContext } from './context.ts'
import { registerVaultRoutes } from './routes.ts'
import { VaultIndexServiceImpl } from './service.ts'

export { ConfigSchema as Config }
export * from './api.ts'
export { VaultIndexError } from './errors.ts'
export type {
  VaultFileError,
  VaultIndexErrorCode,
  VaultIndexErrorInfo,
} from './errors.ts'

export const name = 'cnote-index'
export const inject = ['fs', 'storageDomain']

export function apply(ctx: VaultHostContext, config: VaultIndexConfig): void {
  // The service registers itself as `ctx.vaultIndex` in its constructor.
  const service = new VaultIndexServiceImpl(ctx, config)
  registerVaultRoutes(ctx, service)

  ctx.on('loader/volatile-update', () => {
    service.onConfigUpdate()
  })

  ctx.effect(
    () => () => service.dispose(),
    'vault-index/lifecycle',
  )

  void service.start().catch((error: unknown) => {
    ctx.logger('cnote-index').warn(
      'vault-index start failed: %s',
      error instanceof Error ? error.message : String(error),
    )
  })
}
