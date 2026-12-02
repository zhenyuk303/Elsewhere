import beijingCover from '../../assets/travel/beijing.jpg'
import type { Guide, GuideStop } from './guidesData'

type SampleGuide = Omit<Guide, 'body' | 'photos' | 'itinerary' | 'itinerarySource'> & {
  overview: string
  preparation: string
  stops: Omit<GuideStop, 'id' | 'photos'>[]
}

function oneDayGuide({ overview, preparation, stops, ...guide }: SampleGuide): Guide {
  const dayId = guide.id + '-day-1'
  return {
    ...guide,
    body: [overview, preparation].join('\n\n'),
    photos: [],
    itinerary: [{
      id: dayId,
      stops: stops.map((stop, index) => ({ ...stop, id: dayId + '-stop-' + (index + 1), photos: [] })),
    }],
  }
}

export const sampleGuides: Guide[] = [
  oneDayGuide({
    id: 'sample-beijing-dongcheng',
    title: 'A Morning in Dongcheng',
    province: 'Beijing',
    city: 'Dongcheng',
    place: 'Dongcheng, Beijing',
    cover: beijingCover,
    tags: ['Walking', 'Heritage', 'Viewpoints'],
    overview: 'Allow about four hours for this walk from Jingshan Park to Nanluoguxiang. Follow Beijing’s Central Axis north past Wanning Bridge and the Bell and Drum Towers, then end in the hutongs for lunch.',
    preparation: 'The times below are a suggested pace. Start at Jingshan’s South Gate and check tower access if you plan to climb. Finish near Nanluoguxiang subway station.',
    stops: [
      {
        start: '08:30', end: '09:35', place: 'Jingshan Park',
        notes: 'Enter through the South Gate and take the uphill paths toward Wanchun Pavilion. From the ridge, look south to see how the Forbidden City’s roofs line up along the axis. Descend toward the north side for the next leg.',
        tips: 'Keep to the lower garden paths if you prefer to skip the stairs. Leave time to find the signed exit.',
      },
      {
        start: '09:35', end: '10:05', place: 'Di’anmen and Wanning Bridge',
        notes: 'Walk north via Di’anmen to Wanning Bridge. Pause for a look along the canal, then continue north toward the Drum Tower. This slot includes the walk between sites.',
        tips: 'Use marked crossings and allow a few extra minutes at the main roads.',
      },
      {
        start: '10:05', end: '11:00', place: 'Drum Tower and Bell Tower',
        notes: 'Start on the Drum Tower side and walk through the square to the Bell Tower. From the square, look back toward the Drum Tower to get both the scale of the buildings and the line you have just followed.',
        tips: 'If the towers are open, budget time for one optional ascent. The square works as a complete stop on its own.',
      },
      {
        start: '11:15', end: '12:15', place: 'Mao’er Hutong and Nanluoguxiang',
        notes: 'Head southeast toward Mao’er Hutong and follow it to Nanluoguxiang. Look for courtyard gates along the side lane, then stop for tea or lunch near the main lane before walking to the subway.',
        tips: 'These lanes are residential. Stay in public passages and step aside for bicycles.',
      },
    ],
  }),
  oneDayGuide({
    id: 'sample-beijing-xicheng',
    title: 'The Lakes of Xicheng',
    province: 'Beijing',
    city: 'Xicheng',
    place: 'Xicheng, Beijing',
    tags: ['Waterfront', 'Walking', 'Heritage'],
    overview: 'Follow the water from Beihai Park’s South Gate to Qianhai and Houhai. The walk includes a lunch break near Yinding Bridge and finishes near Shichahai subway station. Allow about five and a half hours at an easy pace.',
    preparation: 'The times are suggested. Check access separately if you want to climb to the White Dagoba. For a shorter visit, finish after lunch around Yinding Bridge.',
    stops: [
      {
        start: '09:00', end: '11:00', place: 'Beihai Park',
        notes: 'From the South Gate, cross Yong’an Bridge toward Jade Islet for a view of the White Dagoba. Leave time for the east-shore paths on your way to the North Gate.',
        tips: 'When time is short, take in the dagoba from the bridge and spend the rest of the stop by the water.',
      },
      {
        start: '11:15', end: '12:00', place: 'Lotus Market and Qianhai',
        notes: 'Walk from Beihai’s North Gate toward Lotus Market. Pick up Qianhai’s west bank and follow it north. The open section near the market is a good place to look across the lake before continuing.',
        tips: 'Use Lotus Market as your meeting point if your group splits up in the nearby lanes.',
      },
      {
        start: '12:00', end: '13:10', place: 'Yinding Bridge and lunch',
        notes: 'Pause where Qianhai and Houhai meet at Yinding Bridge, then turn toward Yandaixiejie or a nearby lane for lunch. Look back toward the bridge when you return to the water.',
        tips: 'The bridge is narrow. Step onto the bank before stopping to take photos.',
      },
      {
        start: '13:10', end: '14:30', place: 'Houhai south bank',
        notes: 'Walk west along part of Houhai’s south bank, using the lake as a guide. Choose a place with a clear view across the water, then retrace your steps toward Yinding Bridge and Shichahai Station.',
        tips: 'Choose a turnaround time before setting out so you can shorten the walk without changing your exit.',
      },
    ],
  }),
  oneDayGuide({
    id: 'sample-shanghai-bund',
    title: 'The Bund at Blue Hour',
    province: 'Shanghai',
    city: 'Huangpu',
    place: 'Huangpu, Shanghai',
    tags: ['Waterfront', 'Photography', 'Walking'],
    overview: 'Walk north from the East Jinling Road waterfront along the Bund toward Huangpu Park and Waibaidu Bridge. Finish on Zhapu Road Bridge, looking east along Suzhou Creek. Allow roughly an hour and a half on foot.',
    preparation: 'Treat the times as a suggested sequence and shift the whole walk for your date. Aim to reach the Bund 45 to 60 minutes before local sunset. Huangpu Park is a good shorter finish.',
    stops: [
      {
        start: '16:00', end: '16:30', place: 'The Bund',
        notes: 'Join the raised promenade near the East Jinling Road ferry pier. Look across the Huangpu toward Lujiazui, then turn inland to compare the façades along the Bund before the light changes.',
        tips: 'If the rail is crowded near the stairs, walk north to the next clear section before stopping.',
      },
      {
        start: '16:30', end: '16:55', place: 'Huangpu Park',
        notes: 'Keep walking north with the Huangpu on your right. At Huangpu Park, look toward the mouth of Suzhou Creek and frame the buildings across the river from the park side.',
        tips: 'If you are running late, stay here for dusk and use this as the final stop.',
      },
      {
        start: '16:55', end: '17:15', place: 'Waibaidu Bridge',
        notes: 'Approach the bridge from the south. Start with a view of the steel trusses from the bank, then use the bridge footway for a closer look if access is open. Return to the south end for the next leg.',
        tips: 'Take the wide shot from the bank so you can keep moving on the footway.',
      },
      {
        start: '17:15', end: '17:40', place: 'Zhapu Road Bridge',
        notes: 'Follow South Suzhou Road west from the south end of Waibaidu Bridge. From Zhapu Road Bridge, look east to line up the creek, Waibaidu Bridge and the taller buildings beyond.',
        tips: 'Use the pedestrian side and follow any crowd directions. Adjust the last stop to the actual dusk light.',
      },
    ],
  }),
  oneDayGuide({
    id: 'sample-zhejiang-west-lake',
    title: 'West Lake on Foot',
    province: 'Zhejiang',
    city: 'Hangzhou',
    place: 'Hangzhou, Zhejiang',
    tags: ['Walking', 'Waterfront', 'Photography'],
    overview: 'Spend a morning on the northern edge of West Lake. Walk from Beishan Road to Broken Bridge, cross Bai Causeway to Pinghu Qiuyue, then follow the shore of Gushan toward Xiling Bridge.',
    preparation: 'The suggested pace is about three hours, including stops by the water. Finish at the Pinghu Qiuyue terrace for the shorter version. Add the hillside paths only if you want a longer morning.',
    stops: [
      {
        start: '09:00', end: '09:40', place: 'Beishan Road',
        notes: 'Start by the north shore around Qiushui Villa and follow the lake-side sidewalk east toward Broken Bridge. Along the way, compare the villa façades across the road with the open view toward the water.',
        tips: 'Use Beishan Road and Broken Bridge as map waypoints. This part works as an exterior walk.',
      },
      {
        start: '09:40', end: '10:45', place: 'Broken Bridge and Bai Causeway',
        notes: 'Turn onto Bai Causeway at Broken Bridge and continue toward Gushan. Pause near the start for a view back toward the city, then find a wider spot farther along for the view over the lake.',
        tips: 'If the bridge is crowded, save your photo stop for the causeway, where there is more room to step aside.',
      },
      {
        start: '10:45', end: '11:25', place: 'Pinghu Qiuyue',
        notes: 'At the Gushan end of the causeway, look for Autumn Moon over the Calm Lake. Use the lakeside terrace for the long view across the water before deciding whether to continue.',
        tips: 'This is a convenient place to end the walk if it starts raining or you are short on time.',
      },
      {
        start: '11:25', end: '12:00', place: 'Gushan shoreline and Xiling Bridge',
        notes: 'Continue along the shore past Zhongshan Park toward Xiling Bridge. Stop before the bridge and look back across the lake to see how far the causeway has taken you.',
        tips: 'Stay along the shore for an easy finish and leave the hill climb for a separate outing.',
      },
    ],
  }),
  oneDayGuide({
    id: 'sample-sichuan-jiuzhaigou',
    title: 'Following the Water in Jiuzhaigou',
    province: 'Sichuan',
    city: 'Jiuzhaigou',
    place: 'Jiuzhaigou, Sichuan',
    tags: ['Lakes', 'Waterfalls', 'Boardwalks'],
    overview: 'Set aside a full day for the Rize Valley lakes and waterfalls, with a lunch break at Nuorilang and an optional Shuzheng stop on the way down. Use the park’s sightseeing buses between valleys and walk the open boardwalk sections.',
    preparation: 'The times are suggested visit windows. Start at the valley entrance early, confirm the day’s shuttle route, and carry the original ID used for your reservation. Check the return bus before adding Shuzheng.',
    stops: [
      {
        start: '09:15', end: '10:25', place: 'Five Flower Lake',
        notes: 'From the entrance, follow staff directions for the Rize Valley bus and get off at the designated Five Flower Lake stop. Follow the lakeside boardwalk for views both into the shallow water and across to the forest.',
        tips: 'Keep to the open viewing platforms and leave a buffer for entrance and shuttle queues.',
      },
      {
        start: '10:45', end: '11:45', place: 'Pearl Shoal and Pearl Shoal Waterfall',
        notes: 'Follow the marked Rize Valley route from the lake toward Pearl Shoal, using the bus or the signed boardwalk as directed that day. Look across the shallow water at the shoal before continuing to the waterfall viewpoint.',
        tips: 'Boardwalks can be wet near the falls. Take the stairs slowly and pause only where there is room for others to pass.',
      },
      {
        start: '12:10', end: '13:05', place: 'Nuorilang Visitor Service Centre',
        notes: 'Use the posted connection to Nuorilang. Take a lunch or snack break and check the directions for the waterfall and the downhill bus before leaving the interchange.',
        tips: 'Use this stop to refill supplies and confirm the route back to the valley entrance.',
      },
      {
        start: '13:15', end: '14:00', place: 'Nuorilang Waterfall',
        notes: 'Follow signs from the service centre to the waterfall viewing area. Take in the full width of the falls from the public viewpoint, then return to the signed boarding point.',
        tips: 'Keep the visit brief if you still want to stop in Shuzheng. Leave the return journey enough time.',
      },
      {
        start: '14:35', end: '15:30', place: 'Shuzheng Village and Lakes',
        notes: 'If time and the shuttle route permit, get off in the Shuzheng area on the way down. Walk one open section near the village and the lakes, then take the exit-bound bus from the signed stop.',
        tips: 'If crowds, weather or queues have slowed the day, take the bus straight to the exit from Nuorilang.',
      },
    ],
  }),
  oneDayGuide({
    id: 'sample-yunnan-dali',
    title: 'Between Cangshan and Erhai',
    province: 'Yunnan',
    city: 'Dali',
    place: 'Dali, Yunnan',
    tags: ['Old Town', 'Waterfront', 'Walking'],
    overview: 'Spend the morning inside Dali Old Town and the afternoon on Erhai’s west shore. Walk from the South Gate along Fuxing Road, stop for lunch in the old town, then transfer to Longkan Pier for part of the ecological corridor.',
    preparation: 'The times are suggested. Allow a separate transfer from the old town to the lake and choose a turnaround point on the corridor. Longkan Pier is a useful pickup landmark for the return.',
    stops: [
      {
        start: '09:00', end: '10:15', place: 'Dali Old Town',
        notes: 'Meet at the South Gate and walk north along Fuxing Road. Use Wuhua Tower as a landmark and take a short side-lane detour for views of courtyard doors, stone paving and the Cangshan backdrop.',
        tips: 'The old streets are stone-paved. Shoes with some grip are useful after rain.',
      },
      {
        start: '10:20', end: '12:35', place: 'Old-town lanes and lunch',
        notes: 'From the main street, walk a short stretch through the lanes around Huguo Road, then loop back for lunch. Leave enough time to reach your pickup point at the edge of the old town.',
        tips: 'Agree on the gate or pickup point before the lake transfer. It is easier to find than an address inside a narrow lane.',
      },
      {
        start: '14:00', end: '14:55', place: 'Longkan Pier',
        notes: 'Ask to be dropped near Longkan Pier, then walk to the public lakeside. Start with a short stretch around the pier and choose which way to continue along the west-shore ecological corridor.',
        tips: 'Save the pier’s name, 龙龛码头, for your return pickup. Bring a light layer in case the shore is windy.',
      },
      {
        start: '15:00', end: '16:15', place: 'Erhai West-shore Ecological Corridor',
        notes: 'Follow one marked stretch of the corridor with the lake in view. Find an open spot to look back toward Cangshan, then turn around and retrace the same path to the pier.',
        tips: 'Treat this as an out-and-back walk. A time-based turnaround keeps the end of the route predictable.',
      },
    ],
  }),
]
