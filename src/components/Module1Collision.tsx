import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Play, Pause, RotateCcw, Zap, CheckCircle2, Flame } from 'lucide-react';
import { copy, Lang } from '../i18n';
import { computeCollision, fmtSigned } from '../physics/calculations';
import { ProgressiveSlider } from './ProgressiveSlider';
import {
  drawHatchedRect,
  drawLabGrid,
  drawRoundedRect,
  drawVectorArrow,
  syncRetinaCanvas,
} from '../utils/canvasHelpers';

interface Module1CollisionProps {
  lang: Lang;
  resetSignal: number;
}

interface SimState {
  x1: number; // meters (-12 to +12)
  x2: number;
  v1: number;
  v2: number;
  wheelAngle1: number;
  wheelAngle2: number;
  hasCollided: boolean;
  finished: boolean;
  shockwaveT: number; // 0..1 after impact
  bumperCompression: number; // 0..1 elastic spring recoil pulse
  impactX: number;
  sparks: Array<{ x: number; y: number; vx: number; vy: number; life: number }>;
}

const TRACK_MIN = -12;
const TRACK_MAX = 12;

function cartHalfWidthMeters(mass: number): number {
  return 1.05 + mass * 0.028;
}

function getInitialPositions(m1: number, u1: number, m2: number, u2: number): [number, number] {
  const hw1 = cartHalfWidthMeters(m1);
  const hw2 = cartHalfWidthMeters(m2);
  if (u1 > 0 && u2 < 0) return [-6.2, 6.2];
  if (u1 > 0 && u2 >= 0) return [-8.2, -1.0];
  if (u1 <= 0 && u2 < 0) return [1.0, 8.2];
  const gap = Math.max(4.6, hw1 + hw2 + 2.2);
  return [-gap / 2, gap / 2];
}

export const Module1Collision: React.FC<Module1CollisionProps> = ({ lang, resetSignal }) => {
  const t = copy[lang];
  const m1t = t.m1;

  const [m1, setM1] = useState(6);
  const [u1, setU1] = useState(10);
  const [m2, setM2] = useState(6);
  const [u2, setU2] = useState(0);
  const [e, setE] = useState<number>(1.0);
  const [timeScale, setTimeScale] = useState<number>(0.5);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [hasCollidedUI, setHasCollidedUI] = useState<boolean>(false);
  const [isFinishedUI, setIsFinishedUI] = useState<boolean>(false);

  const results = useMemo(() => computeCollision({ m1, u1, m2, u2, e }), [m1, u1, m2, u2, e]);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const simRef = useRef<SimState>({
    x1: -8.2,
    x2: -1.0,
    v1: 10,
    v2: 0,
    wheelAngle1: 0,
    wheelAngle2: 0,
    hasCollided: false,
    finished: false,
    shockwaveT: 0,
    bumperCompression: 0,
    impactX: 0,
    sparks: [],
  });

  const resetSim = (nm1 = m1, nu1 = u1, nm2 = m2, nu2 = u2, autoPlay = false) => {
    const [ix1, ix2] = getInitialPositions(nm1, nu1, nm2, nu2);
    simRef.current = {
      x1: ix1,
      x2: ix2,
      v1: nu1,
      v2: nu2,
      wheelAngle1: 0,
      wheelAngle2: 0,
      hasCollided: false,
      finished: false,
      shockwaveT: 0,
      bumperCompression: 0,
      impactX: 0,
      sparks: [],
    };
    setHasCollidedUI(false);
    setIsFinishedUI(false);
    setIsPlaying(autoPlay);
  };

  useEffect(() => {
    if (resetSignal > 0) {
      setM1(6);
      setU1(10);
      setM2(6);
      setU2(0);
      setE(1.0);
      setTimeScale(0.5);
      resetSim(6, 10, 6, 0, false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetSignal]);

  useEffect(() => {
    resetSim(m1, u1, m2, u2, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [m1, u1, m2, u2, e]);

  const applyPreset = (preset: 'headOn' | 'stationary' | 'coalesce' | 'heavyLight') => {
    if (preset === 'headOn') {
      setM1(5);
      setU1(8);
      setM2(5);
      setU2(-8);
      setE(1.0);
      resetSim(5, 8, 5, -8, true);
    } else if (preset === 'stationary') {
      setM1(6);
      setU1(10);
      setM2(6);
      setU2(0);
      setE(1.0);
      resetSim(6, 10, 6, 0, true);
    } else if (preset === 'coalesce') {
      setM1(8);
      setU1(10);
      setM2(4);
      setU2(-2);
      setE(0.0);
      resetSim(8, 10, 4, -2, true);
    } else {
      setM1(15);
      setU1(8);
      setM2(3);
      setU2(0);
      setE(1.0);
      resetSim(15, 8, 3, 0, true);
    }
  };

  const handlePlayToggle = () => {
    if (simRef.current.finished) {
      resetSim(m1, u1, m2, u2, true);
    } else {
      setIsPlaying((prev) => !prev);
    }
  };

  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();

    const stepAndRender = (now: number) => {
      const rawDt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      const sim = simRef.current;
      const hw1 = cartHalfWidthMeters(m1);
      const hw2 = cartHalfWidthMeters(m2);

      if (isPlaying && !sim.finished) {
        const dt = rawDt * timeScale;
        const prevX1 = sim.x1;
        const prevX2 = sim.x2;
        const nextX1 = sim.x1 + sim.v1 * dt;
        const nextX2 = sim.x2 + sim.v2 * dt;

        if (!sim.hasCollided && sim.v1 > sim.v2) {
          const distNow = sim.x2 - hw2 - (sim.x1 + hw1);
          const relSpeed = sim.v1 - sim.v2;
          const distNext = nextX2 - hw2 - (nextX1 + hw1);

          if (distNext <= 0) {
            const tHit = Math.max(0, Math.min(dt, distNow / Math.max(relSpeed, 1e-6)));
            const hitX1 = sim.x1 + sim.v1 * tHit;
            const hitX2 = hitX1 + hw1 + hw2;
            const remainDt = Math.max(0, dt - tHit);

            sim.v1 = results.v1;
            sim.v2 = results.v2;
            sim.x1 = hitX1 + sim.v1 * remainDt;
            sim.x2 = hitX2 + sim.v2 * remainDt;
            sim.hasCollided = true;
            sim.shockwaveT = 0.001;
            sim.bumperCompression = 1;
            sim.impactX = hitX1 + hw1;

            const sparkCount = e === 1 ? 16 : e === 0.5 ? 20 : 24;
            sim.sparks = Array.from({ length: sparkCount }, (_, idx) => {
              const angle = (Math.PI * 2 * idx) / sparkCount + (Math.random() - 0.5) * 0.25;
              const speed = 50 + Math.random() * 100;
              return {
                x: 0,
                y: 0,
                vx: Math.cos(angle) * speed,
                vy: Math.sin(angle) * speed,
                life: 1,
              };
            });

            setHasCollidedUI(true);
          } else {
            sim.x1 = nextX1;
            sim.x2 = nextX2;
          }
        } else {
          sim.x1 = nextX1;
          sim.x2 = nextX2;
        }

        // Spin precision wheels proportional to distance traveled
        sim.wheelAngle1 += (sim.x1 - prevX1) * 3.8;
        sim.wheelAngle2 += (sim.x2 - prevX2) * 3.8;

        const minX1 = TRACK_MIN + hw1 + 0.2;
        const maxX2 = TRACK_MAX - hw2 - 0.2;
        const hitLeftWall = sim.x1 <= minX1 && sim.v1 < 0;
        const hitRightWall = sim.x2 >= maxX2 && sim.v2 > 0;
        const stuckBothZero =
          sim.hasCollided &&
          Math.abs(sim.v1) < 0.05 &&
          Math.abs(sim.v2) < 0.05 &&
          sim.shockwaveT >= 0.99;

        if (hitLeftWall || hitRightWall || stuckBothZero) {
          sim.x1 = Math.max(minX1, Math.min(TRACK_MAX - hw1 - 0.2, sim.x1));
          sim.x2 = Math.max(TRACK_MIN + hw2 + 0.2, Math.min(maxX2, sim.x2));
          if (e === 0 && sim.hasCollided) {
            if (hitLeftWall) sim.x2 = sim.x1 + hw1 + hw2;
            if (hitRightWall) sim.x1 = sim.x2 - hw1 - hw2;
          }
          sim.finished = true;
          setIsFinishedUI(true);
          setIsPlaying(false);
        }
      }

      if (sim.shockwaveT > 0 && sim.shockwaveT < 1) {
        sim.shockwaveT = Math.min(1, sim.shockwaveT + rawDt * 1.65);
      }
      if (sim.bumperCompression > 0) {
        sim.bumperCompression = Math.max(0, sim.bumperCompression - rawDt * 4.5);
      }
      if (sim.sparks.length > 0) {
        for (const sp of sim.sparks) {
          sp.x += sp.vx * rawDt;
          sp.y += sp.vy * rawDt;
          sp.vx *= 0.94;
          sp.vy *= 0.94;
          sp.life = Math.max(0, sp.life - rawDt * 1.9);
        }
        sim.sparks = sim.sparks.filter((s) => s.life > 0.02);
      }

      const canvas = canvasRef.current;
      if (canvas) {
        const synced = syncRetinaCanvas(canvas);
        if (synced) {
          const { ctx, width, height } = synced;
          ctx.clearRect(0, 0, width, height);

          // Balanced 58% simulation track + 42% simultaneous bar charts so BOTH always fit together!
          const stageH = Math.round(height * 0.58);
          const chartTop = stageH + 8;
          const chartH = height - chartTop;

          // Subtle studio lighting gradient backdrop
          const bgGrad = ctx.createLinearGradient(0, 0, 0, stageH);
          bgGrad.addColorStop(0, '#f4faff');
          bgGrad.addColorStop(1, '#eef7ff');
          ctx.fillStyle = bgGrad;
          ctx.fillRect(0, 0, width, stageH);
          drawLabGrid(ctx, 0, 0, width, stageH, 26);

          ctx.font = '600 11.5px "Hind Siliguri", "Plus Jakarta Sans", sans-serif';
          ctx.fillStyle = '#0f172a';
          ctx.textAlign = 'left';
          ctx.fillText(m1t.stageHeader, 14, 20);

          ctx.font = '500 10.5px "JetBrains Mono", monospace';
          ctx.fillStyle = '#475569';
          ctx.textAlign = 'right';
          const bumperLabel =
            e === 1 ? m1t.bumperElastic : e === 0.5 ? m1t.bumperPartial : m1t.bumperInelastic;
          ctx.fillText(bumperLabel, width - 14, 20);

          const padX = 34;
          const trackLeft = padX;
          const trackRight = width - padX;
          const trackW = trackRight - trackLeft;
          const trackY = Math.round(stageH * 0.77);
          const metersToPx = (m: number) =>
            trackLeft + ((m - TRACK_MIN) / (TRACK_MAX - TRACK_MIN)) * trackW;
          const scalePxPerM = trackW / (TRACK_MAX - TRACK_MIN);

          // Optical Bench Table Support Legs & Adjustable Leveling Feet
          for (const legX of [trackLeft + 24, trackRight - 24]) {
            ctx.fillStyle = '#475569';
            ctx.fillRect(legX - 6, trackY + 14, 12, 16);
            drawRoundedRect(ctx, legX - 13, trackY + 28, 26, 6, 3);
            ctx.fillStyle = '#1e293b';
            ctx.fill();
          }

          // Extruded Aluminum Air-Track Beam with Realistic Specular Grooves
          const railGrad = ctx.createLinearGradient(0, trackY, 0, trackY + 16);
          railGrad.addColorStop(0, '#f8fafc');
          railGrad.addColorStop(0.25, '#cbd5e1');
          railGrad.addColorStop(0.55, '#94a3b8');
          railGrad.addColorStop(0.85, '#cbd5e1');
          railGrad.addColorStop(1, '#64748b');
          drawRoundedRect(ctx, trackLeft - 12, trackY, trackW + 24, 15, 3);
          ctx.fillStyle = railGrad;
          ctx.fill();
          ctx.strokeStyle = '#475569';
          ctx.lineWidth = 1;
          ctx.stroke();

          // Dark recessed T-slot groove running along the aluminum rail
          ctx.fillStyle = '#334155';
          ctx.fillRect(trackLeft - 6, trackY + 6, trackW + 12, 2.5);

          // Rubber End-Stop Bumpers with metallic brackets
          for (const [bx, dir] of [
            [trackLeft - 14, 1],
            [trackRight + 2, -1],
          ] as const) {
            drawRoundedRect(ctx, bx, trackY - 34, 12, 36, 3);
            ctx.fillStyle = '#334155';
            ctx.fill();
            ctx.strokeStyle = '#0f172a';
            ctx.lineWidth = 1;
            ctx.stroke();
            // Rubber pad facing inward
            ctx.fillStyle = '#ef4444';
            ctx.fillRect(dir > 0 ? bx + 11 : bx - 3, trackY - 26, 4, 18);
          }

          // Calibrated meter ruler ticks
          ctx.font = '500 9.5px "JetBrains Mono", monospace';
          ctx.fillStyle = '#475569';
          ctx.textAlign = 'center';
          for (let m = TRACK_MIN; m <= TRACK_MAX; m += 2) {
            const px = metersToPx(m);
            const major = m % 4 === 0;
            ctx.beginPath();
            ctx.moveTo(px, trackY + 15);
            ctx.lineTo(px, trackY + (major ? 22 : 19));
            ctx.strokeStyle = major ? '#334155' : '#94a3b8';
            ctx.lineWidth = major ? 1.2 : 0.9;
            ctx.stroke();
            if (major) {
              ctx.fillText(`${m > 0 ? '+' : ''}${m}m`, px, trackY + 33);
            }
          }

          // Center origin reference line
          const zeroX = metersToPx(0);
          ctx.save();
          ctx.setLineDash([4, 4]);
          ctx.strokeStyle = 'rgba(14, 165, 233, 0.35)';
          ctx.beginPath();
          ctx.moveTo(zeroX, 34);
          ctx.lineTo(zeroX, trackY);
          ctx.stroke();
          ctx.restore();

          // Realistic Laboratory Dynamics Cart Renderer
          const drawRealisticCart = (
            centerM: number,
            halfWM: number,
            massVal: number,
            velVal: number,
            wheelAngle: number,
            isFirst: boolean
          ) => {
            const cx = metersToPx(centerM);
            const wPx = halfWM * 2 * scalePxPerM;
            const chassisH = 30;
            const xLeft = cx - wPx / 2;
            const yTop = trackY - chassisH - 13;

            // Ground shadow
            ctx.fillStyle = 'rgba(15, 23, 42, 0.16)';
            ctx.beginPath();
            ctx.ellipse(cx, trackY - 0.5, wPx * 0.46, 3.5, 0, 0, Math.PI * 2);
            ctx.fill();

            // Stacked calibrated cast-iron weight plates sitting in the cart's recessed tray!
            // 1 to 4 plates visibly scale with massVal (1..20 kg)
            const plateCount = Math.max(1, Math.min(4, Math.ceil(massVal / 5)));
            const plateW = wPx * 0.62;
            const plateH = 6.5;
            for (let p = 0; p < plateCount; p++) {
              const py = yTop - (p + 1) * (plateH + 1) + 2;
              const pGrad = ctx.createLinearGradient(cx - plateW / 2, py, cx + plateW / 2, py);
              pGrad.addColorStop(0, '#475569');
              pGrad.addColorStop(0.35, '#94a3b8');
              pGrad.addColorStop(0.7, '#334155');
              pGrad.addColorStop(1, '#1e293b');
              drawRoundedRect(ctx, cx - plateW / 2, py, plateW, plateH, 2);
              ctx.fillStyle = pGrad;
              ctx.fill();
              ctx.strokeStyle = '#0f172a';
              ctx.lineWidth = 0.8;
              ctx.stroke();
            }
            const topOfLoadY = yTop - plateCount * (plateH + 1);

            // Axle suspension struts
            ctx.fillStyle = '#334155';
            ctx.fillRect(xLeft + wPx * 0.19, yTop + chassisH - 2, 7, 8);
            ctx.fillRect(xLeft + wPx * 0.81 - 7, yTop + chassisH - 2, 7, 8);

            // Precision Spoked Ball-Bearing Wheels
            const wheelR = 8.5;
            const wheelPositions = [xLeft + wPx * 0.22, xLeft + wPx * 0.78];
            for (const wx of wheelPositions) {
              const wy = trackY - wheelR;
              // Outer rubber tire
              ctx.beginPath();
              ctx.arc(wx, wy, wheelR, 0, Math.PI * 2);
              ctx.fillStyle = '#0f172a';
              ctx.fill();
              // Machined aluminum rim
              ctx.beginPath();
              ctx.arc(wx, wy, wheelR - 2.6, 0, Math.PI * 2);
              ctx.fillStyle = '#cbd5e1';
              ctx.fill();
              // Rotating 3-spoke hub
              ctx.strokeStyle = '#334155';
              ctx.lineWidth = 1.4;
              for (let s = 0; s < 3; s++) {
                const ang = wheelAngle + (s * Math.PI * 2) / 3;
                ctx.beginPath();
                ctx.moveTo(wx, wy);
                ctx.lineTo(wx + Math.cos(ang) * (wheelR - 3), wy + Math.sin(ang) * (wheelR - 3));
                ctx.stroke();
              }
              // Steel bearing center pin
              ctx.beginPath();
              ctx.arc(wx, wy, 2, 0, Math.PI * 2);
              ctx.fillStyle = '#0f172a';
              ctx.fill();
            }

            // Chamfered Anodized Aluminum Dynamics Cart Chassis
            const bodyGrad = ctx.createLinearGradient(xLeft, yTop, xLeft, yTop + chassisH);
            if (isFirst) {
              bodyGrad.addColorStop(0, '#7dd3fc');
              bodyGrad.addColorStop(0.18, '#0ea5e9');
              bodyGrad.addColorStop(0.85, '#0369a1');
              bodyGrad.addColorStop(1, '#0c4a6e');
            } else {
              bodyGrad.addColorStop(0, '#6ee7b7');
              bodyGrad.addColorStop(0.18, '#10b981');
              bodyGrad.addColorStop(0.85, '#047857');
              bodyGrad.addColorStop(1, '#064e3b');
            }

            drawRoundedRect(ctx, xLeft, yTop, wPx, chassisH, 6);
            ctx.fillStyle = bodyGrad;
            ctx.fill();
            ctx.strokeStyle = isFirst ? '#0c4a6e' : '#064e3b';
            ctx.lineWidth = 1.4;
            ctx.stroke();

            // Specular metallic bevel strip & corner rivets
            ctx.fillStyle = 'rgba(255,255,255,0.34)';
            ctx.fillRect(xLeft + 5, yTop + 2.5, wPx - 10, 3.5);
            for (const rx of [xLeft + 6, xLeft + wPx - 6]) {
              ctx.beginPath();
              ctx.arc(rx, yTop + chassisH - 6, 1.7, 0, Math.PI * 2);
              ctx.fillStyle = 'rgba(255,255,255,0.65)';
              ctx.fill();
            }

            // Detailed Realistic Facing Bumpers (Spring / Hydraulic Damper / Velcro Interlock)
            const facingX = isFirst ? xLeft + wPx : xLeft;
            const dir = isFirst ? 1 : -1;
            const midY = yTop + chassisH * 0.52;
            const compressPx = e === 1 ? sim.bumperCompression * 3.5 : 0;

            if (e === 1.0) {
              // Metallic Helical Compression Spring + Magnetic Striker Plate
              const springLen = Math.max(4, 9 - compressPx);
              ctx.strokeStyle = '#1e40af';
              ctx.lineWidth = 2.1;
              ctx.beginPath();
              ctx.moveTo(facingX, midY - 8);
              ctx.lineTo(facingX + dir * springLen * 0.5, midY - 4);
              ctx.lineTo(facingX + dir * 1, midY);
              ctx.lineTo(facingX + dir * springLen * 0.5, midY + 4);
              ctx.lineTo(facingX, midY + 8);
              ctx.stroke();
              drawRoundedRect(
                ctx,
                facingX + (dir > 0 ? springLen - 3 : -springLen),
                midY - 10,
                3.5,
                20,
                1.5
              );
              ctx.fillStyle = '#dbeafe';
              ctx.fill();
              ctx.strokeStyle = '#1d4ed8';
              ctx.lineWidth = 1.2;
              ctx.stroke();
            } else if (e === 0.5) {
              // Hydraulic Rubber Piston Damper
              ctx.fillStyle = '#94a3b8';
              ctx.fillRect(facingX + (dir > 0 ? 0 : -4), midY - 3, 4, 6);
              drawRoundedRect(ctx, facingX + (dir > 0 ? 3 : -9), midY - 10, 6, 20, 3);
              ctx.fillStyle = '#f59e0b';
              ctx.fill();
              ctx.strokeStyle = '#92400e';
              ctx.lineWidth = 1.2;
              ctx.stroke();
            } else {
              // Heavy Velcro / Magnetic Coupler Hook Pad
              drawRoundedRect(ctx, facingX + (dir > 0 ? -1 : -5), midY - 11, 6, 22, 2);
              ctx.fillStyle = '#e11d48';
              ctx.fill();
              ctx.strokeStyle = '#fff1f2';
              ctx.lineWidth = 1.4;
              for (let vy = -7; vy <= 7; vy += 3.5) {
                ctx.beginPath();
                ctx.moveTo(facingX + (dir > 0 ? 5 : -5), midY + vy);
                ctx.lineTo(facingX + (dir > 0 ? 8 : -8), midY + vy + 1.5);
                ctx.stroke();
              }
            }

            // Engraved mass badge on chassis
            ctx.fillStyle = '#ffffff';
            ctx.textAlign = 'center';
            ctx.font = '700 12px "JetBrains Mono", monospace';
            ctx.fillText(`m${isFirst ? '₁' : '₂'} = ${massVal} kg`, cx, yTop + chassisH * 0.65);

            // Momentum Vector Arrow cleanly above stacked mass plates
            const pVal = massVal * velVal;
            const maxPScale = 220;
            const maxArrowPx = Math.min(110, width * 0.155);
            const arrowLen =
              Math.abs(pVal) < 0.05
                ? 0
                : Math.sign(pVal) *
                  Math.max(18, Math.min(maxArrowPx, (Math.abs(pVal) / maxPScale) * maxArrowPx));
            const arrowY = topOfLoadY - 14;

            if (arrowLen !== 0) {
              drawVectorArrow(
                ctx,
                cx,
                arrowY,
                cx + arrowLen,
                arrowY,
                isFirst ? '#0284c7' : '#059669',
                3.2,
                10
              );
            } else {
              ctx.beginPath();
              ctx.arc(cx, arrowY, 3.8, 0, Math.PI * 2);
              ctx.fillStyle = '#64748b';
              ctx.fill();
            }

            const vSymbol = sim.hasCollided ? (isFirst ? 'v₁' : 'v₂') : isFirst ? 'u₁' : 'u₂';
            ctx.font = '700 11px "JetBrains Mono", monospace';
            ctx.fillStyle = isFirst ? '#0369a1' : '#047857';
            ctx.textAlign = 'center';
            ctx.fillText(`${vSymbol} = ${fmtSigned(velVal, 1)} m/s`, cx, arrowY - 21);

            ctx.font = '600 10px "JetBrains Mono", monospace';
            ctx.fillStyle = '#334155';
            ctx.fillText(`p${isFirst ? '₁' : '₂'} = ${fmtSigned(pVal, 1)} kg·m/s`, cx, arrowY - 8);
          };

          drawRealisticCart(sim.x1, hw1, m1, sim.v1, sim.wheelAngle1, true);
          drawRealisticCart(sim.x2, hw2, m2, sim.v2, sim.wheelAngle2, false);

          // Coalesced lock indicator when e = 0 and collided
          if (e === 0 && sim.hasCollided) {
            const lockX = metersToPx((sim.x1 + hw1 + sim.x2 - hw2) / 2);
            const lockY = trackY - 30;
            ctx.save();
            ctx.fillStyle = '#be123c';
            drawRoundedRect(ctx, lockX - 11, lockY - 7, 22, 14, 4);
            ctx.fill();
            ctx.fillStyle = '#ffffff';
            ctx.font = '700 8.5px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.fillText('LOCK', lockX, lockY + 3);
            ctx.restore();
          }

          // Glowing collision shockwave ring + sparks
          if (sim.shockwaveT > 0 && sim.shockwaveT < 1) {
            const ix = metersToPx(sim.impactX);
            const iy = trackY - 30;
            const ringR = 10 + sim.shockwaveT * 62;
            const alpha = (1 - sim.shockwaveT) * 0.85;

            ctx.save();
            ctx.beginPath();
            ctx.arc(ix, iy, ringR, 0, Math.PI * 2);
            ctx.strokeStyle =
              e === 1
                ? `rgba(14, 165, 233, ${alpha})`
                : e === 0.5
                ? `rgba(245, 158, 11, ${alpha})`
                : `rgba(225, 29, 72, ${alpha})`;
            ctx.lineWidth = 3.6 * (1 - sim.shockwaveT * 0.65);
            ctx.stroke();

            for (const sp of sim.sparks) {
              ctx.beginPath();
              ctx.arc(ix + sp.x, iy + sp.y, 2.3 * sp.life, 0, Math.PI * 2);
              ctx.fillStyle =
                e === 1
                  ? `rgba(56, 189, 248, ${sp.life})`
                  : `rgba(251, 146, 60, ${sp.life})`;
              ctx.fill();
            }
            ctx.restore();
          }

          // Crisp Divider
          ctx.strokeStyle = '#bae6fd';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(0, stageH + 0.5);
          ctx.lineTo(width, stageH + 0.5);
          ctx.stroke();

          // ===== SIMULTANEOUS BOTTOM SPLIT COMPARISON BAR CHARTS =====
          const chartGap = 12;
          const halfW = (width - chartGap * 3) / 2;
          const leftBoxX = chartGap;
          const rightBoxX = chartGap * 2 + halfW;
          const boxY = chartTop + 2;
          const boxH = chartH - 8;

          // Left Chart: Total Momentum Before vs After
          drawRoundedRect(ctx, leftBoxX, boxY, halfW, boxH, 10);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.strokeStyle = '#e0f2fe';
          ctx.lineWidth = 1;
          ctx.stroke();

          ctx.fillStyle = '#0f172a';
          ctx.font = '700 11.5px "Hind Siliguri", "Plus Jakarta Sans", sans-serif';
          ctx.textAlign = 'left';
          ctx.fillText(m1t.chartMomentumTitle, leftBoxX + 10, boxY + 18);

          const pPlotTop = boxY + 32;
          const pPlotBottom = boxY + boxH - 22;
          const pPlotH = Math.max(36, pPlotBottom - pPlotTop);
          const hasNegP =
            results.pTotalInitial < -0.01 || results.p1Initial < -0.01 || results.p2Initial < -0.01;
          const pBaselineY = hasNegP ? pPlotTop + pPlotH * 0.55 : pPlotBottom;
          const pMaxAbs =
            Math.max(
              20,
              Math.abs(results.pTotalInitial),
              Math.abs(results.p1Initial),
              Math.abs(results.p2Initial)
            ) * 1.18;

          ctx.strokeStyle = '#94a3b8';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(leftBoxX + 12, pBaselineY);
          ctx.lineTo(leftBoxX + halfW - 12, pBaselineY);
          ctx.stroke();

          const barW = Math.min(50, halfW * 0.22);
          const pCol1X = leftBoxX + halfW * 0.31 - barW / 2;
          const pCol2X = leftBoxX + halfW * 0.69 - barW / 2;

          const drawSignedBar = (
            bx: number,
            val: number,
            color: string,
            label: string,
            dimmed: boolean
          ) => {
            const availUp = pBaselineY - pPlotTop - 10;
            const availDown = pPlotBottom - pBaselineY - 8;
            const maxSpan = Math.max(12, val >= 0 ? availUp : availDown);
            const h = Math.abs(val) < 0.05 ? 3 : Math.max(5, (Math.abs(val) / pMaxAbs) * maxSpan);
            const by = val >= 0 ? pBaselineY - h : pBaselineY;

            ctx.save();
            ctx.globalAlpha = dimmed ? 0.35 : 1;
            drawRoundedRect(ctx, bx, by, barW, h, 5);
            ctx.fillStyle = color;
            ctx.fill();
            ctx.restore();

            ctx.font = '700 10.5px "JetBrains Mono", monospace';
            ctx.fillStyle = dimmed ? '#94a3b8' : '#0f172a';
            ctx.textAlign = 'center';
            const txtY = val >= 0 ? by - 5 : by + h + 12;
            ctx.fillText(`${fmtSigned(val, 1)}`, bx + barW / 2, txtY);

            ctx.font = '600 10.5px "Hind Siliguri", "Plus Jakarta Sans", sans-serif';
            ctx.fillStyle = '#475569';
            ctx.fillText(label, bx + barW / 2, boxY + boxH - 6);
          };

          drawSignedBar(pCol1X, results.pTotalInitial, '#0284c7', m1t.before, false);
          drawSignedBar(
            pCol2X,
            sim.hasCollided ? results.pTotalFinal : results.pTotalInitial,
            '#059669',
            m1t.after,
            !sim.hasCollided
          );

          ctx.font = '800 15px "JetBrains Mono", monospace';
          ctx.fillStyle = '#059669';
          ctx.textAlign = 'center';
          ctx.fillText('=', leftBoxX + halfW * 0.5, pPlotTop + pPlotH * 0.48);

          // Right Chart: Total Kinetic Energy Before vs After
          drawRoundedRect(ctx, rightBoxX, boxY, halfW, boxH, 10);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.strokeStyle = '#e0f2fe';
          ctx.lineWidth = 1;
          ctx.stroke();

          ctx.fillStyle = '#0f172a';
          ctx.font = '700 11.5px "Hind Siliguri", "Plus Jakarta Sans", sans-serif';
          ctx.textAlign = 'left';
          ctx.fillText(m1t.chartKeTitle, rightBoxX + 10, boxY + 18);

          const kePlotTop = boxY + 34;
          const kePlotBottom = boxY + boxH - 22;
          const kePlotH = Math.max(36, kePlotBottom - kePlotTop);
          const keMax = Math.max(20, results.keInitial) * 1.18;

          ctx.strokeStyle = '#94a3b8';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(rightBoxX + 12, kePlotBottom);
          ctx.lineTo(rightBoxX + halfW - 12, kePlotBottom);
          ctx.stroke();

          const kCol1X = rightBoxX + halfW * 0.31 - barW / 2;
          const kCol2X = rightBoxX + halfW * 0.69 - barW / 2;

          const keBeforeH = Math.max(4, (results.keInitial / keMax) * kePlotH);
          drawRoundedRect(ctx, kCol1X, kePlotBottom - keBeforeH, barW, keBeforeH, 5);
          ctx.fillStyle = '#0ea5e9';
          ctx.fill();

          ctx.font = '700 10.5px "JetBrains Mono", monospace';
          ctx.fillStyle = '#0f172a';
          ctx.textAlign = 'center';
          ctx.fillText(`${results.keInitial.toFixed(0)} J`, kCol1X + barW / 2, kePlotBottom - keBeforeH - 5);
          ctx.font = '600 10.5px "Hind Siliguri", "Plus Jakarta Sans", sans-serif';
          ctx.fillStyle = '#475569';
          ctx.fillText(m1t.before, kCol1X + barW / 2, boxY + boxH - 6);

          const showPostKe = sim.hasCollided || !results.willCollide;
          const shownKeAfter = showPostKe ? results.keFinal : results.keInitial;
          const shownLoss = showPostKe ? results.keLost : 0;

          const keAfterH = Math.max(results.keFinal > 0.1 ? 4 : 0, (shownKeAfter / keMax) * kePlotH);
          const lossH = (shownLoss / keMax) * kePlotH;

          ctx.save();
          ctx.globalAlpha = sim.hasCollided ? 1 : 0.38;
          if (keAfterH > 0) {
            drawRoundedRect(ctx, kCol2X, kePlotBottom - keAfterH, barW, keAfterH, 5);
            ctx.fillStyle = '#059669';
            ctx.fill();
          }
          if (lossH > 1.5 && sim.hasCollided) {
            drawHatchedRect(
              ctx,
              kCol2X,
              kePlotBottom - keAfterH - lossH,
              barW,
              lossH,
              'rgba(244, 63, 94, 0.16)',
              'rgba(225, 29, 72, 0.55)'
            );
            ctx.strokeStyle = '#e11d48';
            ctx.lineWidth = 1;
            ctx.strokeRect(kCol2X, kePlotBottom - keAfterH - lossH, barW, lossH);
          }
          ctx.restore();

          ctx.font = '700 10.5px "JetBrains Mono", monospace';
          ctx.fillStyle = sim.hasCollided ? '#0f172a' : '#94a3b8';
          ctx.textAlign = 'center';
          const topOfAfterStack = kePlotBottom - keAfterH - (sim.hasCollided ? lossH : 0);
          ctx.fillText(`${results.keFinal.toFixed(0)} J`, kCol2X + barW / 2, topOfAfterStack - 5);
          if (sim.hasCollided && results.keLost > 0.5) {
            ctx.font = '700 9.5px "JetBrains Mono", monospace';
            ctx.fillStyle = '#e11d48';
            ctx.fillText(
              `-${results.keLost.toFixed(0)}J`,
              Math.min(rightBoxX + halfW - 18, kCol2X + barW + 22),
              kePlotBottom - keAfterH - lossH / 2 + 3
            );
          }

          ctx.font = '600 10.5px "Hind Siliguri", "Plus Jakarta Sans", sans-serif';
          ctx.fillStyle = '#475569';
          ctx.fillText(m1t.after, kCol2X + barW / 2, boxY + boxH - 6);
        }
      }

      rafId = requestAnimationFrame(stepAndRender);
    };

    rafId = requestAnimationFrame(stepAndRender);
    return () => cancelAnimationFrame(rafId);
  }, [m1, u1, m2, u2, e, timeScale, isPlaying, results, m1t]);

  return (
    <div className="flex flex-col lg:flex-row gap-3.5 flex-1 min-h-0">
      {/* LEFT VERTICAL CONTROL DOCK (340px fixed on desktop, internally scrollable) */}
      <aside className="w-full lg:w-[340px] shrink-0 bg-white/95 backdrop-blur-sm border border-sky-200 shadow-sm rounded-2xl p-3.5 flex flex-col gap-3.5 lab-scroll lg:overflow-y-auto lg:h-full">
        <div className="flex items-center justify-between border-b border-sky-100 pb-2">
          <h2 className="text-[14.5px] font-bold text-slate-950">{m1t.controlsTitle}</h2>
          <span className="text-[11px] font-mono-num font-semibold text-sky-700">
            e = {e.toFixed(1)}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handlePlayToggle}
            className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99] text-white font-bold text-sm transition cursor-pointer shadow-sm"
          >
            {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            <span>{isFinishedUI ? t.replay : isPlaying ? t.pause : t.play}</span>
          </button>
          <button
            type="button"
            onClick={() => resetSim(m1, u1, m2, u2, false)}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-sky-50 hover:bg-sky-100 border border-sky-200 text-slate-800 font-semibold text-sm transition cursor-pointer"
            title={t.reset}
          >
            <RotateCcw className="w-4 h-4" />
            <span>{t.reset}</span>
          </button>
        </div>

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

        <div className="space-y-2.5">
          <div className="flex items-center gap-2">
            <span className="w-3 h-3 rounded-sm bg-sky-500 shrink-0" aria-hidden="true" />
            <h3 className="text-xs font-bold text-sky-900">{m1t.cart1}</h3>
          </div>
          <ProgressiveSlider
            id="m1-mass1"
            label={m1t.mass1}
            value={m1}
            min={1}
            max={20}
            step={1}
            unit="kg"
            onChange={setM1}
          />
          <ProgressiveSlider
            id="m1-vel1"
            label={m1t.vel1}
            value={u1}
            min={-15}
            max={15}
            step={1}
            unit="m/s"
            showSign
            onChange={setU1}
          />
        </div>

        <hr className="border-sky-100" />

        <div className="space-y-2.5">
          <div className="flex items-center gap-2">
            <span className="w-3 h-3 rounded-sm bg-emerald-500 shrink-0" aria-hidden="true" />
            <h3 className="text-xs font-bold text-emerald-900">{m1t.cart2}</h3>
          </div>
          <ProgressiveSlider
            id="m1-mass2"
            label={m1t.mass2}
            value={m2}
            min={1}
            max={20}
            step={1}
            unit="kg"
            onChange={setM2}
          />
          <ProgressiveSlider
            id="m1-vel2"
            label={m1t.vel2}
            value={u2}
            min={-15}
            max={15}
            step={1}
            unit="m/s"
            showSign
            onChange={setU2}
          />
        </div>

        <hr className="border-sky-100" />

        <div className="space-y-1.5">
          <p className="text-xs font-bold text-slate-800">{m1t.elasticity}</p>
          <div className="grid grid-cols-1 gap-1.5">
            {[
              { val: 1.0, label: m1t.elastic },
              { val: 0.5, label: m1t.partial },
              { val: 0.0, label: m1t.inelastic },
            ].map((opt) => (
              <button
                key={opt.val}
                type="button"
                onClick={() => setE(opt.val)}
                className={`w-full text-left px-3 py-1.5 rounded-xl text-xs font-semibold transition border cursor-pointer flex items-center justify-between ${
                  e === opt.val
                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                    : 'bg-sky-50/50 text-slate-800 border-sky-200 hover:bg-sky-100/70'
                }`}
              >
                <span>{opt.label}</span>
                <span className="font-mono-num text-[11px] opacity-90">e={opt.val.toFixed(1)}</span>
              </button>
            ))}
          </div>
        </div>

        <hr className="border-sky-100" />

        <div className="space-y-1.5">
          <p className="text-xs font-bold text-slate-800">{m1t.presets}</p>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => applyPreset('headOn')}
              className="px-2.5 py-2 rounded-xl bg-white hover:bg-sky-50 border border-sky-200 text-slate-800 text-[11.5px] font-semibold text-left leading-snug transition cursor-pointer"
            >
              {m1t.presetHeadOn}
            </button>
            <button
              type="button"
              onClick={() => applyPreset('stationary')}
              className="px-2.5 py-2 rounded-xl bg-white hover:bg-sky-50 border border-sky-200 text-slate-800 text-[11.5px] font-semibold text-left leading-snug transition cursor-pointer"
            >
              {m1t.presetStationary}
            </button>
            <button
              type="button"
              onClick={() => applyPreset('coalesce')}
              className="px-2.5 py-2 rounded-xl bg-white hover:bg-sky-50 border border-sky-200 text-slate-800 text-[11.5px] font-semibold text-left leading-snug transition cursor-pointer"
            >
              {m1t.presetCoalesce}
            </button>
            <button
              type="button"
              onClick={() => applyPreset('heavyLight')}
              className="px-2.5 py-2 rounded-xl bg-white hover:bg-sky-50 border border-sky-200 text-slate-800 text-[11.5px] font-semibold text-left leading-snug transition cursor-pointer"
            >
              {m1t.presetHeavyLight}
            </button>
          </div>
        </div>
      </aside>

      {/* CENTER FLEXIBLE CANVAS STAGE (Full viewport height so track + bars are ALWAYS visible together!) */}
      <section className="flex-1 min-w-0 bg-white/95 backdrop-blur-sm border border-sky-200 shadow-sm rounded-2xl p-3 flex flex-col lg:h-full min-h-[520px] lg:min-h-0">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 pb-2 border-b border-sky-100 shrink-0">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
            <Zap className="w-4 h-4 text-sky-600 shrink-0" />
            <span>{m1t.vectorLegend}</span>
          </div>
          <div className="text-xs font-bold">
            {!results.willCollide ? (
              <span className="text-amber-700">{m1t.statusNoHit}</span>
            ) : hasCollidedUI ? (
              <span className="text-emerald-700 inline-flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {m1t.statusPost}
              </span>
            ) : (
              <span className="text-sky-700">{m1t.statusPre}</span>
            )}
          </div>
        </div>

        <div className="relative flex-1 min-h-[450px] lg:min-h-0 mt-2 rounded-xl overflow-hidden border border-sky-100 bg-sky-50/30">
          <canvas ref={canvasRef} className="w-full h-full block" />
        </div>
      </section>

      {/* RIGHT TELEMETRY PANEL (330px fixed on desktop, internally scrollable) */}
      <aside className="w-full xl:w-[330px] lg:w-[300px] shrink-0 bg-white/95 backdrop-blur-sm border border-sky-200 shadow-sm rounded-2xl p-3.5 flex flex-col gap-3.5 lab-scroll lg:overflow-y-auto lg:h-full">
        <div className="border-b border-sky-100 pb-2">
          <h2 className="text-[14.5px] font-bold text-slate-950">{m1t.telemetryTitle}</h2>
          <p className="text-[11px] text-slate-500 mt-0.5">{m1t.lawCaption}</p>
        </div>

        <div className="bg-sky-50/70 border border-sky-200/80 rounded-xl p-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-800">{m1t.totalMomentum}</span>
            <span className="text-[11px] font-bold text-emerald-700 inline-flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5" />
              {m1t.conserved}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-0.5">
            <div className="bg-white rounded-lg p-2 border border-sky-100">
              <div className="text-[11px] font-medium text-slate-500">{m1t.before} (Pᵢ)</div>
              <div className="font-mono-num text-lg font-bold text-sky-700">
                {fmtSigned(results.pTotalInitial, 2)}
              </div>
              <div className="font-mono-num text-[10px] text-slate-400">kg·m/s</div>
            </div>
            <div className="bg-white rounded-lg p-2 border border-emerald-200">
              <div className="text-[11px] font-medium text-slate-500">{m1t.after} (P_f)</div>
              <div className="font-mono-num text-lg font-bold text-emerald-700">
                {fmtSigned(results.pTotalFinal, 2)}
              </div>
              <div className="font-mono-num text-[10px] text-slate-400">kg·m/s</div>
            </div>
          </div>

          <div className="font-mono-num text-[11px] text-slate-600 bg-white/80 rounded-lg px-2.5 py-1.5 border border-sky-100">
            m₁u₁ + m₂u₂ = m₁v₁ + m₂v₂
          </div>
        </div>

        <div className="space-y-2">
          <h3 className="text-xs font-bold text-slate-800">
            {e === 0 && results.willCollide ? m1t.commonVel : m1t.finalVelocities}
          </h3>
          {e === 0 && results.willCollide ? (
            <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3 flex items-center justify-between">
              <div>
                <div className="text-[11px] font-semibold text-emerald-900">
                  v = (m₁u₁ + m₂u₂) / (m₁ + m₂)
                </div>
                <div className="font-mono-num text-[11px] text-slate-500 mt-0.5">
                  ({results.pTotalInitial.toFixed(1)}) / ({m1 + m2})
                </div>
              </div>
              <div className="text-right">
                <span className="font-mono-num text-xl font-bold text-emerald-700">
                  {fmtSigned(results.v1, 2)}
                </span>
                <span className="font-mono-num text-xs text-slate-500 ml-1">m/s</span>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <div className="bg-sky-50/50 border border-sky-200 rounded-xl p-2.5">
                <div className="text-[11px] font-semibold text-sky-900">v₁ ({m1t.cart1.split(' ')[0]} 1)</div>
                <div className="font-mono-num text-lg font-bold text-sky-700 mt-0.5">
                  {fmtSigned(results.v1, 2)}
                  <span className="text-[11px] font-medium text-slate-500 ml-1">m/s</span>
                </div>
                <div className="font-mono-num text-[10px] text-slate-500 mt-0.5">
                  p₁' = {fmtSigned(results.p1Final, 1)}
                </div>
              </div>
              <div className="bg-emerald-50/50 border border-emerald-200 rounded-xl p-2.5">
                <div className="text-[11px] font-semibold text-emerald-900">v₂ ({m1t.cart2.split(' ')[0]} 2)</div>
                <div className="font-mono-num text-lg font-bold text-emerald-700 mt-0.5">
                  {fmtSigned(results.v2, 2)}
                  <span className="text-[11px] font-medium text-slate-500 ml-1">m/s</span>
                </div>
                <div className="font-mono-num text-[10px] text-slate-500 mt-0.5">
                  p₂' = {fmtSigned(results.p2Final, 1)}
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="border border-sky-200 rounded-xl p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-800">{m1t.kineticEnergy}</span>
            {results.keLost < 0.05 ? (
              <span className="text-[11px] font-bold text-emerald-700">{m1t.keConserved}</span>
            ) : (
              <span className="text-[11px] font-bold text-rose-600 inline-flex items-center gap-1">
                <Flame className="w-3.5 h-3.5" />
                -{results.keLostPct.toFixed(1)}%
              </span>
            )}
          </div>

          <div className="flex items-baseline justify-between text-xs border-b border-sky-100 pb-1.5">
            <span className="text-slate-600">{m1t.before} (Eₖᵢ)</span>
            <span className="font-mono-num font-bold text-slate-900">
              {results.keInitial.toFixed(1)} J
            </span>
          </div>
          <div className="flex items-baseline justify-between text-xs border-b border-sky-100 pb-1.5">
            <span className="text-slate-600">{m1t.after} (Eₖ_f)</span>
            <span className="font-mono-num font-bold text-emerald-700">
              {results.keFinal.toFixed(1)} J
            </span>
          </div>
          <div className="flex items-baseline justify-between text-xs">
            <span className="text-slate-600">{m1t.energyLoss}</span>
            <span
              className={`font-mono-num font-bold ${
                results.keLost > 0.1 ? 'text-rose-600' : 'text-emerald-700'
              }`}
            >
              {results.keLost.toFixed(1)} J
            </span>
          </div>
          {results.keLost > 0.1 && (
            <p className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5 leading-relaxed">
              {m1t.keDissipated}
            </p>
          )}
        </div>
      </aside>
    </div>
  );
};
