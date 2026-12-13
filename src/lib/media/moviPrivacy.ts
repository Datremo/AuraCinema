/**
 * movi-player (the Advanced engine) styles its controls with the Inter font, which it
 * imports from fonts.googleapis.com — a request to Google from every viewer. We already
 * ship Inter with the app, so mark the font as present and that request never happens.
 */
type Patchable = { prototype: { addStyles?: (root: Element | ShadowRoot) => unknown; __auraNoWebFont?: boolean } }

export const blockMoviWebFont = () => {
  const ctor = customElements.get('movi-player') as unknown as Patchable | undefined
  const proto = ctor?.prototype
  if (!proto || proto.__auraNoWebFont || typeof proto.addStyles !== 'function') return
  const original = proto.addStyles
  proto.addStyles = function (this: unknown, root: Element | ShadowRoot) {
    if (!root.querySelector('style[data-movi-font]')) {
      const marker = document.createElement('style')
      marker.setAttribute('data-movi-font', '') // movi skips its Google Fonts @import when this exists
      root.appendChild(marker)
    }
    return original.call(this, root)
  }
  proto.__auraNoWebFont = true
}
