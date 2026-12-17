import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Crosshair,
  Flame,
  Package,
  Play,
  RotateCcw,
  ShieldCheck,
  CheckCircle2,
} from 'lucide-react';
import { copy, Lang } from '../i18n';
import {
  computeCannonSeries,
  computeGunRecoil,
  computeTrolleyDrop,
  fmtSigned,
  SHOULDER_EFFECTIVE_MASS,
} from '../physics/calculations';
import { ProgressiveSlider } from './ProgressiveSlider';
import {
  drawLabGrid,
  drawRoundedRect,
  drawVectorArrow,
  syncRetinaCanvas,
} from '../utils/canvasHelpers';

interface Module2RecoilProps {
  lang: Lang;
  resetSignal: number;
}

type ScenarioMode = 'gun' | 'cannon' | 'trolley';

interface GunSim {
  fired: boolean;
  elapsed: number;
  bulletX: number; // 0..1
  bulletEmbedded: boolean;
  recoilOffsetPx: number;
  flashAlpha: number;
  casing: { active: boolean; x: number; y: number; vx: number; vy: number; rot: number; vrot: number };
  smokePuffs: Array<{ x: number; y: number; r: number; vx: number; vy: number; alpha: number }>;
  woodChips: Array<{ x: number; y: number; vx: number; vy: number; life: number }>;
}

interface CannonBallFlight {
  x: number; // px relative to muzzle at fire time
  y: number;
  vx: number;
  vy: number;
  trail: Array<{ x: number; y: number }>;
}

interface CannonSim {
  shotsFired: number;
  currentVel: number; // negative m/s
  trackScrollPx: number; // continuous scrolling ground ruler as cannon rolls backward
  wheelAngle: number;
  barrelKickPx: number; // momentary kickback pulse on each shot
  flashAlpha: number;
  shells: CannonBallFlight[];
  smokeClouds: Array<{ x: number; y: number; r: number; vx: number; vy: number; alpha: number }>;
  sparks: Array<{ x: number; y: number; vx: number; vy: number; life: number }>;
}

interface TrolleySim {
  running: boolean;
  trolleyX: number;
  trolleyV: number;
  wheelAngle: number;
  dropState: 'waiting' | 'falling' | 'landed';
  bagY: number;
  bagVy: number;
  bagSquash: number; // 0..1 landing squash bounce
  dustPuffs: Array<{ x: number; y: number; vx: number; vy: number; life: number }>;
  finished: boolean;
}

const HOPPER_X_M = 8.2;
const TROLLEY_TRACK_MAX = 18.5;

export const Module2Recoil: React.FC<Module2RecoilProps> = ({ lang, resetSignal }) => {
  const t = copy[lang];
  const m2t = t.m2;

  const [mode, setMode] = useState<ScenarioMode>('gun');
  const [timeScale, setTimeScale] = useState<number>(0.5);

  // View A: Gun Recoil State
  const [bulletMassG, setBulletMassG] = useState(30);
  const [bulletSpeed, setBulletSpeed] = useState(350);
  const [rifleMass, setRifleMass] = useState(4);
  const [shoulderBraced, setShoulderBraced] = useState(false);
  const [gunFiredUI, setGunFiredUI] = useState(false);

  // View B: Repeating Cannon State
  const [cannonMass, setCannonMass] = useState(180); // kg empty cannon
  const [shellMass, setShellMass] = useState(15); // kg per shell
  const [shellRelSpeed, setShellRelSpeed] = useState(60); // m/s relative ejection speed
  const [totalShells, setTotalShells] = useState(6); // 3..8 shells
  const [cannonShotsUI, setCannonShotsUI] = useState(0);

  // View C: Trolley Mass-Drop State
  const [trolleyMass, setTrolleyMass] = useState(6);
  const [trolleySpeed, setTrolleySpeed] = useState(10);
  const [sandbagMass, setSandbagMass] = useState(4);
  const [trolleyPhaseUI, setTrolleyPhaseUI] = useState<'ready' | 'gliding' | 'loaded'>('ready');

  const gunResults = useMemo(
    () =>
      computeGunRecoil({
        bulletMassGrams: bulletMassG,
        bulletSpeed,
        rifleMass,
        shoulderBraced,
      }),
    [bulletMassG, bulletSpeed, rifleMass, shoulderBraced]
  );

  const cannonSeries = useMemo(
    () => computeCannonSeries(cannonMass, shellMass, shellRelSpeed, totalShells),
    [cannonMass, shellMass, shellRelSpeed, totalShells]
  );

  const trolleyResults = useMemo(
    () => computeTrolleyDrop({ m1: trolleyMass, u1: trolleySpeed, m2: sandbagMass }),
    [trolleyMass, trolleySpeed, sandbagMass]
  );

  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const gunSimRef = useRef<GunSim>({
    fired: false,
    elapsed: 0,
    bulletX: 0,
    bulletEmbedded: false,
    recoilOffsetPx: 0,
    flashAlpha: 0,
    casing: { active: false, x: 0, y: 0, vx: 0, vy: 0, rot: 0, vrot: 0 },
    smokePuffs: [],
    woodChips: [],
  });

  const cannonSimRef = useRef<CannonSim>({
    shotsFired: 0,
    currentVel: 0,
    trackScrollPx: 0,
    wheelAngle: 0,
    barrelKickPx: 0,
    flashAlpha: 0,
    shells: [],
    smokeClouds: [],
    sparks: [],
  });

  const trolleySimRef = useRef<TrolleySim>({
    running: false,
    trolleyX: 2.2,
    trolleyV: 10,
    wheelAngle: 0,
    dropState: 'waiting',
    bagY: 0,
    bagVy: 0,
    bagSquash: 0,
    dustPuffs: [],
    finished: false,
  });

  const resetGun = () => {
    gunSimRef.current = {
      fired: false,
      elapsed: 0,
      bulletX: 0,
      bulletEmbedded: false,
      recoilOffsetPx: 0,
      flashAlpha: 0,
      casing: { active: false, x: 0, y: 0, vx: 0, vy: 0, rot: 0, vrot: 0 },
      smokePuffs: [],
      woodChips: [],
    };
    setGunFiredUI(false);
  };

  const resetCannon = () => {
    cannonSimRef.current = {
      shotsFired: 0,
      currentVel: 0,
      trackScrollPx: 0,
      wheelAngle: 0,
      barrelKickPx: 0,
      flashAlpha: 0,
      shells: [],
      smokeClouds: [],
      sparks: [],
    };
    setCannonShotsUI(0);
  };

  const resetTrolley = (speed = trolleySpeed) => {
    trolleySimRef.current = {
      running: false,
      trolleyX: 2.2,
      trolleyV: speed,
      wheelAngle: 0,
      dropState: 'waiting',
      bagY: 0,
      bagVy: 0,
      bagSquash: 0,
      dustPuffs: [],
      finished: false,
    };
    setTrolleyPhaseUI('ready');
  };

  useEffect(() => {
    if (resetSignal > 0) {
      setBulletMassG(30);
      setBulletSpeed(350);
      setRifleMass(4);
      setShoulderBraced(false);
      setCannonMass(180);
      setShellMass(15);
      setShellRelSpeed(60);
      setTotalShells(6);
      setTrolleyMass(6);
      setTrolleySpeed(10);
      setSandbagMass(4);
      setTimeScale(0.5);
      resetGun();
      resetCannon();
      resetTrolley(10);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetSignal]);

  useEffect(() => {
    resetGun();
  }, [bulletMassG, bulletSpeed, rifleMass, shoulderBraced]);

  useEffect(() => {
    resetCannon();
  }, [cannonMass, shellMass, shellRelSpeed, totalShells]);

  useEffect(() => {
    resetTrolley(trolleySpeed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trolleyMass, trolleySpeed, sandbagMass]);

  const handleFireBullet = () => {
    resetGun();
    const gs = gunSimRef.current;
    gs.fired = true;
    gs.flashAlpha = 1;
    gs.casing = {
      active: true,
      x: 0,
      y: 0,
      vx: -48 - Math.random() * 25,
      vy: -125 - Math.random() * 35,
      rot: 0,
      vrot: -14,
    };
    gs.smokePuffs = Array.from({ length: 12 }, () => ({
      x: 0,
      y: (Math.random() - 0.5) * 8,
      r: 4 + Math.random() * 6,
      vx: 38 + Math.random() * 88,
      vy: (Math.random() - 0.5) * 40,
      alpha: 0.78,
    }));
    setGunFiredUI(true);
  };

  const handleFireCannonShell = () => {
    const cs = cannonSimRef.current;
    if (cs.shotsFired >= totalShells) {
      resetCannon();
      return;
    }
    const nextIdx = cs.shotsFired; // 0-indexed into cannonSeries.steps
    const stepData = cannonSeries.steps[nextIdx];
    if (!stepData) return;

    cs.shotsFired += 1;
    cs.currentVel = stepData.velocityAfter;
    cs.barrelKickPx = 14;
    cs.flashAlpha = 1;

    // Launch visible glowing iron cannonball rightward with slight realistic parabolic arc
    const pxSpeed = 240 + (shellRelSpeed / 120) * 260;
    cs.shells.push({
      x: 0,
      y: 0,
      vx: pxSpeed,
      vy: -26,
      trail: [],
    });

    // Thick billowing black-powder cannon smoke clouds
    for (let i = 0; i < 14; i++) {
      cs.smokeClouds.push({
        x: 6 + Math.random() * 10,
        y: (Math.random() - 0.5) * 14,
        r: 7 + Math.random() * 10,
        vx: 45 + Math.random() * 110,
        vy: -12 + (Math.random() - 0.5) * 55,
        alpha: 0.82,
      });
    }
    // Fiery muzzle ember sparks
    for (let i = 0; i < 16; i++) {
      cs.sparks.push({
        x: 4,
        y: (Math.random() - 0.5) * 10,
        vx: 90 + Math.random() * 180,
        vy: (Math.random() - 0.5) * 90,
        life: 1,
      });
    }

    setCannonShotsUI(cs.shotsFired);
  };

  const handleStartTrolley = () => {
    resetTrolley(trolleySpeed);
    trolleySimRef.current.running = true;
    setTrolleyPhaseUI('gliding');
  };

  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();

    const loop = (now: number) => {
      const rawDt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;
      const dt = rawDt * timeScale;

      // Step physics
      if (mode === 'gun') {
        const gs = gunSimRef.current;
        if (gs.fired) {
          gs.elapsed += dt;
          gs.flashAlpha = Math.max(0, gs.flashAlpha - rawDt * 4.8);

          if (!gs.bulletEmbedded) {
            const normSpeed = (bulletSpeed / 350) * 1.45;
            gs.bulletX = Math.min(1, gs.bulletX + normSpeed * dt);
            if (gs.bulletX >= 1) {
              gs.bulletEmbedded = true;
              gs.woodChips = Array.from({ length: 12 }, () => ({
                x: 0,
                y: 0,
                vx: -(28 + Math.random() * 72),
                vy: (Math.random() - 0.5) * 95,
                life: 1,
              }));
            }
          }

          if (gs.casing.active) {
            gs.casing.x += gs.casing.vx * rawDt;
            gs.casing.y += gs.casing.vy * rawDt;
            gs.casing.vy += 320 * rawDt;
            gs.casing.rot += gs.casing.vrot * rawDt;
            if (gs.casing.y > 72) gs.casing.active = false;
          }

          const maxRecoilPx = Math.min(82, Math.abs(gunResults.recoilVelocity) * 11.5);
          const omega = 4.6;
          const zeta = 0.6;
          const tSec = gs.elapsed;
          const env = Math.exp(-zeta * omega * tSec);
          const springWave =
            1 - env * (Math.cos(omega * tSec) + zeta * Math.sin(omega * tSec));
          const kickPeak =
            maxRecoilPx *
            (1 - Math.exp(-tSec * 10)) *
            (0.68 + 0.32 * env * Math.cos(omega * tSec));
          gs.recoilOffsetPx = Math.max(
            0,
            Math.min(84, kickPeak * 0.9 + springWave * maxRecoilPx * 0.12)
          );

          for (const p of gs.smokePuffs) {
            p.x += p.vx * rawDt;
            p.y += p.vy * rawDt;
            p.r += rawDt * 18;
            p.alpha = Math.max(0, p.alpha - rawDt * 1.05);
          }
          gs.smokePuffs = gs.smokePuffs.filter((p) => p.alpha > 0.02);

          for (const c of gs.woodChips) {
            c.x += c.vx * rawDt;
            c.y += c.vy * rawDt;
            c.vy += 190 * rawDt;
            c.life = Math.max(0, c.life - rawDt * 1.75);
          }
          gs.woodChips = gs.woodChips.filter((c) => c.life > 0.02);
        }
      } else if (mode === 'cannon') {
        const cs = cannonSimRef.current;
        const speedAbs = Math.abs(cs.currentVel);
        if (speedAbs > 0.001) {
          // Scroll calibrated ground rail rightward as cannon rolls faster & faster leftward!
          const visualSpeedPx = speedAbs * 11.5;
          cs.trackScrollPx = (cs.trackScrollPx + visualSpeedPx * dt) % 48;
          // Wheels spin counter-clockwise (leftward rolling!) proportional to backward speed
          cs.wheelAngle -= (visualSpeedPx / 18) * dt;
        }
        cs.barrelKickPx = Math.max(0, cs.barrelKickPx - rawDt * 38);
        cs.flashAlpha = Math.max(0, cs.flashAlpha - rawDt * 4.5);

        for (const sh of cs.shells) {
          sh.trail.push({ x: sh.x, y: sh.y });
          if (sh.trail.length > 16) sh.trail.shift();
          sh.x += sh.vx * dt;
          sh.y += sh.vy * dt;
          sh.vy += 105 * dt;
        }
        cs.shells = cs.shells.filter((sh) => sh.x < 900 && sh.y < 160);

        for (const sm of cs.smokeClouds) {
          sm.x += (sm.vx + speedAbs * 8) * rawDt;
          sm.y += sm.vy * rawDt;
          sm.r += rawDt * 22;
          sm.alpha = Math.max(0, sm.alpha - rawDt * 0.9);
        }
        cs.smokeClouds = cs.smokeClouds.filter((sm) => sm.alpha > 0.02);

        for (const sp of cs.sparks) {
          sp.x += sp.vx * rawDt;
          sp.y += sp.vy * rawDt;
          sp.vy += 120 * rawDt;
          sp.life = Math.max(0, sp.life - rawDt * 2.4);
        }
        cs.sparks = cs.sparks.filter((sp) => sp.life > 0.02);
      } else {
        const ts = trolleySimRef.current;
        if (ts.running && !ts.finished) {
          const prevX = ts.trolleyX;
          ts.trolleyX += ts.trolleyV * dt;
          ts.wheelAngle += (ts.trolleyX - prevX) * 4.2;

          const fallAccel = 4.8;
          const fallTime = Math.sqrt(2 / fallAccel);
          const leadDistance = ts.trolleyV * fallTime;

          if (ts.dropState === 'waiting' && ts.trolleyX >= HOPPER_X_M - leadDistance) {
            ts.dropState = 'falling';
            ts.bagVy = 0;
          }

          if (ts.dropState === 'falling') {
            ts.bagVy += fallAccel * dt;
            ts.bagY = Math.min(1, ts.bagY + ts.bagVy * dt);
            if (ts.bagY >= 1) {
              ts.dropState = 'landed';
              ts.trolleyV = trolleyResults.finalVelocity;
              ts.bagSquash = 1;
              setTrolleyPhaseUI('loaded');
              ts.dustPuffs = Array.from({ length: 14 }, (_, idx) => {
                const dir = idx % 2 === 0 ? 1 : -1;
                return {
                  x: (Math.random() - 0.5) * 28,
                  y: 0,
                  vx: dir * (22 + Math.random() * 58),
                  vy: -(20 + Math.random() * 48),
                  life: 1,
                };
              });
            }
          }

          if (ts.trolleyX >= TROLLEY_TRACK_MAX - 1.4) {
            ts.trolleyX = TROLLEY_TRACK_MAX - 1.4;
            ts.running = false;
            ts.finished = true;
          }
        }
        if (ts.bagSquash > 0) {
          ts.bagSquash = Math.max(0, ts.bagSquash - rawDt * 4.5);
        }
        for (const d of ts.dustPuffs) {
          d.x += d.vx * rawDt;
          d.y += d.vy * rawDt;
          d.vy += 90 * rawDt;
          d.life = Math.max(0, d.life - rawDt * 1.9);
        }
        ts.dustPuffs = ts.dustPuffs.filter((d) => d.life > 0.02);
      }

      // Render Canvas
      const canvas = canvasRef.current;
      if (canvas) {
        const synced = syncRetinaCanvas(canvas);
        if (synced) {
          const { ctx, width, height } = synced;
          ctx.clearRect(0, 0, width, height);

          // Fit main apparatus (60%) + live comparison chart (40%) cleanly inside viewport simultaneously!
          const stageH = Math.round(height * 0.6);
          const chartTop = stageH + 8;
          const chartH = height - chartTop;

          const bgGrad = ctx.createLinearGradient(0, 0, 0, stageH);
          bgGrad.addColorStop(0, '#f4faff');
          bgGrad.addColorStop(1, '#eef7ff');
          ctx.fillStyle = bgGrad;
          ctx.fillRect(0, 0, width, stageH);
          drawLabGrid(ctx, 0, 0, width, stageH, 26);

          if (mode === 'gun') {
            renderRealisticGunScene(ctx, width, stageH, chartTop, chartH);
          } else if (mode === 'cannon') {
            renderRealisticCannonScene(ctx, width, stageH, chartTop, chartH);
          } else {
            renderRealisticTrolleyScene(ctx, width, stageH, chartTop, chartH);
          }
        }
      }

      rafId = requestAnimationFrame(loop);
    };

    const renderRealisticGunScene = (
      ctx: CanvasRenderingContext2D,
      width: number,
      stageH: number,
      chartTop: number,
      chartH: number
    ) => {
      const gs = gunSimRef.current;

      ctx.font = '600 11.5px "Hind Siliguri", "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = '#0f172a';
      ctx.textAlign = 'left';
      ctx.fillText(m2t.gunStageTitle, 14, 20);

      const railY = Math.round(stageH * 0.77);
      const leftWallX = 44;
      const rightTargetX = width - 82;

      // Steel recoil anchor bulkhead
      const wallGrad = ctx.createLinearGradient(leftWallX - 16, 0, leftWallX, 0);
      wallGrad.addColorStop(0, '#1e293b');
      wallGrad.addColorStop(1, '#475569');
      drawRoundedRect(ctx, leftWallX - 16, railY - 82, 16, 92, 4);
      ctx.fillStyle = wallGrad;
      ctx.fill();

      // Machined steel rail track
      const railGrad = ctx.createLinearGradient(0, railY, 0, railY + 12);
      railGrad.addColorStop(0, '#f1f5f9');
      railGrad.addColorStop(0.5, '#cbd5e1');
      railGrad.addColorStop(1, '#64748b');
      drawRoundedRect(ctx, leftWallX, railY, rightTargetX - leftWallX + 48, 12, 3);
      ctx.fillStyle = railGrad;
      ctx.fill();
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 1;
      ctx.stroke();

      for (let rx = leftWallX + 20; rx < rightTargetX - 10; rx += 28) {
        ctx.beginPath();
        ctx.moveTo(rx, railY + 12);
        ctx.lineTo(rx, railY + 17);
        ctx.strokeStyle = '#94a3b8';
        ctx.stroke();
      }

      const restCarriageX = Math.max(leftWallX + 114, Math.round(width * 0.3));
      const carriageX = restCarriageX - gs.recoilOffsetPx;
      const carriageW = 136;
      const carriageY = railY - 21;

      // Helical Recoil Calibration Spring
      const springStartX = leftWallX;
      const springEndX = carriageX - (shoulderBraced ? 30 : 0);
      const springY = railY - 36;
      const coils = 11;
      const span = Math.max(18, springEndX - springStartX);
      ctx.save();
      ctx.strokeStyle = gs.recoilOffsetPx > 2 ? '#e11d48' : '#0284c7';
      ctx.lineWidth = 2.4;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(springStartX, springY);
      for (let i = 1; i <= coils; i++) {
        const px = springStartX + (span * (i - 0.5)) / coils;
        const py = springY + (i % 2 === 0 ? -8 : 8);
        ctx.lineTo(px, py);
      }
      ctx.lineTo(springEndX, springY);
      ctx.stroke();
      ctx.restore();

      ctx.font = '600 10px "Hind Siliguri", "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = '#475569';
      ctx.textAlign = 'center';
      ctx.fillText(m2t.recoilSpring, (springStartX + springEndX) / 2, springY - 14);

      // Realistic Anatomical Shoulder Brace when enabled
      if (shoulderBraced) {
        ctx.save();
        const sx = carriageX - 32;
        const sy = carriageY - 56;
        // Torso/shoulder curved profile
        ctx.beginPath();
        ctx.moveTo(sx + 4, sy + 56);
        ctx.quadraticCurveTo(sx - 6, sy + 24, sx + 6, sy + 4);
        ctx.quadraticCurveTo(sx + 18, sy - 4, sx + 28, sy + 8);
        ctx.lineTo(sx + 30, sy + 56);
        ctx.closePath();
        const shGrad = ctx.createLinearGradient(sx, sy, sx + 30, sy);
        shGrad.addColorStop(0, '#047857');
        shGrad.addColorStop(1, '#10b981');
        ctx.fillStyle = shGrad;
        ctx.fill();
        ctx.strokeStyle = '#065f46';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.font = '700 9.5px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.fillText(`+${SHOULDER_EFFECTIVE_MASS}`, sx + 16, sy + 30);
        ctx.fillText('kg', sx + 16, sy + 41);
        ctx.restore();
      }

      // Precision Wheeled Ballistic Test Sled
      const sledGrad = ctx.createLinearGradient(0, carriageY, 0, carriageY + 13);
      sledGrad.addColorStop(0, '#64748b');
      sledGrad.addColorStop(1, '#334155');
      drawRoundedRect(ctx, carriageX, carriageY, carriageW, 13, 4);
      ctx.fillStyle = sledGrad;
      ctx.fill();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1;
      ctx.stroke();

      for (const wx of [carriageX + 24, carriageX + carriageW - 24]) {
        ctx.beginPath();
        ctx.arc(wx, railY - 5.5, 6.5, 0, Math.PI * 2);
        ctx.fillStyle = '#0f172a';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(wx, railY - 5.5, 2.8, 0, Math.PI * 2);
        ctx.fillStyle = '#cbd5e1';
        ctx.fill();
      }

      // ===== REALISTIC SCOPED BOLT-ACTION RIFLE =====
      const gX = carriageX + 2;
      const gY = carriageY - 40;

      // Mounting clamps holding rifle onto ballistic sled
      ctx.fillStyle = '#475569';
      ctx.fillRect(gX + 66, gY + 20, 7, 20);
      ctx.fillRect(gX + 114, gY + 18, 7, 22);
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(gX + 64, gY + 36, 11, 4);
      ctx.fillRect(gX + 112, gY + 36, 11, 4);

      // 1) Sculpted Walnut Wood Stock + Cheek Rest + Pistol Grip
      const woodGrad = ctx.createLinearGradient(gX, gY, gX, gY + 32);
      woodGrad.addColorStop(0, '#92400e');
      woodGrad.addColorStop(0.45, '#b45309');
      woodGrad.addColorStop(0.85, '#78350f');
      woodGrad.addColorStop(1, '#451a03');

      ctx.beginPath();
      ctx.moveTo(gX + 3, gY + 7);
      // Top comb & raised cheek weld
      ctx.lineTo(gX + 28, gY + 4);
      ctx.quadraticCurveTo(gX + 46, gY + 4, gX + 54, gY + 10);
      // Forend wood cradle extending under receiver & barrel
      ctx.lineTo(gX + 136, gY + 11);
      ctx.quadraticCurveTo(gX + 142, gY + 14, gX + 134, gY + 19);
      ctx.lineTo(gX + 76, gY + 21);
      // Ergonomic pistol grip
      ctx.quadraticCurveTo(gX + 62, gY + 22, gX + 56, gY + 31);
      ctx.lineTo(gX + 46, gY + 30);
      ctx.quadraticCurveTo(gX + 50, gY + 21, gX + 42, gY + 20);
      // Lower buttstock taper
      ctx.lineTo(gX + 3, gY + 30);
      ctx.closePath();
      ctx.fillStyle = woodGrad;
      ctx.fill();
      ctx.strokeStyle = '#451a03';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // Rubber shock-absorbing buttpad
      drawRoundedRect(ctx, gX - 1, gY + 6.5, 5, 24, 2);
      ctx.fillStyle = '#0f172a';
      ctx.fill();

      // Trigger guard & curved trigger
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(gX + 68, gY + 22, 6, 0, Math.PI);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(gX + 68, gY + 19);
      ctx.quadraticCurveTo(gX + 66, gY + 24, gX + 69, gY + 26);
      ctx.stroke();

      // 2) Machined Steel Bolt-Action Receiver + Ejection Port + Bolt Handle
      const recGrad = ctx.createLinearGradient(0, gY + 3, 0, gY + 15);
      recGrad.addColorStop(0, '#64748b');
      recGrad.addColorStop(0.35, '#334155');
      recGrad.addColorStop(1, '#0f172a');
      drawRoundedRect(ctx, gX + 56, gY + 3.5, 58, 12, 2.5);
      ctx.fillStyle = recGrad;
      ctx.fill();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Ejection port cutout
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(gX + 74, gY + 5.5, 16, 4.5);
      // Steel bolt knob
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(gX + 68, gY + 9);
      ctx.lineTo(gX + 65, gY + 15);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(gX + 65, gY + 16, 2.6, 0, Math.PI * 2);
      ctx.fillStyle = '#e2e8f0';
      ctx.fill();

      // 3) Precision Optical Rifle Scope with Mount Rings & Blue Lens Glint
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(gX + 68, gY - 2, 4, 6);
      ctx.fillRect(gX + 94, gY - 2, 4, 6);
      // Scope main tube + eyepiece + flared objective bell
      ctx.beginPath();
      ctx.moveTo(gX + 54, gY - 9);
      ctx.lineTo(gX + 66, gY - 7);
      ctx.lineTo(gX + 100, gY - 7);
      ctx.lineTo(gX + 112, gY - 10.5);
      ctx.lineTo(gX + 112, gY - 0.5);
      ctx.lineTo(gX + 100, gY - 3.5);
      ctx.lineTo(gX + 66, gY - 3.5);
      ctx.lineTo(gX + 54, gY - 1.5);
      ctx.closePath();
      ctx.fillStyle = '#0f172a';
      ctx.fill();
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 0.9;
      ctx.stroke();
      // Elevation turret & blue glass objective lens
      ctx.fillStyle = '#334155';
      ctx.fillRect(gX + 81, gY - 10, 6, 3.5);
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(gX + 111.5, gY - 9.5, 2, 8);

      // 4) Blued Fluted Steel Barrel + Front Sight + Slotted Muzzle Brake
      const barrelStartX = gX + 114;
      const barrelLen = 96;
      const barrelY = gY + 5;
      const barGrad = ctx.createLinearGradient(0, barrelY, 0, barrelY + 7);
      barGrad.addColorStop(0, '#94a3b8');
      barGrad.addColorStop(0.4, '#334155');
      barGrad.addColorStop(1, '#0f172a');
      ctx.fillStyle = barGrad;
      ctx.fillRect(barrelStartX, barrelY, barrelLen - 12, 6.5);
      // Tapered slotted muzzle brake
      drawRoundedRect(ctx, barrelStartX + barrelLen - 13, barrelY - 1, 14, 8.5, 1.5);
      ctx.fillStyle = '#1e293b';
      ctx.fill();
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(barrelStartX + barrelLen - 10, barrelY + 1, 2, 4.5);
      ctx.fillRect(barrelStartX + barrelLen - 6, barrelY + 1, 2, 4.5);
      // Front sight post
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(barrelStartX + barrelLen - 19, barrelY - 4, 2.5, 4);

      const muzzleX = barrelStartX + barrelLen + 1;
      const muzzleY = barrelY + 3.2;

      // Spinning ejected brass shell casing!
      if (gs.casing.active) {
        ctx.save();
        ctx.translate(gX + 82 + gs.casing.x, gY + 6 + gs.casing.y);
        ctx.rotate(gs.casing.rot);
        ctx.fillStyle = '#f59e0b';
        ctx.strokeStyle = '#92400e';
        ctx.lineWidth = 0.8;
        ctx.fillRect(-4.5, -1.8, 9, 3.6);
        ctx.strokeRect(-4.5, -1.8, 9, 3.6);
        ctx.restore();
      }

      // Effective mass readout under carriage
      ctx.font = '700 10.5px "JetBrains Mono", monospace';
      ctx.fillStyle = '#0f172a';
      ctx.textAlign = 'center';
      ctx.fillText(
        `M_eff = ${gunResults.effectiveMass} kg`,
        carriageX + carriageW / 2,
        railY + 28
      );

      // Ballistic Timber / Gel Target Block
      const targetW = 48;
      const targetH = 86;
      const targetTopY = railY - targetH;
      const woodBlockGrad = ctx.createLinearGradient(rightTargetX, 0, rightTargetX + targetW, 0);
      woodBlockGrad.addColorStop(0, '#fde68a');
      woodBlockGrad.addColorStop(0.5, '#fcd34d');
      woodBlockGrad.addColorStop(1, '#d97706');
      drawRoundedRect(ctx, rightTargetX, targetTopY, targetW, targetH, 5);
      ctx.fillStyle = woodBlockGrad;
      ctx.fill();
      ctx.strokeStyle = '#92400e';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Wood grain lines
      ctx.strokeStyle = 'rgba(146, 64, 14, 0.22)';
      ctx.lineWidth = 1;
      for (let gy = targetTopY + 12; gy < railY - 6; gy += 13) {
        ctx.beginPath();
        ctx.moveTo(rightTargetX + 3, gy);
        ctx.lineTo(rightTargetX + targetW - 3, gy + 2);
        ctx.stroke();
      }

      // Target bullseye ring
      ctx.beginPath();
      ctx.arc(rightTargetX + 7, muzzleY, 12, -Math.PI / 2, Math.PI / 2);
      ctx.strokeStyle = '#e11d48';
      ctx.lineWidth = 2.4;
      ctx.stroke();
      ctx.font = '600 10px "Hind Siliguri", "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = '#92400e';
      ctx.textAlign = 'center';
      ctx.fillText(m2t.targetBlock, rightTargetX + targetW / 2, targetTopY - 7);

      // Fiery Muzzle Blast Cone + Smoke
      if (gs.flashAlpha > 0.02) {
        ctx.save();
        const blastLen = 36 + (1 - gs.flashAlpha) * 24;
        const blastGrad = ctx.createRadialGradient(muzzleX + 8, muzzleY, 2, muzzleX + 14, muzzleY, blastLen);
        blastGrad.addColorStop(0, `rgba(255, 255, 240, ${gs.flashAlpha})`);
        blastGrad.addColorStop(0.4, `rgba(251, 146, 60, ${gs.flashAlpha * 0.92})`);
        blastGrad.addColorStop(1, 'rgba(239, 68, 68, 0)');
        ctx.fillStyle = blastGrad;
        ctx.beginPath();
        ctx.moveTo(muzzleX, muzzleY - 4);
        ctx.lineTo(muzzleX + blastLen, muzzleY - 14);
        ctx.lineTo(muzzleX + blastLen * 1.15, muzzleY);
        ctx.lineTo(muzzleX + blastLen, muzzleY + 14);
        ctx.lineTo(muzzleX, muzzleY + 4);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      for (const p of gs.smokePuffs) {
        ctx.beginPath();
        ctx.arc(muzzleX + p.x, muzzleY + p.y, p.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(148, 163, 184, ${p.alpha * 0.5})`;
        ctx.fill();
      }

      // Spitzer Copper-Jacketed Bullet & Equal-and-Opposite Momentum Vectors
      if (gs.fired) {
        const flightStart = muzzleX + 6;
        const flightEnd = rightTargetX + 6;
        const bx = flightStart + gs.bulletX * (flightEnd - flightStart);

        if (!gs.bulletEmbedded) {
          // Mach shock trail
          const trailGrad = ctx.createLinearGradient(Math.max(flightStart, bx - 72), muzzleY, bx, muzzleY);
          trailGrad.addColorStop(0, 'rgba(245, 158, 11, 0)');
          trailGrad.addColorStop(1, 'rgba(245, 158, 11, 0.72)');
          ctx.strokeStyle = trailGrad;
          ctx.lineWidth = 2.6;
          ctx.beginPath();
          ctx.moveTo(Math.max(flightStart, bx - 72), muzzleY);
          ctx.lineTo(bx, muzzleY);
          ctx.stroke();
        }

        // Copper-jacketed Spitzer bullet
        ctx.save();
        const bGrad = ctx.createLinearGradient(bx - 10, muzzleY - 3, bx - 10, muzzleY + 3);
        bGrad.addColorStop(0, '#fcd34d');
        bGrad.addColorStop(0.5, '#d97706');
        bGrad.addColorStop(1, '#78350f');
        ctx.fillStyle = bGrad;
        ctx.beginPath();
        ctx.moveTo(bx - 10, muzzleY - 3);
        ctx.lineTo(bx + 1, muzzleY - 3);
        ctx.quadraticCurveTo(bx + 12, muzzleY, bx + 1, muzzleY + 3);
        ctx.lineTo(bx - 10, muzzleY + 3);
        ctx.closePath();
        ctx.fill();
        ctx.restore();

        for (const c of gs.woodChips) {
          ctx.fillStyle = `rgba(146, 64, 14, ${c.life})`;
          ctx.fillRect(flightEnd + c.x, muzzleY + c.y, 4.5, 2.4);
        }

        // Equal-Length Opposite Momentum Vector Arrows
        const vecPx = Math.max(44, Math.min(110, (gunResults.bulletMomentum / 32) * 105));
        const vecY = gY - 34;

        const gunAnchorX = carriageX + 76;
        drawVectorArrow(ctx, gunAnchorX, vecY, gunAnchorX - vecPx, vecY, '#e11d48', 3.3, 10);
        ctx.font = '700 10.5px "JetBrains Mono", monospace';
        ctx.fillStyle = '#be123c';
        ctx.textAlign = 'center';
        ctx.fillText(
          `p_gun = ${fmtSigned(gunResults.gunMomentum, 2)}`,
          gunAnchorX - vecPx * 0.5,
          vecY - 10
        );
        ctx.font = '600 10px "JetBrains Mono", monospace';
        ctx.fillStyle = '#475569';
        ctx.fillText(`V = ${gunResults.recoilVelocity.toFixed(2)} m/s`, gunAnchorX - vecPx * 0.5, vecY - 23);

        const bulletAnchorX = Math.min(bx, rightTargetX - vecPx - 14);
        drawVectorArrow(ctx, bulletAnchorX, vecY, bulletAnchorX + vecPx, vecY, '#0284c7', 3.3, 10);
        ctx.font = '700 10.5px "JetBrains Mono", monospace';
        ctx.fillStyle = '#0369a1';
        ctx.textAlign = 'center';
        ctx.fillText(
          `p_bullet = +${gunResults.bulletMomentum.toFixed(2)}`,
          bulletAnchorX + vecPx * 0.5,
          vecY - 10
        );
        ctx.font = '600 10px "JetBrains Mono", monospace';
        ctx.fillStyle = '#475569';
        ctx.fillText(`v = +${bulletSpeed} m/s`, bulletAnchorX + vecPx * 0.5, vecY - 23);
      }

      // ===== SIMULTANEOUS BOTTOM BAR CHART: EQUAL & OPPOSITE MOMENTUM =====
      ctx.strokeStyle = '#bae6fd';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, stageH + 0.5);
      ctx.lineTo(width, stageH + 0.5);
      ctx.stroke();

      const pad = 12;
      const boxY = chartTop + 2;
      const boxH = chartH - 8;
      drawRoundedRect(ctx, pad, boxY, width - pad * 2, boxH, 10);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.strokeStyle = '#e0f2fe';
      ctx.stroke();

      ctx.font = '700 11.5px "Hind Siliguri", "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = '#0f172a';
      ctx.textAlign = 'left';
      ctx.fillText(m2t.chartGunTitle, pad + 12, boxY + 20);

      const midX = width / 2;
      const barY = boxY + Math.round(boxH * 0.42);
      const barH = 24;
      const maxBarW = Math.min(width * 0.32, 200);
      const activeW = Math.max(24, Math.min(1, gunResults.bulletMomentum / 35) * maxBarW);

      drawRoundedRect(ctx, midX - activeW, barY, activeW, barH, 6);
      ctx.fillStyle = gs.fired ? '#e11d48' : 'rgba(225, 29, 72, 0.35)';
      ctx.fill();

      drawRoundedRect(ctx, midX, barY, activeW, barH, 6);
      ctx.fillStyle = gs.fired ? '#0284c7' : 'rgba(2, 132, 199, 0.35)';
      ctx.fill();

      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(midX, barY - 8);
      ctx.lineTo(midX, barY + barH + 8);
      ctx.stroke();

      ctx.font = '700 11px "JetBrains Mono", monospace';
      ctx.fillStyle = '#be123c';
      ctx.textAlign = 'right';
      ctx.fillText(`M·V = ${gunResults.gunMomentum.toFixed(2)}`, midX - activeW - 8, barY + 16);

      ctx.fillStyle = '#0369a1';
      ctx.textAlign = 'left';
      ctx.fillText(`+m·v = +${gunResults.bulletMomentum.toFixed(2)}`, midX + activeW + 8, barY + 16);

      ctx.font = '700 11px "JetBrains Mono", monospace';
      ctx.fillStyle = '#059669';
      ctx.textAlign = 'center';
      ctx.fillText(
        `P_net = 0.00 kg·m/s   |   E_bullet / E_gun = M_eff / m = ${gunResults.keRatio.toFixed(0)}×`,
        midX,
        boxY + boxH - 10
      );
    };

    const renderRealisticCannonScene = (
      ctx: CanvasRenderingContext2D,
      width: number,
      stageH: number,
      chartTop: number,
      chartH: number
    ) => {
      const cs = cannonSimRef.current;
      const remainingShells = totalShells - cs.shotsFired;
      const currentRemMass = cannonMass + remainingShells * shellMass;

      ctx.font = '600 11.5px "Hind Siliguri", "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = '#0f172a';
      ctx.textAlign = 'left';
      ctx.fillText(m2t.cannonStageTitle, 14, 20);

      // Live scrolling rail track so students FEEL the cannon rolling faster and faster backward!
      const railY = Math.round(stageH * 0.78);
      const trackL = 22;
      const trackR = width - 22;

      const railGrad = ctx.createLinearGradient(0, railY, 0, railY + 13);
      railGrad.addColorStop(0, '#f1f5f9');
      railGrad.addColorStop(0.5, '#cbd5e1');
      railGrad.addColorStop(1, '#64748b');
      drawRoundedRect(ctx, trackL, railY, trackR - trackL, 13, 3);
      ctx.fillStyle = railGrad;
      ctx.fill();
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Scrolling calibrated track sleepers / motion markers (moves right as cannon rolls left)
      ctx.save();
      ctx.beginPath();
      ctx.rect(trackL, railY, trackR - trackL, 26);
      ctx.clip();
      for (let tx = trackL - 48 + cs.trackScrollPx; tx < trackR + 48; tx += 48) {
        ctx.fillStyle = '#475569';
        ctx.fillRect(tx, railY + 13, 5, 7);
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(tx + 24, railY + 13);
        ctx.lineTo(tx + 24, railY + 18);
        ctx.stroke();
      }
      ctx.restore();

      // Speed wind-streak lines when rolling backward fast!
      const speedAbs = Math.abs(cs.currentVel);
      if (speedAbs > 0.2) {
        const streakAlpha = Math.min(0.45, speedAbs / 30);
        ctx.save();
        ctx.strokeStyle = `rgba(2, 132, 199, ${streakAlpha})`;
        ctx.lineWidth = 1.4;
        for (let i = 0; i < 5; i++) {
          const sy = 50 + i * 28;
          const sx = ((cs.trackScrollPx * (3.2 + i * 0.5) + i * 130) % (width - 80)) + 20;
          const slen = 18 + Math.min(48, speedAbs * 2.2);
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(sx + slen, sy);
          ctx.stroke();
        }
        ctx.restore();
      }

      // Cannon anchor position (centered-left, shifts slightly with momentary barrel recoil kick)
      const cx = Math.round(width * 0.38) - cs.barrelKickPx;
      const wheelR = 19;
      const wheelCy = railY - wheelR;

      // Ground shadow
      ctx.fillStyle = 'rgba(15, 23, 42, 0.16)';
      ctx.beginPath();
      ctx.ellipse(cx - 10, railY - 1, 78, 4.5, 0, 0, Math.PI * 2);
      ctx.fill();

      // 1) Heavy Naval / Field Artillery Oak & Iron Carriage Base
      const deckY = wheelCy - 8;
      const woodCarriageGrad = ctx.createLinearGradient(0, deckY - 18, 0, deckY + 8);
      woodCarriageGrad.addColorStop(0, '#92400e');
      woodCarriageGrad.addColorStop(1, '#451a03');

      // Stepped wooden carriage cheeks
      ctx.beginPath();
      ctx.moveTo(cx - 82, deckY + 6);
      ctx.lineTo(cx - 82, deckY - 12);
      ctx.lineTo(cx - 42, deckY - 12);
      ctx.lineTo(cx - 32, deckY - 26);
      ctx.lineTo(cx + 36, deckY - 26);
      ctx.lineTo(cx + 42, deckY + 6);
      ctx.closePath();
      ctx.fillStyle = woodCarriageGrad;
      ctx.fill();
      ctx.strokeStyle = '#291003';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Iron reinforcing straps & brass rivets on carriage
      ctx.fillStyle = '#334155';
      ctx.fillRect(cx - 78, deckY - 2, 118, 5);
      for (const rx of [cx - 70, cx - 44, cx - 10, cx + 24]) {
        ctx.beginPath();
        ctx.arc(rx, deckY + 0.5, 2, 0, Math.PI * 2);
        ctx.fillStyle = '#f59e0b';
        ctx.fill();
      }

      // 2) Onboard Iron Ammo Rack showing remaining cannonballs visibly emptying one by one!
      const rackLeftX = cx - 76;
      const rackY = deckY - 12;
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 2;
      ctx.strokeRect(rackLeftX, rackY - 14, 34, 14);
      for (let i = 0; i < remainingShells; i++) {
        const col = i % 4;
        const row = Math.floor(i / 4);
        const bx = rackLeftX + 6 + col * 7.5;
        const by = rackY - 4.5 - row * 7.2;
        const ballGrad = ctx.createRadialGradient(bx - 1.5, by - 1.5, 0.5, bx, by, 4);
        ballGrad.addColorStop(0, '#94a3b8');
        ballGrad.addColorStop(0.6, '#1e293b');
        ballGrad.addColorStop(1, '#020617');
        ctx.beginPath();
        ctx.arc(bx, by, 3.6, 0, Math.PI * 2);
        ctx.fillStyle = ballGrad;
        ctx.fill();
      }

      // 3) Realistic Tapered Cast-Iron Cannon Barrel with Bronze Reinforcing Rings!
      const barrelY = deckY - 36;
      const barrelBackX = cx - 34;
      const barrelFrontX = cx + 76;

      // Cascabel knob at breech
      ctx.beginPath();
      ctx.arc(barrelBackX - 7, barrelY, 6, 0, Math.PI * 2);
      ctx.fillStyle = '#1e293b';
      ctx.fill();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // Main tapered iron barrel body
      const barrelGrad = ctx.createLinearGradient(0, barrelY - 16, 0, barrelY + 16);
      barrelGrad.addColorStop(0, '#64748b');
      barrelGrad.addColorStop(0.28, '#334155');
      barrelGrad.addColorStop(0.75, '#0f172a');
      barrelGrad.addColorStop(1, '#020617');

      ctx.beginPath();
      ctx.moveTo(barrelBackX, barrelY - 16);
      ctx.lineTo(barrelFrontX, barrelY - 10);
      // Flared muzzle swell
      ctx.lineTo(barrelFrontX + 8, barrelY - 13);
      ctx.lineTo(barrelFrontX + 11, barrelY - 11);
      ctx.lineTo(barrelFrontX + 11, barrelY + 11);
      ctx.lineTo(barrelFrontX + 8, barrelY + 13);
      ctx.lineTo(barrelFrontX, barrelY + 10);
      ctx.lineTo(barrelBackX, barrelY + 16);
      ctx.closePath();
      ctx.fillStyle = barrelGrad;
      ctx.fill();
      ctx.strokeStyle = '#020617';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      // Specular metallic highlight ridge along top of barrel
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.35)';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(barrelBackX + 6, barrelY - 9);
      ctx.lineTo(barrelFrontX - 2, barrelY - 5.5);
      ctx.stroke();

      // Decorative Bronze Reinforcing Bands
      ctx.fillStyle = '#d97706';
      ctx.fillRect(barrelBackX + 4, barrelY - 16.5, 5, 33);
      ctx.fillRect(cx + 12, barrelY - 13.8, 4.5, 27.6);
      ctx.fillRect(barrelFrontX - 4, barrelY - 11, 4, 22);

      // Steel Trunnion Axle Pin mounting barrel to carriage
      ctx.beginPath();
      ctx.arc(cx + 2, barrelY + 6, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = '#94a3b8';
      ctx.fill();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      // 4) Large Rotating Spoked Artillery Wheels (Spinning faster backward after each shot!)
      for (const wx of [cx - 56, cx + 20]) {
        // Outer iron tire rim
        ctx.beginPath();
        ctx.arc(wx, wheelCy, wheelR, 0, Math.PI * 2);
        ctx.fillStyle = '#1e293b';
        ctx.fill();
        // Wooden felloe ring
        ctx.beginPath();
        ctx.arc(wx, wheelCy, wheelR - 3.2, 0, Math.PI * 2);
        ctx.fillStyle = '#b45309';
        ctx.fill();
        // Inner open cutaway
        ctx.beginPath();
        ctx.arc(wx, wheelCy, wheelR - 7, 0, Math.PI * 2);
        ctx.fillStyle = '#eef7ff';
        ctx.fill();
        // 8 rotating oak spokes
        ctx.strokeStyle = '#78350f';
        ctx.lineWidth = 2.2;
        for (let s = 0; s < 8; s++) {
          const ang = cs.wheelAngle + (s * Math.PI * 2) / 8;
          ctx.beginPath();
          ctx.moveTo(wx, wheelCy);
          ctx.lineTo(
            wx + Math.cos(ang) * (wheelR - 5),
            wheelCy + Math.sin(ang) * (wheelR - 5)
          );
          ctx.stroke();
        }
        // Brass center hubcap
        ctx.beginPath();
        ctx.arc(wx, wheelCy, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = '#f59e0b';
        ctx.fill();
        ctx.strokeStyle = '#451a03';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }

      const muzzleX = barrelFrontX + 12;
      const muzzleY = barrelY;

      // Muzzle Flash, Smoke Clouds, Sparks & Flying Cannonballs!
      if (cs.flashAlpha > 0.02) {
        ctx.save();
        const r = 24 + (1 - cs.flashAlpha) * 34;
        const grad = ctx.createRadialGradient(muzzleX + 10, muzzleY, 3, muzzleX + 14, muzzleY, r);
        grad.addColorStop(0, `rgba(255, 255, 240, ${cs.flashAlpha})`);
        grad.addColorStop(0.45, `rgba(249, 115, 22, ${cs.flashAlpha * 0.92})`);
        grad.addColorStop(1, 'rgba(220, 38, 38, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(muzzleX + 10, muzzleY, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      for (const sm of cs.smokeClouds) {
        ctx.beginPath();
        ctx.arc(muzzleX + sm.x, muzzleY + sm.y, sm.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(100, 116, 139, ${sm.alpha * 0.45})`;
        ctx.fill();
      }

      for (const sp of cs.sparks) {
        ctx.beginPath();
        ctx.arc(muzzleX + sp.x, muzzleY + sp.y, 2.2 * sp.life, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(251, 146, 60, ${sp.life})`;
        ctx.fill();
      }

      for (const sh of cs.shells) {
        // Fiery trail
        if (sh.trail.length > 1) {
          ctx.beginPath();
          for (let i = 0; i < sh.trail.length; i++) {
            const pt = sh.trail[i];
            if (i === 0) ctx.moveTo(muzzleX + pt.x, muzzleY + pt.y);
            else ctx.lineTo(muzzleX + pt.x, muzzleY + pt.y);
          }
          ctx.strokeStyle = 'rgba(249, 115, 22, 0.55)';
          ctx.lineWidth = 4;
          ctx.lineCap = 'round';
          ctx.stroke();
        }
        // Dark cast-iron cannonball with specular highlight + glowing fuse spark
        const sx = muzzleX + sh.x;
        const sy = muzzleY + sh.y;
        const bGrad = ctx.createRadialGradient(sx - 3, sy - 3, 1.5, sx, sy, 9.5);
        bGrad.addColorStop(0, '#94a3b8');
        bGrad.addColorStop(0.45, '#1e293b');
        bGrad.addColorStop(1, '#020617');
        ctx.beginPath();
        ctx.arc(sx, sy, 9.5, 0, Math.PI * 2);
        ctx.fillStyle = bGrad;
        ctx.fill();
        // Fuse spark glow
        ctx.beginPath();
        ctx.arc(sx - 7, sy - 6, 3.2, 0, Math.PI * 2);
        ctx.fillStyle = '#facc15';
        ctx.fill();
      }

      // Live Cumulative Backward Velocity Vector Arrow (grows longer with every shot!)
      const vecY = barrelY - 36;
      if (speedAbs > 0.01) {
        const maxVecPx = Math.min(140, cx - 28);
        const vecPx = Math.max(
          26,
          (speedAbs / Math.max(1, cannonSeries.maxAbsVelocity)) * maxVecPx
        );
        drawVectorArrow(ctx, cx, vecY, cx - vecPx, vecY, '#e11d48', 3.8, 12);
        ctx.font = '700 11.5px "JetBrains Mono", monospace';
        ctx.fillStyle = '#be123c';
        ctx.textAlign = 'center';
        ctx.fillText(
          `V = ${cs.currentVel.toFixed(2)} m/s`,
          cx - vecPx * 0.5,
          vecY - 12
        );
      } else {
        ctx.font = '600 11px "JetBrains Mono", monospace';
        ctx.fillStyle = '#64748b';
        ctx.textAlign = 'center';
        ctx.fillText('V = 0.00 m/s', cx, vecY - 6);
      }

      // Remaining mass & ammo count under cannon
      ctx.font = '700 10.5px "JetBrains Mono", monospace';
      ctx.fillStyle = '#0f172a';
      ctx.textAlign = 'center';
      ctx.fillText(
        `M_rem = ${currentRemMass} kg (${remainingShells}/${totalShells} shells)`,
        cx - 12,
        railY + 29
      );

      // ===== SIMULTANEOUS BOTTOM STEP-LADDER BAR CHART: CUMULATIVE BACKWARD SPEED PER SHOT =====
      ctx.strokeStyle = '#bae6fd';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, stageH + 0.5);
      ctx.lineTo(width, stageH + 0.5);
      ctx.stroke();

      const pad = 12;
      const boxY = chartTop + 2;
      const boxH = chartH - 8;
      drawRoundedRect(ctx, pad, boxY, width - pad * 2, boxH, 10);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.strokeStyle = '#e0f2fe';
      ctx.stroke();

      ctx.font = '700 11.5px "Hind Siliguri", "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = '#0f172a';
      ctx.textAlign = 'left';
      ctx.fillText(m2t.chartCannonTitle, pad + 12, boxY + 18);

      const plotL = pad + 26;
      const plotR = width - pad - 18;
      const plotT = boxY + 32;
      const plotB = boxY + boxH - 22;
      const plotW = Math.max(120, plotR - plotL);
      const plotH = Math.max(36, plotB - plotT);

      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(plotL, plotB);
      ctx.lineTo(plotR, plotB);
      ctx.stroke();

      const n = cannonSeries.steps.length;
      const colSpan = plotW / Math.max(1, n);
      const barW = Math.min(48, colSpan * 0.62);
      const maxV = Math.max(1, cannonSeries.maxAbsVelocity) * 1.15;

      cannonSeries.steps.forEach((step, idx) => {
        const bx = plotL + colSpan * idx + (colSpan - barW) / 2;
        const absV = Math.abs(step.velocityAfter);
        const bh = Math.max(5, (absV / maxV) * plotH);
        const fired = idx < cs.shotsFired;
        const isLatest = idx === cs.shotsFired - 1;

        drawRoundedRect(ctx, bx, plotB - bh, barW, bh, 5);
        ctx.fillStyle = isLatest
          ? '#e11d48'
          : fired
          ? '#059669'
          : 'rgba(148, 163, 184, 0.25)';
        ctx.fill();

        if (fired) {
          ctx.font = '700 10px "JetBrains Mono", monospace';
          ctx.fillStyle = isLatest ? '#be123c' : '#0f172a';
          ctx.textAlign = 'center';
          ctx.fillText(`${absV.toFixed(1)}`, bx + barW / 2, plotB - bh - 5);
        }

        ctx.font = '600 10px "JetBrains Mono", monospace';
        ctx.fillStyle = fired ? '#0f172a' : '#94a3b8';
        ctx.textAlign = 'center';
        ctx.fillText(`#${step.shotIndex}`, bx + barW / 2, boxY + boxH - 6);
      });
    };

    const renderRealisticTrolleyScene = (
      ctx: CanvasRenderingContext2D,
      width: number,
      stageH: number,
      chartTop: number,
      chartH: number
    ) => {
      const ts = trolleySimRef.current;

      ctx.font = '600 11.5px "Hind Siliguri", "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = '#0f172a';
      ctx.textAlign = 'left';
      ctx.fillText(m2t.trolleyStageTitle, 14, 20);

      const padX = 28;
      const trackLeft = padX;
      const trackRight = width - padX;
      const trackW = trackRight - trackLeft;
      const trackY = Math.round(stageH * 0.81);
      const mToPx = (m: number) => trackLeft + (m / TROLLEY_TRACK_MAX) * trackW;

      const hopperCx = mToPx(HOPPER_X_M);
      const hopperTopY = 28;
      const hopperBottomY = 88;

      // Industrial Overhead Steel Support Beams
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(hopperCx - 48, hopperTopY - 4);
      ctx.lineTo(hopperCx + 48, hopperTopY - 4);
      ctx.moveTo(hopperCx - 30, 0);
      ctx.lineTo(hopperCx - 30, hopperTopY);
      ctx.moveTo(hopperCx + 30, 0);
      ctx.lineTo(hopperCx + 30, hopperTopY);
      ctx.stroke();

      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(217, 119, 6, 0.45)';
      ctx.beginPath();
      ctx.moveTo(hopperCx, hopperBottomY);
      ctx.lineTo(hopperCx, trackY - 38);
      ctx.stroke();
      ctx.restore();

      // Metallic Riveted Silo Hopper Funnel
      const hopGrad = ctx.createLinearGradient(hopperCx - 36, 0, hopperCx + 36, 0);
      hopGrad.addColorStop(0, '#94a3b8');
      hopGrad.addColorStop(0.4, '#e2e8f0');
      hopGrad.addColorStop(1, '#64748b');
      ctx.beginPath();
      ctx.moveTo(hopperCx - 38, hopperTopY);
      ctx.lineTo(hopperCx + 38, hopperTopY);
      ctx.lineTo(hopperCx + 22, hopperBottomY);
      ctx.lineTo(hopperCx - 22, hopperBottomY);
      ctx.closePath();
      ctx.fillStyle = hopGrad;
      ctx.fill();
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Hydraulic Chute Doors
      const hatchOpen = ts.dropState !== 'waiting' ? 0.92 : 0;
      ctx.save();
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(hopperCx - 22, hopperBottomY);
      ctx.lineTo(
        hopperCx - 22 + Math.cos(hatchOpen * 1.1) * 19,
        hopperBottomY + Math.sin(hatchOpen * 1.1) * 19
      );
      ctx.moveTo(hopperCx + 22, hopperBottomY);
      ctx.lineTo(
        hopperCx + 22 - Math.cos(hatchOpen * 1.1) * 19,
        hopperBottomY + Math.sin(hatchOpen * 1.1) * 19
      );
      ctx.stroke();
      ctx.restore();

      ctx.font = '600 10px "Hind Siliguri", "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = '#334155';
      ctx.textAlign = 'left';
      ctx.fillText(m2t.hopperLabel, hopperCx + 44, hopperTopY + 18);

      // Machined Steel Rail Track
      const railGrad = ctx.createLinearGradient(0, trackY, 0, trackY + 12);
      railGrad.addColorStop(0, '#f1f5f9');
      railGrad.addColorStop(0.5, '#cbd5e1');
      railGrad.addColorStop(1, '#64748b');
      drawRoundedRect(ctx, trackLeft - 8, trackY, trackW + 16, 12, 3);
      ctx.fillStyle = railGrad;
      ctx.fill();
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Realistic Steel Flatbed Rail Trolley
      const trolleyCx = mToPx(ts.trolleyX);
      const trolleyW = 114;
      const trolleyH = 36;
      const trolleyTopY = trackY - trolleyH - 13;

      // Ground shadow
      ctx.fillStyle = 'rgba(15, 23, 42, 0.15)';
      ctx.beginPath();
      ctx.ellipse(trolleyCx, trackY - 0.5, trolleyW * 0.48, 3.5, 0, 0, Math.PI * 2);
      ctx.fill();

      // Rotating spoked steel rail wheels
      for (const wx of [trolleyCx - 36, trolleyCx + 36]) {
        const wy = trackY - 8.5;
        ctx.beginPath();
        ctx.arc(wx, wy, 8.5, 0, Math.PI * 2);
        ctx.fillStyle = '#0f172a';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(wx, wy, 5.8, 0, Math.PI * 2);
        ctx.fillStyle = '#cbd5e1';
        ctx.fill();
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 1.4;
        for (let s = 0; s < 4; s++) {
          const ang = ts.wheelAngle + (s * Math.PI) / 2;
          ctx.beginPath();
          ctx.moveTo(wx, wy);
          ctx.lineTo(wx + Math.cos(ang) * 5.2, wy + Math.sin(ang) * 5.2);
          ctx.stroke();
        }
      }

      // Metallic blue flatbed rail car chassis + side guard rails
      const cartGrad = ctx.createLinearGradient(0, trolleyTopY, 0, trolleyTopY + trolleyH);
      cartGrad.addColorStop(0, '#38bdf8');
      cartGrad.addColorStop(0.5, '#0284c7');
      cartGrad.addColorStop(1, '#0c4a6e');
      drawRoundedRect(ctx, trolleyCx - trolleyW / 2, trolleyTopY + 14, trolleyW, trolleyH - 14, 5);
      ctx.fillStyle = cartGrad;
      ctx.fill();
      ctx.strokeStyle = '#0c4a6e';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      // Reinforced end bulkheads
      drawRoundedRect(ctx, trolleyCx - trolleyW / 2, trolleyTopY, 10, trolleyH - 4, 3);
      ctx.fill();
      ctx.stroke();
      drawRoundedRect(ctx, trolleyCx + trolleyW / 2 - 10, trolleyTopY, 10, trolleyH - 4, 3);
      ctx.fill();
      ctx.stroke();

      // Realistic Woven Burlap Sandbag with tied neck & squash-on-impact!
      const squashFactor = ts.bagSquash * 0.22;
      const bagW = (48 + sandbagMass * 0.7) * (1 + squashFactor);
      const bagH = (26 + sandbagMass * 0.4) * (1 - squashFactor);
      let bagCx = hopperCx;
      let bagBottomY = hopperBottomY - 4;

      if (ts.dropState === 'falling') {
        bagCx = hopperCx;
        const startY = hopperBottomY + 8;
        const targetY = trolleyTopY + 15;
        bagBottomY = startY + ts.bagY * (targetY - startY);
      } else if (ts.dropState === 'landed') {
        bagCx = trolleyCx;
        bagBottomY = trolleyTopY + 15;
      }

      const drawRealisticSandbag = (cx: number, bottomY: number) => {
        const bx = cx - bagW / 2;
        const by = bottomY - bagH;
        const sackGrad = ctx.createRadialGradient(cx - 6, by + bagH * 0.35, 3, cx, by + bagH * 0.5, bagW * 0.7);
        sackGrad.addColorStop(0, '#fde68a');
        sackGrad.addColorStop(0.5, '#d97706');
        sackGrad.addColorStop(1, '#92400e');

        // Plump burlap sack silhouette
        ctx.beginPath();
        ctx.moveTo(cx - bagW * 0.22, by + 2);
        ctx.quadraticCurveTo(bx - 3, by + bagH * 0.55, bx + 4, bottomY);
        ctx.lineTo(bx + bagW - 4, bottomY);
        ctx.quadraticCurveTo(bx + bagW + 3, by + bagH * 0.55, cx + bagW * 0.22, by + 2);
        ctx.closePath();
        ctx.fillStyle = sackGrad;
        ctx.fill();
        ctx.strokeStyle = '#78350f';
        ctx.lineWidth = 1.4;
        ctx.stroke();

        // Tied top neck & twine cord
        ctx.fillStyle = '#b45309';
        ctx.beginPath();
        ctx.moveTo(cx - 7, by + 3);
        ctx.lineTo(cx - 10, by - 4);
        ctx.lineTo(cx + 10, by - 4);
        ctx.lineTo(cx + 7, by + 3);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#451a03';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(cx - 8, by + 2);
        ctx.lineTo(cx + 8, by + 2);
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.font = '700 10.5px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.fillText(`m₂=${sandbagMass}kg`, cx, bottomY - bagH * 0.34);
      };

      drawRealisticSandbag(bagCx, bagBottomY);

      ctx.fillStyle = '#ffffff';
      ctx.font = '700 11px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(
        ts.dropState === 'landed'
          ? `m₁+m₂ = ${trolleyResults.combinedMass} kg`
          : `m₁ = ${trolleyMass} kg`,
        trolleyCx,
        trolleyTopY + 28
      );

      for (const d of ts.dustPuffs) {
        ctx.beginPath();
        ctx.arc(trolleyCx + d.x, trolleyTopY + 12 + d.y, 4 * d.life, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(180, 83, 9, ${d.life * 0.65})`;
        ctx.fill();
      }

      const activeV = ts.dropState === 'landed' ? trolleyResults.finalVelocity : trolleySpeed;
      const vLen = Math.max(20, (activeV / 15) * 90);
      const pLen = Math.max(32, (trolleyResults.pInitial / 260) * 110);

      const vArrowY = trolleyTopY - (ts.dropState === 'landed' ? bagH + 14 : 18);
      drawVectorArrow(ctx, trolleyCx, vArrowY, trolleyCx + vLen, vArrowY, '#059669', 3.2, 10);
      ctx.font = '700 10.5px "JetBrains Mono", monospace';
      ctx.fillStyle = '#047857';
      ctx.textAlign = 'left';
      ctx.fillText(
        `${ts.dropState === 'landed' ? 'v' : 'u₁'} = ${activeV.toFixed(2)} m/s`,
        trolleyCx + vLen + 8,
        vArrowY + 4
      );

      const pArrowY = vArrowY - 20;
      drawVectorArrow(ctx, trolleyCx, pArrowY, trolleyCx + pLen, pArrowY, '#0284c7', 3.2, 10);
      ctx.fillStyle = '#0369a1';
      ctx.fillText(`Pₓ = ${trolleyResults.pInitial.toFixed(1)} kg·m/s`, trolleyCx + pLen + 8, pArrowY + 4);

      // ===== SIMULTANEOUS BOTTOM HORIZONTAL MOMENTUM VS SPEED BARS =====
      ctx.strokeStyle = '#bae6fd';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, stageH + 0.5);
      ctx.lineTo(width, stageH + 0.5);
      ctx.stroke();

      const pad = 12;
      const boxY = chartTop + 2;
      const boxH = chartH - 8;
      drawRoundedRect(ctx, pad, boxY, width - pad * 2, boxH, 10);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.strokeStyle = '#e0f2fe';
      ctx.stroke();

      ctx.font = '700 11.5px "Hind Siliguri", "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = '#0f172a';
      ctx.textAlign = 'left';
      ctx.fillText(m2t.chartTrolleyTitle, pad + 12, boxY + 20);

      const barStartX = pad + 14;
      const maxTrackW = Math.max(120, width - pad * 2 - 195);
      const row1Y = boxY + Math.round(boxH * 0.34);
      const row2Y = boxY + Math.round(boxH * 0.66);

      ctx.fillStyle = '#e0f2fe';
      drawRoundedRect(ctx, barStartX, row1Y, maxTrackW, 18, 5);
      ctx.fill();
      const momBarW = Math.max(24, Math.min(1, trolleyResults.pInitial / 300) * maxTrackW);
      drawRoundedRect(ctx, barStartX, row1Y, momBarW, 18, 5);
      ctx.fillStyle = '#0284c7';
      ctx.fill();
      ctx.font = '700 10.5px "JetBrains Mono", monospace';
      ctx.fillStyle = '#0369a1';
      ctx.textAlign = 'left';
      ctx.fillText(
        `Pₓ = ${trolleyResults.pInitial.toFixed(1)} kg·m/s (Constant)`,
        barStartX + maxTrackW + 10,
        row1Y + 13
      );

      ctx.fillStyle = '#ecfdf5';
      drawRoundedRect(ctx, barStartX, row2Y, maxTrackW, 18, 5);
      ctx.fill();
      const uBarW = Math.max(20, (trolleySpeed / 15) * maxTrackW);
      const vBarW = Math.max(14, (trolleyResults.finalVelocity / 15) * maxTrackW);
      drawRoundedRect(ctx, barStartX, row2Y, uBarW, 18, 5);
      ctx.fillStyle = 'rgba(16, 185, 129, 0.25)';
      ctx.fill();
      drawRoundedRect(
        ctx,
        barStartX,
        row2Y,
        ts.dropState === 'landed' ? vBarW : uBarW,
        18,
        5
      );
      ctx.fillStyle = '#059669';
      ctx.fill();
      ctx.fillStyle = '#047857';
      ctx.fillText(
        `u₁=${trolleySpeed.toFixed(1)} → v=${trolleyResults.finalVelocity.toFixed(2)} m/s`,
        barStartX + maxTrackW + 10,
        row2Y + 13
      );
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [
    mode,
    timeScale,
    bulletMassG,
    bulletSpeed,
    rifleMass,
    shoulderBraced,
    gunResults,
    cannonMass,
    shellMass,
    shellRelSpeed,
    totalShells,
    cannonSeries,
    trolleyMass,
    trolleySpeed,
    sandbagMass,
    trolleyResults,
    m2t,
  ]);

  const latestCannonStep =
    cannonShotsUI > 0 ? cannonSeries.steps[cannonShotsUI - 1] : null;
  const remainingCannonShells = totalShells - cannonShotsUI;
  const currentCannonRemMass = cannonMass + remainingCannonShells * shellMass;

  return (
    <div className="flex flex-col lg:flex-row gap-3.5 flex-1 min-h-0">
      {/* LEFT VERTICAL CONTROL DOCK (340px fixed, internally scrollable) */}
      <aside className="w-full lg:w-[340px] shrink-0 bg-white/95 backdrop-blur-sm border border-sky-200 shadow-sm rounded-2xl p-3.5 flex flex-col gap-3.5 lab-scroll lg:overflow-y-auto lg:h-full">
        <div className="border-b border-sky-100 pb-2">
          <h2 className="text-[14.5px] font-bold text-slate-950">{m2t.controlsTitle}</h2>
        </div>

        {/* 3-Way Scenario Switcher: Rifle | Repeating Cannon | Trolley Drop */}
        <div className="space-y-1.5">
          <p className="text-xs font-bold text-slate-700">{m2t.scenarioSwitcher}</p>
          <div className="grid grid-cols-3 gap-1 p-1 bg-sky-50 border border-sky-200 rounded-xl">
            <button
              type="button"
              onClick={() => setMode('gun')}
              className={`inline-flex items-center justify-center gap-1 py-2 px-1.5 rounded-lg text-[11.5px] font-bold transition cursor-pointer ${
                mode === 'gun'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-700 hover:bg-white'
              }`}
            >
              <Crosshair className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{m2t.gunScenario}</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('cannon')}
              className={`inline-flex items-center justify-center gap-1 py-2 px-1.5 rounded-lg text-[11.5px] font-bold transition cursor-pointer ${
                mode === 'cannon'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-700 hover:bg-white'
              }`}
            >
              <Flame className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{m2t.cannonScenario}</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('trolley')}
              className={`inline-flex items-center justify-center gap-1 py-2 px-1.5 rounded-lg text-[11.5px] font-bold transition cursor-pointer ${
                mode === 'trolley'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-700 hover:bg-white'
              }`}
            >
              <Package className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{m2t.trolleyScenario}</span>
            </button>
          </div>
        </div>

        {/* Action Trigger + Reset */}
        {mode === 'gun' && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleFireBullet}
              className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99] text-white font-bold text-sm transition cursor-pointer shadow-sm"
            >
              <Crosshair className="w-4 h-4" />
              <span>{m2t.fireBullet}</span>
            </button>
            <button
              type="button"
              onClick={resetGun}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-sky-50 hover:bg-sky-100 border border-sky-200 text-slate-800 font-semibold text-sm transition cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              <span>{t.reset}</span>
            </button>
          </div>
        )}

        {mode === 'cannon' && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleFireCannonShell}
              className={`flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl active:scale-[0.99] text-white font-bold text-sm transition cursor-pointer shadow-sm ${
                remainingCannonShells > 0
                  ? 'bg-emerald-600 hover:bg-emerald-700'
                  : 'bg-sky-600 hover:bg-sky-700'
              }`}
            >
              <Flame className="w-4 h-4" />
              <span>
                {remainingCannonShells > 0
                  ? `${m2t.fireCannon} (${remainingCannonShells})`
                  : m2t.reloadCannon}
              </span>
            </button>
            <button
              type="button"
              onClick={resetCannon}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-sky-50 hover:bg-sky-100 border border-sky-200 text-slate-800 font-semibold text-sm transition cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              <span>{t.reset}</span>
            </button>
          </div>
        )}

        {mode === 'trolley' && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleStartTrolley}
              className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99] text-white font-bold text-sm transition cursor-pointer shadow-sm"
            >
              <Play className="w-4 h-4" />
              <span>{m2t.startTrolley}</span>
            </button>
            <button
              type="button"
              onClick={() => resetTrolley(trolleySpeed)}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-sky-50 hover:bg-sky-100 border border-sky-200 text-slate-800 font-semibold text-sm transition cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              <span>{t.reset}</span>
            </button>
          </div>
        )}

        {/* Slow-motion playback */}
        <div className="flex items-center justify-between gap-2 bg-sky-50/70 rounded-xl px-3 py-1.5 border border-sky-100">
          <span className="text-xs font-semibold text-slate-700">{t.slowMo}</span>
          <div className="flex items-center gap-1">
            {[0.25, 0.5, 1.0].map((spd) => (
              <button
                key={spd}
                type="button"
                onClick={() => setTimeScale(spd)}
                className={`px-2.5 py-1 rounded-lg font-mono-num text-xs font-bold transition cursor-pointer ${
                  timeScale === spd
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'bg-white text-slate-700 hover:bg-sky-100 border border-sky-200'
                }`}
              >
                {spd}x
              </button>
            ))}
          </div>
        </div>

        {/* Mode-specific Progressive Sliders */}
        {mode === 'gun' && (
          <div className="space-y-3.5 pt-0.5">
            <ProgressiveSlider
              id="m2-bullet-mass"
              label={m2t.bulletMass}
              value={bulletMassG}
              min={10}
              max={100}
              step={5}
              unit="g"
              secondaryValue={`${(bulletMassG / 1000).toFixed(3)} kg`}
              onChange={setBulletMassG}
            />
            <ProgressiveSlider
              id="m2-bullet-speed"
              label={m2t.bulletSpeed}
              value={bulletSpeed}
              min={100}
              max={600}
              step={10}
              unit="m/s"
              onChange={setBulletSpeed}
            />
            <ProgressiveSlider
              id="m2-rifle-mass"
              label={m2t.rifleMass}
              value={rifleMass}
              min={2}
              max={10}
              step={0.5}
              decimals={1}
              unit="kg"
              onChange={setRifleMass}
            />

            <button
              type="button"
              onClick={() => setShoulderBraced((prev) => !prev)}
              className={`w-full p-2.5 rounded-xl border text-left transition cursor-pointer flex items-start gap-2.5 ${
                shoulderBraced
                  ? 'bg-emerald-50 border-emerald-500 text-emerald-950'
                  : 'bg-sky-50/60 border-sky-200 text-slate-800 hover:bg-sky-100/60'
              }`}
            >
              <div
                className={`mt-0.5 w-9 h-5 rounded-full transition-colors relative shrink-0 ${
                  shoulderBraced ? 'bg-emerald-600' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
                    shoulderBraced ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </div>
              <div className="space-y-0.5">
                <div className="text-xs font-bold leading-snug">{m2t.shoulderBrace}</div>
                <div className="text-[11px] text-slate-600">
                  {shoulderBraced ? m2t.shoulderActive : m2t.shoulderFree}
                </div>
              </div>
            </button>
          </div>
        )}

        {mode === 'cannon' && (
          <div className="space-y-3.5 pt-0.5">
            <ProgressiveSlider
              id="m2-cannon-mass"
              label={m2t.cannonMass}
              value={cannonMass}
              min={100}
              max={500}
              step={20}
              unit="kg"
              onChange={setCannonMass}
            />
            <ProgressiveSlider
              id="m2-shell-mass"
              label={m2t.shellMass}
              value={shellMass}
              min={5}
              max={30}
              step={1}
              unit="kg"
              onChange={setShellMass}
            />
            <ProgressiveSlider
              id="m2-shell-speed"
              label={m2t.shellSpeed}
              value={shellRelSpeed}
              min={30}
              max={120}
              step={5}
              unit="m/s"
              onChange={setShellRelSpeed}
            />
            <ProgressiveSlider
              id="m2-shell-count"
              label={m2t.shellCount}
              value={totalShells}
              min={3}
              max={8}
              step={1}
              unit=""
              onChange={setTotalShells}
            />
          </div>
        )}

        {mode === 'trolley' && (
          <div className="space-y-3.5 pt-0.5">
            <ProgressiveSlider
              id="m2-trolley-mass"
              label={m2t.trolleyMass}
              value={trolleyMass}
              min={2}
              max={20}
              step={1}
              unit="kg"
              onChange={setTrolleyMass}
            />
            <ProgressiveSlider
              id="m2-trolley-speed"
              label={m2t.trolleySpeed}
              value={trolleySpeed}
              min={2}
              max={15}
              step={0.5}
              decimals={1}
              unit="m/s"
              onChange={setTrolleySpeed}
            />
            <ProgressiveSlider
              id="m2-sandbag-mass"
              label={m2t.sandbagMass}
              value={sandbagMass}
              min={1}
              max={20}
              step={1}
              unit="kg"
              onChange={setSandbagMass}
            />
          </div>
        )}
      </aside>

      {/* CENTER CANVAS STAGE (Simultaneous Apparatus + Live Bar Chart) */}
      <section className="flex-1 min-w-0 bg-white/95 backdrop-blur-sm border border-sky-200 shadow-sm rounded-2xl p-3 flex flex-col lg:h-full min-h-[520px] lg:min-h-0">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 pb-2 border-b border-sky-100 shrink-0">
          <span className="font-mono-num text-xs font-bold text-slate-800">
            {mode === 'gun'
              ? '0 = M·V + m·v  ⇒  V = −(m·v) / M'
              : mode === 'cannon'
              ? 'V_k = V_{k−1} − (m·v_rel) / M_rem'
              : 'm₁u₁ = (m₁ + m₂)v  ⇒  v = m₁u₁ / (m₁ + m₂)'}
          </span>
          <span className="text-xs font-bold text-emerald-700 inline-flex items-center gap-1">
            <CheckCircle2 className="w-3.5 h-3.5" />
            {mode === 'gun'
              ? gunFiredUI
                ? m2t.firedStatus
                : m2t.readyToFire
              : mode === 'cannon'
              ? cannonShotsUI === 0
                ? m2t.readyCannon
                : remainingCannonShells === 0
                ? m2t.cannonEmpty
                : m2t.firingCannon
              : trolleyPhaseUI === 'loaded'
              ? m2t.loadedStatus
              : trolleyPhaseUI === 'gliding'
              ? m2t.glidingStatus
              : m2t.readyTrolley}
          </span>
        </div>

        <div className="relative flex-1 min-h-[450px] lg:min-h-0 mt-2 rounded-xl overflow-hidden border border-sky-100 bg-sky-50/30">
          <canvas ref={canvasRef} className="w-full h-full block" />
        </div>
      </section>

      {/* RIGHT TELEMETRY PANEL (330px fixed, internally scrollable) */}
      <aside className="w-full xl:w-[330px] lg:w-[300px] shrink-0 bg-white/95 backdrop-blur-sm border border-sky-200 shadow-sm rounded-2xl p-3.5 flex flex-col gap-3.5 lab-scroll lg:overflow-y-auto lg:h-full">
        <div className="border-b border-sky-100 pb-2">
          <h2 className="text-[14.5px] font-bold text-slate-950">{m2t.telemetryTitle}</h2>
        </div>

        {mode === 'gun' && (
          <>
            <div className="bg-sky-50/80 border border-sky-200 rounded-xl p-3 space-y-2">
              <div className="text-xs font-bold text-slate-700">{m2t.recoilVelocity}</div>
              <div className="flex items-baseline gap-1.5">
                <span className="font-mono-num text-3xl font-extrabold text-rose-600">
                  {gunResults.recoilVelocity.toFixed(2)}
                </span>
                <span className="font-mono-num text-xs font-semibold text-slate-500">m/s</span>
              </div>
              <div className="flex items-center justify-between text-xs pt-1 border-t border-sky-200/70">
                <span className="text-slate-600">{m2t.effectiveMass}</span>
                <span className="font-mono-num font-bold text-emerald-700">
                  {gunResults.effectiveMass.toFixed(1)} kg
                </span>
              </div>
            </div>

            <div className="border border-sky-200 rounded-xl p-3 space-y-2">
              <div className="flex items-baseline justify-between text-xs">
                <span className="text-slate-600">{m2t.bulletMomentum}</span>
                <span className="font-mono-num font-bold text-sky-700">
                  +{gunResults.bulletMomentum.toFixed(2)} kg·m/s
                </span>
              </div>
              <div className="flex items-baseline justify-between text-xs">
                <span className="text-slate-600">{m2t.gunMomentum}</span>
                <span className="font-mono-num font-bold text-rose-600">
                  {gunResults.gunMomentum.toFixed(2)} kg·m/s
                </span>
              </div>
              <div className="flex items-baseline justify-between text-xs pt-2 border-t border-sky-100">
                <span className="font-bold text-slate-800">{m2t.netMomentum}</span>
                <span className="font-mono-num font-bold text-emerald-700">0.00 kg·m/s</span>
              </div>
            </div>

            <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3 space-y-2">
              <div className="text-xs font-bold text-emerald-950">{m2t.keRatio}</div>
              <div className="flex items-baseline justify-between">
                <span className="font-mono-num text-2xl font-extrabold text-emerald-700">
                  {gunResults.keRatio.toFixed(0)} : 1
                </span>
                <span className="font-mono-num text-xs text-slate-600">= M_eff / m</span>
              </div>
              <div className="grid grid-cols-2 gap-2 pt-1 text-[11px]">
                <div className="bg-white rounded-lg p-2 border border-emerald-100">
                  <div className="text-slate-500">{m2t.bulletKe}</div>
                  <div className="font-mono-num font-bold text-sky-700 mt-0.5">
                    {gunResults.bulletKe.toFixed(1)} J
                  </div>
                </div>
                <div className="bg-white rounded-lg p-2 border border-emerald-100">
                  <div className="text-slate-500">{m2t.gunKe}</div>
                  <div className="font-mono-num font-bold text-rose-600 mt-0.5">
                    {gunResults.gunKe.toFixed(2)} J
                  </div>
                </div>
              </div>
            </div>

            <div className="flex items-start gap-2 text-xs text-slate-700 bg-sky-50 border border-sky-200 rounded-xl p-3 leading-relaxed">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>{m2t.shoulderTip}</span>
            </div>
          </>
        )}

        {mode === 'cannon' && (
          <>
            <div className="bg-sky-50/80 border border-sky-200 rounded-xl p-3 space-y-2">
              <div className="flex items-center justify-between text-xs font-bold text-slate-700">
                <span>{m2t.cannonVel}</span>
                <span className="font-mono-num text-emerald-700">
                  {cannonShotsUI} / {totalShells}
                </span>
              </div>
              <div className="flex items-baseline gap-1.5">
                <span className="font-mono-num text-3xl font-extrabold text-rose-600">
                  {(latestCannonStep ? latestCannonStep.velocityAfter : 0).toFixed(2)}
                </span>
                <span className="font-mono-num text-xs font-semibold text-slate-500">m/s</span>
              </div>
              <div className="flex items-center justify-between text-xs pt-1 border-t border-sky-200/70">
                <span className="text-slate-600">{m2t.lastDeltaV}</span>
                <span className="font-mono-num font-bold text-rose-700">
                  {latestCannonStep ? `${latestCannonStep.deltaV.toFixed(2)} m/s` : '0.00 m/s'}
                </span>
              </div>
            </div>

            <div className="border border-sky-200 rounded-xl p-3 space-y-2">
              <div className="flex items-baseline justify-between text-xs">
                <span className="text-slate-600">{m2t.shotsFired}</span>
                <span className="font-mono-num font-bold text-slate-900">
                  {cannonShotsUI} / {totalShells}
                </span>
              </div>
              <div className="flex items-baseline justify-between text-xs">
                <span className="text-slate-600">{m2t.remainingMass}</span>
                <span className="font-mono-num font-bold text-emerald-700">
                  {currentCannonRemMass} kg
                </span>
              </div>
              <div className="flex items-baseline justify-between text-xs pt-1.5 border-t border-sky-100">
                <span className="text-slate-600">Max |V| ({totalShells} shots)</span>
                <span className="font-mono-num font-bold text-sky-700">
                  {cannonSeries.maxAbsVelocity.toFixed(2)} m/s
                </span>
              </div>
            </div>

            {/* Shot-by-Shot Step Log showing increasing ΔV as mass drops */}
            <div className="bg-emerald-50/60 border border-emerald-200 rounded-xl p-2.5 space-y-1.5">
              <div className="grid grid-cols-3 text-[10px] font-bold text-slate-500 px-1">
                <span>Shot</span>
                <span className="text-right">ΔV (m/s)</span>
                <span className="text-right">V (m/s)</span>
              </div>
              <div className="space-y-1 max-h-[135px] overflow-y-auto lab-scroll">
                {cannonSeries.steps.map((s, idx) => {
                  const active = idx < cannonShotsUI;
                  const latest = idx === cannonShotsUI - 1;
                  return (
                    <div
                      key={s.shotIndex}
                      className={`grid grid-cols-3 text-[11px] font-mono-num px-1.5 py-1 rounded-md ${
                        latest
                          ? 'bg-rose-100 text-rose-900 font-bold'
                          : active
                          ? 'bg-white text-slate-900 font-semibold'
                          : 'text-slate-400'
                      }`}
                    >
                      <span>#{s.shotIndex}</span>
                      <span className="text-right">{s.deltaV.toFixed(2)}</span>
                      <span className="text-right">{s.velocityAfter.toFixed(2)}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="text-[11.5px] text-slate-700 bg-sky-50 border border-sky-200 rounded-xl p-3 leading-relaxed">
              {m2t.cannonTip}
            </div>
          </>
        )}

        {mode === 'trolley' && (
          <>
            <div className="bg-emerald-50/80 border border-emerald-200 rounded-xl p-3 space-y-2">
              <div className="text-xs font-bold text-emerald-950">{m2t.trolleyFinalV}</div>
              <div className="flex items-baseline justify-between">
                <div>
                  <span className="font-mono-num text-3xl font-extrabold text-emerald-700">
                    {trolleyResults.finalVelocity.toFixed(2)}
                  </span>
                  <span className="font-mono-num text-xs font-semibold text-slate-500 ml-1">
                    m/s
                  </span>
                </div>
                <span className="font-mono-num text-xs font-bold text-amber-700">
                  −{trolleyResults.speedDropPct.toFixed(1)}%
                </span>
              </div>
              <div className="flex items-center justify-between text-xs pt-1 border-t border-emerald-200/70">
                <span className="text-slate-600">{m2t.massAfterDrop}</span>
                <span className="font-mono-num font-bold text-slate-900">
                  {trolleyResults.combinedMass} kg
                </span>
              </div>
            </div>

            <div className="border border-sky-200 rounded-xl p-3 space-y-2">
              <div className="flex items-baseline justify-between text-xs">
                <span className="text-slate-600">{m2t.horizMomentumBefore}</span>
                <span className="font-mono-num font-bold text-sky-700">
                  {trolleyResults.pInitial.toFixed(1)} kg·m/s
                </span>
              </div>
              <div className="flex items-baseline justify-between text-xs">
                <span className="text-slate-600">{m2t.horizMomentumAfter}</span>
                <span className="font-mono-num font-bold text-emerald-700">
                  {trolleyResults.pFinal.toFixed(1)} kg·m/s
                </span>
              </div>
              <div className="flex items-baseline justify-between text-xs pt-2 border-t border-sky-100">
                <span className="text-slate-600">{m2t.keLostDrop}</span>
                <span className="font-mono-num font-bold text-rose-600">
                  {trolleyResults.keLost.toFixed(1)} J
                </span>
              </div>
            </div>

            <div className="text-xs text-slate-700 bg-sky-50 border border-sky-200 rounded-xl p-3 leading-relaxed">
              {m2t.trolleyTip}
            </div>
          </>
        )}
      </aside>
    </div>
  );
};
