// Every colour the renderer uses, in one place.
// Keep deepWater in sync with the page background in src/style.css.

export const COLORS = {
  // Sea
  deepWater: '#1b6a8f',                    // outside the map, and the page background
  water: '#1b6a8f',                        // inside the map
  grid: 'rgba(255, 255, 255, 0.08)',

  // Land
  land: '#d4c49a',
  beach: '#ecdfbb',                        // light band just inside the shore
  coastEdge: 'rgba(90, 70, 40, 0.35)',     // thin line on the shore itself
  surf: 'rgba(255, 255, 255, 0.6)',        // white line just off the shore
  shallows: 'rgb(140 225 235 / 0.02)',  // layered to fade out from the shore

  // Zones
  exclusionZone: 'rgb(255 90 79 / 0.6)',                // dashed outline: no spectator boats inside
  racecourse: '#5fd4c4',                   // racecourse boundary line
  racecourseFill: 'rgba(95, 212, 196, 0.08)',

  // Wind and current on the water (always shown)
  puff: [4, 32, 56] as const,              // darker water: more wind
  puffAlpha: 0.32,
  lull: [255, 255, 255] as const,          // lighter water: less wind
  lullAlpha: 0.07,
  ripple: 'rgba(255, 255, 255, 0.28)',     // wind ripples skimming downwind
  streak: 'rgba(200, 238, 255, 0.4)',      // current drifting on the water

  // Wind and current overlays (toolbar toggles)
  windFlow: 'rgba(255, 255, 255, 0.55)',
  currentFlow: 'rgba(6, 34, 56, 0.6)',      // dark: reads as under the surface

  // Course
  buoy: '#ff6a2b',                         // marks and gates
  startLine: '#2fd67b',                    // start line and its end buoys
  lineEnd: '#ffd23f',                      // finish line end buoys
  line: '#ffffff',                         // finish checks
  lineShadow: 'rgba(0, 0, 0, 0.3)',
  route: 'rgba(255, 255, 255, 0.35)',      // dotted line showing the order of the course
  labelBg: 'rgba(6, 28, 42, 0.82)',
  labelBorder: 'rgba(255, 255, 255, 0.15)',
  label: '#ffffff',

  // Boats
  playerBoat: '#ffffff',
  boats: ['#ff4fa3', '#ffb02e', '#b48cff', '#4fc3ff', '#c6ff4f'], // everyone else, in fleet order
  wreckHull: '#6b6258',                    // faded, waterlogged
  wreckWater: 'rgba(8, 24, 36, 0.45)',
  wrecked: '#ff5a4f',
  smoke: '#3a3f45',                        // collision smoke                      // "WRECKED" label
  sail: '#1c2833',                          // dark wing sail, white edged

  // HUD
  hudBg: 'rgba(46, 50, 56, 0.92)',         // matches the toolbar
  hudBorder: 'rgba(255, 255, 255, 0.08)',
  hudText: '#ffffff',
  hudMuted: '#9aa3ad',
  hudTick: 'rgba(255, 255, 255, 0.35)',
  compassNorth: '#ff5a4f',
  windArrow: '#5fd4c4',                    // wind marker, trim slider
  port: '#ff5a4f',                         // rudder to port (red, as on a boat)
  starboard: '#2fd67b',                    // rudder to starboard (green)
} as const;
