#!/usr/bin/env node
/**
 * Генератор статической 2.5D-аксонометрической (3D-макет) векторной геометрии
 * генплана квартала УК «ЭТРО» (ул. Планетная, 30 / ул. Красина, 69 / пр-т Дзержинского, 1/4)
 * на основе реальных полигонов и этажности OpenStreetMap (ODbL).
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

const FETCH_BBOX = {
  south: 55.0465,
  west: 82.9535,
  north: 55.0535,
  east: 82.9635,
}
const PARK_RELATION_ID = 6234102

// 2.5D архитектурная аксонометрия (вид с юго-юго-запада с наклоном 39° и вертикальной экструзией по Z)
const VIEWBOX = { width: 840, height: 540 }
const CENTER_LAT = 55.05005
const CENTER_LON = 82.95855
const COS_LAT = Math.cos((CENTER_LAT * Math.PI) / 180)
const METERS_PER_DEG_LAT = 111320
const METERS_PER_DEG_LON = METERS_PER_DEG_LAT * COS_LAT
const PX_PER_METER = 0.94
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
 * Все 11 физических корпусов квартала УК «ЭТРО» (ул. Планетная, 30 / ул. Красина, 69 / пр-т Дзержинского, 1/4),
 * сверенные по OSM, 2ГИС и Яндекс Картам.
 *
 * Любой из них можно выбрать прямо в админке /admin/properties при создании или редактировании объекта —
 * корпус автоматически загорится на 3D-генплане витрины /properties с собственным пином.
 */
const CAMPUS_WAY_CONFIG = [
  {
    siteKey: "krasina-69",
    osmWayId: 53275100,
    order: 1,
    isOffice: false,
    canonicalName: "Торгово-выставочный комплекс",
    shortAddress: "ул. Красина, 69",
    canonicalAddress: "ул. Красина, 69",
    altAddress: "ул. Планетная, 30/1",
    floors: 2,
    pinLatLon: [55.05135, 82.95882],
    hasSkylight: true,
  },
  {
    siteKey: "planetnaya-30",
    osmWayId: 53275155,
    order: 2,
    isOffice: false,
    canonicalName: "Бизнес-центр на Планетной",
    shortAddress: "ул. Планетная, 30",
    canonicalAddress: "ул. Планетная, 30",
    altAddress: null,
    floors: 9,
    pinLatLon: [55.04938, 82.96016],
    hasSkylight: false,
  },
  {
    siteKey: "dzerzhinskogo-1-4",
    osmWayId: 109684500,
    order: 3,
    isOffice: false,
    canonicalName: "ТЦ «Практика Уюта»",
    shortAddress: "пр-т Дзержинского, 1/4",
    canonicalAddress: "пр-т Дзержинского, 1/4",
    altAddress: "ул. Планетная, 30 к2в",
    floors: 4,
    pinLatLon: [55.0486, 82.95922],
    hasSkylight: false,
  },
  {
    siteKey: "planetnaya-30k2b",
    osmWayId: 53275125,
    order: 4,
    isOffice: false,
    canonicalName: "Офисное здание на Планетной",
    shortAddress: "ул. Планетная, 30к2Б",
    canonicalAddress: "ул. Планетная, 30к2Б",
    altAddress: "пр-т Дзержинского, 1/2",
    floors: 4,
    pinLatLon: [55.04788, 82.95742],
    hasSkylight: false,
  },
  {
    siteKey: "uk-office",
    osmWayId: 53275161,
    order: 5,
    isOffice: true,
    canonicalName: "Офис УК «ЭТРО»",
    shortAddress: "ул. Планетная, 30 к1А",
    canonicalAddress: "ул. Планетная, 30 к1А",
    altAddress: null,
    floors: 2,
    pinLatLon: [55.05014, 82.9591],
    hasSkylight: false,
  },
  {
    siteKey: "planetnaya-30k2a",
    osmWayId: 526343197,
    order: 6,
    isOffice: false,
    canonicalName: "Корпус 2А на Планетной",
    shortAddress: "ул. Планетная, 30 к2А",
    canonicalAddress: "ул. Планетная, 30 к2А",
    altAddress: null,
    floors: 4,
    pinLatLon: [55.04843, 82.95699],
    hasSkylight: false,
  },
  {
    siteKey: "planetnaya-30k3",
    osmWayId: 53275163,
    order: 7,
    isOffice: false,
    canonicalName: "Корпус 3 на Планетной",
    shortAddress: "ул. Планетная, 30 к3",
    canonicalAddress: "ул. Планетная, 30 к3",
    altAddress: null,
    floors: 2,
    pinLatLon: [55.05023, 82.95973],
    hasSkylight: false,
  },
  {
    siteKey: "dzerzhinskogo-1-4k3",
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
  const x = VIEWBOX.width / 2 + rx + 12
  const y = VIEWBOX.height / 2 + ry + 32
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

function isInExtendedCanvas(points, margin = 120) {
  return points.some(
    ([x, y]) =>
      x >= -margin && x <= VIEWBOX.width + margin && y >= -margin && y <= VIEWBOX.height + margin,
  )
}

function normalizeClosedRing(points) {
  if (points.length < 3) return points
  const out = [...points]
  const first = out[0]
  const last = out[out.length - 1]
  if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 0.2) {
    out.pop()
  }
  return out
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
  // В SVG (ось Y вниз) signedArea > 0 соответствует обходу по часовой стрелке (CW)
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

function insetPolygon(ring, insetPx) {
  const [cx, cy] = polygonCentroid(ring)
  const out = []
  for (const [x, y] of ring) {
    const dx = cx - x
    const dy = cy - y
    const dist = Math.hypot(dx, dy)
    if (dist <= insetPx * 1.4) return null
    const k = Math.min(0.28, insetPx / dist)
    out.push([r1(x + dx * k), r1(y + dy * k)])
  }
  return out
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

function parseOsmFloors(tags) {
  if (!tags) return 1
  const rawLevels = Number.parseFloat(tags["building:levels"] || "")
  if (Number.isFinite(rawLevels) && rawLevels >= 1) {
    // Ограничиваем высоту фоновой соседней застройки, чтобы она не перекрывала фасады корпусов УК «ЭТРО»
    return Math.min(3, Math.round(rawLevels))
  }
  const rawHeight = Number.parseFloat(tags.height || "")
  if (Number.isFinite(rawHeight) && rawHeight >= 3) {
    return Math.min(3, Math.max(1, Math.round(rawHeight / 3.4)))
  }
  if (tags.building === "apartments") return 3
  if (tags.building === "commercial" || tags.building === "office") return 2
  if (tags.building === "garages" || tags.building === "service" || tags.building === "shed") return 1
  return 2
}

/**
 * Вычисляет полную 2.5D-экструзию здания:
 *  - падающую тень (compound SVG path без двойного затемнения);
 *  - видимые фасадные стены с расчётом освещённости по нормали к солнцу;
 *  - межэтажные линии (для корпусов от 3 этажей);
 *  - поднятую кровлю и утопленный парапет крыши.
 */
function extrudeBuilding3D(rawRing, floors, options = {}) {
  const ring = ensureClockwise(rawRing)
  const h = options.isCampus
    ? r1(Math.max(14, Math.min(54, floors * 5.8)))
    : r1(Math.max(5.5, Math.min(14, floors * 4.4)))
  const shadowDx = r1(h * 0.58)
  const shadowDy = r1(h * 0.34)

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

  // Видимые передние стены (outward normal ny > 0.01) + сортировка от дальних к ближним
  const visibleWalls = []
  const floorLineParts = []
  const drawFloorLines = Boolean(options.isCampus) && floors >= 3

  for (let i = 0; i < ring.length; i += 1) {
    const [ax, ay] = ring[i]
    const [bx, by] = ring[(i + 1) % ring.length]
    const dx = bx - ax
    const dy = by - ay
    const len = Math.hypot(dx, dy)
    if (len < 0.8) continue

    // В CW-полигоне (Y вниз) внешняя нормаль: (dy, -dx) / len
    const nx = dy / len
    const ny = -dx / len
    if (ny <= 0.01) continue

    const dot = nx * SUN_X + ny * SUN_Y
    const shade = dot > 0.3 ? 0 : dot > -0.25 ? 1 : 2
    const wallD = pointsToSvgPath(
      [
        [ax, ay],
        [bx, by],
        [bx, r1(by - h)],
        [ax, r1(ay - h)],
      ],
      true,
    )
    visibleWalls.push({
      d: wallD,
      shade,
      depthY: (ay + by) / 2,
    })

    if (drawFloorLines && len >= 6) {
      const step = h / floors
      for (let f = 1; f < floors; f += 1) {
        const yOff = f * step
        floorLineParts.push(`M${r1(ax)} ${r1(ay - yOff)} L${r1(bx)} ${r1(by - yOff)}`)
      }
    }
  }

  visibleWalls.sort((a, b) => a.depthY - b.depthY)

  const roofRing = ring.map(([x, y]) => [x, r1(y - h)])
  const roofD = pointsToSvgPath(roofRing, true)
  const areaAbs = Math.abs(signedArea(ring))
  const insetRing = areaAbs > 240 ? insetPolygon(roofRing, options.isCampus ? 2.4 : 1.7) : null
  const parapetD = insetRing ? pointsToSvgPath(insetRing, true) : null

  // Центральный световой фонарь на кровле ТВК (ул. Красина, 69) — точно по оси кровли
  let skylightD = null
  if (options.hasSkylight) {
    const p1 = projectGround(55.05212, 82.95870)
    const p2 = projectGround(55.05210, 82.95884)
    const p3 = projectGround(55.05058, 82.95915)
    const p4 = projectGround(55.05060, 82.95901)
    skylightD = pointsToSvgPath(
      [
        [p1[0], r1(p1[1] - h - 1.4)],
        [p2[0], r1(p2[1] - h - 1.4)],
        [p3[0], r1(p3[1] - h - 1.4)],
        [p4[0], r1(p4[1] - h - 1.4)],
      ],
      true,
    )
  }

  const maxY = Math.max(...ring.map((p) => p[1]))
  const [, cy] = polygonCentroid(ring)
  // Комбинированный ключ глубины (Painter's Algorithm): учитывает южный край и центр здания
  const sortY = r1(maxY * 0.65 + cy * 0.35)

  return {
    floors,
    heightPx: h,
    sortY,
    footprintD: pointsToSvgPath(ring, true),
    shadowD,
    walls: visibleWalls.map(({ d, shade }) => ({ d, shade })),
    floorLinesD: floorLineParts.length > 0 ? floorLineParts.join(" ") : null,
    roofD,
    parapetD,
    skylightD,
  }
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

function generateParkTrees(parkRings, labelAnchor) {
  const trees = []
  if (parkRings.length === 0) return trees
  const primaryRing = parkRings[0]

  // Детерминированная органическая сетка крон внутри реального полигона парка «Берёзовая роща»
  for (let gx = 18; gx <= 340; gx += 25) {
    for (let gy = 250; gy <= 525; gy += 22) {
      const hash = Math.sin(gx * 12.9898 + gy * 78.233) * 43758.5453
      const frac = hash - Math.floor(hash)
      const hash2 = Math.sin(gx * 39.346 + gy * 11.135) * 24634.6345
      const frac2 = hash2 - Math.floor(hash2)

      const x = r1(gx + (frac - 0.5) * 14)
      const y = r1(gy + (frac2 - 0.5) * 12)
      if (!pointInPolygon([x, y], primaryRing)) continue

      // Оставляем спокойную поляну вокруг HTML-подписи парка и нижней масштабной линейки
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
      "User-Agent": "uketro-masterplan-generator/2.0 (+https://uketro.ru)",
      ...(options?.headers ?? {}),
    },
  })
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`)
  return res.json()
}

async function loadOsmSources(args) {
  const osmIdx = args.indexOf("--osm")
  const parkIdx = args.indexOf("--park")

  const osmData =
    osmIdx !== -1 && args[osmIdx + 1]
      ? JSON.parse(readFileSync(args[osmIdx + 1], "utf8"))
      : await fetchJson(
          `https://api.openstreetmap.org/api/0.6/map.json?bbox=${FETCH_BBOX.west},${FETCH_BBOX.south},${FETCH_BBOX.east},${FETCH_BBOX.north}`,
        )

  const parkData =
    parkIdx !== -1 && args[parkIdx + 1]
      ? JSON.parse(readFileSync(args[parkIdx + 1], "utf8"))
      : await fetchJson(`https://api.openstreetmap.org/api/0.6/relation/${PARK_RELATION_ID}/full.json`)

  return { osmData, parkData }
}

async function main() {
  const { osmData, parkData } = await loadOsmSources(process.argv.slice(2))

  const nodeMap = new Map()
  const nodeTagMap = new Map()
  const wayMap = new Map()
  for (const el of osmData.elements || []) {
    if (el.type === "node") {
      nodeMap.set(el.id, [el.lat, el.lon])
      if (el.tags) nodeTagMap.set(el.id, el.tags)
    }
    if (el.type === "way") wayMap.set(el.id, el)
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

  // Парковки квартала
  const parkingPolygons = []
  for (const w of wayMap.values()) {
    if (w.tags?.amenity !== "parking") continue
    const raw = (w.nodes || []).map((id) => nodeMap.get(id)).filter(Boolean)
    if (raw.length < 3) continue
    const pts = simplifyPath(raw.map(([lat, lon]) => projectGround(lat, lon)), 1.2)
    if (!isInExtendedCanvas(pts, 40)) continue
    parkingPolygons.push(pointsToSvgPath(pts, true))
  }

  // Дороги и дворовые проезды
  const roads = { major: [], minor: [], service: [] }
  for (const w of wayMap.values()) {
    const hw = w.tags?.highway
    if (!hw) continue
    const raw = (w.nodes || []).map((id) => nodeMap.get(id)).filter(Boolean)
    if (raw.length < 2) continue
    const pts = simplifyPath(raw.map(([lat, lon]) => projectGround(lat, lon)), 1.0)
    if (!isInExtendedCanvas(pts, 60)) continue
    const d = pointsToSvgPath(pts, false)
    if (hw === "primary" || hw === "secondary" || hw === "trunk") {
      roads.major.push(d)
    } else if (
      hw === "tertiary" ||
      hw === "unclassified" ||
      hw === "residential" ||
      w.tags?.name === "Планетная улица"
    ) {
      roads.minor.push(d)
    } else if (hw === "service") {
      roads.service.push(d)
    }
  }

  // 11 корпусов квартала УК «ЭТРО» с 3D-экструзией
  const campusWaySet = new Set(CAMPUS_WAY_CONFIG.map((c) => c.osmWayId))
  const campusBuildings = []
  for (const cfg of CAMPUS_WAY_CONFIG) {
    const way = wayMap.get(cfg.osmWayId)
    if (!way) {
      throw new Error(`OSM way/${cfg.osmWayId} (${cfg.siteKey}) не найден в выгрузке`)
    }
    const raw = (way.nodes || []).map((id) => nodeMap.get(id)).filter(Boolean)
    const groundRing = raw.map(([lat, lon]) => projectGround(lat, lon))
    const mesh = extrudeBuilding3D(groundRing, cfg.floors, {
      isCampus: true,
      hasSkylight: cfg.hasSkylight,
    })

    const [basePinX, basePinY] = projectGround(cfg.pinLatLon[0], cfg.pinLatLon[1])
    // Якорь пина ставится точно на поднятую кровлю 3D-здания
    const roofPinX = basePinX
    const roofPinY = r1(basePinY - mesh.heightPx)

    // Точка входа из OSM (если тег entrance подтверждён на контуре здания)
    let entrance = null
    for (const nodeId of way.nodes || []) {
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

    // Латунный маршрут строится только при подтверждённых координатах КПП/въезда (cfg.routeLatLon)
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

    const camera = computeBuildingCamera(groundRing, mesh.heightPx)
    const floorPlateD = normalizeFloorPlate(groundRing)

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
      ...mesh,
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

  // Контекстная застройка квартала в 2.5D-объёме (с реальной этажностью OSM)
  const contextBuildings = []
  for (const w of wayMap.values()) {
    if (!w.tags?.building || campusWaySet.has(w.id)) continue
    const raw = (w.nodes || []).map((id) => nodeMap.get(id)).filter(Boolean)
    if (raw.length < 3) continue
    const pts = simplifyPath(raw.map(([lat, lon]) => projectGround(lat, lon)), 0.9)
    if (!isInExtendedCanvas(pts, 70)) continue
    const floors = parseOsmFloors(w.tags)
    const mesh = extrudeBuilding3D(pts, floors, { isCampus: false })
    contextBuildings.push({
      id: w.id,
      sortY: mesh.sortY,
      shadowD: mesh.shadowD,
      walls: mesh.walls,
      roofD: mesh.roofD,
      parapetD: mesh.parapetD,
    })
  }

  // Единый отсортированный по глубине порядок отрисовки (Painter's Algorithm: сзади → вперёд)
  const sceneOrder = [
    ...contextBuildings.map((b, idx) => ({ kind: "context", index: idx, sortY: b.sortY })),
    ...campusBuildings.map((b, idx) => ({ kind: "campus", index: idx, sortY: b.sortY })),
  ].sort((a, b) => a.sortY - b.sortY)

  // HTML-подписи магистралей и парка по точным осям 2.5D-проекции (0 <text> внутри SVG)
  const parkLabelPos = projectGround(55.0487, 82.9546)
  const parkTrees = generateParkTrees(parkProjectedRings, parkLabelPos)

  // Расчёт углов наклона улиц напрямую из проекции двух реальных точек на оси каждой улицы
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
      pos: projectGround(55.0507, 82.9562),
      angle: axisAngleDeg(55.0522, 82.956, 55.0492, 82.9567),
    },
    {
      id: "krasina",
      label: "ул. Красина",
      kind: "street",
      pos: projectGround(55.05185, 82.96005),
      angle: axisAngleDeg(55.0525, 82.9595, 55.0496, 82.9606),
    },
    {
      id: "dzerzhinskogo",
      label: "пр-т Дзержинского",
      kind: "street",
      pos: projectGround(55.0503, 82.9624),
      angle: axisAngleDeg(55.048, 82.9585, 55.0508, 82.9632),
    },
  ].map((lm) => ({
    id: lm.id,
    label: lm.label,
    kind: lm.kind,
    xPercent: Number(((lm.pos[0] / VIEWBOX.width) * 100).toFixed(2)),
    yPercent: Number(((lm.pos[1] / VIEWBOX.height) * 100).toFixed(2)),
    angle: lm.angle,
  }))

  // Общий план камеры квартала по реальной рамке 4 активных корпусов, офиса УК и парка
  const establishingCamera = {
    desktop: { cx: 0.535, cy: 0.57, s: 1.32 },
    laptop: { cx: 0.535, cy: 0.57, s: 1.38 },
    mobile: { cx: 0.54, cy: 0.57, s: 1.28 },
    hero: { cx: 0.52, cy: 0.56, s: 1.28 },
  }

  const tsContent = `/**
 * Автоматически сгенерированная статическая 2.5D-аксонометрическая геометрия (3D-макет)
 * генплана квартала УК «ЭТРО».
 * Источник данных: © OpenStreetMap contributors (ODbL), bbox ${FETCH_BBOX.south},${FETCH_BBOX.west},${FETCH_BBOX.north},${FETCH_BBOX.east}
 * Генератор: scripts/design/generate-campus-map.mjs (0 runtime-запросов к внешним картам).
 */

export type CampusSiteKey =
  | "krasina-69"
  | "planetnaya-30"
  | "dzerzhinskogo-1-4"
  | "planetnaya-30k2b"
  | "uk-office"
  | "planetnaya-30k2a"
  | "planetnaya-30k3"
  | "dzerzhinskogo-1-4k3"
  | "planetnaya-30k41"
  | "planetnaya-30k8"
  | "planetnaya-30k7"

export interface ExtrudedWallFace {
  d: string
  /** 0 — освещённый фасад, 1 — полутень, 2 — теневой фасад */
  shade: 0 | 1 | 2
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
      `  #${b.order} ${b.siteKey} (${b.floors} эт., h=${b.heightPx}px): pin=[${b.pinXPercent}%, ${b.pinYPercent}%], cam=(${b.camera.cx}, ${b.camera.cy}, s=${b.camera.s}), entrance=${b.entrance ? `${b.entrance.x},${b.entrance.y}` : "null"}`,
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
