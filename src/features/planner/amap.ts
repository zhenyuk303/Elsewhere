export type Center = [longitude: number, latitude: number]

export type AmapOverlay = object

export interface AmapInstance {
  on(event: 'complete', listener: () => void): void
  destroy(): void
  zoomIn(): void
  zoomOut(): void
  setZoomAndCenter(zoom: number, center: Center): void
  add(overlays: AmapOverlay[]): void
  remove(overlays: AmapOverlay[]): void
  setFitView(overlays: AmapOverlay[], immediately?: boolean, padding?: [number, number, number, number], maxZoom?: number): void
}

export type Amap = {
  Map: new (container: HTMLElement, options: { center: Center; zoom: number; viewMode: '2D' }) => AmapInstance
  Marker: new (options: { position: Center; content: HTMLElement; anchor: 'bottom-center'; zIndex: number }) => AmapOverlay
  Polyline: new (options: {
    path: Center[]; strokeColor: string; strokeWeight: number; strokeOpacity: number
    isOutline: boolean; outlineColor: string; borderWeight: number; lineJoin: 'round'; lineCap: 'round'
  }) => AmapOverlay
}

declare global {
  interface Window {
    AMap?: Amap
    _AMapSecurityConfig?: { serviceHost: string }
    elsewhereAmapReady?: () => void
  }
}

let sdk: Promise<Amap> | undefined

export function loadAmap(key: string) {
  if (window.AMap?.Map) return Promise.resolve(window.AMap)
  if (!sdk) {
    sdk = new Promise<Amap>((resolve, reject) => {
      window._AMapSecurityConfig = { serviceHost: window.location.origin + '/_AMapService' }
      const script = document.createElement('script')
      script.src = 'https://webapi.amap.com/maps?' + new URLSearchParams({
        v: '2.0', key, callback: 'elsewhereAmapReady',
      })
      script.async = true

      function cleanup() {
        window.clearTimeout(timeout)
        delete window.elsewhereAmapReady
      }

      function fail() {
        cleanup()
        script.remove()
        reject(new Error('Could not load Amap. Try again.'))
      }

      const timeout = window.setTimeout(fail, 12000)
      script.onerror = fail
      window.elsewhereAmapReady = () => {
        if (!window.AMap?.Map) { fail(); return }
        cleanup()
        resolve(window.AMap)
      }
      document.head.appendChild(script)
    }).catch(error => {
      sdk = undefined
      throw error
    })
  }
  return sdk
}
