#!/usr/bin/env node
/**
 * Генератор статической векторной геометрии генплана квартала УК «ЭТРО»
 * (ул. Планетная, 30 / ул. Красина, 69 / пр-т Дзержинского, 1/4, Новосибирск)
 * на основе реальных полигонов OpenStreetMap (ODbL).
 *
 * Запуск:
 *   node scripts/design/generate-campus-map.mjs
 *   node scripts/design/generate-campus-map.mjs --osm <path/to/osm.json> --park <path/to/park.json>
 *
 * Результат: lib/campus-masterplan-geometry.ts (статический модуль, 0 runtime-запросов к внешним API).
 */

import { readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const OUTPUT_PATH = path.join(ROOT, "lib", "campus-masterplan-geometry.ts")

// Границы выгрузки OSM (квартал + Парк «Берёзовая роща» + пр-т Дзержинского)
const FETCH_BBOX = {
  south: 55.0465,
  west: 82.9535,
  north: 55.0535,
  east: 82.9635,
}
const PARK_RELATION_ID = 6234102

// Точная равномасштабная локальная метрическая проекция (без искажения пропорций корпусов)
const VIEWBOX = { width: 800, height: 540 }
const CENTER_LAT = 55.05015
const CENTER_LON = 82.9585
const COS_LAT = Math.cos((CENTER_LAT * Math.PI) / 180)
const METERS_PER_DEG_LAT = 111320
const METERS_PER_DEG_LON = METERS_PER_DEG_LAT * COS_LAT
const PX_PER_METER = 0.77

// Точные OSM way ID, сверенные по координатам 2ГИС и Яндекс Карт (подтверждены point-in-polygon)
const ACTIVE_WAY_CONFIG = [
  {
    siteKey: "krasina-69",
    osmWayId: 53275100,
    pinNumber: 1,
    kind: "catalog",
    canonicalName: "Торгово-выставочный комплекс",
    shortAddress: "ул. Красина, 69",
    altAddress: "ул. Планетная, 30/1",
    floors: 2,
    pinLatLon: [55.05145, 82.95875],
  },
  {
    siteKey: "planetnaya-30",
    osmWayId: 53275155,
    pinNumber: 2,
    kind: "catalog",
    canonicalName: "Бизнес-центр на Планетной",
    shortAddress: "ул. Планетная, 30",
    altAddress: null,
    floors: 9,
    pinLatLon: [55.04945, 82.96018],
  },
  {
    siteKey: "dzerzhinskogo-1-4",
    osmWayId: 109684500,
    pinNumber: 3,
    kind: "catalog",
    canonicalName: "ТЦ «Практика Уюта»",
    shortAddress: "пр-т Дзержинского, 1/4",
    altAddress: "ул. Планетная, 30 к2в",
    floors: 4,
    pinLatLon: [55.04858, 82.95915],
  },
  {
    siteKey: "planetnaya-30k2b",
    osmWayId: 53275125,
    pinNumber: 4,
    kind: "catalog",
    canonicalName: "Офисное здание на Планетной",
    shortAddress: "ул. Планетная, 30к2Б",
    altAddress: "пр-т Дзержинского, 1/2",
    floors: 4,
    pinLatLon: [55.04793, 82.95745],
  },
  {
    siteKey: "uk-office",
    osmWayId: 53275161,
    pinNumber: 0,
    kind: "office",
    canonicalName: "Офис УК «ЭТРО»",
    shortAddress: "ул. Планетная, 30 к1А",
    altAddress: null,
    floors: null,
    pinLatLon: [55.05014, 82.95912],
  },
]

function project(lat, lon) {
  const dxMeters = (lon - CENTER_LON) * METERS_PER_DEG_LON
  const dyMeters = (CENTER_LAT - lat) * METERS_PER_DEG_LAT
  const x = VIEWBOX.width / 2 + dxMeters * PX_PER_METER
  const y = VIEWBOX.height / 2 + dyMeters * PX_PER_METER
  return [Number(x.toFixed(1)), Number(y.toFixed(1))]
}

function pointsToSvgPath(points, close = false) {
  if (points.length < 2) return ""
  const parts = [`M${points[0][0]} ${points[0][1]}`]
  for (let i = 1; i < points.length; i += 1) {
    parts.push(`L${points[i][0]} ${points[i][1]}`)
  }
  if (close) parts.push("Z")
  return parts.join(" ")
}

function isInExtendedCanvas(points, margin = 120) {
  return points.some(
    ([x, y]) =>
      x >= -margin && x <= VIEWBOX.width + margin && y >= -margin && y <= VIEWBOX.height + margin,
  )
}

function stitchOuterRings(waysList, nodeMap) {
  const segments = waysList
    .map((w) => (w.nodes || []).filter((id) => nodeMap.has(id)))
    .filter((ids) => ids.length >= 2)

  const rings = []
  const used = new Set()

  for (let i = 0; i < segments.length; i += 1) {
    if (used.has(i)) continue
    used.add(i)
    let chain = [...segments[i]]
    let changed = true
    while (changed && chain[0] !== chain[chain.length - 1]) {
      changed = false
      for (let j = 0; j < segments.length; j += 1) {
        if (used.has(j)) continue
        const seg = segments[j]
        const tail = chain[chain.length - 1]
        const head = chain[0]
        if (seg[0] === tail) {
          chain = chain.concat(seg.slice(1))
          used.add(j)
          changed = true
        } else if (seg[seg.length - 1] === tail) {
          chain = chain.concat([...seg].reverse().slice(1))
          used.add(j)
          changed = true
        } else if (seg[seg.length - 1] === head) {
          chain = seg.slice(0, -1).concat(chain)
          used.add(j)
          changed = true
        } else if (seg[0] === head) {
          chain = [...seg].reverse().slice(0, -1).concat(chain)
          used.add(j)
          changed = true
        }
      }
    }
    const pts = chain.map((id) => nodeMap.get(id)).filter(Boolean)
    if (pts.length >= 3) rings.push(pts)
  }
  return rings
}

function simplifyPath(points, tolerance = 1.1) {
  if (points.length <= 4) return points
  const out = [points[0]]
  for (let i = 1; i < points.length - 1; i += 1) {
    const prev = out[out.length - 1]
    const cur = points[i]
    if (Math.hypot(cur[0] - prev[0], cur[1] - prev[1]) >= tolerance) {
      out.push(cur)
    }
  }
  out.push(points[points.length - 1])
  return out
}

async function fetchJson(url, options) {
  const res = await fetch(url, {
    ...options,
    headers: {
      "User-Agent": "uketro-masterplan-generator/1.0 (+https://uketro.ru)",
      ...(options?.headers ?? {}),
    },
  })
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`)
  return res.json()
}

async function loadOsmSources(args) {
  const osmIdx = args.indexOf("--osm")
  const parkIdx = args.indexOf("--park")

  let osmData
  if (osmIdx !== -1 && args[osmIdx + 1]) {
    osmData = JSON.parse(readFileSync(args[osmIdx + 1], "utf8"))
  } else {
    const mapUrl = `https://api.openstreetmap.org/api/0.6/map.json?bbox=${FETCH_BBOX.west},${FETCH_BBOX.south},${FETCH_BBOX.east},${FETCH_BBOX.north}`
    osmData = await fetchJson(mapUrl)
  }

  let parkData
  if (parkIdx !== -1 && args[parkIdx + 1]) {
    parkData = JSON.parse(readFileSync(args[parkIdx + 1], "utf8"))
  } else {
    const parkUrl = `https://api.openstreetmap.org/api/0.6/relation/${PARK_RELATION_ID}/full.json`
    parkData = await fetchJson(parkUrl)
  }

  return { osmData, parkData }
}

async function main() {
  const args = process.argv.slice(2)
  const { osmData, parkData } = await loadOsmSources(args)

  const nodeMap = new Map()
  const wayMap = new Map()
  for (const el of osmData.elements) {
    if (el.type === "node") nodeMap.set(el.id, [el.lat, el.lon])
    else if (el.type === "way") wayMap.set(el.id, el)
  }

  const parkNodeMap = new Map(nodeMap)
  const parkWayMap = new Map()
  let parkRel = null
  for (const el of parkData.elements) {
    if (el.type === "node") parkNodeMap.set(el.id, [el.lat, el.lon])
    else if (el.type === "way") parkWayMap.set(el.id, el)
    else if (el.type === "relation" && el.id === PARK_RELATION_ID) parkRel = el
  }

  const parkOuterWays = (parkRel?.members ?? [])
    .filter((m) => m.type === "way" && m.role === "outer")
    .map((m) => parkWayMap.get(m.ref))
    .filter(Boolean)

  const parkPolygons = stitchOuterRings(parkOuterWays, parkNodeMap)
    .map((ring) => simplifyPath(ring.map(([lat, lon]) => project(lat, lon)), 2.2))
    .map((pts) => pointsToSvgPath(pts, true))
    .filter(Boolean)

  const parkingPolygons = []
  for (const w of wayMap.values()) {
    if (w.tags?.amenity !== "parking") continue
    const raw = (w.nodes || []).map((id) => nodeMap.get(id)).filter(Boolean)
    if (raw.length < 3) continue
    const pts = simplifyPath(raw.map(([lat, lon]) => project(lat, lon)), 1.0)
    if (!isInExtendedCanvas(pts, 40)) continue
    parkingPolygons.push({ id: w.id, d: pointsToSvgPath(pts, true) })
  }

  const roads = { major: [], minor: [], service: [] }
  for (const w of wayMap.values()) {
    const hw = w.tags?.highway
    if (!hw) continue
    if (["footway", "path", "steps", "cycleway", "pedestrian", "track"].includes(hw)) continue
    const raw = (w.nodes || []).map((id) => nodeMap.get(id)).filter(Boolean)
    if (raw.length < 2) continue
    const pts = simplifyPath(raw.map(([lat, lon]) => project(lat, lon)), 1.2)
    if (!isInExtendedCanvas(pts, 80)) continue
    const d = pointsToSvgPath(pts, false)
    const name = w.tags?.name || ""
    if (["primary", "secondary", "secondary_link", "trunk"].includes(hw)) {
      roads.major.push({ id: w.id, name, d })
    } else if (["tertiary", "residential", "unclassified"].includes(hw) || name === "Планетная улица") {
      roads.minor.push({ id: w.id, name, d })
    } else if (hw === "service") {
      roads.service.push({ id: w.id, name, d })
    }
  }

  const activeWaySet = new Set(ACTIVE_WAY_CONFIG.map((c) => c.osmWayId))
  const activeBuildings = []
  for (const cfg of ACTIVE_WAY_CONFIG) {
    const w = wayMap.get(cfg.osmWayId)
    if (!w) throw new Error(`OSM way ${cfg.osmWayId} (${cfg.siteKey}) not found in dataset`)
    const raw = (w.nodes || []).map((id) => nodeMap.get(id)).filter(Boolean)
    const pts = raw.map(([lat, lon]) => project(lat, lon))
    const d = pointsToSvgPath(pts, true)
    const [pinX, pinY] = project(cfg.pinLatLon[0], cfg.pinLatLon[1])
    activeBuildings.push({
      siteKey: cfg.siteKey,
      osmWayId: cfg.osmWayId,
      pinNumber: cfg.pinNumber,
      kind: cfg.kind,
      canonicalName: cfg.canonicalName,
      shortAddress: cfg.shortAddress,
      altAddress: cfg.altAddress,
      floors: cfg.floors,
      d,
      pinX,
      pinY,
      pinXPercent: Number(((pinX / VIEWBOX.width) * 100).toFixed(2)),
      pinYPercent: Number(((pinY / VIEWBOX.height) * 100).toFixed(2)),
    })
  }

  const contextBuildings = []
  for (const w of wayMap.values()) {
    if (!w.tags?.building || activeWaySet.has(w.id)) continue
    const raw = (w.nodes || []).map((id) => nodeMap.get(id)).filter(Boolean)
    if (raw.length < 3) continue
    const pts = simplifyPath(raw.map(([lat, lon]) => project(lat, lon)), 0.8)
    if (!isInExtendedCanvas(pts, 40)) continue
    contextBuildings.push({ id: w.id, d: pointsToSvgPath(pts, true) })
  }

  // HTML-подписи магистралей и парка по точным координатам OSM-осей (0 <text> внутри SVG)
  const landmarks = [
    { id: "park", label: "Парк «Берёзовая роща»", kind: "park", pos: project(55.04855, 82.9548), angle: 0 },
    { id: "planetnaya", label: "ул. Планетная", kind: "street", pos: project(55.0508, 82.95575), angle: 82 },
    { id: "krasina", label: "ул. Красина", kind: "street", pos: project(55.0512, 82.96015), angle: 81 },
    { id: "dzerzhinskogo", label: "пр-т Дзержинского", kind: "street", pos: project(55.05045, 82.96285), angle: -41 },
  ].map((lm) => ({
    id: lm.id,
    label: lm.label,
    kind: lm.kind,
    xPercent: Number(((lm.pos[0] / VIEWBOX.width) * 100).toFixed(2)),
    yPercent: Number(((lm.pos[1] / VIEWBOX.height) * 100).toFixed(2)),
    angle: lm.angle,
  }))

  const tsContent = `/**
 * Автоматически сгенерированная статическая геометрия генплана квартала УК «ЭТРО»
 * Источник данных: © OpenStreetMap contributors (ODbL), bbox ${FETCH_BBOX.south},${FETCH_BBOX.west},${FETCH_BBOX.north},${FETCH_BBOX.east}
 * Генератор: scripts/design/generate-campus-map.mjs (0 runtime-запросов к внешним картам).
 */

export type CampusSiteKey =
  | "krasina-69"
  | "planetnaya-30"
  | "dzerzhinskogo-1-4"
  | "planetnaya-30k2b"
  | "uk-office"

export interface CampusActiveBuildingGeometry {
  siteKey: CampusSiteKey
  osmWayId: number
  pinNumber: number
  kind: "catalog" | "office"
  canonicalName: string
  shortAddress: string
  altAddress: string | null
  floors: number | null
  d: string
  pinX: number
  pinY: number
  pinXPercent: number
  pinYPercent: number
}

export interface CampusLandmark {
  id: string
  label: string
  kind: "park" | "street"
  xPercent: number
  yPercent: number
  angle: number
}

export const MASTERPLAN_VIEWBOX = ${JSON.stringify(VIEWBOX)} as const
export const MASTERPLAN_SCALE_100M_PX = ${Math.round(PX_PER_METER * 100)} as const

export const MASTERPLAN_PARK_POLYGONS: readonly string[] = ${JSON.stringify(parkPolygons, null, 2)}

export const MASTERPLAN_PARKING_POLYGONS: readonly { id: number; d: string }[] = ${JSON.stringify(parkingPolygons, null, 2)}

export const MASTERPLAN_ROADS = ${JSON.stringify(roads, null, 2)} as const

export const MASTERPLAN_CONTEXT_BUILDINGS: readonly { id: number; d: string }[] = ${JSON.stringify(contextBuildings, null, 2)}

export const MASTERPLAN_ACTIVE_BUILDINGS: readonly CampusActiveBuildingGeometry[] = ${JSON.stringify(activeBuildings, null, 2)}

export const MASTERPLAN_LANDMARKS: readonly CampusLandmark[] = ${JSON.stringify(landmarks, null, 2)}
`

  writeFileSync(OUTPUT_PATH, tsContent, "utf8")
  console.log(
    `[generate-campus-map] OK: ${OUTPUT_PATH}\n` +
      `  park rings: ${parkPolygons.length}, parking: ${parkingPolygons.length}, ` +
      `roads: ${roads.major.length}/${roads.minor.length}/${roads.service.length}, ` +
      `context buildings: ${contextBuildings.length}, active buildings: ${activeBuildings.length}`,
  )
  for (const b of activeBuildings) {
    console.log(
      `  #${b.pinNumber} ${b.siteKey} (way/${b.osmWayId}): pin=(${b.pinX}, ${b.pinY}) [${b.pinXPercent}%, ${b.pinYPercent}%]`,
    )
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
