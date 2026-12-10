"use client";

import { ContactShadows, Environment, Lightformer, RoundedBox } from "@react-three/drei";
import { Canvas, useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { bakePlants, useNature, type Nature, type Placement } from "./Nature";

/**
 * "The credit gauge" on three floating islands (art direction: docs/design-refs/gemini-hero.png).
 *
 *   arc      the credit line: a thick jade-glass arch. Tinted jade = ceiling the agent has earned,
 *            clear glass = still to earn.
 *   coins    available credit: separate gold coins inside the earned glass, two per 0.50 tUSD8.
 *   robot    the AI agent, sitting under the arch. It watches the coins fly.
 *   pond     the lenders' pool (left island). Repayments come back from here.
 *   crate    an approved supplier (right island). Draws are paid straight into it, never to the agent.
 *
 * The parent drives two numbers, `ceiling` (earned slots) and `drawn` (slots out with the supplier),
 * and every coin works out its own flight from the change. Moss, grass and rock are photoscans from
 * Poly Haven (CC0, see Nature.tsx); everything else is procedural.
 */

export const SLOTS = 9;
const PER = 2; // coins per 0.50 tUSD8 slot
const R = 1.06; // coin path radius
const RI = 0.86; // glass inner radius
const RO = 1.26; // glass outer radius
const DEPTH = 0.4; // glass thickness (z)
const BEVEL = 0.06;
const CY = -0.3; // arc centre height
const POOL = new THREE.Vector3(-2.3, 0.02, -0.75); // pond surface on the lenders' island
const SUPPLIER = new THREE.Vector3(2.2, -0.3, 0.45); // mouth of the supplier's crate
const CRATE_H = 0.4;

const slotAngle = (i: number) => Math.PI - ((i + 0.5) / SLOTS) * Math.PI;

/* ------------------------------------------------------------------ materials */

export const GOLD = { color: "#f4b62e", metalness: 0.95, roughness: 0.22, clearcoat: 0.6, clearcoatRoughness: 0.12, envMapIntensity: 1.15 };
export const CERAMIC = { color: "#f3eee4", roughness: 0.3, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.08, sheen: 0.5, sheenColor: "#ffffff" };
export const JADE = { color: "#5fc48f", transparent: true, opacity: 0.42, roughness: 0.06, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.02, emissive: "#1f7a4c", emissiveIntensity: 0.18, envMapIntensity: 1.6, depthWrite: false, side: THREE.FrontSide };
const JADE_IN = { ...JADE, color: "#2f9e66", opacity: 0.32, side: THREE.BackSide, emissiveIntensity: 0.3 };
export const CLEAR = { color: "#e8f2ec", transparent: true, opacity: 0.26, roughness: 0.08, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.8, depthWrite: false, side: THREE.FrontSide };
const CLEAR_IN = { ...CLEAR, opacity: 0.18, side: THREE.BackSide };
export const CLAY = { color: "#c8734a", roughness: 0.55, clearcoat: 0.35, clearcoatRoughness: 0.4, sheen: 0.3, sheenColor: "#ffd2b0" };

/* ------------------------------------------------------------------ noise */

function hash(x: number, y: number, z: number) {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
}
function vnoise(x: number, y: number, z: number) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const L = THREE.MathUtils.lerp;
  const c = (a: number, b: number, d: number) => hash(xi + a, yi + b, zi + d);
  return L(
    L(L(c(0, 0, 0), c(1, 0, 0), u), L(c(0, 1, 0), c(1, 1, 0), u), v),
    L(L(c(0, 0, 1), c(1, 0, 1), u), L(c(0, 1, 1), c(1, 1, 1), u), v),
    w,
  );
}
function fbm(x: number, y: number, z: number, oct = 4) {
  let a = 0.5, f = 1, s = 0;
  for (let i = 0; i < oct; i++) {
    s += a * (vnoise(x * f, y * f, z * f) * 2 - 1);
    f *= 2.03;
    a *= 0.5;
  }
  return s;
}
/** Seeded random, so islands look the same on every load. */
export function rng(seed: number) {
  let t = seed * 9301 + 49297;
  return () => {
    t = (t * 9301 + 49297) % 233280;
    return t / 233280;
  };
}

/* ------------------------------------------------------------------ coins */

/** A coin turned on a lathe: raised rim, recessed face. Axis = Y. */
export const coinGeo = (() => {
  const r = 0.125, h = 0.04;
  const pts = [
    [0, -h / 2 + 0.006], [r - 0.03, -h / 2 + 0.006], [r - 0.022, -h / 2], [r - 0.004, -h / 2],
    [r, -h / 2 + 0.006], [r, h / 2 - 0.006], [r - 0.004, h / 2], [r - 0.022, h / 2], [r - 0.03, h / 2 - 0.006], [0, h / 2 - 0.006],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  return new THREE.LatheGeometry(pts, 56);
})();

type Place = "slot" | "supplier" | "hidden";
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const UP = new THREE.Vector3(0, 1, 0);
const X_AXIS = new THREE.Vector3(1, 0, 0);

/** Where coin k of slot i rests in the glass: spaced along the arc, face turned mostly to the viewer. */
function coinHome(i: number, k: number) {
  const a = slotAngle(i) + (k - (PER - 1) / 2) * (Math.PI / SLOTS / PER);
  const pos = new THREE.Vector3(R * Math.cos(a), CY + R * Math.sin(a), 0);
  const tangent = new THREE.Vector3(-Math.sin(a), Math.cos(a), 0);
  const lean = (i * PER + k) % 2 ? 0.28 : 0.55;
  const face = tangent.multiplyScalar(lean).add(new THREE.Vector3(0.08, 0, 1)).normalize();
  return { pos, quat: new THREE.Quaternion().setFromUnitVectors(UP, face) };
}

/** One gold coin. Rests in the arch, or flies to the supplier's crate / back from the pond on its own. */
function ArcCoin({ i, k, place, delay }: { i: number; k: number; place: Place; delay: number }) {
  const ref = useRef<THREE.Mesh>(null);
  const home = useMemo(() => coinHome(i, k), [i, k]);
  const jitter = useMemo(() => {
    const r = rng(i * 7 + k * 3 + 1);
    return new THREE.Vector3((r() - 0.5) * 0.22, r() * 0.06, (r() - 0.5) * 0.16);
  }, [i, k]);
  const s = useRef({ place: null as Place | null, from: new THREE.Vector3(), ctrl: new THREE.Vector3(), to: new THREE.Vector3(), t: 1, wait: 0, s0: 0, s1: 0, spin: 0 });

  useEffect(() => {
    const st = s.current;
    const g = ref.current;
    if (!g || st.place === place) return;
    if (st.place === null) {
      g.position.copy(place === "supplier" ? SUPPLIER : home.pos);
      g.quaternion.copy(home.quat);
      g.scale.setScalar(place === "slot" ? 1 : 0);
      g.visible = place === "slot";
      st.place = place;
      st.t = 1;
      return;
    }
    st.wait = delay;
    if (place === "supplier") {
      st.from.copy(g.position);
      st.to.copy(SUPPLIER).add(jitter);
      st.ctrl.set((g.position.x + SUPPLIER.x) / 2 + 0.3, Math.max(g.position.y, SUPPLIER.y) + 1.25, 0.55);
      st.s0 = 1;
      st.s1 = 0;
      st.spin = 1;
    } else if (place === "slot") {
      st.from.copy(POOL).add(jitter);
      st.to.copy(home.pos);
      st.ctrl.set((POOL.x + home.pos.x) / 2 - 0.2, Math.max(home.pos.y, POOL.y) + 1.1, 0.2);
      g.position.copy(st.from);
      st.s0 = 0.3;
      st.s1 = 1;
      st.spin = -1;
    } else {
      st.from.copy(g.position);
      st.to.copy(g.position);
      st.ctrl.copy(g.position);
      st.s0 = g.scale.x;
      st.s1 = 0;
      st.spin = 0;
    }
    st.t = 0;
    st.place = place;
  }, [place, delay, home, jitter]);

  useFrame((state, dt) => {
    const g = ref.current;
    const st = s.current;
    if (!g) return;
    if (st.t >= 1) {
      // resting coins breathe a little, each on its own beat
      if (st.place === "slot") g.position.y = home.pos.y + Math.sin(state.clock.elapsedTime * 1.4 + i * 0.9 + k * 2.1) * 0.006;
      return;
    }
    if (st.wait > 0) {
      st.wait -= dt;
      return;
    }
    st.t = Math.min(1, st.t + dt / 1.1);
    const e = ease(st.t);
    const u = 1 - e;
    g.position.set(
      u * u * st.from.x + 2 * u * e * st.ctrl.x + e * e * st.to.x,
      u * u * st.from.y + 2 * u * e * st.ctrl.y + e * e * st.to.y,
      u * u * st.from.z + 2 * u * e * st.ctrl.z + e * e * st.to.z,
    );
    const shrink = st.s1 < st.s0 && st.spin !== 0 ? THREE.MathUtils.smoothstep(st.t, 0.86, 1) : e;
    g.scale.setScalar(THREE.MathUtils.lerp(st.s0, st.s1, shrink));
    g.quaternion.copy(home.quat);
    // tumble end over end while flying
    if (st.spin) g.rotateOnWorldAxis(X_AXIS, st.spin * Math.sin(e * Math.PI) * 2.4);
    g.visible = g.scale.x > 0.01;
  });

  // drawn after the glass (transparent list, higher renderOrder) so they stay gold, not glass-tinted
  return (
    <mesh ref={ref} geometry={coinGeo} castShadow renderOrder={5}>
      <meshPhysicalMaterial {...GOLD} transparent opacity={1} color={(i + k) % 3 === 1 ? "#ffc83d" : GOLD.color} />
    </mesh>
  );
}

/* ------------------------------------------------------------------ the arch */

/** An annular sector from angle a0 to a1, extruded with rounded edges and centred on z = 0. */
function sectorGeometry(a0: number, a1: number) {
  const sh = new THREE.Shape();
  sh.absarc(0, 0, RO, a0, a1, false);
  sh.absarc(0, 0, RI, a1, a0, true);
  sh.closePath();
  const g = new THREE.ExtrudeGeometry(sh, { depth: DEPTH, bevelEnabled: true, bevelThickness: BEVEL, bevelSize: BEVEL, bevelSegments: 6, curveSegments: 72 });
  g.translate(0, 0, -DEPTH / 2);
  return g;
}

function Arch({ ceiling }: { ceiling: number }) {
  const earnedF = useRef<THREE.Mesh>(null);
  const earnedB = useRef<THREE.Mesh>(null);
  const clearF = useRef<THREE.Mesh>(null);
  const clearB = useRef<THREE.Mesh>(null);
  const cur = useRef((ceiling / SLOTS) * Math.PI);
  const built = useRef(-1);
  const geos = useRef<(THREE.BufferGeometry | null)[]>([]);
  useEffect(() => () => geos.current.forEach((g) => g?.dispose()), []);

  useFrame((_, dt) => {
    cur.current = THREE.MathUtils.damp(cur.current, (ceiling / SLOTS) * Math.PI, 3.2, dt);
    const a = cur.current;
    if (Math.abs(a - built.current) < 0.004) return;
    built.current = a;
    const split = Math.PI - a;
    const gap = 0.012;
    geos.current.forEach((g) => g?.dispose());
    const e = a > 0.02 ? sectorGeometry(split + gap, Math.PI) : null;
    const c = split > 0.02 ? sectorGeometry(0, split - gap) : null;
    geos.current = [e, c];
    for (const [m, g] of [
      [earnedF.current, e],
      [earnedB.current, e],
      [clearF.current, c],
      [clearB.current, c],
    ] as const) {
      if (!m) continue;
      m.visible = !!g;
      if (g) m.geometry = g;
    }
  });

  return (
    <group position-y={CY}>
      {/* back faces first, so the glass has depth */}
      <mesh ref={earnedB} renderOrder={1}>
        <meshPhysicalMaterial {...JADE_IN} />
      </mesh>
      <mesh ref={clearB} renderOrder={1}>
        <meshPhysicalMaterial {...CLEAR_IN} />
      </mesh>
      <mesh ref={earnedF} renderOrder={2} castShadow>
        <meshPhysicalMaterial {...JADE} />
      </mesh>
      <mesh ref={clearF} renderOrder={2}>
        <meshPhysicalMaterial {...CLEAR} />
      </mesh>
      {/* engraved ticks on the front face, one per 0.50 tUSD8 */}
      {Array.from({ length: SLOTS + 1 }, (_, k) => {
        const a = Math.PI - (k / SLOTS) * Math.PI;
        const r = RO - 0.05;
        const long = k % 3 === 0;
        return (
          <mesh key={k} position={[r * Math.cos(a), r * Math.sin(a), DEPTH / 2 + BEVEL + 0.002]} rotation-z={a - Math.PI / 2} renderOrder={3}>
            <planeGeometry args={[0.016, long ? 0.1 : 0.055]} />
            <meshBasicMaterial color="#ffffff" transparent opacity={0.75} depthWrite={false} />
          </mesh>
        );
      })}
    </group>
  );
}

/* ------------------------------------------------------------------ the agent */

const EAR = { ...GOLD, color: "#e9973f", metalness: 0.35, roughness: 0.3 };
const EYE = { color: "#0d0f10", roughness: 0.06, metalness: 0, clearcoat: 1, clearcoatRoughness: 0, envMapIntensity: 2 };

/** A small ceramic robot: big head, big glossy black eyes, amber ear discs. Sits with its legs out. */
export function Robot({ lookRef, mood, position = [0.12, CY + 0.06, 0.36] }: { lookRef: React.RefObject<number>; mood: "good" | "bad" | "idle"; position?: [number, number, number] }) {
  const head = useRef<THREE.Group>(null);
  const eyes = useRef<THREE.Group>(null);
  const chest = useRef<THREE.MeshStandardMaterial>(null);
  const tint = useMemo(() => new THREE.Color(), []);

  useFrame((state, dt) => {
    const t = state.clock.elapsedTime;
    const look = lookRef.current ?? 0;
    if (head.current) {
      head.current.rotation.y = THREE.MathUtils.damp(head.current.rotation.y, look * 0.6, 4, dt);
      head.current.rotation.z = THREE.MathUtils.damp(head.current.rotation.z, -look * 0.1 + Math.sin(t * 1.1) * 0.04, 4, dt);
      head.current.rotation.x = THREE.MathUtils.damp(head.current.rotation.x, look !== 0 ? -0.2 : 0.06, 4, dt);
    }
    if (eyes.current) eyes.current.scale.y = t % 4.4 > 4.28 ? 0.12 : 1;
    tint.set(mood === "bad" ? "#ff9a5c" : mood === "good" ? "#5dffa8" : "#9ef5c8");
    if (chest.current) {
      chest.current.emissive.lerp(tint, Math.min(1, dt * 5));
      chest.current.color.lerp(tint, Math.min(1, dt * 5));
    }
  });

  return (
    <group position={position} scale={1.05}>
      {/* body: a soft egg */}
      <mesh position-y={0.19} scale={[0.15, 0.17, 0.135]} castShadow receiveShadow>
        <sphereGeometry args={[1, 48, 32]} />
        <meshPhysicalMaterial {...CERAMIC} />
      </mesh>
      <mesh position={[0, 0.2, 0.133]}>
        <circleGeometry args={[0.022, 24]} />
        <meshStandardMaterial ref={chest} color="#9ef5c8" emissive="#9ef5c8" emissiveIntensity={1.1} />
      </mesh>
      {/* arms hang at the sides */}
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * 0.155, 0.17, 0.03]} rotation={[0.25, 0, s * 0.22]} castShadow>
          <capsuleGeometry args={[0.04, 0.1, 8, 16]} />
          <meshPhysicalMaterial {...CERAMIC} />
        </mesh>
      ))}
      {/* legs stretched out in front, little round feet */}
      {[-1, 1].map((s) => (
        <group key={s} position={[s * 0.07, 0.055, 0.1]} rotation={[Math.PI / 2 - 0.1, 0, s * -0.12]}>
          <mesh castShadow>
            <capsuleGeometry args={[0.048, 0.09, 8, 16]} />
            <meshPhysicalMaterial {...CERAMIC} />
          </mesh>
          <mesh position-y={0.085} scale={[1, 0.8, 1.15]} castShadow>
            <sphereGeometry args={[0.055, 24, 16]} />
            <meshPhysicalMaterial {...CERAMIC} color="#ebe4d6" />
          </mesh>
        </group>
      ))}
      {/* head */}
      <group ref={head} position-y={0.5}>
        <mesh scale={[0.235, 0.2, 0.2]} castShadow>
          <sphereGeometry args={[1, 64, 40]} />
          <meshPhysicalMaterial {...CERAMIC} />
        </mesh>
        <group ref={eyes} position={[0, 0.0, 0.165]}>
          {[-1, 1].map((s) => (
            <group key={s} position-x={s * 0.078} rotation-y={s * 0.32}>
              <mesh scale={[0.042, 0.056, 0.03]}>
                <sphereGeometry args={[1, 32, 20]} />
                <meshPhysicalMaterial {...EYE} />
              </mesh>
              {/* catch-light */}
              <mesh position={[-0.012, 0.02, 0.027]} scale={[1, 1.2, 0.5]}>
                <sphereGeometry args={[0.009, 12, 8]} />
                <meshBasicMaterial color="#ffffff" />
              </mesh>
            </group>
          ))}
        </group>
        {/* ears */}
        {[-1, 1].map((s) => (
          <group key={s} position-x={s * 0.228} rotation-z={Math.PI / 2}>
            <mesh>
              <cylinderGeometry args={[0.062, 0.066, 0.05, 40]} />
              <meshPhysicalMaterial {...EAR} />
            </mesh>
            <mesh position-y={s * 0.027}>
              <cylinderGeometry args={[0.038, 0.038, 0.012, 32]} />
              <meshPhysicalMaterial {...CERAMIC} color="#f6d9b0" />
            </mesh>
          </group>
        ))}
      </group>
    </group>
  );
}

/* ------------------------------------------------------------------ islands */

/**
 * A floating rock: flat on top, deep and tapering below, with strata, ridges and soft lumps.
 * Cylindrical UVs (seam fixed per triangle) carry the photoscanned rock texture.
 */
function rockGeometry(seed: number, depth: number) {
  let g: THREE.BufferGeometry = new THREE.IcosahedronGeometry(1, 36);
  g.deleteAttribute("normal");
  g.deleteAttribute("uv");
  g = mergeVertices(g);
  const p = g.attributes.position as THREE.BufferAttribute;
  const col = new Float32Array(p.count * 3);
  const v = new THREE.Vector3();
  const top = new THREE.Color("#fff6ea"), mid = new THREE.Color("#cfc3b2"), low = new THREE.Color("#7a7064"), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = fbm(v.x * 1.6 + seed, v.y * 1.6, v.z * 1.6 - seed, 5);
    const ridge = Math.pow(1 - Math.abs(fbm(v.x * 2.4 - seed, v.y * 2.4, v.z * 2.4 + seed, 3)), 4);
    if (v.y > 0) {
      v.y *= 0.06;
    } else {
      const taper = 1 + v.y * 0.6;
      v.x *= taper;
      v.z *= taper;
      v.y *= depth * (1 + n * 0.35);
    }
    const strata = Math.sin(v.y * 15 + n * 4) * 0.022;
    const fine = fbm(v.x * 7 + seed, v.y * 7, v.z * 7, 3) * 0.04;
    // the rim stays inside the moss, so no rock lip shows around the top
    const r = v.y > -0.06 ? Math.min(0.97, 0.9 + n * 0.1 + fine) : 1 + n * 0.2 + ridge * 0.12 + strata + fine;
    v.x *= r;
    v.z *= r;
    p.setXYZ(i, v.x, v.y, v.z);
    const h = THREE.MathUtils.clamp((v.y + depth) / (depth + 0.08), 0, 1);
    c.copy(low).lerp(mid, THREE.MathUtils.smoothstep(h, 0.0, 0.55)).lerp(top, THREE.MathUtils.smoothstep(h, 0.55, 1));
    // crevices darker, ridges lighter
    c.multiplyScalar(0.7 + THREE.MathUtils.clamp(0.5 + fine * 8 + strata * 8 + ridge * 0.4, 0, 1) * 0.4);
    col.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  g = g.toNonIndexed();
  const P = g.attributes.position as THREE.BufferAttribute;
  const uv = new Float32Array(P.count * 2);
  for (let t = 0; t < P.count; t += 3) {
    const us = [0, 1, 2].map((j) => Math.atan2(P.getZ(t + j), P.getX(t + j)) / (Math.PI * 2) + 0.5);
    const mx = Math.max(...us);
    for (let j = 0; j < 3; j++) uv.set([(mx - us[j]! > 0.5 ? us[j]! + 1 : us[j]!) * 4, P.getY(t + j) * 1.4], (t + j) * 2);
  }
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return g;
}

/** The moss cushion: a lumpy dome that spills a little over the rim. */
function mossGeometry(seed: number) {
  let g: THREE.BufferGeometry = new THREE.SphereGeometry(1, 96, 28, 0, Math.PI * 2, 0, Math.PI / 2 + 0.14);
  g.deleteAttribute("normal");
  g.deleteAttribute("uv");
  g = mergeVertices(g);
  const p = g.attributes.position as THREE.BufferAttribute;
  const col = new Float32Array(p.count * 3);
  const v = new THREE.Vector3();
  const a = new THREE.Color("#244d14"), b = new THREE.Color("#5c9c2c"), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const big = fbm(v.x * 2.2 + seed, 0, v.z * 2.2, 3);
    const tiny = vnoise(v.x * 28, v.y * 28, v.z * 28);
    const r = 1.04 + big * 0.05;
    v.x *= r;
    v.z *= r;
    const lump = Math.pow(Math.max(0, fbm(v.x * 5 + seed, 1, v.z * 5 - seed, 2) + 0.15), 1.5);
    v.y = v.y < 0 ? v.y * 0.6 : v.y * 0.15 + Math.max(0, big) * 0.08 + lump * 0.09 * v.y + tiny * 0.012;
    p.setXYZ(i, v.x, v.y, v.z);
    c.copy(a).lerp(b, THREE.MathUtils.clamp(0.5 + big * 1.4 + (tiny - 0.5) * 0.4, 0, 1));
    col.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

/* Fuzzy moss by shell texturing: the moss dome is drawn again in thin layers pushed out along the normal,
   each cutting away more of a random strand texture, so the ground between the moss sprigs is soft too. */
const SHELLS = 10;
const FUZZ = 0.04; // fibre length, in island units

function strandTexture() {
  const n = 128;
  const data = new Uint8Array(n * n * 4);
  const r = rng(99);
  for (let i = 0; i < n * n; i++) {
    const v = Math.floor(Math.pow(r(), 0.8) * 255);
    data.set([v, v, v, 255], i * 4);
  }
  const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.repeat.set(26, 26);
  t.needsUpdate = true;
  return t;
}
let strands: THREE.DataTexture | null = null;

function shellGeometries(base: THREE.BufferGeometry) {
  const pos = base.attributes.position as THREE.BufferAttribute;
  const nor = base.attributes.normal as THREE.BufferAttribute;
  // top-down projection: the dome is nearly flat, so planar UVs keep the fibres even
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) uv.set([pos.getX(i) * 0.5 + 0.5, pos.getZ(i) * 0.5 + 0.5], i * 2);
  return Array.from({ length: SHELLS }, (_, k) => {
    const g = new THREE.BufferGeometry();
    const p = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const clump = 0.45 + vnoise(pos.getX(i) * 6, 0.5, pos.getZ(i) * 6) * 1.1;
      const h = ((k + 1) / SHELLS) * FUZZ * clump;
      p.set([pos.getX(i) + nor.getX(i) * h, pos.getY(i) + nor.getY(i) * h * 1.6, pos.getZ(i) + nor.getZ(i) * h], i * 3);
    }
    g.setAttribute("position", new THREE.BufferAttribute(p, 3));
    g.setAttribute("normal", nor);
    g.setAttribute("color", base.attributes.color!);
    g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    g.setIndex(base.index);
    return g;
  });
}

function MossShells({ geometry, scale }: { geometry: THREE.BufferGeometry; scale: [number, number, number] }) {
  const shells = useMemo(() => shellGeometries(geometry), [geometry]);
  const mats = useMemo(() => {
    strands ??= strandTexture();
    return shells.map((_, k) => {
      const f = (k + 1) / SHELLS;
      return new THREE.MeshStandardMaterial({
        vertexColors: true,
        alphaMap: strands!,
        alphaTest: 0.25 + f * 0.7,
        roughness: 0.9,
        color: new THREE.Color().setScalar(0.5 + f * 0.6),
      });
    });
  }, [shells]);
  useEffect(() => () => { shells.forEach((g) => g.dispose()); mats.forEach((m) => m.dispose()); }, [shells, mats]);
  return (
    <group scale={scale}>
      {shells.map((g, k) => (
        <mesh key={k} geometry={g} material={mats[k]} receiveShadow />
      ))}
    </group>
  );
}

/** Height of the moss top at (x, z) in the island's unit space. */
export const mossTop = (x: number, z: number) => Math.sqrt(Math.max(0, 1 - x * x - z * z)) * 0.15 + 0.01;

/** A spot an island keeps clear of plants: [x, z, radius] in island units (after scale). */
export type Clear = [number, number, number];

/**
 * Real moss and grass: clumps of photoscanned moss sprigs (each clump a little dome, like a cushion),
 * sprigs draping over the rim, grass tufts mostly around the edge.
 */
function placePlants(n: Nature, seed: number, [sx, sy, sz]: [number, number, number], keepOut: number, clear: Clear[]) {
  const r = rng(seed + 11);
  const blocked = (x: number, z: number) => Math.hypot(x * sx, z * sz) < keepOut || clear.some(([cx, cz, cr]) => Math.hypot(x * sx - cx, z * sz - cz) < cr);
  const surface = (x: number, z: number) => mossTop(x, z) * sy * 0.9;
  const q = new THREE.Quaternion(), yaw = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), dir = new THREE.Vector3();
  const mat = (x: number, y: number, z: number, out: number, tilt: number, scl: number) => {
    // lean outward near the rim, a random wobble everywhere
    const a = Math.atan2(z, x);
    dir.set(Math.cos(a) * out + (r() - 0.5) * tilt, 1, Math.sin(a) * out + (r() - 0.5) * tilt).normalize();
    q.setFromUnitVectors(UP, dir).multiply(yaw.setFromAxisAngle(UP, r() * Math.PI * 2));
    return new THREE.Matrix4().compose(p.set(x * sx, y, z * sz), q, s.setScalar(scl));
  };
  const mossLight = new THREE.Color("#e4ffb0"), mossDeep = new THREE.Color("#6fae3c");

  // leafy sprigs only: the "tall" ones are bare stems and read as brown speckle from afar
  const leafy = n.moss.map((m, i) => (m.name.startsWith("tall") || m.height < 0.012 ? -1 : i)).filter((i) => i >= 0);
  const sprig = () => leafy[Math.floor(r() * leafy.length)]!;
  const moss: Placement[] = [];
  const clumps = Math.round(70 * sx * sz + 12);
  for (let c = 0; c < clumps; c++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 0.98;
    const cx = Math.cos(a) * d, cz = Math.sin(a) * d;
    const rad = 0.07 + r() * 0.11; // clump radius, island units after scale
    const tint = mossDeep.clone().lerp(mossLight, r());
    const count = Math.round(10 + rad * 170);
    for (let k = 0; k < count; k++) {
      const ka = r() * Math.PI * 2, kd = Math.sqrt(r());
      const x = cx + (Math.cos(ka) * kd * rad) / sx, z = cz + (Math.sin(ka) * kd * rad) / sz;
      const dd = Math.hypot(x, z);
      if (dd > 1.02 || blocked(x, z)) continue;
      const dome = Math.pow(1 - kd, 0.6);
      const plant = sprig(), scl = 3.6 + dome * 3.4 * (0.7 + r() * 0.5);
      // sunk so the bare stems stay under the cushion and only the leafy tips show
      const y = surface(x, z) - n.moss[plant]!.height * scl * 0.4 - Math.max(0, dd - 0.95) * 0.5 * sy;
      moss.push({ plant, matrix: mat(x, y, z, Math.max(0, dd - 0.85) * 4, 0.5, scl), color: tint });
    }
  }
  // drape: sprigs hanging over the rim, leaning out
  const drape = Math.round(160 * Math.max(sx, sz));
  for (let k = 0; k < drape; k++) {
    const a = r() * Math.PI * 2, d = 0.97 + r() * 0.08;
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (blocked(x, z)) continue;
    const y = surface(Math.cos(a) * 0.97, Math.sin(a) * 0.97) - (d - 0.95) * 0.9 * sy;
    moss.push({ plant: sprig(), matrix: mat(x, y, z, 1.6, 0.6, 3.4 + r() * 2), color: mossDeep.clone().lerp(mossLight, r() * 0.7) });
  }

  const grass: Placement[] = [];
  const pick = (prefix: string) => {
    const ids = n.grass.map((g, i) => (g.name.startsWith(prefix) ? i : -1)).filter((i) => i >= 0);
    return ids[Math.floor(r() * ids.length)] ?? 0;
  };
  const grassLight = new THREE.Color("#eaffd0"), grassDeep = new THREE.Color("#8fc860");
  const tufts = Math.round(30 * sx * sz + 12);
  for (let k = 0; k < tufts; k++) {
    const rim = k % 3 !== 2;
    const a = r() * Math.PI * 2, d = rim ? 0.8 + r() * 0.17 : Math.sqrt(r()) * 0.8;
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (blocked(x, z)) continue;
    const kind = rim ? (r() < 0.55 ? "tall" : "mid") : r() < 0.5 ? "small" : "mid";
    grass.push({ plant: pick(kind), matrix: mat(x, surface(x, z) - 0.01, z, rim ? 0.5 : 0.1, 0.25, (0.85 + r() * 0.5) * Math.min(1.2, 0.75 + sx * 0.3)), color: grassDeep.clone().lerp(grassLight, r()) });
  }
  const tiny = Math.round(50 * sx * sz + 10);
  for (let k = 0; k < tiny; k++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 0.97;
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (blocked(x, z)) continue;
    grass.push({ plant: pick("tiny"), matrix: mat(x, surface(x, z) - 0.005, z, 0.2, 0.3, 1.3 + r() * 0.8), color: grassDeep.clone().lerp(grassLight, r()) });
  }
  return { moss: bakePlants(n.moss, moss), grass: bakePlants(n.grass, grass) };
}

/** Three heart-shaped leaves on a stem, cupped a little. Built once. */
let cloverGeo: THREE.BufferGeometry | null = null;
function clover() {
  if (cloverGeo) return cloverGeo;
  const heart = new THREE.Shape();
  heart.moveTo(0, 0);
  heart.bezierCurveTo(-0.55, 0.22, -0.62, 0.95, -0.2, 0.99);
  heart.bezierCurveTo(-0.06, 1, 0, 0.92, 0, 0.84);
  heart.bezierCurveTo(0, 0.92, 0.06, 1, 0.2, 0.99);
  heart.bezierCurveTo(0.62, 0.95, 0.55, 0.22, 0, 0);
  const leaves = [0, 1, 2].map((l) => {
    const g = new THREE.ShapeGeometry(heart, 10);
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) p.setZ(i, -p.getX(i) * p.getX(i) * 0.35 + p.getY(i) * 0.1);
    g.rotateX(-Math.PI / 2 + 0.38);
    g.rotateY((l * Math.PI * 2) / 3);
    g.scale(0.055, 0.055, 0.055);
    g.translate(0, 0.1, 0);
    return g;
  });
  const stem = new THREE.CylinderGeometry(0.0035, 0.005, 0.1, 5);
  stem.translate(0, 0.05, 0);
  cloverGeo = mergeGeometries([...leaves.map((g) => { g.deleteAttribute("uv"); return g; }), (stem.deleteAttribute("uv"), stem)].map((g) => g.toNonIndexed()));
  cloverGeo.computeVertexNormals();
  return cloverGeo;
}

/** Real moss + grass (once loaded), clover, pebbles, and roots hanging from the rock. */
function Greenery({ scale, seed, keepOut = 0, clear = [], rock }: { scale: [number, number, number]; seed: number; keepOut?: number; clear?: Clear[]; rock: THREE.BufferGeometry }) {
  const [sx, sy, sz] = scale;
  const nature = useNature();
  const plants = useMemo(() => (nature ? placePlants(nature, seed, [sx, sy, sz], keepOut, clear) : null), [nature, seed, sx, sy, sz, keepOut, clear]);
  useEffect(() => () => { plants?.moss.dispose(); plants?.grass.dispose(); }, [plants]);

  const clovers = useRef<THREE.InstancedMesh>(null);
  const pebbles = useRef<THREE.InstancedMesh>(null);
  const nClover = Math.round(16 * sx * sz + 4);
  const nPebbles = 5;

  const roots = useMemo(() => {
    const r = rng(seed + 5);
    const P = rock.attributes.position as THREE.BufferAttribute;
    const out: THREE.BufferGeometry[] = [];
    for (let tries = 0; out.length < 9 && tries < 400; tries++) {
      const i = Math.floor(r() * P.count);
      const y = P.getY(i);
      if (y > -0.25 || y < -0.75) continue;
      const x = P.getX(i) * sx * 0.97, z = P.getZ(i) * sz * 0.97, yy = y * sy;
      if (z < -0.2 * sz) continue; // only the side we can see
      const len = 0.25 + r() * 0.45;
      const w = (r() - 0.5) * 0.12;
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(x, yy + 0.03, z),
        new THREE.Vector3(x * 1.04 + w, yy - len * 0.4, z * 1.04),
        new THREE.Vector3(x * 1.06 - w, yy - len * 0.75, z * 1.06 + w * 0.5),
        new THREE.Vector3(x * 1.08 + w * 0.5, yy - len, z * 1.08),
      ]);
      const rad = 0.008 + r() * 0.008;
      out.push(new THREE.TubeGeometry(curve, 20, rad, 6, false));
      // a thinner side root branching off partway down
      const from = curve.getPoint(0.35 + r() * 0.2);
      const bl = len * (0.35 + r() * 0.3);
      const side = r() < 0.5 ? -1 : 1;
      out.push(
        new THREE.TubeGeometry(
          new THREE.CatmullRomCurve3([from, from.clone().add(new THREE.Vector3(side * bl * 0.35, -bl * 0.5, 0.02)), from.clone().add(new THREE.Vector3(side * bl * 0.5, -bl, 0.03))]),
          12,
          rad * 0.55,
          5,
          false,
        ),
      );
    }
    return out;
  }, [seed, sx, sy, sz, rock]);
  useEffect(() => () => roots.forEach((g) => g.dispose()), [roots]);

  useEffect(() => {
    const r = rng(seed);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), pos = new THREE.Vector3(), scl = new THREE.Vector3(), c = new THREE.Color();
    const spot = (edge = 0.92) => {
      for (let n = 0; n < 200; n++) {
        const a = r() * Math.PI * 2, d = Math.sqrt(r()) * edge;
        const x = Math.cos(a) * d, z = Math.sin(a) * d;
        if (Math.hypot(x * sx, z * sz) < keepOut || clear.some(([cx, cz, cr]) => Math.hypot(x * sx - cx, z * sz - cz) < cr)) continue;
        return [x, z] as const;
      }
      return [0.9, 0] as const;
    };
    if (clovers.current) {
      for (let i = 0; i < nClover; i++) {
        const [x, z] = spot(0.88);
        pos.set(x * sx, mossTop(x, z) * sy * 0.9 + 0.02, z * sz);
        e.set((r() - 0.5) * 0.4, r() * Math.PI * 2, (r() - 0.5) * 0.4);
        q.setFromEuler(e);
        scl.setScalar(1.1 + r() * 0.8);
        m.compose(pos, q, scl);
        clovers.current.setMatrixAt(i, m);
        clovers.current.setColorAt(i, c.set("#2f7d2c").lerp(new THREE.Color("#5fae45"), r()));
      }
      clovers.current.instanceMatrix.needsUpdate = true;
      if (clovers.current.instanceColor) clovers.current.instanceColor.needsUpdate = true;
    }
    if (pebbles.current) {
      for (let i = 0; i < nPebbles; i++) {
        const [x, z] = spot(0.9);
        pos.set(x * sx, mossTop(x, z) * sy * 0.9 + 0.01, z * sz);
        e.set(r(), r() * 3, r());
        q.setFromEuler(e);
        const s = 0.7 + r() * 0.9;
        scl.set(s, s * 0.6, s * 0.85);
        m.compose(pos, q, scl);
        pebbles.current.setMatrixAt(i, m);
        pebbles.current.setColorAt(i, c.set("#a59c8c").lerp(new THREE.Color("#d4ccbd"), r()));
      }
      pebbles.current.instanceMatrix.needsUpdate = true;
      if (pebbles.current.instanceColor) pebbles.current.instanceColor.needsUpdate = true;
    }
  }, [seed, sx, sy, sz, nClover, keepOut, clear]);

  return (
    <group>
      {plants && nature && (
        <>
          <mesh geometry={plants.moss} material={nature.mossMat} castShadow receiveShadow />
          <mesh geometry={plants.grass} material={nature.grassMat} castShadow receiveShadow />
        </>
      )}
      <instancedMesh ref={clovers} args={[clover(), undefined, nClover]} castShadow>
        <meshPhysicalMaterial roughness={0.45} side={THREE.DoubleSide} sheen={0.3} sheenColor="#e2ffc0" clearcoat={0.3} />
      </instancedMesh>
      <instancedMesh ref={pebbles} args={[undefined, undefined, nPebbles]} castShadow>
        <dodecahedronGeometry args={[0.035, 1]} />
        <meshStandardMaterial roughness={0.8} />
      </instancedMesh>
      {roots.map((g, i) => (
        <mesh key={i} geometry={g} castShadow>
          <meshStandardMaterial color="#54402e" roughness={0.9} />
        </mesh>
      ))}
    </group>
  );
}

function RockMaterial() {
  const nature = useNature();
  return (
    <meshStandardMaterial
      key={nature ? "tex" : "plain"}
      vertexColors
      map={nature?.rockMap ?? null}
      normalMap={nature?.rockNormal ?? null}
      normalScale={new THREE.Vector2(1.4, 1.4)}
      color={nature ? "#ffffff" : "#a89a86"}
      roughness={0.92}
      metalness={0}
    />
  );
}

const NO_CLEAR: Clear[] = [];

export function Island({
  position,
  scale,
  seed,
  phase = 0,
  keepOut,
  clear = NO_CLEAR,
  depth = 1.2,
  children,
}: {
  position: [number, number, number];
  scale: [number, number, number];
  seed: number;
  phase?: number;
  keepOut?: number;
  clear?: Clear[];
  depth?: number;
  children?: React.ReactNode;
}) {
  const ref = useRef<THREE.Group>(null);
  const rock = useMemo(() => rockGeometry(seed, depth), [seed, depth]);
  const moss = useMemo(() => mossGeometry(seed), [seed]);
  useEffect(() => () => { rock.dispose(); moss.dispose(); }, [rock, moss]);
  useFrame((state) => {
    if (ref.current) ref.current.position.y = position[1] + Math.sin(state.clock.elapsedTime * 0.8 + phase) * 0.035;
  });
  const mossScale: [number, number, number] = [scale[0] * 0.98, scale[1] * 0.9, scale[2] * 0.98];
  return (
    <group ref={ref} position={position}>
      <mesh geometry={rock} scale={scale} castShadow receiveShadow>
        <RockMaterial />
      </mesh>
      <mesh geometry={moss} scale={mossScale} receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.95} />
      </mesh>
      <MossShells geometry={moss} scale={mossScale} />
      <Greenery scale={scale} seed={seed} keepOut={keepOut} clear={clear} rock={rock} />
      {children}
    </group>
  );
}

/* ------------------------------------------------------------------ pool & supplier */

/** Lenders' pool: a clear pond of tUSD8, ringed with stones. */
function Pond() {
  const S: [number, number, number] = [0.78, 0.7, 0.62];
  const top = mossTop(0, 0) * S[1] * 0.9;
  const stones = useMemo(() => {
    const r = rng(41);
    return Array.from({ length: 13 }, (_, k) => {
      const a = (k / 13) * Math.PI * 2 + r() * 0.2;
      return { x: Math.cos(a) * 0.44, z: Math.sin(a) * 0.34, s: 0.04 + r() * 0.04, ry: r() * 3 };
    });
  }, []);
  return (
    <Island position={[POOL.x, POOL.y - top - 0.02, POOL.z]} scale={S} seed={7} phase={1.3} keepOut={0.44} depth={1.35}>
      <group position-y={top + 0.004}>
        {/* coins resting on the bed */}
        {[
          [-0.14, 0.02], [0.05, -0.1], [0.17, 0.06], [-0.02, 0.14], [-0.22, -0.1], [0.24, -0.07], [0.08, 0.16],
        ].map(([x, z], k) => (
          <mesh key={k} geometry={coinGeo} position={[x!, 0.002, z!]} rotation={[0.08 * k, k, 0.05]} scale={0.8}>
            <meshPhysicalMaterial {...GOLD} />
          </mesh>
        ))}
        <mesh rotation-x={-Math.PI / 2} scale={[1, 0.78, 1]} position-y={0.008}>
          <circleGeometry args={[0.42, 64]} />
          <meshStandardMaterial color="#4e8f86" roughness={0.9} transparent opacity={0.35} depthWrite={false} />
        </mesh>
        <mesh rotation-x={-Math.PI / 2} scale={[1, 0.78, 1]} position-y={0.024} renderOrder={2}>
          <circleGeometry args={[0.42, 64]} />
          <meshPhysicalMaterial color="#a6e6da" transparent opacity={0.42} roughness={0.02} clearcoat={1} clearcoatRoughness={0} envMapIntensity={2.2} depthWrite={false} />
        </mesh>
        {stones.map((s, k) => (
          <mesh key={k} position={[s.x, 0.015, s.z]} rotation-y={s.ry} scale={[s.s, s.s * 0.7, s.s * 0.9]} castShadow>
            <dodecahedronGeometry args={[1, 1]} />
            <meshStandardMaterial color={k % 2 ? "#a49b8b" : "#c7beae"} roughness={0.75} />
          </mesh>
        ))}
      </group>
    </Island>
  );
}

/** The open terracotta crate itself. `count` coins sit inside (they grow in as they arrive). */
export function CrateModel({ count }: { count: number }) {
  const heap = useRef<(THREE.Mesh | null)[]>([]);
  const W = 0.58, H = CRATE_H, Dp = 0.5, T = 0.05;
  const spots = useMemo(() => {
    const r = rng(77);
    return Array.from({ length: SLOTS * PER }, (_, k) => ({
      x: (r() - 0.5) * 0.36,
      z: (r() - 0.5) * 0.3,
      y: 0.27 + Math.floor(k / 4) * 0.026,
      rx: (r() - 0.5) * 0.7,
      rz: (r() - 0.5) * 0.7,
    }));
  }, []);
  useFrame((_, dt) => {
    heap.current.forEach((m, k) => {
      if (!m) return;
      const target = k < count ? 1 : 0;
      const sc = THREE.MathUtils.damp(m.scale.x, target, target ? 2.2 : 6, dt);
      m.scale.setScalar(sc);
      m.visible = sc > 0.02;
    });
  });
  return (
    <group>
      <RoundedBox args={[W, T, Dp]} radius={0.015} smoothness={3} position-y={T / 2} castShadow receiveShadow>
        <meshPhysicalMaterial {...CLAY} color="#a95e39" />
      </RoundedBox>
      {[
        { p: [0, H / 2, Dp / 2 - T / 2], s: [W, H, T] },
        { p: [0, H / 2, -Dp / 2 + T / 2], s: [W, H, T] },
        { p: [W / 2 - T / 2, H / 2, 0], s: [T, H, Dp] },
        { p: [-W / 2 + T / 2, H / 2, 0], s: [T, H, Dp] },
      ].map((w, k) => (
        <RoundedBox key={k} args={w.s as [number, number, number]} radius={0.02} smoothness={4} position={w.p as [number, number, number]} castShadow receiveShadow>
          <meshPhysicalMaterial {...CLAY} />
        </RoundedBox>
      ))}
      {/* handle holes, front and back */}
      {[1, -1].map((s) => (
        <RoundedBox key={s} args={[0.18, 0.06, 0.01]} radius={0.025} smoothness={4} position={[0, H - 0.09, s * (Dp / 2 + 0.002)]}>
          <meshStandardMaterial color="#4a2513" roughness={0.9} />
        </RoundedBox>
      ))}
      {spots.map((s, k) => (
        <mesh
          key={k}
          ref={(m) => {
            heap.current[k] = m;
          }}
          geometry={coinGeo}
          position={[s.x, T + s.y, s.z]}
          rotation={[s.rx, k, s.rz]}
          scale={0}
          castShadow
        >
          <meshPhysicalMaterial {...GOLD} />
        </mesh>
      ))}
    </group>
  );
}

/** An approved supplier: the crate on its island. The pool pays into it. */
function Crate({ count }: { count: number }) {
  const S: [number, number, number] = [0.7, 0.66, 0.62];
  const top = mossTop(0, 0) * S[1] * 0.9;
  return (
    <Island position={[SUPPLIER.x, SUPPLIER.y - top - CRATE_H + 0.02, SUPPLIER.z]} scale={S} seed={13} phase={2.4} keepOut={0.4} depth={1.3}>
      <group position-y={top - 0.01} rotation-y={-0.35}>
        <CrateModel count={count} />
      </group>
    </Island>
  );
}

/** Loose coins resting on the moss beside the arch: a short stack and a few lying about. */
function LooseCoins() {
  return (
    <group position={[-0.6, CY + 0.04, 0.42]}>
      {Array.from({ length: 4 }, (_, k) => (
        <mesh key={k} geometry={coinGeo} position={[0, k * 0.042 + 0.02, 0]} rotation={[0, k * 0.7, (k % 2) * 0.03]} castShadow>
          <meshPhysicalMaterial {...GOLD} />
        </mesh>
      ))}
      {[
        [0.2, 0.06, 0.25, 0.3],
        [-0.14, 0.12, -0.15, 1.2],
        [0.1, 0.2, 0.05, 2.2],
      ].map(([x, z, tilt, ry], j) => (
        <mesh key={j} geometry={coinGeo} position={[x!, 0.03, z!]} rotation={[tilt!, ry!, 0]} castShadow>
          <meshPhysicalMaterial {...GOLD} />
        </mesh>
      ))}
      {/* one standing on its edge, leaning on the stack */}
      <mesh geometry={coinGeo} position={[0.13, 0.12, 0.02]} rotation={[0.2, 0.3, 1.2]} castShadow>
        <meshPhysicalMaterial {...GOLD} />
      </mesh>
    </group>
  );
}

/* ------------------------------------------------------------------ the whole machine */

const CENTRE_CLEAR: Clear[] = [
  [0.12, 0.38, 0.24], // robot
  [-0.6, 0.42, 0.2], // loose coins
];

function Machine({ ceiling, drawn, tone, pointer }: { ceiling: number; drawn: number; tone?: "good" | "bad"; pointer: React.RefObject<{ x: number; y: number }> }) {
  const root = useRef<THREE.Group>(null);
  const prev = useRef(drawn);
  const dir = useRef(0);
  const until = useRef(0);
  const look = useRef(0);

  // the robot looks at wherever the coins are going
  if (drawn !== prev.current) {
    dir.current = drawn > prev.current ? 1 : -1;
    until.current = -1; // set on next frame
    prev.current = drawn;
  }

  useFrame((state, dt) => {
    const g = root.current;
    const t = state.clock.elapsedTime;
    if (until.current === -1) until.current = t + 2.4;
    look.current = t < until.current ? dir.current : 0;
    if (!g) return;
    const p = pointer.current ?? { x: 0, y: 0 };
    g.rotation.y = THREE.MathUtils.damp(g.rotation.y, -0.1 + Math.sin(t * 0.3) * 0.04 + p.x * 0.12, 2, dt);
    g.rotation.x = THREE.MathUtils.damp(g.rotation.x, 0.24 + p.y * 0.05, 2, dt);
  });

  const available = Math.max(0, ceiling - drawn);
  return (
    <group ref={root} rotation={[0.24, -0.1, 0]} position-y={0.3}>
      <Arch ceiling={ceiling} />
      {Array.from({ length: SLOTS }, (_, i) => {
        const place: Place = i >= ceiling ? "hidden" : i >= ceiling - drawn ? "supplier" : "slot";
        const delay = place === "supplier" ? (ceiling - 1 - i) * 0.2 : place === "slot" ? Math.max(0, i - available + drawn) * 0.16 : 0;
        return Array.from({ length: PER }, (_, k) => (
          <ArcCoin key={`${i}-${k}`} i={i} k={k} place={place} delay={delay + (place === "supplier" ? (PER - 1 - k) : k) * 0.09} />
        ));
      })}
      <Robot lookRef={look} mood={tone ?? "idle"} />
      <Pond />
      <Crate count={drawn * PER} />
      <LooseCoins />
      <Island position={[0, CY - 0.13 - mossTop(0, 0) * 0.9, -0.02]} scale={[1.48, 1.0, 0.86]} seed={3} keepOut={0} clear={CENTRE_CLEAR} depth={1.15} />
    </group>
  );
}

export default function CreditScene({ ceiling, drawn, tone }: { ceiling: number; drawn: number; tone?: "good" | "bad" }) {
  const pointer = useRef({ x: 0, y: 0 });

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const onMove = (e: PointerEvent) => {
      pointer.current = { x: (e.clientX / window.innerWidth) * 2 - 1, y: (e.clientY / window.innerHeight) * 2 - 1 };
    };
    window.addEventListener("pointermove", onMove);
    return () => window.removeEventListener("pointermove", onMove);
  }, []);

  return (
    <div className="scene-canvas">
      <Canvas shadows dpr={[1, 2]} camera={{ position: [0, 0.25, 7.9], fov: 30 }} gl={{ antialias: true, alpha: true, toneMapping: THREE.NeutralToneMapping, toneMappingExposure: 1 }}>
        <hemisphereLight args={["#fffaf0", "#7f9a6e", 0.6]} />
        <directionalLight
          position={[2.5, 5, 4]}
          intensity={2}
          color="#fff1da"
          castShadow
          shadow-mapSize={[2048, 2048]}
          shadow-bias={-0.0004}
          shadow-normalBias={0.02}
          shadow-camera-left={-4.5}
          shadow-camera-right={4.5}
          shadow-camera-top={3}
          shadow-camera-bottom={-3}
        />
        <directionalLight position={[-4, 2, -3]} intensity={0.7} color="#dff3ff" />
        <Machine ceiling={ceiling} drawn={drawn} tone={tone} pointer={pointer} />
        <ContactShadows position={[0, -2.4, 0]} opacity={0.18} scale={12} blur={3.4} far={3} color="#3d4a33" />
        <Environment resolution={512}>
          <Lightformer intensity={2.2} position={[0, 5, 1]} scale={[10, 3, 1]} form="rect" />
          <Lightformer intensity={1.4} position={[-5, 1, 2]} rotation-y={Math.PI / 2.4} scale={[4, 7, 1]} form="rect" color="#fff6e6" />
          <Lightformer intensity={1.2} position={[5, 1, 2]} rotation-y={-Math.PI / 2.4} scale={[3, 7, 1]} form="rect" />
          <Lightformer intensity={2.4} position={[1.5, 1.6, 6]} scale={[2.2, 0.5, 1]} form="rect" />
          <Lightformer intensity={1} position={[0, 0, 9]} scale={[14, 8, 1]} form="rect" color="#fff8ec" />
          <Lightformer intensity={0.8} color="#bfe8c8" position={[0, -4, 2]} rotation-x={Math.PI / 2} scale={[10, 6, 1]} form="rect" />
        </Environment>
      </Canvas>
    </div>
  );
}
