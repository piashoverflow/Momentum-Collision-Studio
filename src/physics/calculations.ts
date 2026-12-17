export interface CollisionInputs {
  m1: number;
  u1: number;
  m2: number;
  u2: number;
  e: number;
}

export interface CollisionResults {
  v1: number;
  v2: number;
  p1Initial: number;
  p2Initial: number;
  pTotalInitial: number;
  p1Final: number;
  p2Final: number;
  pTotalFinal: number;
  keInitial: number;
  keFinal: number;
  keLost: number;
  keLostPct: number;
  willCollide: boolean;
}

export function computeCollision(inputs: CollisionInputs): CollisionResults {
  const { m1, u1, m2, u2, e } = inputs;
  const totalMass = m1 + m2;
  const p1Initial = m1 * u1;
  const p2Initial = m2 * u2;
  const pTotalInitial = p1Initial + p2Initial;

  const willCollide = u1 > u2 + 0.001;

  const v1 = willCollide
    ? (m1 * u1 + m2 * u2 + m2 * e * (u2 - u1)) / totalMass
    : u1;
  const v2 = willCollide
    ? (m1 * u1 + m2 * u2 + m1 * e * (u1 - u2)) / totalMass
    : u2;

  const p1Final = m1 * v1;
  const p2Final = m2 * v2;
  const pTotalFinal = p1Final + p2Final;

  const keInitial = 0.5 * m1 * u1 * u1 + 0.5 * m2 * u2 * u2;
  const keFinal = 0.5 * m1 * v1 * v1 + 0.5 * m2 * v2 * v2;
  const keLost = Math.max(0, keInitial - keFinal);
  const keLostPct = keInitial > 1e-6 ? (keLost / keInitial) * 100 : 0;

  return {
    v1,
    v2,
    p1Initial,
    p2Initial,
    pTotalInitial,
    p1Final,
    p2Final,
    pTotalFinal,
    keInitial,
    keFinal,
    keLost,
    keLostPct,
    willCollide,
  };
}

export interface GunRecoilInputs {
  bulletMassGrams: number; // 10 - 100 g
  bulletSpeed: number;     // 100 - 600 m/s
  rifleMass: number;       // 2 - 10 kg
  shoulderBraced: boolean; // adds 25 kg effective body mass
}

export interface GunRecoilResults {
  bulletMassKg: number;
  effectiveMass: number;
  recoilVelocity: number; // negative (leftward)
  bulletMomentum: number; // positive
  gunMomentum: number;    // negative, equal magnitude
  netMomentum: number;    // 0
  bulletKe: number;
  gunKe: number;
  keRatio: number;        // M_eff / m
}

export const SHOULDER_EFFECTIVE_MASS = 25; // kg

export function computeGunRecoil(inputs: GunRecoilInputs): GunRecoilResults {
  const bulletMassKg = inputs.bulletMassGrams / 1000;
  const effectiveMass = inputs.rifleMass + (inputs.shoulderBraced ? SHOULDER_EFFECTIVE_MASS : 0);
  const bulletMomentum = bulletMassKg * inputs.bulletSpeed;
  const recoilVelocity = -bulletMomentum / effectiveMass;
  const gunMomentum = effectiveMass * recoilVelocity;
  const netMomentum = bulletMomentum + gunMomentum;
  const bulletKe = 0.5 * bulletMassKg * inputs.bulletSpeed * inputs.bulletSpeed;
  const gunKe = 0.5 * effectiveMass * recoilVelocity * recoilVelocity;
  const keRatio = effectiveMass / bulletMassKg;

  return {
    bulletMassKg,
    effectiveMass,
    recoilVelocity,
    bulletMomentum,
    gunMomentum,
    netMomentum,
    bulletKe,
    gunKe,
    keRatio,
  };
}

export interface CannonShotStep {
  shotIndex: number;        // 1..N
  remainingMassAfter: number;
  deltaV: number;           // negative velocity increment added on this shot
  velocityAfter: number;    // cumulative backward velocity (negative)
  shellGroundVel: number;   // velocity of ejected shell relative to ground
  cannonMomentumAfter: number;
}

export interface CannonSeriesResult {
  initialTotalMass: number;
  steps: CannonShotStep[];
  maxAbsVelocity: number;
}

/**
 * Exact discrete multi-stage momentum conservation for sequential shell firing:
 * Before shot k: total mass = M_rem + m, velocity = V_{k-1}
 * Shell leaves rightward at relative speed v_rel w.r.t. pre-shot cannon: v_shell = V_{k-1} + v_rel
 * Momentum conservation: (M_rem + m) V_{k-1} = M_rem V_k + m (V_{k-1} + v_rel)
 * => V_k = V_{k-1} - (m * v_rel) / M_rem
 * Notice |Delta V_k| increases with each shot because M_rem gets smaller!
 */
export function computeCannonSeries(
  emptyCannonMass: number,
  shellMass: number,
  shellRelSpeed: number,
  totalShells: number
): CannonSeriesResult {
  const initialTotalMass = emptyCannonMass + totalShells * shellMass;
  const steps: CannonShotStep[] = [];
  let v = 0;

  for (let k = 1; k <= totalShells; k++) {
    const remainingShells = totalShells - k;
    const remainingMassAfter = emptyCannonMass + remainingShells * shellMass;
    const shellGroundVel = v + shellRelSpeed;
    const deltaV = -(shellMass * shellRelSpeed) / remainingMassAfter;
    v = v + deltaV;

    steps.push({
      shotIndex: k,
      remainingMassAfter,
      deltaV,
      velocityAfter: v,
      shellGroundVel,
      cannonMomentumAfter: remainingMassAfter * v,
    });
  }

  return {
    initialTotalMass,
    steps,
    maxAbsVelocity: steps.length > 0 ? Math.abs(steps[steps.length - 1].velocityAfter) : 1,
  };
}

export interface TrolleyDropInputs {
  m1: number; // trolley mass kg
  u1: number; // initial trolley speed m/s
  m2: number; // dropped sandbag mass kg
}

export interface TrolleyDropResults {
  combinedMass: number;
  finalVelocity: number;
  pInitial: number;
  pFinal: number;
  keInitial: number;
  keFinal: number;
  keLost: number;
  speedDropPct: number;
}

export function computeTrolleyDrop(inputs: TrolleyDropInputs): TrolleyDropResults {
  const { m1, u1, m2 } = inputs;
  const combinedMass = m1 + m2;
  const pInitial = m1 * u1;
  const finalVelocity = pInitial / combinedMass;
  const pFinal = combinedMass * finalVelocity;
  const keInitial = 0.5 * m1 * u1 * u1;
  const keFinal = 0.5 * combinedMass * finalVelocity * finalVelocity;
  const keLost = Math.max(0, keInitial - keFinal);
  const speedDropPct = u1 > 0 ? ((u1 - finalVelocity) / u1) * 100 : 0;

  return {
    combinedMass,
    finalVelocity,
    pInitial,
    pFinal,
    keInitial,
    keFinal,
    keLost,
    speedDropPct,
  };
}

export type SafetyTier = 'none' | 'seatbelt' | 'full';

export const SAFETY_DURATION: Record<SafetyTier, number> = {
  none: 0.02,
  seatbelt: 0.08,
  full: 0.20,
};

export interface CrashResults {
  speedKmh: number;
  deltaP: number;       // magnitude kg·m/s (equal to Impulse J)
  deltaT: number;       // seconds
  avgForceN: number;
  avgForceKN: number;
  peakForceN: number;
  peakForceKN: number;
  avgG: number;
  peakG: number;
  keJoules: number;
  keKJ: number;
  unprotectedPeakKN: number;
  forceReductionFactor: number;
  momentumScaleFrom10: number;
  energyScaleFrom10: number;
  riskLevel: 'safe' | 'moderate' | 'critical';
}

export function computeCrash(speedMs: number, passengerMass: number, tier: SafetyTier): CrashResults {
  const deltaT = SAFETY_DURATION[tier];
  const deltaP = passengerMass * speedMs;
  const avgForceN = deltaP / deltaT;
  const avgForceKN = avgForceN / 1000;
  const peakForceN = (Math.PI / 2) * avgForceN;
  const peakForceKN = peakForceN / 1000;

  const avgG = avgForceN / (passengerMass * 9.81);
  const peakG = peakForceN / (passengerMass * 9.81);

  const keJoules = 0.5 * passengerMass * speedMs * speedMs;
  const keKJ = keJoules / 1000;

  const unprotectedAvgN = deltaP / SAFETY_DURATION.none;
  const unprotectedPeakKN = ((Math.PI / 2) * unprotectedAvgN) / 1000;
  const forceReductionFactor = SAFETY_DURATION[tier] / SAFETY_DURATION.none;

  const momentumScaleFrom10 = speedMs / 10;
  const energyScaleFrom10 = momentumScaleFrom10 * momentumScaleFrom10;

  let riskLevel: 'safe' | 'moderate' | 'critical' = 'safe';
  if (avgG >= 40) {
    riskLevel = 'critical';
  } else if (avgG >= 18) {
    riskLevel = 'moderate';
  }

  return {
    speedKmh: speedMs * 3.6,
    deltaP,
    deltaT,
    avgForceN,
    avgForceKN,
    peakForceN,
    peakForceKN,
    avgG,
    peakG,
    keJoules,
    keKJ,
    unprotectedPeakKN,
    forceReductionFactor,
    momentumScaleFrom10,
    energyScaleFrom10,
    riskLevel,
  };
}

export function crashForceAtTime(t: number, deltaT: number, peakForceKN: number): number {
  if (t <= 0 || t >= deltaT) return 0;
  return peakForceKN * Math.sin((Math.PI * t) / deltaT);
}

export function fmtSigned(val: number, decimals = 1): string {
  const clean = Math.abs(val) < 1e-6 ? 0 : val;
  const sign = clean > 0 ? '+' : '';
  return `${sign}${clean.toFixed(decimals)}`;
}
