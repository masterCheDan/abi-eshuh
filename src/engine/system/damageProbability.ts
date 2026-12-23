/**
 * 确定性目标伤害区间达标概率预估器。
 *
 * 将过滤后的每条 estimated 伤害记录按逐段权重 Hits[j] 拆分为独立子命中随机变量 X_i：
 *   - 未命中（概率 1 - h）：0
 *   - 普通命中（概率 h * (1 - q)）：Uniform[s * P, P]
 *   - 暴击命中（概率 h * q）：Uniform[s * c * P, c * P]
 *
 * 采用 2048 格帽子基前缀和精确离散卷积（Hat-Basis Prefix-Sum PMF Convolution）：
 * - 100% 确定性（零 Math.random() 噪声）
 * - 每步严格守恒总概率 (= 1) 与数学期望 (= E[X_i])，大小伤害混算零均值漂移
 * - 既能精确还原单段/双段凹暴击多峰断层，也能在数毫秒内求解上千发普攻的全轴分布
 */
import type { EffectLedgerEntry } from '../model/types'

const GRID_BINS = 2048
const CURVE_POINTS = 128

interface SubHitSpec {
  pMiss: number
  pNorm: number
  pCrit: number
  a1: number
  b1: number
  a2: number
  b2: number
  max: number
}

export interface DamageDistribution {
  subHitCount: number
  mean: number
  stdDev: number
  minDamage: number
  maxDamage: number
  landedMinDamage: number
  p10: number
  p50: number
  p90: number
  /** Internal discrete grid step (0 if degenerate point mass) */
  delta: number
  /** PMF array of length bins + 2 (empty if degenerate point mass) */
  pmf: Float64Array
  /** Normalized density curve points [damage, relativeDensity 0..1] for SVG chart */
  curve: Array<{ x: number; y: number }>
}

export interface IntervalProbabilityResult {
  probability: number
  invalidRange: boolean
  lower: number | null
  upper: number | null
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/** Antiderivative of linear hat kernel max(0, 1 - |s|) from -inf to t */
function hatPhi(t: number): number {
  if (t <= -1) return 0
  if (t <= 0) return 0.5 * (1 + t) * (1 + t)
  if (t < 1) return 1 - 0.5 * (1 - t) * (1 - t)
  return 1
}

function uniformSecondMoment(a: number, b: number): number {
  return (a * a + a * b + b * b) / 3
}

function isIsolatedSpike(pmf: Float64Array, j: number): boolean {
  const prev = j > 0 ? pmf[j - 1] : 0
  const next = j + 1 < pmf.length ? pmf[j + 1] : 0
  return prev <= 1e-12 && next <= 1e-12
}

function cdfAt(dist: DamageDistribution, value: number, inclusive: boolean): number {
  if (dist.subHitCount === 0 || dist.maxDamage <= 0) {
    if (value < 0) return 0
    if (value > 0) return 1
    return inclusive ? 1 : 0
  }
  if (dist.delta <= 0 || dist.pmf.length === 0) {
    const eps = Math.max(1e-7, dist.mean * 1e-9)
    if (value < dist.mean - eps) return 0
    if (value > dist.mean + eps) return 1
    return inclusive ? 1 : 0
  }
  if (value < -1e-7) return 0
  if (value > dist.maxDamage + dist.delta) return 1

  const pmf = dist.pmf
  const pos = value / dist.delta
  const eps = 1e-6

  // Check if value sits right on an isolated discrete spike (e.g. ApplyStability=false crit peaks)
  const nearest = Math.round(pos)
  if (nearest >= 0 && nearest < pmf.length && Math.abs(pos - nearest) < eps && pmf[nearest] > 1e-12 && isIsolatedSpike(pmf, nearest)) {
    let sum = 0
    const end = inclusive ? nearest : nearest - 1
    for (let i = 0; i <= end; i++) sum += pmf[i]
    return clamp(sum, 0, 1)
  }

  // Piecewise linear CDF over cells [(j - 0.5)*delta, (j + 0.5)*delta], handling isolated spikes as exact jumps at j*delta
  let sum = 0
  for (let j = 0; j < pmf.length; j++) {
    const p = pmf[j]
    if (p <= 0) continue
    if (isIsolatedSpike(pmf, j)) {
      if (inclusive ? j <= pos + eps : j < pos - eps) sum += p
      continue
    }
    const left = j === 0 ? 0 : j - 0.5
    const right = j + 0.5
    if (pos >= right) {
      sum += p
    } else if (pos > left) {
      sum += p * ((pos - left) / (right - left))
    } else {
      break
    }
  }
  return clamp(sum, 0, 1)
}

function quantileAt(dist: DamageDistribution, q: number): number {
  if (dist.subHitCount === 0 || dist.maxDamage <= 0) return 0
  if (dist.delta <= 0 || dist.pmf.length === 0) return dist.mean
  const target = clamp(q, 0, 1)
  let acc = 0
  for (let j = 0; j < dist.pmf.length; j++) {
    const p = dist.pmf[j]
    if (p <= 0) continue
    if (acc + p >= target) {
      if (isIsolatedSpike(dist.pmf, j)) return clamp(j * dist.delta, dist.minDamage, dist.maxDamage)
      const left = j === 0 ? 0 : j - 0.5
      const right = j + 0.5
      const frac = p > 0 ? (target - acc) / p : 0.5
      return clamp((left + frac * (right - left)) * dist.delta, dist.minDamage, dist.maxDamage)
    }
    acc += p
  }
  return dist.maxDamage
}

function buildCurve(dist: Pick<DamageDistribution, 'pmf' | 'delta' | 'minDamage' | 'maxDamage' | 'mean' | 'subHitCount'>): Array<{ x: number; y: number }> {
  if (dist.subHitCount === 0 || dist.maxDamage <= 0) return []
  if (dist.delta <= 0 || dist.pmf.length === 0) {
    return [{ x: dist.mean, y: 1 }]
  }
  const spanMin = Math.max(0, Math.floor(dist.minDamage / dist.delta) - 1)
  const spanMax = Math.min(dist.pmf.length - 1, Math.ceil(dist.maxDamage / dist.delta) + 1)
  const binSpan = Math.max(1, spanMax - spanMin + 1)
  const stride = Math.max(1, Math.ceil(binSpan / CURVE_POINTS))
  const raw: Array<{ x: number; y: number }> = []
  let maxDensity = 0
  for (let start = spanMin; start <= spanMax; start += stride) {
    const end = Math.min(spanMax, start + stride - 1)
    let mass = 0
    for (let j = start; j <= end; j++) mass += dist.pmf[j]
    const density = mass / (end - start + 1)
    if (density > maxDensity) maxDensity = density
    const center = ((start + end) / 2) * dist.delta
    raw.push({ x: clamp(center, 0, dist.maxDamage), y: density })
  }
  if (maxDensity <= 0) return []
  return raw.map(pt => ({ x: pt.x, y: pt.y / maxDensity }))
}

export function buildDamageDistribution(entries: readonly EffectLedgerEntry[]): DamageDistribution {
  const subHits: SubHitSpec[] = []
  let mean = 0
  let variance = 0
  let minDamage = 0
  let landedMinDamage = 0
  let maxDamage = 0

  for (const entry of entries) {
    if (!['Damage', 'DamageDebuff'].includes(entry.effectType) || entry.targetId !== -1) continue
    if (entry.damage?.status !== 'estimated') continue
    const f = entry.damage.factors
    const weights = f.hitWeights && f.hitWeights.length > 0 ? f.hitWeights : [f.hitWeight]
    const unitPeak = f.attack * f.scale * f.defenseMultiplier * f.armorMultiplier
      * f.terrainMultiplier * f.levelMultiplier * f.hpMultiplier * f.damageMultiplier
    if (!(unitPeak > 0) || !Number.isFinite(unitPeak)) continue

    const pHit = clamp(f.hitChance, 0, 1)
    const pCrit = clamp(f.criticalChance, 0, 1)
    const pMiss = 1 - pHit
    const pNorm = pHit * (1 - pCrit)
    const pCritHit = pHit * pCrit
    const stabMin = clamp(f.stabilityMin, 0, 1)
    const critMult = Math.max(0, f.criticalMultiplier)

    for (const w of weights) {
      if (!(w > 0) || !Number.isFinite(w)) continue
      const peak = unitPeak * w
      const a1 = peak * stabMin
      const b1 = peak
      const a2 = peak * critMult * stabMin
      const b2 = peak * critMult

      const hitMax = Math.max(pNorm > 0 ? b1 : 0, pCritHit > 0 ? b2 : 0)
      if (!(hitMax > 0)) continue

      const landedMin = Math.min(pNorm > 0 ? a1 : Infinity, pCritHit > 0 ? a2 : Infinity)
      const hitMin = pMiss > 0 ? 0 : (Number.isFinite(landedMin) ? landedMin : 0)

      const m1 = (a1 + b1) / 2
      const m2 = (a2 + b2) / 2
      const subMean = pNorm * m1 + pCritHit * m2
      const subE2 = pNorm * uniformSecondMoment(a1, b1) + pCritHit * uniformSecondMoment(a2, b2)

      mean += subMean
      variance += Math.max(0, subE2 - subMean * subMean)
      minDamage += hitMin
      landedMinDamage += Number.isFinite(landedMin) ? landedMin : 0
      maxDamage += hitMax

      subHits.push({ pMiss, pNorm, pCrit: pCritHit, a1, b1, a2, b2, max: hitMax })
    }
  }

  const stdDev = Math.sqrt(Math.max(0, variance))
  if (subHits.length === 0 || !(maxDamage > 0)) {
    return {
      subHitCount: 0,
      mean: 0,
      stdDev: 0,
      minDamage: 0,
      maxDamage: 0,
      landedMinDamage: 0,
      p10: 0,
      p50: 0,
      p90: 0,
      delta: 0,
      pmf: new Float64Array(0),
      curve: [],
    }
  }

  if (maxDamage - minDamage <= 1e-9 || variance <= 1e-12) {
    return {
      subHitCount: subHits.length,
      mean,
      stdDev: 0,
      minDamage: mean,
      maxDamage: mean,
      landedMinDamage: mean,
      p10: mean,
      p50: mean,
      p90: mean,
      delta: 0,
      pmf: new Float64Array(0),
      curve: [{ x: mean, y: 1 }],
    }
  }

  const size = GRID_BINS + 2
  const delta = maxDamage / GRID_BINS
  let pmf = new Float64Array(size)
  let next = new Float64Array(size)
  const prefix = new Float64Array(size + 1)
  pmf[0] = 1
  let hi = 0

  const addUniformBranch = (prob: number, a: number, b: number, nextHi: number) => {
    if (prob <= 0) return
    const u = a / delta
    const v = b / delta
    if (v - u < 1e-9) {
      const j = Math.floor(u)
      const th = u - j
      const w0 = prob * (1 - th)
      const w1 = prob * th
      for (let k = 0; k <= hi; k++) {
        const pk = pmf[k]
        if (pk === 0) continue
        if (k + j < size) next[k + j] += w0 * pk
        if (th > 0 && k + j + 1 < size) next[k + j + 1] += w1 * pk
      }
      return
    }

    const invSpan = 1 / (v - u)
    const jIntStart = Math.ceil(u + 1)
    const jIntEnd = Math.floor(v - 1)
    if (jIntStart <= jIntEnd) {
      const wConst = prob * invSpan
      const kMin = jIntStart
      const kMax = Math.min(nextHi, hi + jIntEnd)
      for (let k = kMin; k <= kMax; k++) {
        const loIdx = k - jIntEnd > 0 ? k - jIntEnd : 0
        const hiIdx = k - jIntStart < hi ? k - jIntStart : hi
        if (loIdx <= hiIdx) {
          next[k] += wConst * (prefix[hiIdx + 1] - prefix[loIdx])
        }
      }
    }

    const jMin = Math.max(0, Math.floor(u - 1))
    const jMax = Math.ceil(v + 1)
    for (let j = jMin; j <= jMax; j++) {
      if (jIntStart <= jIntEnd && j >= jIntStart && j <= jIntEnd) continue
      const w = prob * (hatPhi(v - j) - hatPhi(u - j)) * invSpan
      if (w <= 1e-15) continue
      for (let k = 0; k <= hi; k++) {
        const pk = pmf[k]
        if (pk === 0) continue
        if (k + j < size) next[k + j] += w * pk
      }
    }
  }

  for (const hit of subHits) {
    prefix[0] = 0
    for (let i = 0; i <= hi; i++) prefix[i + 1] = prefix[i] + pmf[i]

    const nextHi = Math.min(size - 1, hi + Math.ceil(hit.max / delta) + 1)
    next.fill(0, 0, nextHi + 1)

    if (hit.pMiss > 0) {
      for (let k = 0; k <= hi; k++) next[k] += hit.pMiss * pmf[k]
    }
    addUniformBranch(hit.pNorm, hit.a1, hit.b1, nextHi)
    addUniformBranch(hit.pCrit, hit.a2, hit.b2, nextHi)

    const tmp = pmf
    pmf = next
    next = tmp
    hi = nextHi
  }

  // Normalize tiny floating point drift if any
  let totalProb = 0
  for (let i = 0; i <= hi; i++) totalProb += pmf[i]
  if (totalProb > 0 && Math.abs(totalProb - 1) > 1e-12) {
    for (let i = 0; i <= hi; i++) pmf[i] /= totalProb
  }

  const partial: DamageDistribution = {
    subHitCount: subHits.length,
    mean,
    stdDev,
    minDamage,
    maxDamage,
    landedMinDamage,
    p10: 0,
    p50: 0,
    p90: 0,
    delta,
    pmf,
    curve: [],
  }
  partial.p10 = quantileAt(partial, 0.1)
  partial.p50 = quantileAt(partial, 0.5)
  partial.p90 = quantileAt(partial, 0.9)
  partial.curve = buildCurve(partial)
  return partial
}

export function evaluateTargetIntervalProbability(
  dist: DamageDistribution,
  lower: number | null,
  upper: number | null,
): IntervalProbabilityResult {
  if (lower !== null && upper !== null && lower > upper) {
    return { probability: 0, invalidRange: true, lower, upper }
  }
  if (lower === null && upper === null) {
    return { probability: dist.subHitCount > 0 || dist.maxDamage === 0 ? 1 : 0, invalidRange: false, lower, upper }
  }
  const upperCdf = upper === null ? 1 : cdfAt(dist, upper, true)
  const lowerCdf = lower === null ? 0 : cdfAt(dist, lower, false)
  return {
    probability: clamp(upperCdf - lowerCdf, 0, 1),
    invalidRange: false,
    lower,
    upper,
  }
}
