/**
 * Точная десятичная арифметика для учёта показаний и начислений (ТЗ 3.5.3).
 *
 * Показания, тарифы, коэффициенты и доли приходят строками (Prisma Decimal, JSON)
 * и разбираются в рациональные числа на BigInt. Промежуточные результаты точные,
 * округление выполняется один раз: денежный итог — до копеек, расход — до 6 знаков.
 * Float не используется, поэтому 2,675 округляется до 2,68, а не до 2,67.
 */

const ZERO = BigInt(0)
const ONE = BigInt(1)
const TWO = BigInt(2)
const FIVE = BigInt(5)
const TEN = BigInt(10)

const POWERS_OF_TEN: bigint[] = [ONE]

function pow10(exponent: number): bigint {
  if (!Number.isInteger(exponent) || exponent < 0 || exponent > 400) {
    throw new RangeError(`Недопустимая степень десяти: ${exponent}`)
  }
  while (POWERS_OF_TEN.length <= exponent) {
    POWERS_OF_TEN.push(POWERS_OF_TEN[POWERS_OF_TEN.length - 1] * TEN)
  }
  return POWERS_OF_TEN[exponent]
}

function abs(value: bigint): bigint {
  return value < ZERO ? -value : value
}

function gcd(a: bigint, b: bigint): bigint {
  let x = abs(a)
  let y = abs(b)
  while (y !== ZERO) {
    const rest = x % y
    x = y
    y = rest
  }
  return x
}

/** Объект с методом toFixed() без аргументов — так Prisma отдаёт Decimal. */
export type DecimalLike = { toFixed(): string }
export type DecimalInput = string | number | bigint | Rational | DecimalLike

export class DecimalFormatError extends Error {
  constructor(readonly input: string) {
    super(`Некорректное число: «${input}»`)
    this.name = "DecimalFormatError"
  }
}

const DECIMAL_PATTERN = /^([+-])?(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d{1,3}))?$/

function parseDecimalString(raw: string): Rational {
  const text = raw.trim()
  const match = DECIMAL_PATTERN.exec(text)
  if (!match) throw new DecimalFormatError(raw)
  const [, sign, integerPart = "", fractionPart = "", exponentPart] = match
  if (integerPart.length === 0 && fractionPart.length === 0) throw new DecimalFormatError(raw)
  const exponent = (exponentPart ? Number(exponentPart) : 0) - fractionPart.length
  if (Math.abs(exponent) > 400) throw new DecimalFormatError(raw)
  const digits = BigInt(`${integerPart}${fractionPart}` || "0")
  const signed = sign === "-" ? -digits : digits
  return exponent >= 0
    ? Rational.of(signed * pow10(exponent))
    : Rational.of(signed, pow10(-exponent))
}

/** Рациональное число num/den, den > 0, дробь несократима. Неизменяемое. */
export class Rational {
  static readonly ZERO = new Rational(ZERO, ONE)
  static readonly ONE = new Rational(ONE, ONE)
  static readonly HUNDRED = new Rational(BigInt(100), ONE)

  readonly num: bigint
  readonly den: bigint

  private constructor(num: bigint, den: bigint) {
    this.num = num
    this.den = den
  }

  static of(num: bigint | number, den: bigint | number = ONE): Rational {
    let n = typeof num === "bigint" ? num : BigInt(num)
    let d = typeof den === "bigint" ? den : BigInt(den)
    if (d === ZERO) throw new RangeError("Деление на ноль")
    if (d < ZERO) {
      n = -n
      d = -d
    }
    const divisor = gcd(n, d)
    return divisor > ONE ? new Rational(n / divisor, d / divisor) : new Rational(n, d)
  }

  static parse(input: DecimalInput): Rational {
    if (input instanceof Rational) return input
    if (typeof input === "bigint") return Rational.of(input)
    if (typeof input === "number") {
      if (!Number.isFinite(input)) throw new DecimalFormatError(String(input))
      return parseDecimalString(String(input))
    }
    if (typeof input === "string") return parseDecimalString(input)
    if (input && typeof input.toFixed === "function") return parseDecimalString(input.toFixed())
    throw new DecimalFormatError(String(input))
  }

  /** Как parse, но возвращает null вместо исключения. */
  static tryParse(input: unknown): Rational | null {
    try {
      return Rational.parse(input as DecimalInput)
    } catch {
      return null
    }
  }

  static fromUnits(units: bigint, scale: number): Rational {
    return Rational.of(units, pow10(scale))
  }

  static sum(values: DecimalInput[]): Rational {
    return values.reduce<Rational>((total, value) => total.add(value), Rational.ZERO)
  }

  add(other: DecimalInput): Rational {
    const o = Rational.parse(other)
    return Rational.of(this.num * o.den + o.num * this.den, this.den * o.den)
  }

  sub(other: DecimalInput): Rational {
    const o = Rational.parse(other)
    return Rational.of(this.num * o.den - o.num * this.den, this.den * o.den)
  }

  mul(other: DecimalInput): Rational {
    const o = Rational.parse(other)
    return Rational.of(this.num * o.num, this.den * o.den)
  }

  div(other: DecimalInput): Rational {
    const o = Rational.parse(other)
    if (o.num === ZERO) throw new RangeError("Деление на ноль")
    return Rational.of(this.num * o.den, this.den * o.num)
  }

  neg(): Rational {
    return Rational.of(-this.num, this.den)
  }

  cmp(other: DecimalInput): -1 | 0 | 1 {
    const o = Rational.parse(other)
    const left = this.num * o.den
    const right = o.num * this.den
    return left < right ? -1 : left > right ? 1 : 0
  }

  eq(other: DecimalInput): boolean {
    return this.cmp(other) === 0
  }

  lt(other: DecimalInput): boolean {
    return this.cmp(other) < 0
  }

  lte(other: DecimalInput): boolean {
    return this.cmp(other) <= 0
  }

  gt(other: DecimalInput): boolean {
    return this.cmp(other) > 0
  }

  gte(other: DecimalInput): boolean {
    return this.cmp(other) >= 0
  }

  isZero(): boolean {
    return this.num === ZERO
  }

  isNegative(): boolean {
    return this.num < ZERO
  }

  isPositive(): boolean {
    return this.num > ZERO
  }

  /** Наибольшее целое, не превосходящее число. */
  floor(): bigint {
    const quotient = this.num / this.den
    return this.num < ZERO && quotient * this.den !== this.num ? quotient - ONE : quotient
  }

  /**
   * Число в единицах 10^-scale с округлением половины от нуля (ROUND_HALF_UP):
   * 0,125 → 13 копеек, −0,125 → −13 копеек.
   */
  toUnits(scale: number): bigint {
    const scaled = abs(this.num) * pow10(scale)
    let units = scaled / this.den
    const remainder = scaled - units * this.den
    if (remainder * TWO >= this.den) units += ONE
    return this.num < ZERO ? -units : units
  }

  round(scale: number): Rational {
    return Rational.fromUnits(this.toUnits(scale), scale)
  }

  /** Строка ровно со scale знаками после точки, округление половины от нуля. */
  toFixed(scale: number): string {
    const units = this.toUnits(scale)
    const digits = abs(units).toString().padStart(scale + 1, "0")
    const integerPart = digits.slice(0, digits.length - scale)
    const fractionPart = digits.slice(digits.length - scale)
    const sign = units < ZERO ? "-" : ""
    return scale > 0 ? `${sign}${integerPart}.${fractionPart}` : `${sign}${integerPart}`
  }

  /** Число знаков после точки, если дробь конечна (знаменатель 2^a·5^b), иначе null. */
  decimalPlaces(): number | null {
    let den = this.den
    let twos = 0
    let fives = 0
    while (den % TWO === ZERO) {
      den /= TWO
      twos += 1
    }
    while (den % FIVE === ZERO) {
      den /= FIVE
      fives += 1
    }
    return den === ONE ? Math.max(twos, fives) : null
  }

  /** Точная десятичная запись без лишних нулей; бесконечная дробь — «num/den». */
  toString(): string {
    const places = this.decimalPlaces()
    return places === null ? `${this.num}/${this.den}` : this.toFixed(places)
  }

  toJSON(): string {
    return this.toString()
  }
}

/**
 * Делит итог на части пропорционально весам с точностью scale знаков так, что сумма
 * частей в точности равна итогу, округлённому до scale (метод наибольших остатков).
 * При равных остатках лишняя единица достаётся части с меньшим индексом.
 */
export function allocate(total: DecimalInput, weights: DecimalInput[], scale: number): Rational[] {
  if (weights.length === 0) throw new RangeError("Нет весов для распределения")
  const parsedWeights = weights.map((weight) => Rational.parse(weight))
  if (parsedWeights.some((weight) => weight.isNegative())) {
    throw new RangeError("Вес распределения не может быть отрицательным")
  }
  const weightSum = Rational.sum(parsedWeights)
  if (weightSum.isZero()) throw new RangeError("Сумма весов равна нулю")

  const totalUnits = Rational.parse(total).toUnits(scale)
  const sign = totalUnits < ZERO ? -ONE : ONE
  const units = abs(totalUnits)
  const exact = parsedWeights.map((weight) => Rational.of(units).mul(weight).div(weightSum))
  const shares = exact.map((value) => value.floor())
  let undistributed = units - shares.reduce((sum, value) => sum + value, ZERO)

  const byRemainder = exact
    .map((value, index) => ({ index, remainder: value.sub(Rational.of(shares[index])) }))
    .sort((a, b) => b.remainder.cmp(a.remainder) || a.index - b.index)
  for (const { index } of byRemainder) {
    if (undistributed <= ZERO) break
    shares[index] += ONE
    undistributed -= ONE
  }

  return shares.map((value) => Rational.fromUnits(sign * value, scale))
}
