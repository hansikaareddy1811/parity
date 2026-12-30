"use client";

import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { ContactShadows } from "@react-three/drei";
import { MathUtils } from "three";
import { useEffect, useRef } from "react";
import JoineryHealthMonolith from "./JoineryHealthMonolith";
import DebtEquilibriumSculpture from "./DebtEquilibriumSculpture";
import type { InstrumentProps } from "./types";

function Studio({ health, onLoss }: { health: boolean; onLoss: () => void }) {
  const gl = useThree(state => state.gl);
  const invalidate = useThree(state => state.invalidate);
  const target = useRef({ x: 0, y: 0 });

  useEffect(() => {
    const canvas = gl.domElement;
    function move(event: PointerEvent) {
      if (event.pointerType === "touch") return;
      target.current.x = (event.offsetX / canvas.clientWidth - 0.5) * 0.95;
      target.current.y = (0.5 - event.offsetY / canvas.clientHeight) * 0.42;
      invalidate();
    }
    function leave() {
      target.current.x = 0;
      target.current.y = 0;
      invalidate();
    }
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerleave", leave);
    canvas.addEventListener("webglcontextlost", onLoss);
    return () => {
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerleave", leave);
      canvas.removeEventListener("webglcontextlost", onLoss);
    };
  }, [gl, invalidate, onLoss]);

  useFrame(({ camera, size }, delta) => {
    const zoom = Math.min(size.width / (health ? 10.95 : 6.8), size.height / (health ? 3.05 : 3.95));
    if (camera.zoom !== zoom) {
      camera.zoom = zoom;
      camera.lookAt(0, health ? -0.1 : 0.07, 0);
      camera.updateProjectionMatrix();
    }
    const x = (health ? 2.2 : 1.8) + target.current.x;
    const y = (health ? 3.8 : 3.1) + target.current.y;
    if (Math.abs(camera.position.x - x) + Math.abs(camera.position.y - y) < 0.001) return;
    camera.position.x = MathUtils.damp(camera.position.x, x, 8, Math.min(delta, 0.04));
    camera.position.y = MathUtils.damp(camera.position.y, y, 8, Math.min(delta, 0.04));
    camera.lookAt(0, health ? -0.1 : 0.07, 0);
    invalidate();
  });

  return <>
    <hemisphereLight args={["#fff8e9", "#d1b699", 1.45]} />
    <directionalLight position={[-4, 7, 4]} color="#fff1d6" intensity={2.15} />
    <directionalLight position={[5, 3, 3]} color="#e1ebff" intensity={1.05} />
    <directionalLight position={[0, 5, -6]} color="#ffedce" intensity={1.3} />
    {/* The plinth is fixed. Recompute the balance shadow only on requested frames. */}
    <ContactShadows frames={health ? 1 : Infinity} scale={health ? [13, 5] : [8, 5]} position={[0, health ? -0.95 : -1.36, 0]}
      resolution={256} opacity={0.45} blur={1.65} far={health ? 3 : 1.65} color="#36271c" />
  </>;
}

export default function InstrumentCanvas(props: InstrumentProps & { onLoss: () => void }) {
  const health = props.kind === "health";
  return (
    <Canvas orthographic camera={{ position: health ? [2.2, 3.8, 12] : [1.8, 3.1, 12], near: 0.1, far: 50 }}
      frameloop="demand" dpr={[1, 1.5]} gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
      onCreated={({ invalidate }) => invalidate()} fallback={null}>
      {props.kind === "health" ? <JoineryHealthMonolith {...props.data} /> : <DebtEquilibriumSculpture {...props.data} />}
      <Studio health={health} onLoss={props.onLoss} />
    </Canvas>
  );
}
