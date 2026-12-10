"use client";

import { useEffect, useState } from "react";
import * as THREE from "three";

/**
 * Photoscanned plants and rock from Poly Haven (CC0): moss_01, grass_medium_01, rock_face_03.
 * Packed by scripts/build-nature-assets.py into /nature: raw mesh arrays plus RGBA webp textures.
 *
 * Plants are baked: every sprig or tuft on an island is copied into one geometry, so an island's moss is
 * one draw call however many sprigs it has.
 */

type Range = [offset: number, length: number];
type Part = { name: string; count: number; height: number; position: Range; normal: Range; uv: Range; index: Range };

export type Plant = { geo: THREE.BufferGeometry; height: number; name: string };
export type Nature = {
  moss: Plant[];
  grass: Plant[];
  mossMat: THREE.MeshStandardMaterial;
  grassMat: THREE.MeshStandardMaterial;
  rockMap: THREE.Texture;
  rockNormal: THREE.Texture;
};

let cache: Nature | null = null;
let pending: Promise<Nature> | null = null;

function texture(url: string, srgb: boolean) {
  return new THREE.TextureLoader().loadAsync(url).then((t) => {
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  });
}

export function loadNature(): Promise<Nature> {
  if (cache) return Promise.resolve(cache);
  pending ??= (async () => {
    const [manifest, bin, moss, grass, rockMap, rockNormal] = await Promise.all([
      fetch("/nature/plants.json").then((r) => r.json() as Promise<Record<string, Part[]>>),
      fetch("/nature/plants.bin").then((r) => r.arrayBuffer()),
      texture("/nature/moss.webp", true),
      texture("/nature/grass.webp", true),
      texture("/nature/rock_diff.webp", true),
      texture("/nature/rock_nor.webp", false),
    ]);
    const plants = (parts: Part[]) =>
      parts.map((p) => {
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(bin, p.position[0], p.position[1]), 3));
        g.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(bin, p.normal[0], p.normal[1]), 3));
        g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(bin, p.uv[0], p.uv[1]), 2));
        g.setIndex(new THREE.BufferAttribute(new Uint16Array(bin, p.index[0], p.index[1]), 1));
        return { geo: g, height: p.height, name: p.name };
      });
    // glTF UVs: no flip
    moss.flipY = grass.flipY = false;
    for (const t of [rockMap, rockNormal]) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    const plantMat = (map: THREE.Texture) =>
      new THREE.MeshStandardMaterial({ map, vertexColors: true, color: new THREE.Color(1.35, 1.4, 1.2), alphaTest: 0.45, alphaToCoverage: true, side: THREE.DoubleSide, roughness: 0.78, metalness: 0 });
    cache = {
      moss: plants(manifest.moss_01 ?? []),
      grass: plants(manifest.grass_medium_01 ?? []),
      mossMat: plantMat(moss),
      grassMat: plantMat(grass),
      rockMap,
      rockNormal,
    };
    return cache;
  })();
  return pending;
}

export function useNature() {
  const [n, setN] = useState<Nature | null>(cache);
  useEffect(() => {
    if (n) return;
    let live = true;
    loadNature().then((v) => live && setN(v));
    return () => {
      live = false;
    };
  }, [n]);
  return n;
}

export type Placement = { plant: number; matrix: THREE.Matrix4; color: THREE.Color };

/** Copies each placed plant into one geometry. Vertex colour = tint, darker toward the root. */
export function bakePlants(plants: Plant[], items: Placement[], up = 0.7) {
  let nv = 0, ni = 0;
  for (const it of items) {
    const g = plants[it.plant]!.geo;
    nv += g.attributes.position!.count;
    ni += g.index!.count;
  }
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), col = new Float32Array(nv * 3);
  const idx = new Uint32Array(ni);
  const v = new THREE.Vector3(), n = new THREE.Vector3(), nm = new THREE.Matrix3();
  let vo = 0, io = 0;
  for (const it of items) {
    const p = plants[it.plant]!;
    const P = p.geo.attributes.position as THREE.BufferAttribute, N = p.geo.attributes.normal as THREE.BufferAttribute, U = p.geo.attributes.uv as THREE.BufferAttribute;
    nm.getNormalMatrix(it.matrix);
    for (let i = 0; i < P.count; i++) {
      v.fromBufferAttribute(P, i);
      const k = THREE.MathUtils.clamp(v.y / p.height, 0, 1);
      v.applyMatrix4(it.matrix);
      // foliage normals bent toward the sky: lit like one soft carpet instead of many dark cards
      n.fromBufferAttribute(N, i).applyMatrix3(nm).normalize().multiplyScalar(1 - up);
      n.y += up;
      n.normalize();
      pos.set([v.x, v.y, v.z], (vo + i) * 3);
      nor.set([n.x, n.y, n.z], (vo + i) * 3);
      uv.set([U.getX(i), U.getY(i)], (vo + i) * 2);
      const shade = 0.6 + 0.4 * Math.pow(k, 0.7);
      col.set([it.color.r * shade, it.color.g * shade, it.color.b * shade], (vo + i) * 3);
    }
    const I = p.geo.index!;
    for (let j = 0; j < I.count; j++) idx[io + j] = I.getX(j) + vo;
    vo += P.count;
    io += I.count;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingSphere();
  return g;
}
