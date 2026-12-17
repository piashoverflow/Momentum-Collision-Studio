import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  RotateCcw,
  ShieldCheck,
  AlertTriangle,
  OctagonAlert,
  Gauge,
} from 'lucide-react';
import { copy, Lang } from '../i18n';
import {
  computeCrash,
  crashForceAtTime,
  SAFETY_DURATION,
  SafetyTier,
} from '../physics/calculations';
import { ProgressiveSlider } from './ProgressiveSlider';
import {
  drawLabGrid,
  drawRoundedRect,
  drawVectorArrow,
  syncRetinaCanvas,
} from '../utils/canvasHelpers';

interface Module3SafetyProps {
  lang: Lang;
  resetSignal: number;
}

interface CrashSimState {
  phase: 'ready' | 'approach' | 'impact' | 'done';
  approachProgress: number; // 0..1
  impactElapsed: number;    // physical seconds 0..deltaT
  wheelAngle: number;
  flashAlpha: number;
  debris: Array<{ x: number; y: number; vx: number; vy: number; life: number; color: string }>;
}

const GRAPH_T_MAX = 0.24;

export const Module3Safety: React.FC<Module3SafetyProps> = ({ lang, resetSignal }) => {
  const t = copy[lang];
  const m3t = t.m3;

  const [speedMs, setSpeedMs] = useState(20);
  const [passengerMass, setPassengerMass] = useState(70);
  const [tier, setTier] = useState<SafetyTier>('full');
  const [timeScale, setTimeScale] = useState<number>(0.5);
  const [phaseUI, setPhaseUI] = useState<CrashSimState['phase']>('ready');

  const results = useMemo(
    () => computeCrash(speedMs, passengerMass, tier),
    [speedMs, passengerMass, tier]
  );

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const simRef = useRef<CrashSimState>({
    phase: 'ready',
    approachProgress: 0,
    impactElapsed: 0,
    wheelAngle: 0,
    flashAlpha: 0,
    debris: [],
  });

  const resetCrash = (autoRun = false) => {
    simRef.current = {
      phase: autoRun ? 'approach' : 'ready',
      approachProgress: 0,
      impactElapsed: 0,
      wheelAngle: 0,
      flashAlpha: 0,
      debris: [],
    };
    setPhaseUI(autoRun ? 'approach' : 'ready');
  };

  useEffect(() => {
    if (resetSignal > 0) {
      setSpeedMs(20);
      setPassengerMass(70);
      setTier('full');
      setTimeScale(0.5);
      resetCrash(false);
    }
  }, [resetSignal]);

  useEffect(() => {
    resetCrash(false);
  }, [speedMs, passengerMass, tier]);

  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();

    const loop = (now: number) => {
      const rawDt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      const sim = simRef.current;

      if (sim.phase === 'approach') {
        const approachRate = (speedMs / 20) * 1.15 * timeScale;
        sim.approachProgress += approachRate * rawDt;
        sim.wheelAngle += speedMs * 0.68 * rawDt * timeScale;
        if (sim.approachProgress >= 1) {
          sim.approachProgress = 1;
          sim.phase = 'impact';
          sim.impactElapsed = 0;
          sim.flashAlpha = tier === 'none' ? 1.0 : tier === 'seatbelt' ? 0.55 : 0.25;
          // Realistic crash sparks & glass/metal debris burst
          const count = tier === 'none' ? 22 : tier === 'seatbelt' ? 14 : 10;
          sim.debris = Array.from({ length: count }, () => ({
            x: 0,
            y: (Math.random() - 0.5) * 28,
            vx: -(30 + Math.random() * 125),
            vy: -(35 + Math.random() * 110),
            life: 1,
            color:
              Math.random() > 0.45
                ? tier === 'none'
                  ? '#fb7185'
                  : '#f59e0b'
                : '#cbd5e1',
          }));
          setPhaseUI('impact');
        }
      } else if (sim.phase === 'impact') {
        const visualTimeDilation = 0.17 * timeScale;
        sim.impactElapsed += rawDt * visualTimeDilation;
        sim.flashAlpha = Math.max(0, sim.flashAlpha - rawDt * 2.1);

        if (sim.impactElapsed >= results.deltaT) {
          sim.impactElapsed = results.deltaT;
          sim.phase = 'done';
          setPhaseUI('done');
        }
      } else if (sim.flashAlpha > 0) {
        sim.flashAlpha = Math.max(0, sim.flashAlpha - rawDt * 2.3);
      }

      if (sim.debris.length > 0) {
        for (const d of sim.debris) {
          d.x += d.vx * rawDt;
          d.y += d.vy * rawDt;
          d.vy += 260 * rawDt;
          d.life = Math.max(0, d.life - rawDt * 1.4);
        }
        sim.debris = sim.debris.filter((d) => d.life > 0.02);
      }

      const canvas = canvasRef.current;
      if (canvas) {
        const synced = syncRetinaCanvas(canvas);
        if (synced) {
          const { ctx, width, height } = synced;
          ctx.clearRect(0, 0, width, height);

          // Fit both Crash Corridor (54%) and Live F-t Impulse Graph (46%) cleanly in one viewport!
          const topH = Math.round(height * 0.54);
          const graphTop = topH + 8;
          const graphH = height - graphTop;

          // ===== TOP HALF: REALISTIC CUTAWAY SEDAN CRASH-TEST CORRIDOR =====
          const skyGrad = ctx.createLinearGradient(0, 0, 0, topH);
          skyGrad.addColorStop(0, '#f2f9ff');
          skyGrad.addColorStop(1, '#e8f4fe');
          ctx.fillStyle = skyGrad;
          ctx.fillRect(0, 0, width, topH);
          drawLabGrid(ctx, 0, 0, width, topH, 26);

          ctx.font = '600 11.5px "Hind Siliguri", "Plus Jakarta Sans", sans-serif';
          ctx.fillStyle = '#0f172a';
          ctx.textAlign = 'left';
          ctx.fillText(m3t.sledStageTitle, 14, 20);

          if (sim.flashAlpha > 0.02 && tier === 'none') {
            ctx.fillStyle = `rgba(225, 29, 72, ${sim.flashAlpha * 0.22})`;
            ctx.fillRect(0, 0, width, topH);
          }

          const roadY = Math.round(topH * 0.82);
          const barrierW = 40;
          const barrierX = width - barrierW - 20;

          // Asphalt test corridor roadbed with yellow safety striping
          const roadGrad = ctx.createLinearGradient(0, roadY, 0, roadY + 18);
          roadGrad.addColorStop(0, '#475569');
          roadGrad.addColorStop(1, '#1e293b');
          ctx.fillStyle = roadGrad;
          ctx.fillRect(14, roadY, width - 28, 16);

          // Calibrated white test-track dashes
          ctx.fillStyle = 'rgba(248, 250, 252, 0.55)';
          for (let dx = 32; dx < barrierX - 18; dx += 44) {
            ctx.fillRect(dx, roadY + 7, 18, 2);
          }

          // Reinforced Concrete Crash Barrier anchored with heavy steel floor bolts
          const barrierH = 112;
          const barrierTopY = roadY - barrierH;
          ctx.save();
          drawRoundedRect(ctx, barrierX, barrierTopY, barrierW, barrierH, 4);
          const concreteGrad = ctx.createLinearGradient(barrierX, 0, barrierX + barrierW, 0);
          concreteGrad.addColorStop(0, '#64748b');
          concreteGrad.addColorStop(0.4, '#475569');
          concreteGrad.addColorStop(1, '#1e293b');
          ctx.fillStyle = concreteGrad;
          ctx.fill();
          ctx.clip();

          // Diagonal yellow/black crash-lab chevron stripes on impact face
          ctx.fillStyle = '#facc15';
          for (let sy = -barrierH; sy < barrierH + 40; sy += 18) {
            ctx.beginPath();
            ctx.moveTo(barrierX, barrierTopY + sy);
            ctx.lineTo(barrierX + 12, barrierTopY + sy - 9);
            ctx.lineTo(barrierX + 12, barrierTopY + sy);
            ctx.lineTo(barrierX, barrierTopY + sy + 9);
            ctx.closePath();
            ctx.fill();
          }
          ctx.restore();

          drawRoundedRect(ctx, barrierX, barrierTopY, barrierW, barrierH, 4);
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 1.6;
          ctx.stroke();

          // Steel anchor flange at barrier base
          ctx.fillStyle = '#0f172a';
          ctx.fillRect(barrierX - 5, roadY - 5, barrierW + 10, 6);

          ctx.font = '600 10px "Hind Siliguri", "Plus Jakarta Sans", sans-serif';
          ctx.fillStyle = '#334155';
          ctx.textAlign = 'center';
          ctx.fillText(m3t.barrierLabel, barrierX + barrierW / 2, barrierTopY - 7);

          // Sedan Kinematics & Crumple Deformation
          const impactFrac =
            sim.phase === 'impact' || sim.phase === 'done'
              ? Math.min(1, sim.impactElapsed / results.deltaT)
              : 0;
          const easedImpact = 0.5 * (1 - Math.cos(Math.PI * impactFrac));

          const cabinChassisW = 144;
          const baseNoseW = tier === 'full' ? 48 : 30;
          const maxCrumplePx = tier === 'full' ? 30 : tier === 'seatbelt' ? 8 : 3;
          const crumplePx = easedImpact * maxCrumplePx;
          const currentNoseW = Math.max(14, baseNoseW - crumplePx);

          const startLeftX = 30;
          const contactLeftX = barrierX - (cabinChassisW + baseNoseW);

          let carLeftX = startLeftX;
          if (sim.phase === 'approach') {
            carLeftX = startLeftX + sim.approachProgress * (contactLeftX - startLeftX);
          } else if (sim.phase === 'impact' || sim.phase === 'done') {
            carLeftX = contactLeftX + crumplePx;
          }

          // Subtle nose-dive pitch during high-g deceleration!
          const pitchLift =
            sim.phase === 'impact' ? Math.sin(Math.PI * impactFrac) * (tier === 'none' ? 5.5 : 3.2) : 0;

          const carBottomY = roadY - 13;
          const lowerBodyH = 30;
          const roofH = 48;
          const carTopY = carBottomY - lowerBodyH;

          // Ground shadow under sedan
          ctx.fillStyle = 'rgba(15, 23, 42, 0.2)';
          ctx.beginPath();
          ctx.ellipse(
            carLeftX + (cabinChassisW + currentNoseW) * 0.5,
            roadY - 1,
            (cabinChassisW + currentNoseW) * 0.48,
            4,
            0,
            0,
            Math.PI * 2
          );
          ctx.fill();

          ctx.save();
          // Pivot gently around front axle during nose-dive impact
          const pivotX = carLeftX + cabinChassisW;
          const pivotY = carBottomY;
          ctx.translate(pivotX, pivotY);
          ctx.rotate((pitchLift * Math.PI) / 180);
          ctx.translate(-pivotX, -pivotY);

          // 1) Sculpted Cutaway Sedan Rear & Cabin Frame
          const bodyGrad = ctx.createLinearGradient(0, carTopY - roofH, 0, carBottomY);
          if (tier === 'full') {
            bodyGrad.addColorStop(0, '#38bdf8');
            bodyGrad.addColorStop(0.5, '#0284c7');
            bodyGrad.addColorStop(1, '#075985');
          } else if (tier === 'seatbelt') {
            bodyGrad.addColorStop(0, '#60a5fa');
            bodyGrad.addColorStop(0.5, '#2563eb');
            bodyGrad.addColorStop(1, '#1e3a8a');
          } else {
            bodyGrad.addColorStop(0, '#94a3b8');
            bodyGrad.addColorStop(0.5, '#475569');
            bodyGrad.addColorStop(1, '#1e293b');
          }

          // Rear trunk + lower rocker sill
          ctx.beginPath();
          ctx.moveTo(carLeftX + 4, carBottomY);
          ctx.lineTo(carLeftX, carTopY + 4);
          ctx.quadraticCurveTo(carLeftX + 2, carTopY - 4, carLeftX + 16, carTopY - 5);
          ctx.lineTo(carLeftX + cabinChassisW, carTopY - 2);
          ctx.lineTo(carLeftX + cabinChassisW, carBottomY);
          ctx.closePath();
          ctx.fillStyle = bodyGrad;
          ctx.fill();
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 1.4;
          ctx.stroke();

          // Red LED taillight on rear corner
          drawRoundedRect(ctx, carLeftX + 1, carTopY + 1, 7, 10, 2);
          ctx.fillStyle = '#e11d48';
          ctx.fill();

          // Cutaway cabin interior recessed dark wall so dummy & airbag stand out sharply
          ctx.beginPath();
          ctx.moveTo(carLeftX + 24, carTopY - 2);
          ctx.lineTo(carLeftX + 42, carTopY - roofH);
          ctx.lineTo(carLeftX + 106, carTopY - roofH);
          ctx.lineTo(carLeftX + cabinChassisW - 4, carTopY - 2);
          ctx.closePath();
          ctx.fillStyle = 'rgba(241, 245, 249, 0.85)';
          ctx.fill();

          // Aerodynamic Roof, C-Pillar & Raked Windshield A-Pillar
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 4.2;
          ctx.lineJoin = 'round';
          ctx.beginPath();
          ctx.moveTo(carLeftX + 20, carTopY - 3);
          ctx.lineTo(carLeftX + 42, carTopY - roofH);
          ctx.lineTo(carLeftX + 106, carTopY - roofH);
          ctx.lineTo(carLeftX + cabinChassisW - 2, carTopY - 2);
          ctx.stroke();

          // Windshield tinted glass highlight
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(carLeftX + 108, carTopY - roofH + 4);
          ctx.lineTo(carLeftX + cabinChassisW - 6, carTopY - 5);
          ctx.stroke();

          // 2) Front Engine Hood & Realistic Buckling Crumple Zone!
          const noseX = carLeftX + cabinChassisW;
          const hoodBuckleY = tier === 'full' ? easedImpact * 14 : 0;

          ctx.beginPath();
          ctx.moveTo(noseX, carTopY - 2);
          // Hood buckles into an inverted-V crease as crumple zone absorbs impact!
          ctx.lineTo(noseX + currentNoseW * 0.48, carTopY - 2 - hoodBuckleY);
          ctx.lineTo(noseX + currentNoseW - 2, carTopY + 5);
          ctx.lineTo(noseX + currentNoseW, carBottomY - 2);
          ctx.lineTo(noseX, carBottomY);
          ctx.closePath();
          ctx.fillStyle = tier === 'full' ? '#e0f2fe' : bodyGrad;
          ctx.fill();
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 1.4;
          ctx.stroke();

          // Internal Accordion Crash-Rails visible inside Full Safety Crumple Zone
          if (tier === 'full') {
            ctx.strokeStyle = '#0284c7';
            ctx.lineWidth = 1.8;
            ctx.beginPath();
            const segs = 5;
            const railMidY = carTopY + lowerBodyH * 0.52;
            ctx.moveTo(noseX + 2, railMidY);
            for (let s = 1; s < segs; s++) {
              const rx = noseX + 2 + ((currentNoseW - 6) * s) / segs;
              const ry = railMidY + (s % 2 === 0 ? -5.5 : 5.5);
              ctx.lineTo(rx, ry);
            }
            ctx.lineTo(noseX + currentNoseW - 2, railMidY);
            ctx.stroke();
          }

          // Headlight lens & subtle headlight beam during approach
          drawRoundedRect(ctx, noseX + currentNoseW - 7, carTopY + 6, 6, 8, 2);
          ctx.fillStyle = '#fef08a';
          ctx.fill();
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 0.8;
          ctx.stroke();

          // 3) Sculpted Bucket Seat, Dashboard & Steering Column inside Cutaway Cabin
          const seatX = carLeftX + 52;
          const seatBaseY = carTopY - 1;
          ctx.fillStyle = '#334155';
          // Seat backrest + headrest
          drawRoundedRect(ctx, seatX - 9, seatBaseY - 33, 8, 32, 3);
          ctx.fill();
          drawRoundedRect(ctx, seatX - 10, seatBaseY - 42, 9, 9, 3);
          ctx.fill();
          // Seat cushion
          drawRoundedRect(ctx, seatX - 6, seatBaseY - 7, 28, 7, 3);
          ctx.fill();

          // Dashboard & Steering Column
          const dashX = carLeftX + cabinChassisW - 14;
          const wheelHubX = dashX - 12;
          const wheelHubY = carTopY - 22;
          drawRoundedRect(ctx, dashX - 6, carTopY - 21, 14, 21, 3);
          ctx.fillStyle = '#1e293b';
          ctx.fill();
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 3.2;
          ctx.beginPath();
          ctx.moveTo(dashX, carTopY - 15);
          ctx.lineTo(wheelHubX, wheelHubY);
          ctx.stroke();
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(wheelHubX - 2.5, wheelHubY - 9.5);
          ctx.lineTo(wheelHubX + 2.5, wheelHubY + 9.5);
          ctx.stroke();

          // 4) Articulated Crash-Test Dummy Kinematics
          const lurchCurve = Math.sin(Math.PI * Math.min(1, impactFrac * 1.05));
          const holdCurve = sim.phase === 'done' ? 0.36 : lurchCurve;
          const maxShift = tier === 'none' ? 24 : tier === 'seatbelt' ? 8.5 : 5;
          const maxAngle = tier === 'none' ? 0.88 : tier === 'seatbelt' ? 0.34 : 0.22;
          const dummyShiftX =
            (sim.phase === 'impact' ? lurchCurve : sim.phase === 'done' ? 0.42 : 0) * maxShift;
          const torsoAngle =
            (sim.phase === 'impact' ? lurchCurve : sim.phase === 'done' ? holdCurve : 0) * maxAngle;

          const hipX = seatX + 8 + dummyShiftX * 0.42;
          const hipY = seatBaseY - 9;
          const torsoLen = 22;
          const shoulderX = hipX + Math.sin(torsoAngle) * torsoLen;
          const shoulderY = hipY - Math.cos(torsoAngle) * torsoLen;
          const headX = shoulderX + Math.sin(torsoAngle * 1.25) * 11;
          const headY = shoulderY - Math.cos(torsoAngle * 1.25) * 11;

          // Billowing Dual-Stage Airbag (for 'full')
          if (tier === 'full' && (sim.phase === 'impact' || sim.phase === 'done')) {
            const bagExpand =
              sim.phase === 'done'
                ? 0.72
                : Math.sin(Math.min(1, impactFrac * 1.35) * Math.PI * 0.65);
            const bagRx = 5 + bagExpand * 19;
            const bagRy = 5 + bagExpand * 16;
            const bagCx = wheelHubX - bagRx * 0.55;
            const bagCy = wheelHubY - 4;
            const bagGrad = ctx.createRadialGradient(
              bagCx - 4,
              bagCy - 4,
              2,
              bagCx,
              bagCy,
              bagRx
            );
            bagGrad.addColorStop(0, '#ffffff');
            bagGrad.addColorStop(0.7, '#f0f9ff');
            bagGrad.addColorStop(1, '#bae6fd');
            ctx.save();
            ctx.beginPath();
            ctx.ellipse(bagCx, bagCy, bagRx, bagRy, -0.15, 0, Math.PI * 2);
            ctx.fillStyle = bagGrad;
            ctx.fill();
            ctx.strokeStyle = '#38bdf8';
            ctx.lineWidth = 1.6;
            ctx.stroke();
            ctx.restore();
          }

          // Dummy Thigh, Shin, Torso & Arm
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.strokeStyle = '#d97706';
          ctx.lineWidth = 5.5;
          ctx.beginPath();
          ctx.moveTo(hipX, hipY);
          ctx.lineTo(hipX + 16, hipY - 1);
          ctx.lineTo(hipX + 23, seatBaseY - 1);
          ctx.stroke();

          ctx.strokeStyle = '#eab308';
          ctx.lineWidth = 7;
          ctx.beginPath();
          ctx.moveTo(hipX, hipY);
          ctx.lineTo(shoulderX, shoulderY);
          ctx.stroke();

          ctx.strokeStyle = '#b45309';
          ctx.lineWidth = 3.5;
          ctx.beginPath();
          ctx.moveTo(shoulderX, shoulderY + 4);
          ctx.lineTo(wheelHubX - 2, wheelHubY + 1);
          ctx.stroke();

          // Crash-Test Dummy Head with High-Contrast Fiducial Target
          ctx.save();
          ctx.translate(headX, headY);
          ctx.beginPath();
          ctx.arc(0, 0, 7.8, 0, Math.PI * 2);
          ctx.fillStyle = '#facc15';
          ctx.fill();
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 1.4;
          ctx.stroke();
          ctx.fillStyle = '#0f172a';
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.arc(0, 0, 4.2, 0, Math.PI / 2);
          ctx.closePath();
          ctx.fill();
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.arc(0, 0, 4.2, Math.PI, Math.PI * 1.5);
          ctx.closePath();
          ctx.fill();
          ctx.restore();

          // 3-Point Tensioned Seatbelt Strap
          if (tier === 'seatbelt' || tier === 'full') {
            ctx.save();
            ctx.strokeStyle = tier === 'full' ? '#059669' : '#0f172a';
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.moveTo(seatX - 4, seatBaseY - 30);
            ctx.lineTo(shoulderX - 1, shoulderY + 2);
            ctx.lineTo(hipX + 3, hipY - 1);
            ctx.stroke();
            ctx.restore();
          }

          // 5) Realistic Alloy 5-Spoke Wheels with Tires & Wheel Arches
          const wheelR = 13.5;
          const wheelXs = [carLeftX + 32, carLeftX + cabinChassisW - 16];
          for (const wx of wheelXs) {
            const wy = roadY - wheelR;
            // Wheel arch cutout
            ctx.beginPath();
            ctx.arc(wx, wy, wheelR + 3, Math.PI, 0);
            ctx.fillStyle = '#0f172a';
            ctx.fill();
            // Rubber tire
            ctx.beginPath();
            ctx.arc(wx, wy, wheelR, 0, Math.PI * 2);
            ctx.fillStyle = '#1e293b';
            ctx.fill();
            // Alloy rim
            ctx.beginPath();
            ctx.arc(wx, wy, wheelR - 4, 0, Math.PI * 2);
            ctx.fillStyle = '#e2e8f0';
            ctx.fill();
            // 5 rotating alloy spokes
            ctx.strokeStyle = '#475569';
            ctx.lineWidth = 1.8;
            for (let s = 0; s < 5; s++) {
              const ang = sim.wheelAngle + (s * Math.PI * 2) / 5;
              ctx.beginPath();
              ctx.moveTo(wx, wy);
              ctx.lineTo(
                wx + Math.cos(ang) * (wheelR - 4.5),
                wy + Math.sin(ang) * (wheelR - 4.5)
              );
              ctx.stroke();
            }
            ctx.beginPath();
            ctx.arc(wx, wy, 2.6, 0, Math.PI * 2);
            ctx.fillStyle = '#0f172a';
            ctx.fill();
          }

          ctx.restore();

          // Flying debris & sparks on barrier contact
          for (const d of sim.debris) {
            ctx.save();
            ctx.globalAlpha = d.life;
            ctx.fillStyle = d.color;
            ctx.fillRect(barrierX + d.x, carTopY + 12 + d.y, 4, 3);
            ctx.restore();
          }

          // Impact Force Halo at contact
          if (sim.phase === 'impact') {
            const instF = crashForceAtTime(sim.impactElapsed, results.deltaT, results.peakForceKN);
            const fNorm = Math.min(1, instF / Math.max(1, results.unprotectedPeakKN));
            const ringR = 12 + fNorm * 32;
            ctx.save();
            ctx.beginPath();
            ctx.arc(barrierX, carTopY + lowerBodyH / 2, ringR, 0, Math.PI * 2);
            ctx.strokeStyle =
              tier === 'none'
                ? 'rgba(225, 29, 72, 0.85)'
                : tier === 'seatbelt'
                ? 'rgba(217, 119, 6, 0.78)'
                : 'rgba(5, 150, 105, 0.78)';
            ctx.lineWidth = 3.2;
            ctx.stroke();
            ctx.restore();
          }

          // Velocity Vector above Sedan
          const instSpeed =
            sim.phase === 'approach' || sim.phase === 'ready'
              ? speedMs
              : sim.phase === 'done'
              ? 0
              : speedMs * (1 - easedImpact);
          if (instSpeed > 0.3) {
            const vPx = Math.max(22, (instSpeed / 40) * 100);
            const arrowY = carTopY - roofH - 14;
            const arrowX = carLeftX + cabinChassisW * 0.42;
            drawVectorArrow(ctx, arrowX, arrowY, arrowX + vPx, arrowY, '#0284c7', 3.2, 10);
            ctx.font = '700 10.5px "JetBrains Mono", monospace';
            ctx.fillStyle = '#0369a1';
            ctx.textAlign = 'left';
            ctx.fillText(`v = ${instSpeed.toFixed(1)} m/s`, arrowX + vPx + 8, arrowY + 4);
          }

          // Status Callout in top-right of sled corridor
          if (sim.phase === 'impact' || sim.phase === 'done') {
            const badgeText =
              tier === 'none'
                ? `${results.avgG.toFixed(0)}g — ${m3t.riskCritical}`
                : tier === 'seatbelt'
                ? `${results.avgG.toFixed(0)}g — ${m3t.riskModerate}`
                : `${results.avgG.toFixed(0)}g — ${m3t.riskSafe}`;
            ctx.font = '700 11px "Hind Siliguri", "Plus Jakarta Sans", sans-serif';
            const tw = ctx.measureText(badgeText).width + 18;
            const bx = Math.max(16, barrierX - tw - 12);
            const by = 12;
            drawRoundedRect(ctx, bx, by, tw, 23, 6);
            ctx.fillStyle =
              tier === 'none' ? '#fff1f2' : tier === 'seatbelt' ? '#fffbeb' : '#ecfdf5';
            ctx.fill();
            ctx.strokeStyle =
              tier === 'none' ? '#fda4af' : tier === 'seatbelt' ? '#fcd34d' : '#6ee7b7';
            ctx.lineWidth = 1.2;
            ctx.stroke();
            ctx.fillStyle =
              tier === 'none' ? '#be123c' : tier === 'seatbelt' ? '#b45309' : '#047857';
            ctx.textAlign = 'center';
            ctx.fillText(badgeText, bx + tw / 2, by + 15.5);
          }

          // Divider
          ctx.strokeStyle = '#bae6fd';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(0, topH + 0.5);
          ctx.lineTo(width, topH + 0.5);
          ctx.stroke();

          // ===== SIMULTANEOUS BOTTOM HALF: LIVE FORCE vs TIME (F–t) IMPULSE GRAPH =====
          const pad = 12;
          const gBoxX = pad;
          const gBoxY = graphTop + 2;
          const gBoxW = width - pad * 2;
          const gBoxH = graphH - 8;

          drawRoundedRect(ctx, gBoxX, gBoxY, gBoxW, gBoxH, 10);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.strokeStyle = '#e0f2fe';
          ctx.lineWidth = 1;
          ctx.stroke();

          ctx.font = '700 11.5px "Hind Siliguri", "Plus Jakarta Sans", sans-serif';
          ctx.fillStyle = '#0f172a';
          ctx.textAlign = 'left';
          ctx.fillText(m3t.graphTitle, gBoxX + 12, gBoxY + 18);

          ctx.font = '600 10px "Hind Siliguri", "Plus Jakarta Sans", sans-serif';
          ctx.textAlign = 'right';
          ctx.fillStyle = '#e11d48';
          ctx.fillText(`--- ${m3t.ghostLabel}`, gBoxX + gBoxW - 12, gBoxY + 17);

          const plotL = gBoxX + 54;
          const plotR = gBoxX + gBoxW - 18;
          const plotT = gBoxY + 30;
          const plotB = gBoxY + gBoxH - 24;
          const plotW = Math.max(100, plotR - plotL);
          const plotH = Math.max(54, plotB - plotT);

          const yMaxKN = Math.max(20, results.unprotectedPeakKN * 1.15);
          const tToX = (sec: number) => plotL + (sec / GRAPH_T_MAX) * plotW;
          const fToY = (kn: number) => plotB - (kn / yMaxKN) * plotH;

          ctx.font = '500 9.5px "JetBrains Mono", monospace';
          ctx.fillStyle = '#64748b';
          ctx.textAlign = 'right';
          for (let i = 0; i <= 4; i++) {
            const valKN = (yMaxKN * i) / 4;
            const gy = fToY(valKN);
            ctx.strokeStyle = i === 0 ? '#475569' : '#e2e8f0';
            ctx.lineWidth = i === 0 ? 1.3 : 1;
            ctx.beginPath();
            ctx.moveTo(plotL, gy);
            ctx.lineTo(plotR, gy);
            ctx.stroke();
            ctx.fillText(`${valKN.toFixed(0)} kN`, plotL - 7, gy + 3);
          }

          ctx.strokeStyle = '#475569';
          ctx.lineWidth = 1.3;
          ctx.beginPath();
          ctx.moveTo(plotL, plotT);
          ctx.lineTo(plotL, plotB);
          ctx.stroke();

          ctx.textAlign = 'center';
          ctx.fillStyle = '#64748b';
          for (let ts = 0; ts <= GRAPH_T_MAX + 0.001; ts += 0.04) {
            const gx = tToX(ts);
            ctx.beginPath();
            ctx.moveTo(gx, plotB);
            ctx.lineTo(gx, plotB + 4);
            ctx.strokeStyle = '#64748b';
            ctx.stroke();
            ctx.fillText(`${ts.toFixed(2)}s`, gx, plotB + 15);
          }

          // Dashed Unprotected Ghost Spike (Δt = 0.02s)
          ctx.save();
          ctx.setLineDash([5, 4]);
          ctx.strokeStyle = 'rgba(225, 29, 72, 0.72)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          const ghostSteps = 48;
          for (let i = 0; i <= ghostSteps; i++) {
            const st = (SAFETY_DURATION.none * i) / ghostSteps;
            const sf = crashForceAtTime(st, SAFETY_DURATION.none, results.unprotectedPeakKN);
            const gx = tToX(st);
            const gy = fToY(sf);
            if (i === 0) ctx.moveTo(gx, gy);
            else ctx.lineTo(gx, gy);
          }
          ctx.stroke();
          ctx.restore();

          ctx.font = '700 9.5px "JetBrains Mono", monospace';
          ctx.fillStyle = '#be123c';
          ctx.textAlign = 'left';
          ctx.fillText(
            `F_peak (${results.unprotectedPeakKN.toFixed(1)} kN)`,
            tToX(SAFETY_DURATION.none * 0.5) + 8,
            fToY(results.unprotectedPeakKN) + 10
          );

          // Active Safety Configuration Curve + Shaded Impulse Area
          const traceLimitT = sim.phase === 'impact' ? sim.impactElapsed : results.deltaT;
          const previewOpacity = sim.phase === 'ready' ? 0.55 : 1.0;

          const activeStroke =
            tier === 'none' ? '#e11d48' : tier === 'seatbelt' ? '#d97706' : '#059669';
          const activeFill =
            tier === 'none'
              ? 'rgba(225, 29, 72, 0.22)'
              : tier === 'seatbelt'
              ? 'rgba(245, 158, 11, 0.24)'
              : 'rgba(16, 185, 129, 0.24)';

          if (traceLimitT > 0.0002) {
            const steps = 80;
            ctx.save();
            ctx.globalAlpha = previewOpacity;

            ctx.beginPath();
            ctx.moveTo(tToX(0), plotB);
            for (let i = 0; i <= steps; i++) {
              const st = (traceLimitT * i) / steps;
              const sf = crashForceAtTime(st, results.deltaT, results.peakForceKN);
              ctx.lineTo(tToX(st), fToY(sf));
            }
            ctx.lineTo(tToX(traceLimitT), plotB);
            ctx.closePath();
            ctx.fillStyle = activeFill;
            ctx.fill();

            ctx.beginPath();
            for (let i = 0; i <= steps; i++) {
              const st = (traceLimitT * i) / steps;
              const sf = crashForceAtTime(st, results.deltaT, results.peakForceKN);
              if (i === 0) ctx.moveTo(tToX(st), fToY(sf));
              else ctx.lineTo(tToX(st), fToY(sf));
            }
            ctx.strokeStyle = activeStroke;
            ctx.lineWidth = 2.8;
            ctx.stroke();

            if (sim.phase === 'impact') {
              const curF = crashForceAtTime(traceLimitT, results.deltaT, results.peakForceKN);
              ctx.beginPath();
              ctx.arc(tToX(traceLimitT), fToY(curF), 4.5, 0, Math.PI * 2);
              ctx.fillStyle = activeStroke;
              ctx.fill();
              ctx.strokeStyle = '#ffffff';
              ctx.lineWidth = 2;
              ctx.stroke();
            }
            ctx.restore();
          }

          if (tier !== 'none') {
            const activeMidX = tToX(results.deltaT * 0.5);
            const activePeakY = fToY(results.peakForceKN);
            ctx.font = '700 10px "JetBrains Mono", monospace';
            ctx.fillStyle = tier === 'seatbelt' ? '#b45309' : '#047857';
            ctx.textAlign = 'center';
            ctx.fillText(
              `F_peak = ${results.peakForceKN.toFixed(1)} kN (Δt = ${results.deltaT.toFixed(2)}s)`,
              Math.min(plotR - 72, Math.max(plotL + 86, activeMidX)),
              Math.max(plotT + 12, activePeakY - 7)
            );
          }

          ctx.font = '700 10.5px "JetBrains Mono", monospace';
          ctx.fillStyle = '#0f172a';
          ctx.textAlign = 'right';
          ctx.fillText(`${m3t.areaLabel} = ${results.deltaP.toFixed(0)} N·s`, plotR - 6, plotT + 16);
        }
      }

      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [speedMs, passengerMass, tier, timeScale, results, m3t]);

  const riskBadge =
    results.riskLevel === 'safe'
      ? {
          icon: <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />,
          text: m3t.riskSafe,
          box: 'bg-emerald-50 border-emerald-300 text-emerald-900',
        }
      : results.riskLevel === 'moderate'
      ? {
          icon: <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />,
          text: m3t.riskModerate,
          box: 'bg-amber-50 border-amber-300 text-amber-900',
        }
      : {
          icon: <OctagonAlert className="w-4 h-4 text-rose-600 shrink-0" />,
          text: m3t.riskCritical,
          box: 'bg-rose-50 border-rose-300 text-rose-900',
        };

  return (
    <div className="flex flex-col lg:flex-row gap-3.5 flex-1 min-h-0">
      {/* LEFT VERTICAL CONTROL DOCK (340px fixed, internally scrollable) */}
      <aside className="w-full lg:w-[340px] shrink-0 bg-white/95 backdrop-blur-sm border border-sky-200 shadow-sm rounded-2xl p-3.5 flex flex-col gap-3.5 lab-scroll lg:overflow-y-auto lg:h-full">
        <div className="border-b border-sky-100 pb-2">
          <h2 className="text-[14.5px] font-bold text-slate-950">{m3t.controlsTitle}</h2>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => resetCrash(true)}
            className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99] text-white font-bold text-sm transition cursor-pointer shadow-sm"
          >
            <Play className="w-4 h-4" />
            <span>{phaseUI === 'done' ? t.replay : m3t.launchTest}</span>
          </button>
          <button
            type="button"
            onClick={() => resetCrash(false)}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-sky-50 hover:bg-sky-100 border border-sky-200 text-slate-800 font-semibold text-sm transition cursor-pointer"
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

        <div className="space-y-3.5 pt-0.5">
          <ProgressiveSlider
            id="m3-speed"
            label={m3t.speed}
            value={speedMs}
            min={10}
            max={40}
            step={1}
            unit="m/s"
            secondaryValue={`${results.speedKmh.toFixed(0)} km/h`}
            onChange={setSpeedMs}
          />
          <ProgressiveSlider
            id="m3-mass"
            label={m3t.passengerMass}
            value={passengerMass}
            min={40}
            max={100}
            step={5}
            unit="kg"
            onChange={setPassengerMass}
          />
        </div>

        <hr className="border-sky-100" />

        <div className="space-y-1.5">
          <p className="text-xs font-bold text-slate-800">{m3t.safetyConfig}</p>
          <div className="space-y-2">
            {(
              [
                {
                  id: 'none' as SafetyTier,
                  title: m3t.configNone,
                  desc: m3t.configNoneDesc,
                  accent: 'border-rose-500 bg-rose-50 text-rose-950',
                },
                {
                  id: 'seatbelt' as SafetyTier,
                  title: m3t.configSeatbelt,
                  desc: m3t.configSeatbeltDesc,
                  accent: 'border-amber-500 bg-amber-50 text-amber-950',
                },
                {
                  id: 'full' as SafetyTier,
                  title: m3t.configFull,
                  desc: m3t.configFullDesc,
                  accent: 'border-emerald-600 bg-emerald-50 text-emerald-950',
                },
              ] as const
            ).map((opt) => {
              const active = tier === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setTier(opt.id)}
                  className={`w-full text-left p-2.5 rounded-xl border transition cursor-pointer space-y-0.5 ${
                    active
                      ? `${opt.accent} shadow-xs`
                      : 'bg-sky-50/40 border-sky-200 text-slate-800 hover:bg-sky-50'
                  }`}
                >
                  <div className="text-xs font-bold leading-snug">{opt.title}</div>
                  <div className="text-[11px] opacity-80 leading-snug">{opt.desc}</div>
                </button>
              );
            })}
          </div>
        </div>
      </aside>

      {/* CENTER SPLIT CANVAS STAGE (Simultaneous Sedan Crash + Live F-t Impulse Graph) */}
      <section className="flex-1 min-w-0 bg-white/95 backdrop-blur-sm border border-sky-200 shadow-sm rounded-2xl p-3 flex flex-col lg:h-full min-h-[520px] lg:min-h-0">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 pb-2 border-b border-sky-100 shrink-0">
          <span className="font-mono-num text-xs font-bold text-slate-800">
            J = F_avg · Δt = m(v − u) = Δp  ⇒  F_avg = |Δp| / Δt
          </span>
          <span className="font-mono-num text-xs font-bold text-emerald-700">
            {results.forceReductionFactor > 1
              ? `↓ ${results.forceReductionFactor.toFixed(0)}× Force Reduction`
              : '1× Baseline Impact'}
          </span>
        </div>

        <div className="relative flex-1 min-h-[460px] lg:min-h-0 mt-2 rounded-xl overflow-hidden border border-sky-100 bg-sky-50/30">
          <canvas ref={canvasRef} className="w-full h-full block" />
        </div>
      </section>

      {/* RIGHT TELEMETRY PANEL (330px fixed, internally scrollable) */}
      <aside className="w-full xl:w-[330px] lg:w-[300px] shrink-0 bg-white/95 backdrop-blur-sm border border-sky-200 shadow-sm rounded-2xl p-3.5 flex flex-col gap-3 lab-scroll lg:overflow-y-auto lg:h-full">
        <div className="border-b border-sky-100 pb-2">
          <h2 className="text-[14.5px] font-bold text-slate-950">{m3t.telemetryTitle}</h2>
        </div>

        <div className={`flex items-center gap-2.5 p-2.5 rounded-xl border ${riskBadge.box}`}>
          {riskBadge.icon}
          <div className="flex-1 min-w-0">
            <div className="text-xs font-bold leading-tight">{riskBadge.text}</div>
            <div className="font-mono-num text-[11px] opacity-80 mt-0.5">
              {results.avgG.toFixed(1)} g avg · {results.peakG.toFixed(1)} g peak
            </div>
          </div>
        </div>

        <div className="bg-sky-50/75 border border-sky-200 rounded-xl p-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-800">{m3t.avgForce}</span>
            <Gauge className="w-4 h-4 text-sky-600" />
          </div>
          <div className="flex items-baseline gap-2">
            <span
              className={`font-mono-num text-3xl font-extrabold ${
                results.riskLevel === 'critical'
                  ? 'text-rose-600'
                  : results.riskLevel === 'moderate'
                  ? 'text-amber-600'
                  : 'text-emerald-700'
              }`}
            >
              {results.avgForceKN.toFixed(2)}
            </span>
            <span className="font-mono-num text-xs font-semibold text-slate-500">kN</span>
            <span className="font-mono-num text-xs font-bold text-slate-700 ml-auto">
              ({results.avgG.toFixed(1)} g)
            </span>
          </div>

          <div className="w-full h-2.5 rounded-full bg-slate-200 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                results.riskLevel === 'critical'
                  ? 'bg-rose-600'
                  : results.riskLevel === 'moderate'
                  ? 'bg-amber-500'
                  : 'bg-emerald-600'
              }`}
              style={{
                width: `${Math.max(
                  6,
                  Math.min(100, (results.peakForceKN / Math.max(1, results.unprotectedPeakKN)) * 100)
                )}%`,
              }}
            />
          </div>

          <div className="flex items-baseline justify-between text-xs pt-1 border-t border-sky-200/70">
            <span className="text-slate-600">{m3t.peakForce}</span>
            <span className="font-mono-num font-bold text-slate-900">
              {results.peakForceKN.toFixed(2)} kN
            </span>
          </div>
        </div>

        <div className="border border-sky-200 rounded-xl p-3 space-y-2">
          <div className="flex items-baseline justify-between text-xs">
            <span className="text-slate-600">{m3t.momentumChange}</span>
            <span className="font-mono-num font-bold text-sky-700">
              {results.deltaP.toFixed(0)} N·s
            </span>
          </div>
          <div className="flex items-baseline justify-between text-xs">
            <span className="text-slate-600">{m3t.impactDuration}</span>
            <span className="font-mono-num font-bold text-emerald-700">
              {results.deltaT.toFixed(2)} s
            </span>
          </div>
          <div className="flex items-baseline justify-between text-xs pt-1.5 border-t border-sky-100">
            <span className="text-slate-600">{m3t.keDissipated}</span>
            <span className="font-mono-num font-bold text-slate-900">
              {results.keKJ.toFixed(2)} kJ
            </span>
          </div>
        </div>

        <div className="bg-emerald-50/60 border border-emerald-200 rounded-xl p-3 space-y-1.5">
          <div className="text-xs font-bold text-emerald-950">{m3t.speedScalingTitle}</div>
          <p className="text-[11px] text-slate-600">{m3t.speedScalingDesc}</p>
          <div className="grid grid-cols-2 gap-2">
            <div className="bg-white rounded-lg p-2 border border-emerald-100">
              <div className="text-[10.5px] text-slate-500">{m3t.momentumFactor}</div>
              <div className="font-mono-num text-base font-extrabold text-sky-700 mt-0.5">
                {results.momentumScaleFrom10.toFixed(1)}×
              </div>
            </div>
            <div className="bg-white rounded-lg p-2 border border-emerald-100">
              <div className="text-[10.5px] text-slate-500">{m3t.energyBrakeFactor}</div>
              <div className="font-mono-num text-base font-extrabold text-rose-600 mt-0.5">
                {results.energyScaleFrom10.toFixed(1)}×
              </div>
            </div>
          </div>
        </div>

        <p className="text-[11.5px] text-slate-700 bg-sky-50 border border-sky-200 rounded-xl p-2.5 leading-relaxed">
          {m3t.impulseNote}
        </p>
      </aside>
    </div>
  );
};
