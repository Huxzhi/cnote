/**
 * Build-time stand-in for cnote's Notice component. The preview copy path only
 * needs a place to report a clipboard failure; the browser console is enough.
 */
export class Notice {
  constructor(message: unknown) {
    console.warn('[dsh-vault-browser]', String(message))
  }
}
