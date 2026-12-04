import { useId, type ReactNode } from 'react'
import type { GuideDay } from './guidesData'
import './guide-itinerary.css'

export function GuideItinerary({ days, generated, daySummaries, renderBeforeStop }: {
  days: GuideDay[]
  generated: boolean
  daySummaries?: ReadonlyMap<number, string>
  renderBeforeStop?: (dayIndex: number, stopIndex: number) => ReactNode
}) {
  const heading = useId()

  return (
    <section className="guides-itinerary" aria-labelledby={heading}>
      <h3 id={heading}>{generated ? 'Generated itinerary' : 'Itinerary'}</h3>
      {days.map((day, index) => (
        <section className="guides-day" key={day.id}>
          <h4>Day {index + 1}</h4>
          {daySummaries?.get(index) && <p>{daySummaries.get(index)}</p>}
          <ol>
            {day.stops.map((stop, stopIndex) => (
              <li key={stop.id}>
                {renderBeforeStop?.(index, stopIndex)}
                <div className="guides-stop-heading">
                  <h5>{stop.place}</h5>
                  <span><time dateTime={stop.start}>{stop.start}</time>–<time dateTime={stop.end}>{stop.end}</time></span>
                </div>
                {stop.notes && <p>{stop.notes}</p>}
                {stop.tips && <p><strong>Tips </strong>{stop.tips}</p>}
                {stop.photos.map((src, photoIndex) => (
                  <img key={photoIndex} className="guides-detail-photo" src={src}
                    alt={`Photo ${photoIndex + 1} from ${stop.place}`} loading="lazy" decoding="async" />
                ))}
              </li>
            ))}
          </ol>
        </section>
      ))}
    </section>
  )
}
