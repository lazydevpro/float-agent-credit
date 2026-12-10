"use client";

import { Environment, Lightformer, RoundedBox } from "@react-three/drei";
import { Canvas, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { CLEAR, CrateModel, GOLD, Island, JADE, Robot, coinGeo, mossTop, rng } from "./CreditScene";
import { loadNature } from "./Nature";

/**
 * Small dioramas in the hero's style, one per idea on the landing page (art direction:
 * docs/design-refs/gemini-loop-icons.png and gemini-trust-*.png). They are rendered once to transparent
 * PNGs (scripts/render-dioramas.sh -> public/3d/scene-*.png), so the page itself carries no extra WebGL.
 */

const S: [number, number, number] = [0.95, 0.8, 0.9];
const TOP = mossTop(0, 0) * S[1] * 0.9;
const JADE_SOLID = { color: "#4f9e78", roughness: 0.22, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.06, sheen: 0.4, sheenColor: "#c9ffe0", envMapIntensity: 1.3 };
const ICE = { ...CLEAR, color: "#dcefff", opacity: 0.38, roughness: 0.12 };

function Coin({ position, rotation, scale = 1 }: { position: [number, number, number]; rotation?: [number, number, number]; scale?: number }) {
  return (
    <mesh geometry={coinGeo} position={position} rotation={rotation} scale={scale} castShadow>
      <meshPhysicalMaterial {...GOLD} />
    </mesh>
  );
}

/** A loose heap of coins on a surface. */
function Heap({ n, spread, seed, y = 0 }: { n: number; spread: number; seed: number; y?: number }) {
  const items = useMemo(() => {
    const r = rng(seed);
    return Array.from({ length: n }, (_, k) => ({
      p: [(r() - 0.5) * spread, y + 0.02 + Math.floor(k / 4) * 0.025, (r() - 0.5) * spread] as [number, number, number],
      rot: [(r() - 0.5) * 0.6, r() * 3, (r() - 0.5) * 0.6] as [number, number, number],
    }));
  }, [n, spread, seed, y]);
  return (
    <>
      {items.map((c, k) => (
        <Coin key={k} position={c.p} rotation={c.rot} scale={0.62} />
      ))}
    </>
  );
}

/* ------------------------------------------------------------------ the loop */

function Safe() {
  return (
    <group position-y={TOP} rotation-y={0.5}>
      <RoundedBox args={[0.62, 0.56, 0.58]} radius={0.07} smoothness={6} position-y={0.28} castShadow receiveShadow>
        <meshPhysicalMaterial {...JADE_SOLID} />
      </RoundedBox>
      {/* door */}
      <RoundedBox args={[0.46, 0.4, 0.04]} radius={0.03} smoothness={4} position={[0, 0.27, 0.29]} castShadow>
        <meshPhysicalMaterial {...JADE_SOLID} color="#5fb08a" />
      </RoundedBox>
      {/* dial */}
      <group position={[0, 0.27, 0.32]}>
        <mesh>
          <torusGeometry args={[0.1, 0.018, 16, 48]} />
          <meshPhysicalMaterial {...GOLD} />
        </mesh>
        <mesh rotation-x={Math.PI / 2}>
          <cylinderGeometry args={[0.035, 0.035, 0.03, 24]} />
          <meshPhysicalMaterial {...GOLD} />
        </mesh>
        {[0, 1, 2, 3].map((k) => (
          <mesh key={k} rotation-z={(k * Math.PI) / 4}>
            <boxGeometry args={[0.19, 0.012, 0.012]} />
            <meshPhysicalMaterial {...GOLD} />
          </mesh>
        ))}
      </group>
      {[0.16, 0.38].map((y) => (
        <RoundedBox key={y} args={[0.05, 0.08, 0.03]} radius={0.01} smoothness={3} position={[-0.25, y, 0.31]}>
          <meshPhysicalMaterial {...GOLD} />
        </RoundedBox>
      ))}
      {/* coins heaped on top */}
      <Heap n={12} spread={0.36} seed={3} y={0.56} />
    </group>
  );
}

function Key() {
  return (
    <group position={[0.05, TOP + 0.26, 0]} rotation={[0.2, 0.6, -0.65]}>
      <mesh position-y={0.34} castShadow>
        <torusGeometry args={[0.13, 0.045, 24, 64]} />
        <meshPhysicalMaterial {...GOLD} />
      </mesh>
      <mesh position-y={0.34} rotation-x={Math.PI / 2}>
        <torusGeometry args={[0.055, 0.02, 16, 32]} />
        <meshPhysicalMaterial {...GOLD} />
      </mesh>
      <mesh position-y={0.17} castShadow>
        <cylinderGeometry args={[0.055, 0.055, 0.05, 32]} />
        <meshPhysicalMaterial {...GOLD} />
      </mesh>
      <mesh position-y={-0.05} castShadow>
        <cylinderGeometry args={[0.035, 0.035, 0.42, 24]} />
        <meshPhysicalMaterial {...GOLD} />
      </mesh>
      {[
        [-0.2, 0.1],
        [-0.12, 0.07],
      ].map(([y, w]) => (
        <RoundedBox key={y} args={[w!, 0.05, 0.04]} radius={0.01} smoothness={3} position={[0.04 + w! / 2, y!, 0]} castShadow>
          <meshPhysicalMaterial {...GOLD} />
        </RoundedBox>
      ))}
    </group>
  );
}

function parchmentGeo() {
  const g = new THREE.PlaneGeometry(0.62, 0.46, 32, 8);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i);
    // curl both short ends upward, with a gentle wave
    const curl = Math.pow(Math.abs(x) / 0.31, 4) * 0.12 + Math.sin(y * 9) * 0.008;
    p.setZ(i, curl);
  }
  g.computeVertexNormals();
  return g;
}

function paperTexture() {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 384;
  const x = c.getContext("2d")!;
  x.fillStyle = "#f3ead3";
  x.fillRect(0, 0, 512, 384);
  x.strokeStyle = "rgba(120, 96, 60, 0.35)";
  x.lineWidth = 8;
  x.lineCap = "round";
  for (let k = 0; k < 5; k++) {
    x.beginPath();
    x.moveTo(70, 80 + k * 50);
    x.lineTo(k === 4 ? 260 : 440, 80 + k * 50);
    x.stroke();
  }
  // a signature flourish in moss green
  x.strokeStyle = "#2f8a55";
  x.lineWidth = 7;
  x.beginPath();
  x.moveTo(290, 320);
  x.bezierCurveTo(320, 270, 350, 350, 380, 300);
  x.bezierCurveTo(400, 270, 420, 330, 450, 305);
  x.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function Pen() {
  const geo = useMemo(parchmentGeo, []);
  const tex = useMemo(paperTexture, []);
  return (
    <group position-y={TOP + 0.075}>
      <mesh geometry={geo} rotation={[-Math.PI / 2, 0, 0.25]} receiveShadow castShadow>
        <meshPhysicalMaterial map={tex} side={THREE.DoubleSide} roughness={0.85} sheen={0.3} />
      </mesh>
      <group position={[0.12, 0.27, 0.04]} rotation={[0.25, 0.3, -0.75]}>
        <mesh castShadow>
          <capsuleGeometry args={[0.05, 0.42, 12, 32]} />
          <meshPhysicalMaterial {...JADE_SOLID} color="#5aa883" />
        </mesh>
        {[0.14, -0.12].map((y) => (
          <mesh key={y} position-y={y}>
            <cylinderGeometry args={[0.053, 0.053, 0.03, 32]} />
            <meshPhysicalMaterial {...GOLD} />
          </mesh>
        ))}
        {/* clip */}
        <RoundedBox args={[0.02, 0.2, 0.02]} radius={0.008} smoothness={3} position={[0.055, 0.16, 0]}>
          <meshPhysicalMaterial {...GOLD} />
        </RoundedBox>
        {/* nib */}
        <mesh position-y={-0.32} rotation-x={Math.PI}>
          <coneGeometry args={[0.045, 0.14, 32]} />
          <meshPhysicalMaterial {...GOLD} />
        </mesh>
      </group>
    </group>
  );
}

function SupplierCrate({ coins = 6 }: { coins?: number }) {
  return (
    <group position-y={TOP} rotation-y={0.45} scale={1.15}>
      <CrateModel count={coins} />
      {/* paid-in coins heaped up to the rim, so they read from above */}
      <Heap n={16} spread={0.34} seed={5} y={0.34} />
    </group>
  );
}

const arrowGeo = (() => {
  const sh = new THREE.Shape();
  sh.moveTo(0, 0.16);
  sh.lineTo(-0.13, -0.06);
  sh.lineTo(0.13, -0.06);
  sh.closePath();
  const g = new THREE.ExtrudeGeometry(sh, { depth: 0.04, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.015, bevelSegments: 4 });
  g.translate(0, 0, -0.02);
  return g;
})();

/** A ring of coins that turns back on itself: repay. */
function RepayRing() {
  const N = 13;
  const R = 0.3;
  return (
    <group position={[0, TOP + 0.4, 0]} rotation-y={0.45}>
      {Array.from({ length: N }, (_, k) => {
        const a = Math.PI * 0.62 + (k / N) * Math.PI * 1.62;
        return (
          // coins face the viewer and overlap, like a ring of coins laid on a table and stood up
          <group key={k} position={[Math.cos(a) * R, Math.sin(a) * R, k * 0.004]} rotation-x={Math.PI / 2}>
            <mesh geometry={coinGeo} scale={0.95} castShadow>
              <meshPhysicalMaterial {...GOLD} color={k % 2 ? "#ffc83d" : GOLD.color} />
            </mesh>
          </group>
        );
      })}
      {/* arrow head at the end of the ring, pointing on round the circle */}
      <group position={[Math.cos(Math.PI * 0.55) * R, Math.sin(Math.PI * 0.55) * R, 0.06]} rotation-z={Math.PI * 0.55 - Math.PI}>
        <mesh geometry={arrowGeo} castShadow>
          <meshPhysicalMaterial {...GOLD} />
        </mesh>
      </group>
    </group>
  );
}

/* ------------------------------------------------------------------ the contract says no */

function invoiceTexture() {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 340;
  const x = c.getContext("2d")!;
  x.fillStyle = "#fbf6ea";
  x.fillRect(0, 0, 256, 340);
  x.fillStyle = "#c4774a";
  x.fillRect(28, 28, 110, 22);
  x.strokeStyle = "rgba(60, 50, 40, 0.35)";
  x.lineWidth = 9;
  x.lineCap = "round";
  for (let k = 0; k < 6; k++) {
    x.beginPath();
    x.moveTo(30, 90 + k * 34);
    x.lineTo(k % 2 ? 160 : 220, 90 + k * 34);
    x.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function Shield() {
  const tex = useMemo(invoiceTexture, []);
  return (
    <group position-y={TOP}>
      {/* glass dome over a small gold safe */}
      <group rotation-y={0.5}>
        <RoundedBox args={[0.32, 0.3, 0.3]} radius={0.04} smoothness={5} position={[0.08, 0.15, 0]} castShadow>
          <meshPhysicalMaterial {...GOLD} metalness={0.75} />
        </RoundedBox>
        <mesh position={[0.08, 0.15, 0.155]}>
          <torusGeometry args={[0.07, 0.014, 12, 40]} />
          <meshPhysicalMaterial {...GOLD} color="#b9862a" />
        </mesh>
        <mesh position-y={0} renderOrder={2}>
          <sphereGeometry args={[0.5, 64, 32, 0, Math.PI * 2, 0, Math.PI / 2]} />
          <meshPhysicalMaterial {...CLEAR} opacity={0.3} side={THREE.DoubleSide} />
        </mesh>
      </group>
      {/* the hooked invoice, bouncing off the glass */}
      <group position={[-0.5, 0.42, 0.2]} rotation-z={0.3}>
        <mesh position-y={0.32}>
          <cylinderGeometry args={[0.006, 0.006, 0.45, 8]} />
          <meshStandardMaterial color="#b49d7c" roughness={0.8} />
        </mesh>
        <mesh position-y={0.02} rotation-z={Math.PI}>
          <torusGeometry args={[0.07, 0.012, 12, 40, Math.PI * 1.3]} />
          <meshPhysicalMaterial color="#9aa3a8" metalness={0.9} roughness={0.25} />
        </mesh>
        <mesh position={[0.05, -0.18, 0.02]} rotation={[0, 0.3, -0.25]} castShadow>
          <planeGeometry args={[0.22, 0.29]} />
          <meshStandardMaterial map={tex} side={THREE.DoubleSide} roughness={0.8} />
        </mesh>
      </group>
      {/* sparks where it hit */}
      {[
        [-0.38, 0.42, 0.3],
        [-0.34, 0.55, 0.26],
        [-0.4, 0.3, 0.32],
      ].map((p, k) => (
        <mesh key={k} position={p as [number, number, number]}>
          <octahedronGeometry args={[0.025 - k * 0.005, 0]} />
          <meshStandardMaterial color="#fff2b8" emissive="#ffd25e" emissiveIntensity={2} />
        </mesh>
      ))}
    </group>
  );
}

function OverLimit() {
  const coins = useMemo(() => {
    const r = rng(9);
    return Array.from({ length: 30 }, (_, k) => ({
      p: [(r() - 0.5) * 0.22, 0.05 + k * 0.027, (r() - 0.5) * 0.22] as [number, number, number],
      rot: [(r() - 0.5) * 0.8, r() * 3, (r() - 0.5) * 0.8] as [number, number, number],
    }));
  }, []);
  const H = 0.66;
  return (
    <group position-y={TOP}>
      <mesh position-y={0.02}>
        <cylinderGeometry args={[0.24, 0.26, 0.04, 48]} />
        <meshPhysicalMaterial {...JADE_SOLID} color="#3f8a64" />
      </mesh>
      {coins.map((c, k) => (
        <Coin key={k} position={c.p} rotation={c.rot} />
      ))}
      <mesh position-y={H / 2 + 0.03} renderOrder={2}>
        <cylinderGeometry args={[0.2, 0.2, H, 48, 1, true]} />
        <meshPhysicalMaterial {...JADE} opacity={0.32} side={THREE.DoubleSide} />
      </mesh>
      {/* dashed limit line around the tube */}
      {Array.from({ length: 18 }, (_, k) => {
        const a = (k / 18) * Math.PI * 2;
        return (
          <mesh key={k} position={[Math.cos(a) * 0.23, 0.55, Math.sin(a) * 0.23]} rotation-y={-a}>
            <boxGeometry args={[0.012, 0.016, 0.05]} />
            <meshStandardMaterial color="#e0873e" emissive="#e0873e" emissiveIntensity={0.4} />
          </mesh>
        );
      })}
      {/* spill */}
      <Coin position={[0.26, 0.88, 0.05]} rotation={[1.1, 0.3, 0.6]} />
      <Coin position={[-0.3, 0.6, 0.12]} rotation={[0.9, 0.2, -0.7]} />
      <Heap n={7} spread={0.5} seed={21} y={0} />
    </group>
  );
}

function Snowflake({ position, size }: { position: [number, number, number]; size: number }) {
  return (
    <group position={position} rotation-z={size * 10}>
      {[0, 1, 2].map((k) => (
        <mesh key={k} rotation-z={(k * Math.PI) / 3}>
          <boxGeometry args={[size, size * 0.12, size * 0.12]} />
          <meshStandardMaterial color="#ffffff" emissive="#cfe9ff" emissiveIntensity={0.6} />
        </mesh>
      ))}
    </group>
  );
}

function Frozen() {
  const still = useRef(0.4);
  return (
    <group position-y={TOP}>
      <group rotation-y={0.4}>
        <Robot lookRef={still} mood="idle" position={[0, 0.0, 0]} />
        <RoundedBox args={[0.72, 0.78, 0.66]} radius={0.08} smoothness={6} position-y={0.38} renderOrder={2}>
          <meshPhysicalMaterial {...ICE} />
        </RoundedBox>
      </group>
      <Snowflake position={[0.42, 0.85, 0.2]} size={0.1} />
      <Snowflake position={[-0.45, 0.62, 0.25]} size={0.07} />
      <Snowflake position={[0.3, 1.0, -0.1]} size={0.05} />
    </group>
  );
}

function Approved() {
  return (
    <group>
      <SupplierCrate coins={4} />
      <Coin position={[0, TOP + 0.62, 0.05]} rotation={[Math.PI / 2, 0, 0.2]} scale={1.4} />
      {/* green check tag on a string */}
      <group position={[0.36, TOP + 0.26, 0.26]} rotation={[0, 0.5, -0.15]}>
        <RoundedBox args={[0.2, 0.26, 0.025]} radius={0.03} smoothness={4} castShadow>
          <meshPhysicalMaterial color="#3faa6a" roughness={0.35} clearcoat={1} clearcoatRoughness={0.1} />
        </RoundedBox>
        <mesh position={[-0.038, -0.012, 0.016]} rotation-z={-0.785}>
          <boxGeometry args={[0.065, 0.026, 0.01]} />
          <meshStandardMaterial color="#ffffff" />
        </mesh>
        <mesh position={[0.018, 0.008, 0.016]} rotation-z={0.86}>
          <boxGeometry args={[0.12, 0.026, 0.01]} />
          <meshStandardMaterial color="#ffffff" />
        </mesh>
      </group>
    </group>
  );
}

/* ------------------------------------------------------------------ stage */

export const DIORAMAS = {
  lend: Safe,
  open: Key,
  underwrite: Pen,
  draw: () => <SupplierCrate />,
  repay: RepayRing,
  phish: Shield,
  over: OverLimit,
  freeze: Frozen,
  ok: Approved,
} as const;
export type DioramaName = keyof typeof DIORAMAS;

const SEEDS: Record<DioramaName, number> = { lend: 21, open: 22, underwrite: 23, draw: 24, repay: 25, phish: 26, over: 27, freeze: 28, ok: 29 };

/**
 * After the scene has settled, hand the canvas back as a transparent PNG data URL. Frames are driven by
 * timers through r3f's advance(), because headless Chrome on macOS never fires requestAnimationFrame.
 */
function Snapshot({ onReady }: { onReady?: (png: string) => void }) {
  const gl = useThree((s) => s.gl);
  const advance = useThree((s) => s.advance);
  useEffect(() => {
    if (!onReady) return;
    let n = 0;
    let t: ReturnType<typeof setTimeout>;
    const tick = () => {
      advance(performance.now());
      if (++n < 8) t = setTimeout(tick, 150);
      else onReady(gl.domElement.toDataURL("image/png"));
    };
    let live = true;
    // wait for the photoscanned moss, grass and rock before the first frame
    loadNature().then(() => {
      if (live) t = setTimeout(tick, 900);
    });
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [gl, advance, onReady]);
  return null;
}

export default function DioramaStage({ name, onReady }: { name: DioramaName; onReady?: (png: string) => void }) {
  const Obj = DIORAMAS[name];
  return (
    <Canvas
      shadows
      dpr={2}
      camera={{ position: [0, 1.75, 5.2], fov: 28 }}
      gl={{ antialias: true, alpha: true, preserveDrawingBuffer: true, toneMapping: THREE.NeutralToneMapping }}
      onCreated={({ camera }) => camera.lookAt(0, 0.22, 0)}
    >
      <hemisphereLight args={["#fffaf0", "#7f9a6e", 0.55]} />
      <directionalLight position={[2.5, 5, 4]} intensity={1.9} color="#fff1da" castShadow shadow-mapSize={[2048, 2048]} shadow-bias={-0.0004} shadow-normalBias={0.02} />
      <directionalLight position={[-4, 2, -3]} intensity={0.7} color="#dff3ff" />
      <group rotation-y={-0.35}>
        <Island position={[0, 0, 0]} scale={S} seed={SEEDS[name]} phase={-Math.PI / 2} keepOut={0.45} depth={0.95}>
          <group scale={1.25}>
            <Obj />
          </group>
        </Island>
      </group>
      <Snapshot onReady={onReady} />
      <Environment resolution={512}>
        <Lightformer intensity={2.2} position={[0, 5, 1]} scale={[10, 3, 1]} form="rect" />
        <Lightformer intensity={1.4} position={[-5, 1, 2]} rotation-y={Math.PI / 2.4} scale={[4, 7, 1]} form="rect" color="#fff6e6" />
        <Lightformer intensity={1.2} position={[5, 1, 2]} rotation-y={-Math.PI / 2.4} scale={[3, 7, 1]} form="rect" />
        <Lightformer intensity={1} position={[0, 0, 9]} scale={[14, 8, 1]} form="rect" color="#fff8ec" />
        <Lightformer intensity={0.8} color="#bfe8c8" position={[0, -4, 2]} rotation-x={Math.PI / 2} scale={[10, 6, 1]} form="rect" />
      </Environment>
    </Canvas>
  );
}

