#!/usr/bin/env node
/**
 * Генератор статической 2.5D-аксонометрической (3D-макет) векторной геометрии
 * генплана квартала УК «ЭТРО» (ул. Планетная, 30 / ул. Красина, 69 / пр-т Дзержинского, 1/4)
 * на основе актуальных полигонов OpenStreetMap (ways + multipolygon relations + building:part),
 * сверенных с 3D-картой 2ГИС.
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

// Расширенный bbox захватывает весь квартал Планетной, 30, ЖК «ГринАрт» (55/1–55/8), «Электроагрегат» и пр-т Дзержинского
const FETCH_BBOX = {
  south: 55.0455,
  west: 82.9505,
  north: 55.0545,
  east: 82.9645,
}
const PARK_RELATION_ID = 6234102

// 2.5D архитектурная аксонометрия (вид с юго-юго-запада с наклоном 39° и вертикальной экструзией по Z)
const VIEWBOX = { width: 840, height: 540 }
const CENTER_LAT = 55.04995
const CENTER_LON = 82.95775
const COS_LAT = Math.cos((CENTER_LAT * Math.PI) / 180)
const METERS_PER_DEG_LAT = 111320
const METERS_PER_DEG_LON = METERS_PER_DEG_LAT * COS_LAT
const PX_PER_METER = 0.88
const ROT_DEG = -14
const ROT_RAD = (ROT_DEG * Math.PI) / 180
const COS_R = Math.cos(ROT_RAD)
const SIN_R = Math.sin(ROT_RAD)
const TILT_Y = 0.64
const PX_PER_FLOOR = 5.2

// Направление дневного солнца (с запада / юго-запада, тени ложатся вправо-вниз)
const SUN_RAW = [-0.82, 0.57]
const SUN_LEN = Math.hypot(SUN_RAW[0], SUN_RAW[1])
const SUN_X = SUN_RAW[0] / SUN_LEN
const SUN_Y = SUN_RAW[1] / SUN_LEN

/**
 * Постройки из устаревшего OSM, отсутствующие на актуальной 3D-карте 2ГИС
 * (снесённые / несостоявшиеся проекты, захламлявшие двор и южный фасад):
 * - way/53275123  — пустой двор между 30 к5 и Красина, 69 / офисом УК;
 * - way/147134319 — открытый проезд южнее 30 к8 у «Росстройтех»;
 * - way/53275158  — пустая площадка северо-восточнее «Ум 7»;
 * - way/145016463 — непостроенный треугольный 15-эт. объект пр-т Дзержинского, 1/3 перед Softline;
 * - way/1469128467 — пустой огороженный участок западнее ул. Планетной между «Дзержинкой» и парком.
 */
const EXCLUDED_DEMOLISHED_WAY_IDS = new Set([
  53275123,
  147134319,
  53275158,
  145016463,
  1469128467,
])

/**
 * Multipolygon-отношения, которые на 2ГИС и в OSM имеют разновысотные building:part
 * (например, ЖК «ГринАрт» 55/7: 16-этажная башня rel/15637978 + 9-этажная секция rel/15637980).
 * Для них рендерим части раздельно вместо единого плоского объёма.
 */
const EXPAND_RELATION_PARTS = new Map([
  [15637979, [15637978, 15637980]],
])

/**
 * Дополнительный контур из 2ГИС, отсутствующий в OSM:
 * - 30 к13 (2-этажный хозяйственный корпус северо-восточнее «Авангардпласт» / 30 к12 и западнее 30 к8).
 */
const SUPPLEMENTAL_2GIS_BUILDINGS = [
  {
    id: 900003013,
    label: "Планетная улица 30 к13",
    floors: 2,
    ringLatLon: [
      [55.05239, 82.95674],
      [55.05242, 82.95702],
      [55.05224, 82.95707],
      [55.05221, 82.95679],
    ],
  },
]

/**
 * Все 11 физических корпусов квартала УК «ЭТРО» (ул. Планетная, 30 / ул. Красина, 69 / пр-т Дзержинского, 1/4),
 * сверенные с актуальной 3D-картой 2ГИС и базой каталога.
 *
 * Поддерживаются как OSM way, так и multipolygon relation (например, rel/21210484 — 30 к5).
 */
const CAMPUS_WAY_CONFIG = [
  {
    siteKey: "krasina-69",
    osmType: "way",
    osmWayId: 53275100,
    order: 1,
    isOffice: false,
    canonicalName: "Торгово-выставочный комплекс",
    shortAddress: "ул. Красина, 69",
    canonicalAddress: "ул. Красина, 69",
    altAddress: "ул. Планетная, 30/1",
    floors: 2,
    pinLatLon: [55.05142, 82.95885],
    hasSkylight: true,
  },
  {
    siteKey: "planetnaya-30",
    osmType: "way",
    osmWayId: 526343197,
    order: 2,
    isOffice: false,
    canonicalName: "Бизнес-центр на Планетной",
    shortAddress: "ул. Планетная, 30",
    canonicalAddress: "ул. Планетная, 30",
    altAddress: "ул. Планетная, 30 к2А",
    floors: 4,
    // Смещаем якорь к северному краю кровли корпуса «30», чтобы пин #2 гарантированно не пересекался с #4 на 390px
    pinLatLon: [55.04865, 82.95691],
    hasSkylight: false,
  },
  {
    siteKey: "dzerzhinskogo-1-4",
    osmType: "way",
    osmWayId: 109684500,
    order: 3,
    isOffice: false,
    canonicalName: "ТЦ «Практика Уюта»",
    shortAddress: "пр-т Дзержинского, 1/4",
    canonicalAddress: "пр-т Дзержинского, 1/4",
    altAddress: "ул. Планетная, 30 к2в",
    floors: 4,
    pinLatLon: [55.04886, 82.95965],
    hasSkylight: false,
  },
  {
    siteKey: "planetnaya-30k2b",
    osmType: "way",
    osmWayId: 53275125,
    order: 4,
    isOffice: false,
    canonicalName: "Офисное здание на Планетной",
    shortAddress: "ул. Планетная, 30к2Б",
    canonicalAddress: "ул. Планетная, 30к2Б",
    altAddress: "пр-т Дзержинского, 1/2",
    floors: 4,
    // Якорь строго на кровле закруглённого угла (район Softline), разведён с пинами #2 и #3 на 390px
    pinLatLon: [55.04776, 82.95768],
    hasSkylight: false,
  },
  {
    siteKey: "uk-office",
    osmType: "way",
    osmWayId: 53275161,
    order: 5,
    isOffice: true,
    canonicalName: "Офис УК «ЭТРО»",
    shortAddress: "ул. Планетная, 30 к1А",
    canonicalAddress: "ул. Планетная, 30 к1А",
    altAddress: null,
    // По 2ГИС — 5-этажный красный корпус сразу южнее «Русокна» (офис УК 502 на 5-м этаже)
    floors: 5,
    pinLatLon: [55.05013, 82.95915],
    hasSkylight: false,
  },
  {
    siteKey: "planetnaya-30k5",
    osmType: "relation",
    osmWayId: 21210484,
    order: 6,
    isOffice: false,
    canonicalName: "Корпус 5 на Планетной",
    shortAddress: "ул. Планетная, 30 к5",
    canonicalAddress: "ул. Планетная, 30 к5",
    altAddress: null,
    floors: 4,
    pinLatLon: [55.05036, 82.95698],
    hasSkylight: false,
  },
  {
    siteKey: "planetnaya-30k3",
    osmType: "way",
    osmWayId: 53275163,
    order: 7,
    isOffice: false,
    canonicalName: "Корпус 3 на Планетной",
    shortAddress: "ул. Планетная, 30 к3",
    canonicalAddress: "ул. Планетная, 30 к3",
    altAddress: null,
    floors: 3,
    pinLatLon: [55.05023, 82.95973],
    hasSkylight: false,
  },
  {
    siteKey: "dzerzhinskogo-1-4k3",
    osmType: "way",
    osmWayId: 53275154,
    order: 8,
    isOffice: false,
    canonicalName: "Корпус 1/4 к3",
    shortAddress: "пр-т Дзержинского, 1/4 к3",
    canonicalAddress: "пр-т Дзержинского, 1/4 к3",
    altAddress: null,
    floors: 2,
    pinLatLon: [55.04952, 82.95828],
    hasSkylight: false,
  },
  {
    siteKey: "planetnaya-30k41",
    osmType: "way",
    osmWayId: 53275162,
    order: 9,
    isOffice: false,
    canonicalName: "Корпус 41 на Планетной",
    shortAddress: "ул. Планетная, 30 к41",
    canonicalAddress: "ул. Планетная, 30 к41",
    altAddress: null,
    floors: 2,
    pinLatLon: [55.05158, 82.95945],
    hasSkylight: false,
  },
  {
    siteKey: "planetnaya-30k8",
    osmType: "way",
    osmWayId: 147134316,
    order: 10,
    isOffice: false,
    canonicalName: "Корпус 8 на Планетной",
    shortAddress: "ул. Планетная, 30 к8",
    canonicalAddress: "ул. Планетная, 30 к8",
    altAddress: null,
    floors: 2,
    pinLatLon: [55.05229, 82.95758],
    hasSkylight: false,
  },
  {
    siteKey: "planetnaya-30k7",
    osmType: "way",
    osmWayId: 53275213,
    order: 11,
    isOffice: false,
    canonicalName: "Корпус 7 на Планетной",
    shortAddress: "ул. Планетная, 30 к7",
    canonicalAddress: "ул. Планетная, 30 к7",
    altAddress: null,
    floors: 2,
    pinLatLon: [55.05321, 82.95874],
    hasSkylight: false,
  },
]

function r1(n) {
  return Number(n.toFixed(1))
}

function projectGround(lat, lon) {
  const dx = (lon - CENTER_LON) * METERS_PER_DEG_LON * PX_PER_METER
  const dy = (CENTER_LAT - lat) * METERS_PER_DEG_LAT * PX_PER_METER
  const rx = dx * COS_R - dy * SIN_R
  const ry = (dx * SIN_R + dy * COS_R) * TILT_Y
  const x = VIEWBOX.width / 2 + rx + 8
  const y = VIEWBOX.height / 2 + ry + 26
  return [r1(x), r1(y)]
}

function normalizeFloorPlate(groundRing, boxW = 240, boxH = 120, padX = 24, padY = 18) {
  const ring = ensureClockwise(groundRing)
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const [x, y] of ring) {
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  const w = Math.max(1, maxX - minX)
  const h = Math.max(1, maxY - minY)
  const scale = Math.min((boxW - padX * 2) / w, (boxH - padY * 2) / h)
  const cx = (minX + maxX) / 2
  const cy = (minY + maxY) / 2
  const pts = ring.map(([x, y]) => [
    r1(boxW / 2 + (x - cx) * scale),
    r1(boxH / 2 + (y - cy) * scale),
  ])
  return pointsToSvgPath(pts, true)
}

function computeBuildingCamera(groundRing, heightPx) {
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  const shadowDx = heightPx * 0.58
  const shadowDy = heightPx * 0.34
  for (const [x, y] of groundRing) {
    minX = Math.min(minX, x)
    maxX = Math.max(maxX, x + shadowDx)
    minY = Math.min(minY, y - heightPx)
    maxY = Math.max(maxY, y + shadowDy)
  }
  const bw = Math.max(24, maxX - minX)
  const bh = Math.max(24, maxY - minY)
  const cx = Number((((minX + maxX) / 2) / VIEWBOX.width).toFixed(4))
  const cy = Number((((minY + maxY) / 2) / VIEWBOX.height).toFixed(4))
  const rawScale = Math.min((0.38 * VIEWBOX.width) / bw, (0.42 * VIEWBOX.height) / bh)
  const s = Number(Math.max(1.6, Math.min(2.6, rawScale)).toFixed(2))
  return { cx, cy, s }
}

function geoPolylineMeters(latLonPts) {
  let meters = 0
  for (let i = 1; i < latLonPts.length; i += 1) {
    const [lat1, lon1] = latLonPts[i - 1]
    const [lat2, lon2] = latLonPts[i]
    const dx = (lon2 - lon1) * METERS_PER_DEG_LON
    const dy = (lat2 - lat1) * METERS_PER_DEG_LAT
    meters += Math.hypot(dx, dy)
  }
  return Math.round(meters)
}

function pointsToSvgPath(points, close = false) {
  if (points.length < 2) return ""
  const parts = [`M${r1(points[0][0])} ${r1(points[0][1])}`]
  for (let i = 1; i < points.length; i += 1) {
    parts.push(`L${r1(points[i][0])} ${r1(points[i][1])}`)
  }
  if (close) parts.push("Z")
  return parts.join(" ")
}

function isInExtendedCanvas(points, margin = 130) {
  return points.some(
    ([x, y]) =>
      x >= -margin && x <= VIEWBOX.width + margin && y >= -margin && y <= VIEWBOX.height + margin,
  )
}

function normalizeClosedRing(points) {
  if (points.length < 3) return points
  // Убираем подряд идущие совпадающие точки и замыкающий дубликат
  const dedup = []
  for (const pt of points) {
    const rounded = [r1(pt[0]), r1(pt[1])]
    if (dedup.length === 0) {
      dedup.push(rounded)
    } else {
      const prev = dedup[dedup.length - 1]
      if (Math.hypot(rounded[0] - prev[0], rounded[1] - prev[1]) >= 0.15) {
        dedup.push(rounded)
      }
    }
  }
  while (
    dedup.length >= 3 &&
    Math.hypot(dedup[0][0] - dedup[dedup.length - 1][0], dedup[0][1] - dedup[dedup.length - 1][1]) < 0.15
  ) {
    dedup.pop()
  }
  if (dedup.length < 3) return dedup

  // Убираем строго коллинеарные промежуточные вершины, не меняя контур
  const clean = []
  const n = dedup.length
  for (let i = 0; i < n; i += 1) {
    const prev = dedup[(i - 1 + n) % n]
    const cur = dedup[i]
    const next = dedup[(i + 1) % n]
    const ux = cur[0] - prev[0]
    const uy = cur[1] - prev[1]
    const vx = next[0] - cur[0]
    const vy = next[1] - cur[1]
    const lu = Math.hypot(ux, uy)
    const lv = Math.hypot(vx, vy)
    if (lu < 0.05 || lv < 0.05) continue
    const cross = Math.abs(ux * vy - uy * vx) / (lu * lv)
    const dot = (ux * vx + uy * vy) / (lu * lv)
    if (cross < 1e-3 && dot > 0.999) continue
    clean.push(cur)
  }
  return clean.length >= 3 ? clean : dedup
}

function signedArea(ring) {
  let area = 0
  for (let i = 0; i < ring.length; i += 1) {
    const [x1, y1] = ring[i]
    const [x2, y2] = ring[(i + 1) % ring.length]
    area += x1 * y2 - x2 * y1
  }
  return area / 2
}

function ensureClockwise(ring) {
  const clean = normalizeClosedRing(ring)
  if (clean.length < 3) return clean
  // В системе координат SVG (ось Y направлена вниз) signedArea > 0 строго соответствует CW-обходу
  return signedArea(clean) < 0 ? [...clean].reverse() : clean
}

function polygonCentroid(ring) {
  let cx = 0
  let cy = 0
  let a2 = 0
  for (let i = 0; i < ring.length; i += 1) {
    const [x1, y1] = ring[i]
    const [x2, y2] = ring[(i + 1) % ring.length]
    const cross = x1 * y2 - x2 * y1
    a2 += cross
    cx += (x1 + x2) * cross
    cy += (y1 + y2) * cross
  }
  if (Math.abs(a2) < 1e-4) {
    const sx = ring.reduce((s, p) => s + p[0], 0) / ring.length
    const sy = ring.reduce((s, p) => s + p[1], 0) / ring.length
    return [r1(sx), r1(sy)]
  }
  return [r1(cx / (3 * a2)), r1(cy / (3 * a2))]
}

function pointInPolygon(point, ring) {
  const [px, py] = point
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi
    if (intersect) inside = !inside
  }
  return inside
}

function pointToSegmentDistance(p, a, b) {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const len2 = dx * dx + dy * dy
  if (len2 < 1e-8) return Math.hypot(p[0] - a[0], p[1] - a[1])
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2))
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy))
}

function segmentsIntersect(a1, a2, b1, b2) {
  const ccw = (p, q, r) => (r[1] - p[1]) * (q[0] - p[0]) - (q[1] - p[1]) * (r[0] - p[0])
  const d1 = ccw(a1, a2, b1)
  const d2 = ccw(a1, a2, b2)
  const d3 = ccw(b1, b2, a1)
  const d4 = ccw(b1, b2, a2)
  return ((d1 > 1e-5 && d2 < -1e-5) || (d1 < -1e-5 && d2 > 1e-5)) &&
    ((d3 > 1e-5 && d4 < -1e-5) || (d3 < -1e-5 && d4 > 1e-5))
}

/**
 * Геометрически точный внутренний офсет полигона (mitered edge inset) по нормалям рёбер.
 * В отличие от стягивания к центроиду, работает корректно на любых вогнутых / Г-образных крышах:
 * проверяет, что все вершины и рёбра парапета строго лежат внутри кровли без самопересечений.
 */
function tryInsetPolygonMitered(cwRing, insetPx) {
  const n = cwRing.length
  if (n < 3) return null

  const edges = []
  for (let i = 0; i < n; i += 1) {
    const a = cwRing[i]
    const b = cwRing[(i + 1) % n]
    const dx = b[0] - a[0]
    const dy = b[1] - a[1]
    const len = Math.hypot(dx, dy)
    if (len < 0.2) return null
    // В CW-полигоне (Y вниз) внутренняя нормаль повёрнута на +90° (вправо от направления ребра): (-dy, dx) / len
    const nx = -dy / len
    const ny = dx / len
    const ux = dx / len
    const uy = dy / len
    edges.push({
      p: [a[0] + nx * insetPx, a[1] + ny * insetPx],
      u: [ux, uy],
      n: [nx, ny],
    })
  }

  const out = []
  const maxMiter = insetPx * 2.2
  for (let i = 0; i < n; i += 1) {
    const e1 = edges[(i - 1 + n) % n]
    const e2 = edges[i]
    const v = cwRing[i]
    const denom = e1.u[0] * e2.u[1] - e1.u[1] * e2.u[0]
    let q
    if (Math.abs(denom) < 0.08) {
      const mx = e1.n[0] + e2.n[0]
      const my = e1.n[1] + e2.n[1]
      const ml = Math.hypot(mx, my) || 1
      q = [v[0] + (mx / ml) * insetPx, v[1] + (my / ml) * insetPx]
    } else {
      const rx = e2.p[0] - e1.p[0]
      const ry = e2.p[1] - e1.p[1]
      const t = (rx * e2.u[1] - ry * e2.u[0]) / denom
      q = [e1.p[0] + t * e1.u[0], e1.p[1] + t * e1.u[1]]
    }
    const shiftX = q[0] - v[0]
    const shiftY = q[1] - v[1]
    const shiftLen = Math.hypot(shiftX, shiftY)
    if (shiftLen > maxMiter) {
      q = [v[0] + (shiftX / shiftLen) * maxMiter, v[1] + (shiftY / shiftLen) * maxMiter]
    }
    out.push([r1(q[0]), r1(q[1])])
  }

  // 1. Та же ориентация (CW) и ненулевая площадь
  const origArea = signedArea(cwRing)
  const insetArea = signedArea(out)
  if (insetArea <= 12 || insetArea >= origArea * 0.96) return null

  // 2. Все вершины и середины рёбер строго внутри исходной кровли на безопасной дистанции от края
  for (let i = 0; i < n; i += 1) {
    const q = out[i]
    const qNext = out[(i + 1) % n]
    if (!pointInPolygon(q, cwRing)) return null
    const mid = [(q[0] + qNext[0]) / 2, (q[1] + qNext[1]) / 2]
    if (!pointInPolygon(mid, cwRing)) return null

    // Проверка, что вершина парапета не прилипла и не пересекла чужое ребро кровли
    for (let j = 0; j < n; j += 1) {
      const dist = pointToSegmentDistance(q, cwRing[j], cwRing[(j + 1) % n])
      if (dist < insetPx * 0.42) return null
    }
  }

  // 3. Отсутствие пересечений с внешним контуром и самопересечений
  for (let i = 0; i < n; i += 1) {
    const a1 = out[i]
    const a2 = out[(i + 1) % n]
    for (let j = 0; j < n; j += 1) {
      if (segmentsIntersect(a1, a2, cwRing[j], cwRing[(j + 1) % n])) return null
    }
    for (let j = i + 2; j < n; j += 1) {
      if (i === 0 && j === n - 1) continue
      if (segmentsIntersect(a1, a2, out[j], out[(j + 1) % n])) return null
    }
  }

  return out
}

function insetPolygon(cwRing, preferredInsetPx) {
  return (
    tryInsetPolygonMitered(cwRing, preferredInsetPx) ??
    tryInsetPolygonMitered(cwRing, Number((preferredInsetPx * 0.72).toFixed(2)))
  )
}

function parseOsmFloors(tags) {
  if (!tags) return 2
  const rawLevels = Number.parseFloat(tags["building:levels"] || "")
  if (Number.isFinite(rawLevels) && rawLevels >= 1) {
    // Для высотных башен (ЖК «ГринАрт» 16 эт., 30 к2Г 9 эт.) даём выразительный силуэт без заслонения пинов
    if (rawLevels >= 12) return 5
    if (rawLevels >= 8) return 4
    return Math.min(4, Math.max(1, Math.round(rawLevels)))
  }
  const rawHeight = Number.parseFloat(tags.height || "")
  if (Number.isFinite(rawHeight) && rawHeight >= 3) {
    const est = Math.round(rawHeight / 3.4)
    if (est >= 12) return 5
    if (est >= 8) return 4
    return Math.min(4, Math.max(1, est))
  }
  if (tags.building === "apartments") return 4
  if (tags.building === "commercial" || tags.building === "office") return 2
  if (tags.building === "garages" || tags.building === "service" || tags.building === "shed") return 1
  return 2
}

/**
 * Топологическая сортировка вертикальных граней одного корпуса (Painter's Algorithm в 2.5D):
 * если проекции двух рёбер по оси X пересекаются на интервале [xL, xR], сравниваем их Y
 * в середине перекрытия — это даёт математически точный порядок «дальняя → ближняя»
 * даже на сложных вогнутых / Г- и П-образных полигонах.
 */
function sortWallFaces25D(faces) {
  const n = faces.length
  if (n <= 1) return faces

  const adj = Array.from({ length: n }, () => [])
  const indeg = new Array(n).fill(0)

  for (let i = 0; i < n; i += 1) {
    const a = faces[i]
    const aMinX = Math.min(a.ax, a.bx)
    const aMaxX = Math.max(a.ax, a.bx)
    if (aMaxX - aMinX < 0.05) continue
    for (let j = i + 1; j < n; j += 1) {
      const b = faces[j]
      const bMinX = Math.min(b.ax, b.bx)
      const bMaxX = Math.max(b.ax, b.bx)
      if (bMaxX - bMinX < 0.05) continue

      const xL = Math.max(aMinX, bMinX)
      const xR = Math.min(aMaxX, bMaxX)
      if (xR - xL <= 0.05) continue

      const xMid = (xL + xR) / 2
      const tA = (xMid - a.ax) / (a.bx - a.ax)
      const tB = (xMid - b.ax) / (b.bx - b.ax)
      const yA = a.ay + tA * (a.by - a.ay)
      const yB = b.ay + tB * (b.by - b.ay)

      if (yA < yB - 1e-3) {
        adj[i].push(j)
        indeg[j] += 1
      } else if (yB < yA - 1e-3) {
        adj[j].push(i)
        indeg[i] += 1
      }
    }
  }

  const tieScore = (idx) => {
    const f = faces[idx]
    return (f.isBack ? 0 : 1e6) + Math.min(f.ay, f.by) * 10 + f.depthY
  }

  const ready = []
  for (let i = 0; i < n; i += 1) {
    if (indeg[i] === 0) ready.push(i)
  }

  const ordered = []
  const placed = new Uint8Array(n)
  while (ready.length > 0) {
    ready.sort((u, v) => tieScore(u) - tieScore(v))
    const cur = ready.shift()
    if (placed[cur]) continue
    placed[cur] = 1
    ordered.push(faces[cur])
    for (const nxt of adj[cur]) {
      indeg[nxt] -= 1
      if (indeg[nxt] === 0) ready.push(nxt)
    }
  }

  // Запасной добор при численном цикле на вырожденных стыках
  if (ordered.length < n) {
    const rest = []
    for (let i = 0; i < n; i += 1) {
      if (!placed[i]) rest.push(i)
    }
    rest.sort((u, v) => tieScore(u) - tieScore(v))
    for (const idx of rest) ordered.push(faces[idx])
  }

  return ordered
}

/**
 * Вычисляет строго замкнутую 2.5D-экструзию здания:
 *  - нормализованный CW-контур основания `ring` и точно состыкованная кровля `roofRing[i] = [x, y - h]`;
 *  - вертикальные грани для ВСЕХ рёбер без ложного отсечения вогнутых углов,
 *    отсортированные точным 2.5D Painter's Algorithm по перекрытию X-интервалов;
 *  - межэтажные линии, привязанные к каждой фасадной грани (чтобы ближние стены перекрывали дальние);
 *  - геометрически валидированный утопленный парапет без вылетов за контур.
 */
function extrudeBuilding3D(rawRing, floors, options = {}) {
  const ring = ensureClockwise(rawRing)
  const h = options.isCampus
    ? r1(Math.max(13, Math.min(44, floors * 5.6)))
    : r1(Math.max(5.5, Math.min(22, floors * 4.2)))
  const shadowDx = r1(h * 0.56)
  const shadowDy = r1(h * 0.33)

  // Единая падающая тень (сдвинутый контур + соединяющие рёбра, fill-rule="nonzero")
  const shiftedGround = ring.map(([x, y]) => [r1(x + shadowDx), r1(y + shadowDy)])
  const shadowParts = [pointsToSvgPath(shiftedGround, true)]
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    const sa = shiftedGround[i]
    const sb = shiftedGround[(i + 1) % ring.length]
    shadowParts.push(pointsToSvgPath([a, b, sb, sa], true))
  }
  const shadowD = shadowParts.join(" ")

  // Точные координаты кровли: каждая вершина roofRing[i] стыкуется с верхним ребром стены пиксел-в-пиксел
  const roofRing = ring.map(([x, y]) => [x, r1(y - h)])
  const drawFloorLines = Boolean(options.isCampus) && floors >= 3

  const wallFaces = []
  const allFloorLineParts = []

  for (let i = 0; i < ring.length; i += 1) {
    const j = (i + 1) % ring.length
    const a = ring[i]
    const b = ring[j]
    const ta = roofRing[i]
    const tb = roofRing[j]
    const [ax, ay] = a
    const [bx, by] = b
    const dx = bx - ax
    const dy = by - ay
    const len = Math.hypot(dx, dy)
    if (len < 0.05) continue

    // В CW-полигоне (Y вниз) внешняя нормаль: (dy, -dx) / len
    const nx = dy / len
    const ny = -dx / len
    const isBack = ny <= -1e-4

    const dot = nx * SUN_X + ny * SUN_Y
    const shade = isBack ? 2 : dot > 0.3 ? 0 : dot > -0.25 ? 1 : 2
    const wallD = pointsToSvgPath([a, b, tb, ta], true)

    let faceFloorLinesD = null
    if (!isBack && drawFloorLines && len >= 1.5 && Math.abs(dx) >= 0.35) {
      const step = h / floors
      const segs = []
      for (let f = 1; f < floors; f += 1) {
        const yOff = f * step
        const seg = `M${ax} ${r1(ay - yOff)} L${bx} ${r1(by - yOff)}`
        segs.push(seg)
        allFloorLineParts.push(seg)
      }
      if (segs.length > 0) faceFloorLinesD = segs.join(" ")
    }

    wallFaces.push({
      ax,
      ay,
      bx,
      by,
      d: wallD,
      shade,
      isBack,
      floorLinesD: faceFloorLinesD,
      depthY: (ay + by) / 2,
    })
  }

  const sortedWalls = sortWallFaces25D(wallFaces)
  const roofD = pointsToSvgPath(roofRing, true)
  const areaAbs = Math.abs(signedArea(ring))
  const insetRing = areaAbs > 220 ? insetPolygon(roofRing, options.isCampus ? 1.8 : 1.2) : null
  const parapetD = insetRing ? pointsToSvgPath(insetRing, true) : null

  // Центральный световой фонарь на кровле ТВК (ул. Красина, 69) — строго по оси кровли
  let skylightD = null
  if (options.hasSkylight) {
    const p1 = projectGround(55.05225, 82.95858)
    const p2 = projectGround(55.05222, 82.95874)
    const p3 = projectGround(55.05055, 82.95915)
    const p4 = projectGround(55.05058, 82.95899)
    skylightD = pointsToSvgPath(
      [
        [p1[0], r1(p1[1] - h - 1.2)],
        [p2[0], r1(p2[1] - h - 1.2)],
        [p3[0], r1(p3[1] - h - 1.2)],
        [p4[0], r1(p4[1] - h - 1.2)],
      ],
      true,
    )
  }

  const maxY = Math.max(...ring.map((p) => p[1]))
  const [, cy] = polygonCentroid(ring)
  const sortY = r1(maxY * 0.65 + cy * 0.35)

  return {
    floors,
    heightPx: h,
    sortY,
    groundRing: ring,
    footprintD: pointsToSvgPath(ring, true),
    shadowD,
    walls: sortedWalls.map(({ d, shade, isBack, floorLinesD }) => ({
      d,
      shade,
      ...(isBack ? { isBack: true } : {}),
      ...(floorLinesD ? { floorLinesD } : {}),
    })),
    floorLinesD: allFloorLineParts.length > 0 ? allFloorLineParts.join(" ") : null,
    roofD,
    parapetD,
    skylightD,
  }
}

/**
 * Топологическая сортировка всех зданий сцены (Painter's Algorithm между корпусами):
 * сравнивает реальные Y-границы полигонов на их общем X-перекрытии, чтобы северное здание
 * никогда не перекрывало примыкающее южное здание (напр. 30 к12 → 30 к5 → 30 → 30 к2Б).
 */
function sortSceneItems25D(items) {
  const n = items.length
  const meta = items.map((item) => {
    const ring = item.groundRing
    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity
    for (const [x, y] of ring) {
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
    return { minX, maxX, minY, maxY, ring }
  })

  function ySpanAtX(ring, x) {
    let minY = Infinity
    let maxY = -Infinity
    for (let i = 0; i < ring.length; i += 1) {
      const [x1, y1] = ring[i]
      const [x2, y2] = ring[(i + 1) % ring.length]
      if ((x1 <= x && x <= x2) || (x2 <= x && x <= x1)) {
        const dx = x2 - x1
        const y = Math.abs(dx) < 1e-6 ? (y1 + y2) / 2 : y1 + ((x - x1) / dx) * (y2 - y1)
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
    return minY <= maxY ? [minY, maxY] : null
  }

  const adj = Array.from({ length: n }, () => [])
  const indeg = new Array(n).fill(0)

  for (let i = 0; i < n; i += 1) {
    const a = meta[i]
    for (let j = i + 1; j < n; j += 1) {
      const b = meta[j]
      const xL = Math.max(a.minX, b.minX)
      const xR = Math.min(a.maxX, b.maxX)
      if (xR - xL < 0.8) continue
      // Быстрая проверка Y-близости (с запасом высоты экструзии ~65px)
      if (a.maxY + 65 < b.minY || b.maxY + 65 < a.minY) continue

      let aBehindB = 0
      let bBehindA = 0
      for (const frac of [0.2, 0.5, 0.8]) {
        const sx = xL + (xR - xL) * frac
        const sa = ySpanAtX(a.ring, sx)
        const sb = ySpanAtX(b.ring, sx)
        if (!sa || !sb) continue
        if (sa[1] <= sb[0] + 1.0) aBehindB += 1
        else if (sb[1] <= sa[0] + 1.0) bBehindA += 1
      }
      if (aBehindB > 0 && bBehindA === 0) {
        adj[i].push(j)
        indeg[j] += 1
      } else if (bBehindA > 0 && aBehindB === 0) {
        adj[j].push(i)
        indeg[i] += 1
      }
    }
  }

  const ready = []
  for (let i = 0; i < n; i += 1) {
    if (indeg[i] === 0) ready.push(i)
  }

  const ordered = []
  const placed = new Uint8Array(n)
  while (ready.length > 0) {
    ready.sort((u, v) => items[u].sortY - items[v].sortY)
    const cur = ready.shift()
    if (placed[cur]) continue
    placed[cur] = 1
    ordered.push(items[cur])
    for (const nxt of adj[cur]) {
      indeg[nxt] -= 1
      if (indeg[nxt] === 0) ready.push(nxt)
    }
  }

  if (ordered.length < n) {
    const rest = []
    for (let i = 0; i < n; i += 1) {
      if (!placed[i]) rest.push(i)
    }
    rest.sort((u, v) => items[u].sortY - items[v].sortY)
    for (const idx of rest) ordered.push(items[idx])
  }

  return ordered.map(({ kind, index, sortY }) => ({ kind, index, sortY }))
}

function stitchNodeChains(waysList, nodeMap) {
  const segments = waysList
    .map((w) => (w.nodes || []).filter((id) => nodeMap.has(id)))
    .filter((ids) => ids.length >= 2)

  const chains = []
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
    if (pts.length >= 2) chains.push({ nodeIds: chain, pts })
  }
  return chains
}

function stitchOuterRings(waysList, nodeMap) {
  return stitchNodeChains(waysList, nodeMap)
    .map((c) => c.pts)
    .filter((pts) => pts.length >= 3)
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

function polylineLength(pts) {
  let total = 0
  for (let i = 1; i < pts.length; i += 1) {
    total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
  }
  return total
}

function resamplePolyline(pts, stepPx) {
  if (pts.length < 2) return pts
  const total = polylineLength(pts)
  if (total < stepPx) return pts
  const steps = Math.max(2, Math.round(total / stepPx))
  const out = [pts[0]]
  let acc = 0
  let segIdx = 0
  for (let s = 1; s < steps; s += 1) {
    const target = (total * s) / steps
    while (segIdx < pts.length - 2) {
      const segLen = Math.hypot(
        pts[segIdx + 1][0] - pts[segIdx][0],
        pts[segIdx + 1][1] - pts[segIdx][1],
      )
      if (acc + segLen >= target) break
      acc += segLen
      segIdx += 1
    }
    const a = pts[segIdx]
    const b = pts[segIdx + 1]
    const segLen = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    const t = Math.max(0, Math.min(1, (target - acc) / segLen))
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
  }
  out.push(pts[pts.length - 1])
  return out
}

function closestPointOnPolyline(p, pts) {
  let best = pts[0]
  let bestDist = Infinity
  for (let i = 0; i < pts.length - 1; i += 1) {
    const a = pts[i]
    const b = pts[i + 1]
    const dx = b[0] - a[0]
    const dy = b[1] - a[1]
    const len2 = dx * dx + dy * dy
    const t = len2 < 1e-8 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2))
    const q = [a[0] + t * dx, a[1] + t * dy]
    const d = Math.hypot(p[0] - q[0], p[1] - q[1])
    if (d < bestDist) {
      bestDist = d
      best = q
    }
  }
  return best
}

function smoothChaikin(pts, iterations = 1) {
  let cur = pts
  for (let it = 0; it < iterations; it += 1) {
    if (cur.length < 3) break
    const next = [cur[0]]
    for (let i = 0; i < cur.length - 1; i += 1) {
      const a = cur[i]
      const b = cur[i + 1]
      if (i > 0) next.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]])
      if (i < cur.length - 2) next.push([0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]])
    }
    next.push(cur[cur.length - 1])
    cur = next
  }
  return cur.map(([x, y]) => [r1(x), r1(y)])
}

/**
 * Собирает единую сглаженную осевую линию для двухпроезжей магистрали (пр-т Дзержинского),
 * полностью убирая двойные накладывающиеся штрихи и «колбасу» на перекрёстках.
 */
function buildUnifiedDualCarriageway(waysA, waysB, nodeMap) {
  const chainsA = stitchNodeChains(waysA, nodeMap)
  const chainsB = stitchNodeChains(waysB, nodeMap)
  if (chainsA.length === 0) return null
  const projA = chainsA[0].pts.map(([lat, lon]) => projectGround(lat, lon))
  if (chainsB.length === 0) {
    return pointsToSvgPath(simplifyPath(smoothChaikin(projA, 1), 3.0), false)
  }
  const projB = chainsB[0].pts.map(([lat, lon]) => projectGround(lat, lon))
  const sampledA = resamplePolyline(projA, 14)
  const centerline = sampledA.map((pa) => {
    const pb = closestPointOnPolyline(pa, projB)
    return [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2]
  })
  const smoothed = simplifyPath(smoothChaikin(centerline, 2), 4.0)
  return pointsToSvgPath(smoothed, false)
}

/**
 * Собирает чистую единую дорожную сеть:
 * - пр-т Дзержинского: одна плавная осевая лента (без двойных oneway-линий и наплывов);
 * - ул. Красина: одна непрерывная линия через перекрёсток с Дзержинского;
 * - ул. Планетная: единая непрерывная линия от ул. Н. Островского до пр-та Дзержинского (без обрыва и боковой петли);
 * - остальные улицы сшиваются по названию, внутренние проезды очищаются от коротких обрывков.
 */
function buildCleanRoads(wayMap, nodeMap) {
  const roads = { major: [], minor: [], service: [] }
  const consumedWayIds = new Set()

  // 1. пр-т Дзержинского — единая сглаженная лента по осевой двух встречных проезжих частей
  const dzWays = [...wayMap.values()].filter(
    (w) => w.tags?.highway && w.tags?.name === "проспект Дзержинского",
  )
  for (const w of dzWays) consumedWayIds.add(w.id)
  const dzNE = dzWays.filter((w) => [107445526, 1257184626].includes(w.id))
  const dzSW = dzWays.filter((w) => [1257183440, 1545988560, 1257184625].includes(w.id))
  const dzPath = buildUnifiedDualCarriageway(
    dzNE.length > 0 ? dzNE : dzWays.slice(0, Math.ceil(dzWays.length / 2)),
    dzSW,
    nodeMap,
  )
  if (dzPath) roads.major.push(dzPath)

  // 2. ул. Красина — сшиваем все сегменты (включая короткую перемычку на перекрёстке) в одну плавную ленту
  const krasinaWays = [...wayMap.values()].filter(
    (w) => w.tags?.highway && w.tags?.name === "улица Красина",
  )
  for (const w of krasinaWays) consumedWayIds.add(w.id)
  for (const ch of stitchNodeChains(krasinaWays, nodeMap)) {
    const pts = simplifyPath(
      smoothChaikin(
        ch.pts.map(([lat, lon]) => projectGround(lat, lon)),
        1,
      ),
      2.5,
    )
    if (pts.length >= 2 && isInExtendedCanvas(pts, 80)) {
      roads.minor.push(pointsToSvgPath(pts, false))
    }
  }

  // 3. ул. Планетная — единая магистраль вдоль западного края квартала (от Островского до Дзержинского)
  const plNorth = wayMap.get(52250602)
  const plSouth = wayMap.get(52250606)
  const plTail = wayMap.get(464147567)
  if (plNorth && plSouth) {
    consumedWayIds.add(52250602)
    consumedWayIds.add(52250606)
    if (plTail) consumedWayIds.add(464147567)
    // Убираем короткий боковой заезд в глубь двора (узлы 9219442973..9219442975)
    const hookNodes = new Set([9219442973, 665118307, 9219442974, 9219442975])
    const northIds = (plNorth.nodes || []).filter((id) => !hookNodes.has(id))
    const joinIdx = (plSouth.nodes || []).indexOf(9219442976)
    const southIds = joinIdx >= 0 ? plSouth.nodes.slice(joinIdx + 1) : []
    const tailIds = plTail ? (plTail.nodes || []).slice(1) : []
    const mergedIds = [...northIds, ...southIds, ...tailIds]
    const mergedPts = mergedIds
      .map((id) => nodeMap.get(id))
      .filter(Boolean)
      .map(([lat, lon]) => projectGround(lat, lon))
    const cleanPl = simplifyPath(smoothChaikin(mergedPts, 1), 2.5)
    if (cleanPl.length >= 2 && isInExtendedCanvas(cleanPl, 80)) {
      roads.minor.push(pointsToSvgPath(cleanPl, false))
    }
    // Сохраняем западный проезд в парк/двор (начало way/52250606 до узла 9219442976) как дворовый
    if (joinIdx >= 2) {
      const spurPts = plSouth.nodes
        .slice(0, joinIdx + 1)
        .map((id) => nodeMap.get(id))
        .filter(Boolean)
        .map(([lat, lon]) => projectGround(lat, lon))
      const cleanSpur = simplifyPath(spurPts, 1.8)
      if (cleanSpur.length >= 2 && isInExtendedCanvas(cleanSpur, 60)) {
        roads.service.push(pointsToSvgPath(cleanSpur, false))
      }
    }
  }

  // 4. Остальные второстепенные улицы сшиваем по имени, чтобы не было стыков и наплывов
  const minorGroups = new Map()
  const serviceWays = []

  for (const w of wayMap.values()) {
    if (consumedWayIds.has(w.id)) continue
    const hw = w.tags?.highway
    if (!hw) continue
    if (hw === "primary" || hw === "secondary" || hw === "trunk") {
      const key = w.tags?.name || `major-${w.id}`
      if (!minorGroups.has(key)) minorGroups.set(key, [])
      minorGroups.get(key).push(w)
    } else if (hw === "tertiary" || hw === "unclassified" || hw === "residential") {
      const key = w.tags?.name || `minor-${w.id}`
      if (!minorGroups.has(key)) minorGroups.set(key, [])
      minorGroups.get(key).push(w)
    } else if (hw === "service") {
      // Отфильтровываем лишние парковочные карманы и устаревший тупик у снесённого 1/3 (way/440305698)
      if (w.tags?.service === "parking_aisle" || w.id === 440305698) continue
      serviceWays.push(w)
    }
  }

  for (const [, groupWays] of minorGroups) {
    for (const ch of stitchNodeChains(groupWays, nodeMap)) {
      const pts = simplifyPath(
        smoothChaikin(
          ch.pts.map(([lat, lon]) => projectGround(lat, lon)),
          1,
        ),
        2.0,
      )
      if (pts.length >= 2 && polylineLength(pts) >= 14 && isInExtendedCanvas(pts, 70)) {
        roads.minor.push(pointsToSvgPath(pts, false))
      }
    }
  }

  // 5. Дворовые проезды: сшиваем смежные сегменты и отбрасываем микро-обрывки (< 14px)
  for (const ch of stitchNodeChains(serviceWays, nodeMap)) {
    const pts = simplifyPath(
      ch.pts.map(([lat, lon]) => projectGround(lat, lon)),
      1.6,
    )
    if (pts.length >= 2 && polylineLength(pts) >= 14 && isInExtendedCanvas(pts, 60)) {
      roads.service.push(pointsToSvgPath(pts, false))
    }
  }

  return roads
}

function generateParkTrees(parkRings, labelAnchor) {
  const trees = []
  if (parkRings.length === 0) return trees
  const primaryRing = parkRings[0]

  for (let gx = 18; gx <= 340; gx += 25) {
    for (let gy = 250; gy <= 525; gy += 22) {
      const hash = Math.sin(gx * 12.9898 + gy * 78.233) * 43758.5453
      const frac = hash - Math.floor(hash)
      const hash2 = Math.sin(gx * 39.346 + gy * 11.135) * 24634.6345
      const frac2 = hash2 - Math.floor(hash2)

      const x = r1(gx + (frac - 0.5) * 14)
      const y = r1(gy + (frac2 - 0.5) * 12)
      if (!pointInPolygon([x, y], primaryRing)) continue

      if (Math.hypot(x - labelAnchor[0], y - labelAnchor[1]) < 46) continue
      if (x < 180 && y > 475) continue

      const radius = r1(6.2 + frac * 5.2)
      const shade = frac2 > 0.66 ? 0 : frac2 > 0.33 ? 1 : 2
      trees.push({ x, y, r: radius, shade })
    }
  }

  trees.sort((a, b) => a.y - b.y)
  return trees
}

async function fetchJson(url, options) {
  const res = await fetch(url, {
    ...options,
    headers: {
      "User-Agent": "uketro-masterplan-generator/2.1 (+https://uketro.ru)",
      ...(options?.headers ?? {}),
    },
  })
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`)
  return res.json()
}

/**
 * Overpass-запрос с обязательной выгрузкой way["building"], relation["building"] (multipolygon),
 * way/relation["building:part"], дорог и парковок; с резервным переходом на OSM API 0.6 /map.json.
 */
async function fetchLiveOsmBbox() {
  const overpassQuery = `[out:json][timeout:40];
(
  way["building"](${FETCH_BBOX.south},${FETCH_BBOX.west},${FETCH_BBOX.north},${FETCH_BBOX.east});
  relation["building"](${FETCH_BBOX.south},${FETCH_BBOX.west},${FETCH_BBOX.north},${FETCH_BBOX.east});
  way["building:part"](${FETCH_BBOX.south},${FETCH_BBOX.west},${FETCH_BBOX.north},${FETCH_BBOX.east});
  relation["building:part"](${FETCH_BBOX.south},${FETCH_BBOX.west},${FETCH_BBOX.north},${FETCH_BBOX.east});
  way["highway"](${FETCH_BBOX.south},${FETCH_BBOX.west},${FETCH_BBOX.north},${FETCH_BBOX.east});
  way["amenity"="parking"](${FETCH_BBOX.south},${FETCH_BBOX.west},${FETCH_BBOX.north},${FETCH_BBOX.east});
  relation["amenity"="parking"](${FETCH_BBOX.south},${FETCH_BBOX.west},${FETCH_BBOX.north},${FETCH_BBOX.east});
);
(._;>;);
out body;`

  for (const endpoint of [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
  ]) {
    try {
      return await fetchJson(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `data=${encodeURIComponent(overpassQuery)}`,
      })
    } catch {
      // Переходим к следующему зеркалу / OSM API 0.6
    }
  }

  return fetchJson(
    `https://api.openstreetmap.org/api/0.6/map.json?bbox=${FETCH_BBOX.west},${FETCH_BBOX.south},${FETCH_BBOX.east},${FETCH_BBOX.north}`,
  )
}

async function loadOsmSources(args) {
  const osmIdx = args.indexOf("--osm")
  const parkIdx = args.indexOf("--park")

  const osmData =
    osmIdx !== -1 && args[osmIdx + 1]
      ? JSON.parse(readFileSync(args[osmIdx + 1], "utf8"))
      : await fetchLiveOsmBbox()

  const parkData =
    parkIdx !== -1 && args[parkIdx + 1]
      ? JSON.parse(readFileSync(args[parkIdx + 1], "utf8"))
      : await fetchJson(`https://api.openstreetmap.org/api/0.6/relation/${PARK_RELATION_ID}/full.json`)

  return { osmData, parkData }
}

function extractRelationOuterRings(relation, wayMap, nodeMap) {
  const outerWays = (relation?.members || [])
    .filter((m) => m.type === "way" && (m.role === "outer" || m.role === "outline" || m.role === ""))
    .map((m) => wayMap.get(m.ref))
    .filter(Boolean)
  return stitchOuterRings(outerWays, nodeMap)
}

async function main() {
  const { osmData, parkData } = await loadOsmSources(process.argv.slice(2))

  const nodeMap = new Map()
  const nodeTagMap = new Map()
  const wayMap = new Map()
  const relationMap = new Map()
  for (const el of osmData.elements || []) {
    if (el.type === "node") {
      nodeMap.set(el.id, [el.lat, el.lon])
      if (el.tags) nodeTagMap.set(el.id, el.tags)
    } else if (el.type === "way") {
      wayMap.set(el.id, el)
    } else if (el.type === "relation") {
      relationMap.set(el.id, el)
    }
  }

  const parkNodeMap = new Map()
  const parkWayMap = new Map()
  let parkRelation = null
  for (const el of parkData.elements || []) {
    if (el.type === "node") parkNodeMap.set(el.id, [el.lat, el.lon])
    if (el.type === "way") parkWayMap.set(el.id, el)
    if (el.type === "relation" && el.id === PARK_RELATION_ID) parkRelation = el
  }

  const parkOuterWays = (parkRelation?.members || [])
    .filter((m) => m.type === "way" && m.role === "outer")
    .map((m) => parkWayMap.get(m.ref))
    .filter(Boolean)

  const parkProjectedRings = stitchOuterRings(parkOuterWays, parkNodeMap)
    .map((ring) => simplifyPath(ring.map(([lat, lon]) => projectGround(lat, lon)), 1.6))
    .filter((pts) => pts.length >= 3 && isInExtendedCanvas(pts, 150))

  const parkPolygons = parkProjectedRings.map((pts) => pointsToSvgPath(pts, true))

  // Парковки квартала (way и relation)
  const parkingPolygons = []
  for (const w of wayMap.values()) {
    if (w.tags?.amenity !== "parking") continue
    const raw = (w.nodes || []).map((id) => nodeMap.get(id)).filter(Boolean)
    if (raw.length < 3) continue
    const pts = simplifyPath(raw.map(([lat, lon]) => projectGround(lat, lon)), 1.2)
    if (!isInExtendedCanvas(pts, 40)) continue
    parkingPolygons.push(pointsToSvgPath(pts, true))
  }
  for (const rel of relationMap.values()) {
    if (rel.tags?.amenity !== "parking") continue
    for (const rawRing of extractRelationOuterRings(rel, wayMap, nodeMap)) {
      const pts = simplifyPath(rawRing.map(([lat, lon]) => projectGround(lat, lon)), 1.2)
      if (pts.length >= 3 && isInExtendedCanvas(pts, 40)) {
        parkingPolygons.push(pointsToSvgPath(pts, true))
      }
    }
  }

  // Чистая сглаженная дорожная сеть без «колбасы» на пр-те Дзержинского
  const roads = buildCleanRoads(wayMap, nodeMap)

  // 11 корпусов квартала УК «ЭТРО» с 3D-экструзией (ways + multipolygon relations)
  const campusWaySet = new Set(CAMPUS_WAY_CONFIG.filter((c) => c.osmType === "way").map((c) => c.osmWayId))
  const campusRelSet = new Set(CAMPUS_WAY_CONFIG.filter((c) => c.osmType === "relation").map((c) => c.osmWayId))
  const campusBuildings = []
  const campusGroundRings = []

  for (const cfg of CAMPUS_WAY_CONFIG) {
    let rawLatLon = []
    let candidateNodeIds = []

    if (cfg.osmType === "relation") {
      const rel = relationMap.get(cfg.osmWayId)
      if (!rel) {
        throw new Error(`OSM relation/${cfg.osmWayId} (${cfg.siteKey}) не найден в выгрузке`)
      }
      const rings = extractRelationOuterRings(rel, wayMap, nodeMap)
      if (rings.length === 0) {
        throw new Error(`OSM relation/${cfg.osmWayId} (${cfg.siteKey}) не имеет внешнего контура`)
      }
      // Берём наибольший внешний контур multipolygon
      rings.sort((a, b) => Math.abs(signedArea(b)) - Math.abs(signedArea(a)))
      rawLatLon = rings[0]
      for (const m of rel.members || []) {
        if (m.type === "way") {
          const w = wayMap.get(m.ref)
          if (w?.nodes) candidateNodeIds.push(...w.nodes)
        }
      }
    } else {
      const way = wayMap.get(cfg.osmWayId)
      if (!way) {
        throw new Error(`OSM way/${cfg.osmWayId} (${cfg.siteKey}) не найден в выгрузке`)
      }
      rawLatLon = (way.nodes || []).map((id) => nodeMap.get(id)).filter(Boolean)
      candidateNodeIds = way.nodes || []
    }

    const groundRing = ensureClockwise(rawLatLon.map(([lat, lon]) => projectGround(lat, lon)))
    const mesh = extrudeBuilding3D(groundRing, cfg.floors, {
      isCampus: true,
      hasSkylight: cfg.hasSkylight,
    })

    const [basePinX, basePinY] = projectGround(cfg.pinLatLon[0], cfg.pinLatLon[1])
    if (!pointInPolygon([basePinX, basePinY], mesh.groundRing)) {
      throw new Error(
        `Пин корпуса ${cfg.siteKey} ([${cfg.pinLatLon.join(", ")}] → [${basePinX}, ${basePinY}]) оказался вне полигона здания!`,
      )
    }
    const roofPinX = basePinX
    const roofPinY = r1(basePinY - mesh.heightPx)

    let entrance = null
    for (const nodeId of candidateNodeIds) {
      const tags = nodeTagMap.get(nodeId)
      if (tags?.entrance) {
        const coords = nodeMap.get(nodeId)
        if (coords) {
          const [ex, ey] = projectGround(coords[0], coords[1])
          entrance = { x: ex, y: ey }
          break
        }
      }
    }

    let routeD = null
    let routeLengthM = null
    if (Array.isArray(cfg.routeLatLon) && cfg.routeLatLon.length >= 2) {
      const projectedRoute = cfg.routeLatLon.map(([lat, lon]) => projectGround(lat, lon))
      routeD = pointsToSvgPath(projectedRoute, false)
      routeLengthM = geoPolylineMeters(cfg.routeLatLon)
      if (!entrance) {
        const last = projectedRoute[projectedRoute.length - 1]
        entrance = { x: last[0], y: last[1] }
      }
    }

    const camera = computeBuildingCamera(mesh.groundRing, mesh.heightPx)
    const floorPlateD = normalizeFloorPlate(mesh.groundRing)
    const { groundRing: savedGroundRing, ...meshPublic } = mesh
    campusGroundRings.push(savedGroundRing)

    campusBuildings.push({
      siteKey: cfg.siteKey,
      osmWayId: cfg.osmWayId,
      order: cfg.order,
      isOffice: cfg.isOffice,
      canonicalName: cfg.canonicalName,
      shortAddress: cfg.shortAddress,
      canonicalAddress: cfg.canonicalAddress,
      altAddress: cfg.altAddress,
      floors: cfg.floors,
      ...meshPublic,
      roofPinX,
      roofPinY,
      pinXPercent: Number(((roofPinX / VIEWBOX.width) * 100).toFixed(2)),
      pinYPercent: Number(((roofPinY / VIEWBOX.height) * 100).toFixed(2)),
      camera,
      floorPlateD,
      entrance,
      routeD,
      routeLengthM,
    })
  }

  // Собираем все way, входящие в building-relations, чтобы не дублировать контуры
  const relationMemberWays = new Set()
  for (const rel of relationMap.values()) {
    if (!rel.tags?.building && !rel.tags?.["building:part"]) continue
    for (const m of rel.members || []) {
      if (m.type === "way") relationMemberWays.add(m.ref)
    }
  }

  // Контекстная застройка квартала в 2.5D-объёме: ways + relation["building"] + building:part + 2ГИС-дополнение
  const contextBuildings = []
  const contextGroundRings = []
  const renderedContextPolygons = [...campusGroundRings]

  function pushContextBuilding(id, rawLatLon, floors) {
    if (rawLatLon.length < 3) return
    const pts = ensureClockwise(simplifyPath(rawLatLon.map(([lat, lon]) => projectGround(lat, lon)), 0.7))
    if (pts.length < 3 || Math.abs(signedArea(pts)) < 8) return
    if (!isInExtendedCanvas(pts, 110)) return
    const mesh = extrudeBuilding3D(pts, floors, { isCampus: false })
    contextGroundRings.push(mesh.groundRing)
    renderedContextPolygons.push(mesh.groundRing)
    contextBuildings.push({
      id,
      sortY: mesh.sortY,
      shadowD: mesh.shadowD,
      walls: mesh.walls,
      roofD: mesh.roofD,
      parapetD: mesh.parapetD,
    })
  }

  // 1) Контекстные way["building"] (исключая корпуса кампуса и снесённые постройки)
  for (const w of wayMap.values()) {
    if (!w.tags?.building) continue
    if (campusWaySet.has(w.id) || EXCLUDED_DEMOLISHED_WAY_IDS.has(w.id)) continue
    const raw = (w.nodes || []).map((id) => nodeMap.get(id)).filter(Boolean)
    pushContextBuilding(w.id, raw, parseOsmFloors(w.tags))
  }

  // 2) Контекстные relation["building"] (multipolygon: 30 к12 / Авангардпласт, ЖК ГринАрт 55/5 и 55/7 и др.)
  const handledPartRelIds = new Set()
  for (const rel of relationMap.values()) {
    if (!rel.tags?.building) continue
    if (campusRelSet.has(rel.id)) continue

    const partIds = EXPAND_RELATION_PARTS.get(rel.id)
    if (partIds) {
      for (const partId of partIds) {
        handledPartRelIds.add(partId)
        const partRel = relationMap.get(partId)
        if (!partRel) continue
        const rings = extractRelationOuterRings(partRel, wayMap, nodeMap)
        const floors = parseOsmFloors(partRel.tags)
        rings.forEach((ring, idx) => pushContextBuilding(partRel.id * 10 + idx, ring, floors))
      }
      continue
    }

    const rings = extractRelationOuterRings(rel, wayMap, nodeMap)
    const floors = parseOsmFloors(rel.tags)
    rings.forEach((ring, idx) => pushContextBuilding(rel.id * 10 + idx, ring, floors))
  }

  // 3) Самостоятельные building:part (ways и relations), чья геометрия не покрыта родительским building
  for (const w of wayMap.values()) {
    if (!w.tags?.["building:part"] || w.tags?.building) continue
    if (campusWaySet.has(w.id) || relationMemberWays.has(w.id) || EXCLUDED_DEMOLISHED_WAY_IDS.has(w.id)) continue
    const raw = (w.nodes || []).map((id) => nodeMap.get(id)).filter(Boolean)
    if (raw.length < 3) continue
    const projected = raw.map(([lat, lon]) => projectGround(lat, lon))
    const center = polygonCentroid(ensureClockwise(projected))
    if (renderedContextPolygons.some((poly) => pointInPolygon(center, poly))) continue
    pushContextBuilding(w.id, raw, parseOsmFloors(w.tags))
  }
  for (const rel of relationMap.values()) {
    if (!rel.tags?.["building:part"] || rel.tags?.building || handledPartRelIds.has(rel.id)) continue
    const rings = extractRelationOuterRings(rel, wayMap, nodeMap)
    for (let idx = 0; idx < rings.length; idx += 1) {
      const projected = rings[idx].map(([lat, lon]) => projectGround(lat, lon))
      const center = polygonCentroid(ensureClockwise(projected))
      if (renderedContextPolygons.some((poly) => pointInPolygon(center, poly))) continue
      pushContextBuilding(rel.id * 10 + idx, rings[idx], parseOsmFloors(rel.tags))
    }
  }

  // 4) Дополнение 2ГИС (30 к13), отсутствующее в выгрузке OSM
  for (const extra of SUPPLEMENTAL_2GIS_BUILDINGS) {
    pushContextBuilding(extra.id, extra.ringLatLon, extra.floors)
  }

  // Единый топологически отсортированный порядок отрисовки всех корпусов (Painter's Algorithm)
  const sceneOrder = sortSceneItems25D([
    ...contextBuildings.map((b, idx) => ({
      kind: "context",
      index: idx,
      sortY: b.sortY,
      groundRing: contextGroundRings[idx],
    })),
    ...campusBuildings.map((b, idx) => ({
      kind: "campus",
      index: idx,
      sortY: b.sortY,
      groundRing: campusGroundRings[idx],
    })),
  ])

  // HTML-подписи магистралей и парка по точным осям 2.5D-проекции (0 <text> внутри SVG)
  const parkLabelPos = projectGround(55.04772, 82.95515)
  const parkTrees = generateParkTrees(parkProjectedRings, parkLabelPos)

  function axisAngleDeg(lat1, lon1, lat2, lon2) {
    const a = projectGround(lat1, lon1)
    const b = projectGround(lat2, lon2)
    let deg = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI
    if (deg > 90) deg -= 180
    if (deg < -90) deg += 180
    return Math.round(deg)
  }

  const landmarks = [
    {
      id: "park",
      label: "Парк «Берёзовая роща»",
      kind: "park",
      pos: parkLabelPos,
      angle: 0,
    },
    {
      id: "planetnaya",
      label: "ул. Планетная",
      kind: "street",
      pos: projectGround(55.05075, 82.95605),
      angle: axisAngleDeg(55.0522, 82.95555, 55.0485, 82.9565),
    },
    {
      id: "krasina",
      label: "ул. Красина",
      kind: "street",
      // Вдоль ул. Красина на уровне северной половины Красина, 69 — полностью свободно от пина #1 и плашки «УК»
      pos: projectGround(55.05195, 82.96028),
      angle: axisAngleDeg(55.0525, 82.95965, 55.0496, 82.96045),
    },
    {
      id: "dzerzhinskogo",
      label: "пр-т Дзержинского",
      kind: "street",
      // По центру полотна проспекта между корпусами 4 и 3, чтобы подпись не обрезалась правым краем на 1440/1093/390
      pos: projectGround(55.04782, 82.95872),
      angle: axisAngleDeg(55.0475, 82.9581, 55.0502, 82.9628),
    },
  ].map((lm) => ({
    id: lm.id,
    label: lm.label,
    kind: lm.kind,
    xPercent: Number(((lm.pos[0] / VIEWBOX.width) * 100).toFixed(2)),
    yPercent: Number(((lm.pos[1] / VIEWBOX.height) * 100).toFixed(2)),
    angle: lm.angle,
  }))

  // Общий план камеры квартала: в кадре весь деловой квартал (вкл. 30 к5, 30 к13, 30), ЖК «ГринАрт», парк и пр-т Дзержинского
  const establishingCamera = {
    desktop: { cx: 0.515, cy: 0.555, s: 1.22 },
    laptop: { cx: 0.515, cy: 0.555, s: 1.25 },
    mobile: { cx: 0.505, cy: 0.56, s: 1.14 },
    hero: { cx: 0.505, cy: 0.56, s: 1.16 },
  }

  const tsContent = `/**
 * Автоматически сгенерированная статическая 2.5D-аксонометрическая геометрия (3D-макет)
 * генплана квартала УК «ЭТРО».
 * Источник данных: © OpenStreetMap contributors (ODbL) + сверка с 2ГИС, bbox ${FETCH_BBOX.south},${FETCH_BBOX.west},${FETCH_BBOX.north},${FETCH_BBOX.east}
 * Генератор: scripts/design/generate-campus-map.mjs (0 runtime-запросов к внешним картам).
 */

export type CampusSiteKey =
  | "krasina-69"
  | "planetnaya-30"
  | "dzerzhinskogo-1-4"
  | "planetnaya-30k2b"
  | "uk-office"
  | "planetnaya-30k5"
  | "planetnaya-30k3"
  | "dzerzhinskogo-1-4k3"
  | "planetnaya-30k41"
  | "planetnaya-30k8"
  | "planetnaya-30k7"

export interface ExtrudedWallFace {
  d: string
  /** 0 — освещённый фасад, 1 — полутень, 2 — теневой фасад */
  shade: 0 | 1 | 2
  /** Тыльная вертикальная грань для строгой замкнутости вогнутой 2.5D-геометрии */
  isBack?: boolean
  /** Межэтажные линии именно этой грани (рисуются в том же порядке глубины, что и стена) */
  floorLinesD?: string
}

export interface CameraTarget {
  /** Нормированный центр фокуса по оси X (0..1 от MASTERPLAN_VIEWBOX.width) */
  cx: number
  /** Нормированный центр фокуса по оси Y (0..1 от MASTERPLAN_VIEWBOX.height) */
  cy: number
  /** Масштаб камеры относительно базового вписанного вида */
  s: number
}

export interface ScenePoint {
  x: number
  y: number
}

export interface CampusBuilding3D {
  siteKey: CampusSiteKey
  osmWayId: number
  order: number
  isOffice: boolean
  canonicalName: string
  shortAddress: string
  canonicalAddress: string
  altAddress: string | null
  floors: number
  heightPx: number
  sortY: number
  footprintD: string
  shadowD: string
  walls: readonly ExtrudedWallFace[]
  floorLinesD: string | null
  roofD: string
  parapetD: string | null
  skylightD: string | null
  roofPinX: number
  roofPinY: number
  pinXPercent: number
  pinYPercent: number
  camera: CameraTarget
  /** Нормированный контур реального корпуса в боксе 240×120 для «стопки этажей» */
  floorPlateD: string
  /** Подтверждённая точка входа корпуса в координатах viewBox (из OSM или от заказчика) */
  entrance: ScenePoint | null
  /** Латунный маршрут от въезда до входа корпуса (null до подтверждения КПП заказчиком) */
  routeD: string | null
  /** Длина маршрута в метрах (null если routeD не задан) */
  routeLengthM: number | null
}

export interface ContextBuilding3D {
  id: number
  sortY: number
  shadowD: string
  walls: readonly ExtrudedWallFace[]
  roofD: string
  parapetD: string | null
}

export interface SceneRenderItem {
  kind: "context" | "campus"
  index: number
  sortY: number
}

export interface ParkTree3D {
  x: number
  y: number
  r: number
  shade: 0 | 1 | 2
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
export const FLOOR_PLATE_VIEWBOX = { width: 240, height: 120 } as const
export const MASTERPLAN_NORTH_ROTATION_DEG = ${ROT_DEG} as const
export const MASTERPLAN_SCALE_100M_PX = ${Math.round(PX_PER_METER * 100)} as const
export const ESTABLISHING_CAMERA = ${JSON.stringify(establishingCamera, null, 2)} as const

export const MASTERPLAN_PARK_POLYGONS: readonly string[] = ${JSON.stringify(parkPolygons, null, 2)}

export const MASTERPLAN_PARK_TREES: readonly ParkTree3D[] = ${JSON.stringify(parkTrees)}

export const MASTERPLAN_PARKING_POLYGONS: readonly string[] = ${JSON.stringify(parkingPolygons, null, 2)}

export const MASTERPLAN_ROADS = ${JSON.stringify(roads, null, 2)} as const

export const MASTERPLAN_CONTEXT_BUILDINGS: readonly ContextBuilding3D[] = ${JSON.stringify(contextBuildings)}

export const MASTERPLAN_CAMPUS_BUILDINGS: readonly CampusBuilding3D[] = ${JSON.stringify(campusBuildings, null, 2)}

export const MASTERPLAN_SCENE_ORDER: readonly SceneRenderItem[] = ${JSON.stringify(sceneOrder)}

export const MASTERPLAN_LANDMARKS: readonly CampusLandmark[] = ${JSON.stringify(landmarks, null, 2)}

const CAMPUS_BY_KEY = new Map<CampusSiteKey, CampusBuilding3D>(
  MASTERPLAN_CAMPUS_BUILDINGS.map((item) => [item.siteKey, item]),
)

export function getCampusBuildingGeometry(siteKey: CampusSiteKey): CampusBuilding3D | null {
  return CAMPUS_BY_KEY.get(siteKey) ?? null
}

export function isCampusSiteKey(value: string): value is CampusSiteKey {
  return CAMPUS_BY_KEY.has(value as CampusSiteKey)
}
`

  writeFileSync(OUTPUT_PATH, tsContent, "utf8")
  console.log(`[generate-campus-map] OK: ${OUTPUT_PATH}`)
  console.log(
    `  3D axonometry: rot=${ROT_DEG}°, tiltY=${TILT_Y}, pxPerFloor=${PX_PER_FLOOR}`,
  )
  console.log(
    `  park rings: ${parkPolygons.length}, trees: ${parkTrees.length}, parking: ${parkingPolygons.length}, roads: ${roads.major.length}/${roads.minor.length}/${roads.service.length}, context 3D: ${contextBuildings.length}, campus 3D: ${campusBuildings.length}`,
  )
  for (const b of campusBuildings) {
    console.log(
      `  #${b.order} ${b.siteKey} (${b.floors} эт., h=${b.heightPx}px, walls=${b.walls.length}, parapet=${b.parapetD ? "yes" : "none"}): pin=[${b.pinXPercent}%, ${b.pinYPercent}%], cam=(${b.camera.cx}, ${b.camera.cy}, s=${b.camera.s})`,
    )
  }
  for (const lm of landmarks) {
    console.log(`  landmark ${lm.id}: [${lm.xPercent}%, ${lm.yPercent}%], angle=${lm.angle}°`)
  }
}

main().catch((err) => {
  console.error("[generate-campus-map] FAIL:", err)
  process.exit(1)
})
