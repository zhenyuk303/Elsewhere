import './planner-map-preview.css'

const mapCategories = [
  { name: 'Attractions', icon: 'M12 3l2.7 5.47 6.03.88-4.36 4.25 1.03 6.01L12 16.77l-5.4 2.84 1.03-6.01L3.27 9.35l6.03-.88L12 3Z' },
  { name: 'Stays', icon: 'M3 18V7m18 11v-7a2 2 0 0 0-2-2h-7v6m-9 0h18M6 11h2' },
  { name: 'Food', icon: 'M5 3v5a3 3 0 0 0 6 0V3M8 3v18m11 0V3c-2 1.4-3 4.2-3 8h3' },
  { name: 'Transit', icon: 'M7 3h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm-2 8h14M8 14h.01m8 0h.01M8 17l-2 4m10-4 2 4' },
]

const mapDays = [
  {
    className: 'planner-map-day--one',
    number: 1,
    route: 'M39 46H49V56H62',
    markers: [[39, 46], [62, 56]],
  },
  {
    className: 'planner-map-day--two',
    number: 2,
    route: 'M22 37H32V57H27V69H44V77H52',
    markers: [[22, 37], [27, 69], [52, 77]],
  },
  {
    className: 'planner-map-day--three',
    number: 3,
    route: 'M69 37L77 31V23',
    markers: [[77, 23]],
  },
]

export function PlannerMapPreview() {
  return (
    <figure className="planner-map-preview">
      <svg className="planner-map-illustration planner-map-routes" aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
        {mapDays.map(({ className, number, route }) => <path className={className} d={route} key={number} />)}
      </svg>
      <div className="planner-map-markers" aria-hidden="true">
        {mapDays.map(({ className, number, markers }) => markers.map(([x, y]) => (
          <span className={`planner-map-pin ${className}`} key={`${x}-${y}`}
            style={{ left: `${x}%`, top: `${y}%` }}>{number}</span>
        )))}
      </div>

      <div className="planner-map-categories" role="group" aria-label="Map categories">
        {mapCategories.map(({ name, icon }) => (
          <button type="button" key={name} disabled>
            <svg aria-hidden="true" viewBox="0 0 24 24"><path d={icon} /></svg>
            {name}
          </button>
        ))}
      </div>

      <div className="planner-map-controls" role="group" aria-label="Map tools">
        <div className="planner-map-zoom">
          <button type="button" aria-label="Zoom in" disabled>
            <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" /></svg>
          </button>
          <button type="button" aria-label="Zoom out" disabled>
            <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 12h14" /></svg>
          </button>
        </div>
        <button type="button" aria-label="Center map" disabled>
          <svg aria-hidden="true" viewBox="0 0 24 24">
            <circle cx="12" cy="12" r="6" />
            <path d="M12 2v4m0 12v4M2 12h4m12 0h4" />
          </svg>
        </button>
      </div>

      <figcaption className="planner-map-key">
        <ul aria-label="Itinerary days">
          {mapDays.map(({ className, number }) => <li className={className} key={number}>Day {number}</li>)}
        </ul>
        <span>Illustrative map preview</span>
      </figcaption>
    </figure>
  )
}
