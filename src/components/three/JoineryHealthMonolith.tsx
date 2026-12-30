"use client";

import { useEffect, useMemo, useRef } from "react";
import { RoundedBox } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import {
  BoxGeometry, DataTexture, ExtrudeGeometry, LinearFilter, LinearMipmapLinearFilter,
  MathUtils, RepeatWrapping, Shape, SRGBColorSpace, type Group,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { IndicatorStatus } from "@/engine/ratios";
import type { HealthInstrumentProps } from "./types";

const settings = {
  healthy: { y: 0, z: 0, rotX: 0, color: "#2E6F56", glow: 0.13 },
  watch: { y: 0.18, z: 0.12, rotX: 0, color: "#B87A28", glow: 0.25 },
  distressed: { y: 0.38, z: 0.28, rotX: 0.08, color: "#C83E2B", glow: 0.48 },
};
const bronze = { color: "#B89B6A", metalness: 0.85, roughness: 0.28, emissive: "#4E371D", emissiveIntensity: 0.35 };
const lacquer = { color: "#181716", roughness: 0.53, metalness: 0.12 };
const pitch = 1.56;

// Quarter-sawn growth lines with fine fibres and a slow drift along the grain.
// All twelve pieces sample different parts of one deterministic texture.
function hinoki() {
  const width = 1024;
  const height = 256;
  const pixels = new Uint8Array(width * height * 4);
  let seed = 126;
  for (let x = 0; x < width; x++) {
    const u = x / width * Math.PI * 2;
    const bend = Math.sin(u * 3) * 0.65 + Math.sin(u * 7) * 0.16;
    for (let y = 0; y < height; y++) {
      const v = y / height * Math.PI * 2;
      const ring = v * 27 + bend + 1.5 * Math.sin(v * 4 + u) + 0.75 * Math.sin(v * 11 - u * 2);
      const latewood = ((1 + Math.cos(ring)) * 0.5) ** 5;
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      const grain = 12 + 6 * Math.sin(v * 7 + u) + 32 * latewood + (seed >>> 28);
      const i = (y * width + x) * 4;
      pixels[i] = 255 - grain * 0.56;
      pixels[i + 1] = 255 - grain * 0.89;
      pixels[i + 2] = 255 - grain;
      pixels[i + 3] = 255;
    }
  }
  const map = new DataTexture(pixels, width, height);
  map.colorSpace = SRGBColorSpace;
  map.wrapS = map.wrapT = RepeatWrapping;
  map.generateMipmaps = true;
  map.minFilter = LinearMipmapLinearFilter;
  map.magFilter = LinearFilter;
  map.needsUpdate = true;
  return map;
}

// The two profiles share a tapered dovetail, with a narrow reveal along the cut.
function timber(index: number, upper: boolean) {
  const outline = new Shape();
  const edge = upper ? 0.405 : -0.57;
  const seam = upper ? -0.169 : -0.201;
  const shoulder = upper ? 0.147 : 0.106;
  outline.moveTo(-0.738, edge);
  outline.lineTo(-0.738, seam);
  outline.lineTo(-shoulder, seam);
  outline.lineTo(-shoulder - 0.099, seam + 0.304);
  outline.lineTo(shoulder + 0.099, seam + 0.304);
  outline.lineTo(shoulder, seam);
  outline.lineTo(0.738, seam);
  outline.lineTo(0.738, edge);
  outline.closePath();
  const part = new ExtrudeGeometry(outline, {
    depth: 1.326, bevelSize: 0.014, bevelThickness: 0.016, bevelSegments: 2,
  });
  const uv = part.getAttribute("uv");
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, (uv.getX(i) + index * pitch) / 10, uv.getY(i) * 0.75 + index * 0.18 + (upper ? 0.5 : 0));
  }
  return part.translate(0, 0, -0.733);
}

// Batch the repeated inlays of each finish into a single draw.
type Bar = [x: number, y: number, z: number, width: number, height: number, depth: number];
function bars(...pieces: Bar[]) {
  return mergeGeometries(pieces.map(([x, y, z, width, height, depth]) =>
    new BoxGeometry(width, height, depth).translate(x, y, z)));
}

function makeParts() {
  const map = hinoki();
  const plinthInlay = bars(
    [0, -0.793, 0, 9.85, 0.018, 1.78],
    [-4.765, -0.69, 0, 0.036, 0.02, 1.62],
    [4.765, -0.69, 0, 0.036, 0.02, 1.62],
  );
  const track = bars(
    [0, -0.647, -0.045, 1.49, 0.087, 1.5],
    [0, -0.383, -0.16, 1.21, 0.46, 0.99],
  );
  const enamel = bars(
    [0, -0.59, -0.026, 1.414, 0.039, 1.43],
    [0, -0.388, 0.352, 0.49, 0.408, 0.075],
  );
  const key = bars(
    [0, 0.419, -0.07, 1.471, 0.011, 0.044],
    [0, 0.421, -0.07, 0.145, 0.019, 0.62],
    [0, -0.042, 0.608, 0.114, 0.114, 0.018],
    [0, -0.538, 0.61, 1.43, 0.017, 0.012],
  );
  const inlay = bars(
    [0, -0.538, 0.617, 0.44, 0.037, 0.01],
    [0, 0.433, -0.07, 0.081, 0.008, 0.55],
  );
  return { map, plinthInlay, track, enamel, key, inlay };
}

type BlockProps = Pick<HealthInstrumentProps, "onHover" | "onSelect" | "level"> & {
  index: number; active: boolean; status: IndicatorStatus; parts: ReturnType<typeof makeParts>;
};

function Block({ index, active, status, parts, onHover, onSelect, level }: BlockProps) {
  const body = useRef<Group>(null);
  const cap = useRef<Group>(null);
  const { y, z, rotX } = level ? settings.healthy : settings[status];
  const { color, glow } = settings[status];
  const pieces = useMemo(() => [timber(index, true), timber(index, false)] as const, [index]);
  useEffect(() => () => pieces.forEach(piece => piece.dispose()), [pieces]);

  useFrame(({ invalidate }, delta) => {
    const block = body.current!;
    const highlight = cap.current!;
    const amount = 1 - Math.exp(-10 * Math.min(delta, 0.05));
    let moving = false;
    function approach(value: number, destination: number) {
      if (Math.abs(value - destination) < 0.0005) return destination;
      moving = true;
      return MathUtils.lerp(value, destination, amount);
    }
    block.position.y = approach(block.position.y, y);
    block.position.z = approach(block.position.z, z);
    block.rotation.x = approach(block.rotation.x, rotX);
    highlight.position.y = approach(highlight.position.y, active ? 0.048 : 0);
    if (moving) invalidate();
  });

  return (
    <group position-x={(index - 2.5) * pitch}
      onPointerOver={event => { event.stopPropagation(); onHover(index); }}
      onPointerOut={() => onHover(null)}
      onClick={event => { event.stopPropagation(); onSelect(index); }}>
      <mesh geometry={parts.track}><meshStandardMaterial {...lacquer} /></mesh>
      <mesh geometry={parts.enamel}>
        <meshStandardMaterial color={color} emissive={color} emissiveIntensity={glow} roughness={0.42} />
      </mesh>
      <group ref={body}>
        <mesh geometry={pieces[0]}>
          <meshStandardMaterial map={parts.map} color="#D8C3A5" roughness={0.63} />
        </mesh>
        <mesh geometry={pieces[1]}>
          <meshStandardMaterial map={parts.map} color="#BF9C71" roughness={0.68} />
        </mesh>
        <group ref={cap}>
          <mesh geometry={parts.key}>
            <meshStandardMaterial {...bronze} emissiveIntensity={active ? 1.1 : 0.35} />
          </mesh>
          <mesh geometry={parts.inlay}>
            <meshStandardMaterial color={color} emissive={color} emissiveIntensity={glow} roughness={0.48} />
          </mesh>
        </group>
      </group>
    </group>
  );
}

export default function JoineryHealthMonolith({ indicators, hovered, onHover, onSelect, level }: HealthInstrumentProps) {
  const parts = useMemo(() => makeParts(), []);
  useEffect(() => () => Object.values(parts).forEach(part => part.dispose()), [parts]);
  return (
    <group>
      <RoundedBox position-y={-0.871} args={[9.96, 0.138, 1.84]} radius={0.028} smoothness={1}>
        <meshStandardMaterial {...lacquer} />
      </RoundedBox>
      <mesh geometry={parts.plinthInlay}><meshStandardMaterial {...bronze} /></mesh>
      <RoundedBox position-y={-0.737} args={[9.79, 0.094, 1.736]} radius={0.017} smoothness={1}>
        <meshStandardMaterial {...lacquer} />
      </RoundedBox>
      {indicators.map(({ status }, index) => (
        <Block key={index} level={level} index={index} status={status} active={hovered === index}
          parts={parts} onHover={onHover} onSelect={onSelect} />
      ))}
    </group>
  );
}
