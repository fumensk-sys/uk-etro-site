export const PRODUCTION_DENIED_PREMISE_IDS = Object.freeze([
  "cmslcffoc0039dfcok07xaw0p",
  "cmslcffph003tdfcos40gchps",
  "cmslcffq20045dfcoqyujof5r",
  "cmslcffuj0063dfcoluw7vlvs",
])

export const PRODUCTION_ALLOWED_PAIRS = Object.freeze([
  ["cmslcffhf0003dfcori8sn78p", "cmslcffha0001dfco6d35fgc6"],
  ["cmslcffj8000xdfco3zarlndc", "cmslcffj4000vdfcozf8qt7y9"],
  ["cmslcfflo0021dfcobmlz16cm", "cmslcfflj001zdfcoqsnfzy3e"],
  ["cmslcffr1004ndfcoibxwo1i0", "cmslcffqy004ldfco8yg0n3a7"],
  ["cmslcfftl005pdfco62joewzd", "cmslcfftf005ndfcoritdqwrh"],
  ["cmslcffvf006fdfco9g9s25gs", "cmslcffva006ddfcourcz9c83"],
  ["cmslcffwc006vdfco0oynwmqu", "cmslcffw9006tdfcoxtfxgsij"],
])

export const DENIED_ASSET_DIRECTORIES = Object.freeze(["object-4", "object-5", "object-6", "object-9"])
export const ALLOWED_ASSET_DIRECTORIES = Object.freeze([
  "object-1",
  "object-2",
  "object-3",
  "object-7",
  "object-8",
  "object-10",
  "object-11",
])

export const CATALOG_INVARIANTS = Object.freeze({
  buildings: 7,
  premises: 7,
  photos: 85,
  totalArea: 6416.7,
  totalMonthlyRentKopecks: 568323000,
  minPhotosPerPremise: 5,
  assetFiles: 85,
  assetBytes: 167864546,
  provenanceSqliteSha256: "2F021F557A4CC07B5B36C1EB25B76BD6FBD946831600624A57D9DEAEB639639F",
})

export const DIRECTORY_TREE_HASHES = Object.freeze({
  "object-1": "DE05E6223C3D295C07C32524DEEB9AEDD19759ACE4618D60660E64DB79DBF64E",
  "object-2": "36FCF25FACE12A7C982652AC1EC85CB173384F2F195373D432144D9CF4C5C72C",
  "object-3": "FBD7EE118DFFED9ACBCD6F669BFB57BAB052AB7D105A09B5B159F46D3344CA83",
  "object-7": "E9B142831E5BA252E0F862BC78BF61E9B89847F0623D9DAA583AEDDCC5A503A4",
  "object-8": "6AD3F7278CAD2F036D49BCBF924BBB7D2A20009FE91519A1034EF4807077C2D6",
  "object-10": "425AF87310BEBBDF02C218BA5A9E08F7256483ECBC8C57EB0265C72062CC3AF2",
  "object-11": "943476F0D03FC98038C606DC78C578F90DEFF36C38D31C234E6FE4C8BCF2A3C0",
})

const denied = new Set(PRODUCTION_DENIED_PREMISE_IDS)

export function isProductionPremiseAllowed(id) {
  return !denied.has(id)
}

export function filterProductionPremises(premises) {
  return premises.filter(({ id }) => isProductionPremiseAllowed(id))
}

export function isDeniedDzerzhinskogoAddress(address) {
  const normalized = String(address ?? "").toLowerCase().replace(/\s+/g, " ")
  return normalized.includes("дзержинского") && normalized.includes("1/3")
}

/**
 * Внутренние объекты, которые ведутся в ЛК (заявки, контрагенты, пользователи, переписка, приборы учёта),
 * но не должны публиковаться на публичной витрине и карте сайта (в т.ч. ул. Планетная, 30 к6).
 */
export function isCabinetOnlyAddress(address) {
  const normalized = String(address ?? "").toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ")
  return /планетн[а-я]*[^0-9]*(?:зд\.?\s*)?30[\s,.-]*к(?:орп\.?)?\s*6(?![а-яa-z0-9])/u.test(normalized)
}

export function kopecksToRubles(kopecks) {
  return kopecks / 100
}

export function rublesToKopecks(rubles) {
  return Math.round(Number(rubles) * 100)
}
