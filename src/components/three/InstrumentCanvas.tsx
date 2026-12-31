"use client";

import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { ContactShadows } from "@react-three/drei";
import { MathUtils } from "three";
import { useEffect, useRef } from "react";
import DebtEquilibriumSculpture from "./DebtEquilibriumSculpture";
import type { InstrumentProps } from "./types";

function Studio({ onLoss }: { onLoss: () => void }) {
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
    const zoom = Math.min(size.width / 6.8, size.height / 3.95);
    if (camera.zoom !== zoom) {
      camera.zoom = zoom;
      camera.lookAt(0, 0.07, 0);
      camera.updateProjectionMatrix();
    }
    const x = 1.8 + target.current.x;
    const y = 3.1 + target.current.y;
    if (Math.abs(camera.position.x - x) + Math.abs(camera.position.y - y) < 0.001) return;
    camera.position.x = MathUtils.damp(camera.position.x, x, 8, Math.min(delta, 0.04));
    camera.position.y = MathUtils.damp(camera.position.y, y, 8, Math.min(delta, 0.04));
    camera.lookAt(0, 0.07, 0);
    invalidate();
  });

  return <>
    <hemisphereLight args={["#fff8e9", "#d1b699", 1.45]} />
    <directionalLight position={[-4, 7, 4]} color="#fff1d6" intensity={2.15} />
    <directionalLight position={[5, 3, 3]} color="#e1ebff" intensity={1.05} />
    <directionalLight position={[0, 5, -6]} color="#ffedce" intensity={1.3} />
    {/* The plinth is fixed. Recompute the balance shadow only on requested frames. */}
    <ContactShadows frames={Infinity} scale={[8, 5]} position={[0, -1.36, 0]}
      resolution={256} opacity={0.45} blur={1.65} far={1.65} color="#36271c" />
  </>;
}

export default function InstrumentCanvas(props: InstrumentProps & { onLoss: () => void }) {
  return (
    <Canvas orthographic camera={{ position: [1.8, 3.1, 12], near: 0.1, far: 50 }}
      frameloop="demand" dpr={[1, 1.5]} gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
      onCreated={({ invalidate }) => invalidate()} fallback={null}>
      <DebtEquilibriumSculpture {...props.data} />
      <Studio onLoss={props.onLoss} />
    </Canvas>
  );
}
