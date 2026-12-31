"use client";

import { memo, useLayoutEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { RoundedBox, RoundedBoxGeometry } from "@react-three/drei";
import { Color, MathUtils, Matrix4, type Group, type InstancedMesh, type MeshStandardMaterial } from "three";
import type { DebtInstrumentProps } from "./types";

const bronze = {
  color: "#B89B6A", metalness: 0.85, roughness: 0.28,
  emissive: "#8B6234", emissiveIntensity: 0.45,
};
const lacquer = { color: "#181716", metalness: 0.18, roughness: 0.36 };
const ceramic = { color: "#FAF7F2", metalness: 0.02, roughness: 0.37 };
const jade = new Color("#2E6F56");
const cinnabar = new Color("#C83E2B");
const armLength = 2.21;
const pivotHeight = -0.17;
const quarterTurn = Math.PI / 2;

// A demand-rendered scene can receive a long first delta after a pause.
function approach(current: number, target: number, delta: number) {
  const next = MathUtils.damp(current, target, 11, Math.min(delta, 1 / 30));
  return Math.abs(next - target) < 0.0001 ? target : next;
}

const Stand = memo(function Stand() {
  return (
    <group>
      <mesh position-y={-1.278}>
        <cylinderGeometry args={[0.91, 0.95, 0.144, 48]} />
        <meshStandardMaterial {...lacquer} />
      </mesh>
      <mesh position-y={-1.183}>
        <cylinderGeometry args={[0.84, 0.89, 0.047, 48]} />
        <meshStandardMaterial {...bronze} />
      </mesh>
      <mesh position-y={-1.092}>
        <cylinderGeometry args={[0.64, 0.75, 0.14, 48]} />
        <meshStandardMaterial {...lacquer} />
      </mesh>
      <mesh position-y={-0.638} rotation-y={Math.PI / 4}>
        <cylinderGeometry args={[0.25, 0.54, 0.8, 4]} />
        <meshStandardMaterial {...bronze} />
      </mesh>
      <mesh position={[0, -0.637, 0.288]} rotation-x={-0.25}>
        <boxGeometry args={[0.2, 0.8, 0.023]} />
        <meshStandardMaterial {...lacquer} />
      </mesh>
      <mesh position-y={pivotHeight} rotation-x={quarterTurn}>
        <cylinderGeometry args={[0.247, 0.247, 0.61, 48]} />
        <meshStandardMaterial {...bronze} />
      </mesh>
      <mesh position={[0, pivotHeight, 0.319]} rotation-x={quarterTurn}>
        <cylinderGeometry args={[0.197, 0.197, 0.035, 48]} />
        <meshStandardMaterial {...lacquer} />
      </mesh>
      <mesh position={[0, pivotHeight, 0.356]} rotation-x={quarterTurn}>
        <cylinderGeometry args={[0.127, 0.143, 0.05, 36]} />
        <meshStandardMaterial {...bronze} />
      </mesh>
    </group>
  );
});

const Beam = memo(function Beam() {
  return (
    <>
      <RoundedBox args={[4.82, 0.166, 0.34]} radius={0.025} smoothness={1} bevelSegments={1}>
        <meshStandardMaterial {...bronze} />
      </RoundedBox>
      <mesh position-z={0.17}>
        <boxGeometry args={[4.67, 0.073, 0.012]} />
        <meshStandardMaterial {...lacquer} />
      </mesh>
      <mesh position-z={0.382}>
        <boxGeometry args={[0.16, 0.025, 0.01]} />
        <meshStandardMaterial {...lacquer} />
      </mesh>
      {[-armLength, armLength].map((x) => (
        <mesh key={x} position-x={x} rotation-x={quarterTurn}>
          <cylinderGeometry args={[0.091, 0.091, 0.405, 24]} />
          <meshStandardMaterial {...bronze} />
        </mesh>
      ))}
    </>
  );
});

const Pan = memo(function Pan() {
  return (
    <>
      <mesh position-y={0.077}>
        <cylinderGeometry args={[0.29, 0.14, 0.12, 32]} />
        <meshStandardMaterial {...bronze} />
      </mesh>
      <RoundedBox args={[1.61, 0.085, 1.19]} radius={0.026} position-y={0.166} smoothness={1} bevelSegments={1}>
        <meshStandardMaterial {...bronze} />
      </RoundedBox>
      <mesh position-y={0.217}>
        <boxGeometry args={[1.48, 0.021, 1.09]} />
        <meshStandardMaterial {...lacquer} />
      </mesh>
    </>
  );
});

// One fitted lacquer weight and one metal seam per facility, in two draw calls.
function DebtStack({ loans, beforeTotalDebt }: Pick<DebtInstrumentProps, "loans" | "beforeTotalDebt">) {
  const weights = useRef<InstancedMesh>(null);
  const seams = useRef<InstancedMesh>(null);
  const matrix = useMemo(() => new Matrix4(), []);
  const unit = Number(beforeTotalDebt) > 0 ? 1.32 / Number(beforeTotalDebt) : 0;
  const heights = useRef(loans.map(loan => Number(loan.beforePrincipal) * unit));
  const goals = loans.map(loan => Number(loan.afterPrincipal) * unit);

  useFrame(({ invalidate }, delta) => {
    if (!weights.current || !seams.current) return;
    let moving = false;
    let y = 0;
    let visible = 0;
    for (let i = 0; i < goals.length; i++) {
      const target = goals[i]!;
      const height = heights.current[i] = approach(heights.current[i]!, target, delta);
      moving ||= height !== target;
      if (height === 0) continue;
      const seam = Math.min(0.026, height * 0.16);
      matrix.makeScale(1.34, height - seam, 1).setPosition(0, y + (height - seam) / 2, 0);
      weights.current.setMatrixAt(visible, matrix);
      matrix.makeScale(1.29, seam, 0.962).setPosition(0, y + height - seam / 2, 0);
      seams.current.setMatrixAt(visible, matrix);
      visible++;
      y += height;
    }
    weights.current.count = seams.current.count = visible;
    weights.current.instanceMatrix.needsUpdate = true;
    seams.current.instanceMatrix.needsUpdate = true;
    if (moving) invalidate();
  });

  if (!loans.length) return null;
  return (
    <group position-y={0.228}>
      <instancedMesh ref={weights} args={[undefined, undefined, loans.length]} frustumCulled={false}>
        <RoundedBoxGeometry radius={0.045} smoothness={1} bevelSegments={1} />
        <meshStandardMaterial {...lacquer} />
      </instancedMesh>
      <instancedMesh ref={seams} args={[undefined, undefined, loans.length]} frustumCulled={false}>
        <boxGeometry />
        <meshStandardMaterial {...bronze} />
      </instancedMesh>
    </group>
  );
}

// The ceramic weight has a fine metal waist, a stepped lid and a central knob.
const Counterweight = memo(function Counterweight() {
  return (
    <>
      <mesh position-y={0.436}>
        <cylinderGeometry args={[0.606, 0.557, 0.426, 48]} />
        <meshStandardMaterial {...ceramic} />
      </mesh>
      <mesh position-y={0.682}>
        <cylinderGeometry args={[0.613, 0.613, 0.068, 48]} />
        <meshStandardMaterial {...bronze} />
      </mesh>
      <mesh position-y={0.84}>
        <cylinderGeometry args={[0.54, 0.607, 0.25, 48]} />
        <meshStandardMaterial {...ceramic} />
      </mesh>
      <mesh position-y={0.989}>
        <cylinderGeometry args={[0.426, 0.49, 0.048, 48]} />
        <meshStandardMaterial {...bronze} />
      </mesh>
      <mesh position-y={1.066}>
        <cylinderGeometry args={[0.191, 0.154, 0.11, 32]} />
        <meshStandardMaterial {...bronze} />
      </mesh>
    </>
  );
});

function CovenantRing({ position, covenant }: {
  position: number;
  covenant: DebtInstrumentProps["covenants"][number];
}) {
  const ring = useRef<Group>(null);
  const enamel = useRef<MeshStandardMaterial>(null);
  const tilt = useRef(covenant.beforeStatus === "breach" ? 1 : 0);
  const goal = covenant.afterStatus === "breach" ? 1 : 0;
  useFrame(({ invalidate }, delta) => {
    if (!ring.current || !enamel.current) return;
    const offset = tilt.current = approach(tilt.current, goal, delta);
    ring.current.rotation.x = offset * 0.115;
    ring.current.rotation.z = offset * 0.052;
    enamel.current.color.copy(jade).lerp(cinnabar, offset);
    enamel.current.emissive.copy(enamel.current.color);
    enamel.current.emissiveIntensity = 0.1 + offset * 0.42;
    if (offset !== goal) invalidate();
  });
  return (
    <group ref={ring} position-y={-0.86 - position * 0.19}>
      <group scale={[1.12 + position * 1.36, 1, 0.63 + position * 0.69]}>
        <mesh rotation-x={quarterTurn}>
          <torusGeometry args={[1, 0.021, 6, 80]} />
          <meshStandardMaterial {...bronze} />
        </mesh>
        <mesh rotation-x={quarterTurn} position-y={0.016}>
          <torusGeometry args={[1, 0.015, 6, 80]} />
          <meshStandardMaterial ref={enamel} roughness={0.43} metalness={0.14} />
        </mesh>
      </group>
    </group>
  );
}

export default function DebtEquilibriumSculpture(props: DebtInstrumentProps) {
  const { beforeTotalDebt, afterTotalDebt, beforeDscr, afterDscr, loans, covenants } = props;
  const beam = useRef<Group>(null);
  const left = useRef<Group>(null);
  const right = useRef<Group>(null);
  const requestFrame = useThree(state => state.invalidate);
  // Sliders can change just the animation targets while the canvas is idle.
  useLayoutEffect(() => requestFrame(), [requestFrame, props]);

  // Only map engine results to the instrument's travel. A missing DSCR leaves
  // the counterweight at its baseline position, without implying a zero ratio.
  const travel = Number(beforeTotalDebt) > 0
    ? MathUtils.clamp(Number(afterTotalDebt) / Number(beforeTotalDebt), 0, 1) : 0;
  const coverage = afterDscr === null || beforeDscr === null ? 0 : Math.tanh(afterDscr - beforeDscr);
  const angle = props.level ? 0 : travel * Math.min(0.17, 0.142 - coverage * 0.13);
  useFrame(({ invalidate }, delta) => {
    if (!beam.current || !left.current || !right.current) return;
    const pitch = approach(beam.current.rotation.z, angle, delta);
    beam.current.rotation.z = pitch;
    // The two pivot bearings keep both pans horizontal as the beam travels.
    left.current.rotation.z = right.current.rotation.z = -pitch;
    if (pitch !== angle) invalidate();
  });
  return (
    <>
      <Stand />
      <group ref={beam} position-y={pivotHeight}>
        <Beam />
        <group ref={left} position-x={-armLength}>
          <Pan />
          <DebtStack key={loans.map(loan => loan.loanId).join(":")} loans={loans} beforeTotalDebt={beforeTotalDebt} />
        </group>
        <group ref={right} position-x={armLength}>
          <Pan />
          <Counterweight />
        </group>
      </group>
      {covenants.map((covenant, index) => (
        <CovenantRing key={index} covenant={covenant}
          position={index / Math.max(1, covenants.length - 1)} />
      ))}
    </>
  );
}
