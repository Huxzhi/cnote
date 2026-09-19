/** Runtime values supplied by the host; external bundles must not bundle CM6 again. */
import * as state from '@codemirror/state'
import * as view from '@codemirror/view'
import * as language from '@codemirror/language'
import { View } from '../components/View.ts'
import { ItemView } from '../components/ItemView.ts'
export const pluginSdk = Object.freeze({ apiVersion: 1, View, ItemView, cm6: Object.freeze({ state, view, language }) })
export type { PluginContext } from './context.ts'
export type { ExternalManifest } from './runtimeLoader.ts'
