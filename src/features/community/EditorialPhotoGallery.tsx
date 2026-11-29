import { useRef, useState } from 'react'
import type { CommunityPhoto } from './communityData'

export function EditorialPhotoGallery({ photos }: { photos: readonly CommunityPhoto[] }) {
  const [index, setIndex] = useState(0)
  const gesture = useRef<{ pointerId: number; x: number; y: number } | null>(null)
  const active = index % photos.length
  const photo = photos[active]

  function move(direction: -1 | 1) {
    setIndex(current => (current + direction + photos.length) % photos.length)
  }

  return <div className="community-editorial-gallery" role="group" aria-label="Post photos" tabIndex={0}
    onKeyDown={event => {
      if (event.altKey || event.ctrlKey || event.metaKey) return
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault()
        move(event.key === 'ArrowRight' ? 1 : -1)
      }
    }}
    onPointerDown={event => {
      if (event.pointerType !== 'touch' || (event.target instanceof Element && event.target.closest('button'))) return
      gesture.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY }
    }}
    onPointerCancel={() => { gesture.current = null }}
    onPointerUp={event => {
      const start = gesture.current
      if (!start || start.pointerId !== event.pointerId) return
      gesture.current = null
      const dx = event.clientX - start.x
      const dy = event.clientY - start.y
      if (Math.abs(dx) >= 42 && Math.abs(dx) > Math.abs(dy) * 1.25) move(dx < 0 ? 1 : -1)
    }}>
    <img className="community-reader-cover" src={photo.src} alt={photo.alt} loading="eager" decoding="async" draggable={false} />
    <div className="community-editorial-controls">
      <button type="button" aria-label="Previous photo" onClick={() => move(-1)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14 6-6 6 6 6" /></svg>
      </button>
      <span role="status" aria-label={`Photo ${active + 1} of ${photos.length}`}>{active + 1} / {photos.length}</span>
      <button type="button" aria-label="Next photo" onClick={() => move(1)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m10 6 6 6-6 6" /></svg>
      </button>
    </div>
  </div>
}
