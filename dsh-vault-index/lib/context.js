/**
 * Minimal structural view of the Cordis host context used by this plugin.
 *
 * The published Cordis declarations under NodeNext do not merge their own
 * `Context` method augmentations into the package-root re-export, so the
 * plugin describes the members it actually uses. At runtime these are the
 * ordinary Cordis methods; the cast in the service constructor is the only
 * place that needs the class type.
 * @module dsh-vault-index/context
 */
export {};
