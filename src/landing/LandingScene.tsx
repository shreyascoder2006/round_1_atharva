import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import {
  AdditiveBlending,
  BackSide,
  BufferGeometry,
  CatmullRomCurve3,
  Float32BufferAttribute,
  Quaternion,
  SRGBColorSpace,
  TextureLoader,
  TubeGeometry,
  Vector3,
  type Group,
  type Mesh,
  type MeshBasicMaterial,
  type Texture,
} from 'three';

import { PLACES, ROUTES } from '@/data/shipment';
import { densify, latLonToVector3, type LatLon } from '@/lib/geo';

/** Where the page is in its scroll, written by the DOM and read every frame. */
export interface Journey {
  /** Fraction of the route travelled, 0–1. */
  travel: number;
  /** Camera distance from the globe's centre. */
  distance: number;
  /** 1 puts the globe beside the copy, 0 centres it. */
  aside: number;
}

/* ---------------------------------------------------------------- route ---- */

// The flagship corridor, from the same waypoints the Control Tower draws.
const LEGS: readonly (readonly LatLon[])[] = [
  ROUTES.roadExpressway.waypoints,
  ROUTES.seaSuez.waypoints,
  ROUTES.railBetuwe.waypoints,
];
const WAYPOINTS: LatLon[] = LEGS.flatMap((leg, i) => (i === 0 ? [...leg] : leg.slice(1)));
const DENSE = densify(WAYPOINTS, 45);
const TOTAL_KM = DENSE.km[DENSE.km.length - 1];
const ALTITUDE = 1.006;
const CURVE = new CatmullRomCurve3(
  DENSE.points.map(([lat, lon]) => latLonToVector3(lat, lon, ALTITUDE)),
  false,
  'centripetal',
);
CURVE.arcLengthDivisions = 1200;

/** Fraction along the route at which it passes closest to a place. */
export function travelAt(at: LatLon): number {
  const target = latLonToVector3(at[0], at[1], ALTITUDE);
  const p = new Vector3();
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i <= 600; i++) {
    const d = CURVE.getPointAt(i / 600, p).distanceToSquared(target);
    if (d < bestD) {
      bestD = d;
      best = i / 600;
    }
  }
  return best;
}

export const ROUTE_KM = TOTAL_KM;

const STOPS: LatLon[] = [PLACES.chakan.at, PLACES.jnpt.at, PLACES.babElMandeb.at, PLACES.suez.at, PLACES.rotterdam.at, PLACES.duisburg.at];

/* ---------------------------------------------------------------- earth ---- */

function useTexture(url: string | null): Texture | null {
  const [tex, setTex] = useState<Texture | null>(null);
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    if (!url) return;
    let live = true;
    let loaded: Texture | null = null;
    new TextureLoader().load(url, (t) => {
      if (!live) return t.dispose();
      t.colorSpace = SRGBColorSpace;
      t.anisotropy = Math.min(8, gl.capabilities.getMaxAnisotropy());
      loaded = t;
      setTex(t);
    });
    return () => {
      live = false;
      loaded?.dispose();
    };
  }, [url, gl]);
  return tex;
}

const rimVertex = /* glsl */ `
  varying vec3 vNormal;
  void main() {
    vNormal = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const rimFragment = /* glsl */ `
  varying vec3 vNormal;
  void main() {
    float z = clamp(-vNormal.z, 0.0, 1.0);
    float rim = pow(smoothstep(0.0, 0.55, z), 2.2) * (1.0 - smoothstep(0.55, 0.9, z));
    gl_FragColor = vec4(0.35, 0.62, 1.0, rim * 0.85);
  }
`;

function Earth({ animate }: { animate: boolean }) {
  const base = `${import.meta.env.BASE_URL}textures/earth/`;
  const small = Math.min(window.innerWidth, window.innerHeight) < 700;
  // The small map arrives first; larger screens then swap in the sharper one.
  const quick = useTexture(`${base}day_2k.webp`);
  const sharp = useTexture(small ? null : `${base}day_4k.webp`);
  const day = sharp ?? quick;
  const clouds = useTexture(`${base}clouds_2k.webp`);
  const cloudRef = useRef<Mesh>(null);

  useFrame((_, dt) => {
    if (animate && cloudRef.current) cloudRef.current.rotation.y += dt * 0.006;
  });

  return (
    <>
      <mesh>
        <sphereGeometry args={[1, 128, 96]} />
        {/* The key remounts the material so the shader recompiles once the map arrives. */}
        <meshStandardMaterial key={day ? 'map' : 'flat'} map={day} color={day ? '#ffffff' : '#10294a'} roughness={0.86} metalness={0.04} />
      </mesh>
      {clouds && (
        <mesh ref={cloudRef}>
          <sphereGeometry args={[1.004, 96, 64]} />
          <meshStandardMaterial color="#ffffff" alphaMap={clouds} transparent opacity={0.55} depthWrite={false} />
        </mesh>
      )}
      <mesh>
        <sphereGeometry args={[1.13, 96, 64]} />
        <shaderMaterial vertexShader={rimVertex} fragmentShader={rimFragment} side={BackSide} blending={AdditiveBlending} transparent depthWrite={false} />
      </mesh>
    </>
  );
}

/* ------------------------------------------------------- corridor + box ---- */

const RADIAL = 8;
const SEGMENTS = 900;

function Corridor({ journey, travel, animate }: { journey: RefObject<Journey>; travel: RefObject<number>; animate: boolean }) {
  const faint = useMemo(() => new TubeGeometry(CURVE, SEGMENTS, 0.0018, RADIAL, false), []);
  const lit = useMemo(() => new TubeGeometry(CURVE, SEGMENTS, 0.0042, RADIAL, false), []);
  useEffect(
    () => () => {
      faint.dispose();
      lit.dispose();
    },
    [faint, lit],
  );
  const rings = useRef<(Mesh | null)[]>([]);
  const stops = useMemo(
    () =>
      STOPS.map((at) => {
        const position = latLonToVector3(at[0], at[1], 1.008);
        const quaternion = new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), position.clone().normalize());
        return { position, quaternion };
      }),
    [],
  );

  useFrame(({ clock }) => {
    const t = travel.current ?? journey.current?.travel ?? 0;
    lit.setDrawRange(0, Math.floor(t * SEGMENTS) * RADIAL * 6);
    rings.current.forEach((ring, i) => {
      if (!ring) return;
      const phase = animate ? (clock.elapsedTime * 0.55 + i * 0.17) % 1 : 0.25;
      ring.scale.setScalar(0.6 + phase * 1.8);
      (ring.material as MeshBasicMaterial).opacity = 0.8 * (1 - phase);
    });
  });

  return (
    <>
      <mesh geometry={faint}>
        <meshBasicMaterial color="#bcd6ff" transparent opacity={0.38} depthWrite={false} />
      </mesh>
      <mesh geometry={lit}>
        <meshBasicMaterial color="#5ee0ff" toneMapped={false} />
      </mesh>
      {stops.map((s, i) => (
        <group key={i} position={s.position} quaternion={s.quaternion}>
          <mesh>
            <circleGeometry args={[0.006, 24]} />
            <meshBasicMaterial color="#ffffff" toneMapped={false} />
          </mesh>
          <mesh
            ref={(m) => {
              rings.current[i] = m;
            }}
          >
            <ringGeometry args={[0.011, 0.0135, 48]} />
            <meshBasicMaterial color="#5ee0ff" transparent depthWrite={false} />
          </mesh>
        </group>
      ))}
    </>
  );
}

/** A shipping container: a corrugated box with corner posts, built from primitives. */
function ContainerBox() {
  const ribs = Array.from({ length: 11 }, (_, i) => -0.05 + i * 0.01);
  return (
    <group>
      <mesh>
        <boxGeometry args={[0.118, 0.046, 0.044]} />
        <meshStandardMaterial color="#ff6a2b" roughness={0.5} metalness={0.25} emissive="#7a2400" emissiveIntensity={0.45} />
      </mesh>
      {ribs.map((x) => (
        <mesh key={x} position={[x, 0, 0]}>
          <boxGeometry args={[0.0036, 0.041, 0.048]} />
          <meshStandardMaterial color="#e2551a" roughness={0.55} metalness={0.3} emissive="#5c1b00" emissiveIntensity={0.4} />
        </mesh>
      ))}
      {[-0.06, 0.06].flatMap((x) =>
        [-0.023, 0.023].map((z) => (
          <mesh key={`${x}${z}`} position={[x, 0, z]}>
            <boxGeometry args={[0.005, 0.05, 0.005]} />
            <meshStandardMaterial color="#ffd2bd" roughness={0.4} metalness={0.5} />
          </mesh>
        )),
      )}
    </group>
  );
}

const LIFT = 0.075;

function Cargo({ travel, animate }: { travel: RefObject<number>; animate: boolean }) {
  const ref = useRef<Group>(null);
  const spin = useRef<Group>(null);
  const v = useMemo(() => ({ p: new Vector3(), up: new Vector3(), fwd: new Vector3(), side: new Vector3(), look: new Vector3() }), []);

  useFrame(({ clock }) => {
    const g = ref.current;
    if (!g) return;
    const t = Math.min(0.9995, Math.max(0.0005, travel.current ?? 0));
    CURVE.getPointAt(t, v.p);
    CURVE.getTangentAt(t, v.fwd);
    v.up.copy(v.p).normalize();
    g.position.copy(v.p);
    // Local +Y is straight up from the surface, local +X runs along the route.
    v.side.crossVectors(v.fwd, v.up).normalize();
    v.fwd.crossVectors(v.up, v.side).normalize();
    g.matrix.makeBasis(v.fwd, v.up, v.side);
    g.quaternion.setFromRotationMatrix(g.matrix);
    if (spin.current) {
      spin.current.position.y = LIFT + (animate ? Math.sin(clock.elapsedTime * 1.6) * 0.007 : 0);
      spin.current.rotation.y = 0.55 + (animate ? Math.sin(clock.elapsedTime * 0.7) * 0.35 : 0);
    }
  });

  return (
    <group ref={ref}>
      <mesh position={[0, LIFT / 2, 0]}>
        <cylinderGeometry args={[0.0008, 0.0008, LIFT, 6]} />
        <meshBasicMaterial color="#ffb08f" transparent opacity={0.75} />
      </mesh>
      <group ref={spin}>
        <ContainerBox />
      </group>
    </group>
  );
}

/* ----------------------------------------------------------------- rig ---- */

function Stars({ animate }: { animate: boolean }) {
  const ref = useRef<Group>(null);
  const geometry = useMemo(() => {
    const pos: number[] = [];
    let seed = 7;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 1400; i++) {
      const u = rand() * 2 - 1;
      const a = rand() * Math.PI * 2;
      const r = 14 + rand() * 12;
      const s = Math.sqrt(1 - u * u);
      pos.push(r * s * Math.cos(a), r * u, r * s * Math.sin(a));
    }
    return new BufferGeometry().setAttribute('position', new Float32BufferAttribute(pos, 3));
  }, []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useFrame((_, dt) => {
    if (animate && ref.current) ref.current.rotation.y += dt * 0.004;
  });
  return (
    <group ref={ref}>
      <points geometry={geometry}>
        <pointsMaterial color="#cfe0ff" size={0.045} sizeAttenuation transparent opacity={0.75} />
      </points>
    </group>
  );
}

const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
const Z = new Vector3(0, 0, 1);

function World({ journey, animate }: { journey: RefObject<Journey>; animate: boolean }) {
  const frameRef = useRef<Group>(null);
  const globeRef = useRef<Group>(null);
  // The eased values, shared so the lit route and the container never disagree.
  const travel = useRef(0);
  const state = useRef({ distance: 6.5, aside: 1, started: false });
  const q = useMemo(() => ({ target: new Quaternion(), yaw: new Quaternion(), pitch: new Quaternion(), p: new Vector3(), aim: new Vector3() }), []);

  useFrame(({ camera, size, pointer, clock }, dt) => {
    const j = journey.current;
    const frame = frameRef.current;
    const globe = globeRef.current;
    if (!j || !frame || !globe) return;
    const s = state.current;
    const ease = animate ? 1 - Math.exp(-dt * 3.6) : 1;

    travel.current += (j.travel - travel.current) * ease;
    s.distance += (j.distance - s.distance) * ease;
    s.aside += (j.aside - s.aside) * ease;

    // Wide screens set the globe to the right of the copy; narrow ones lift it above.
    const wide = size.width >= 900;
    const halfH = Math.tan((35 * Math.PI) / 360) * s.distance;
    const halfW = halfH * (size.width / size.height);
    frame.position.x = wide ? s.aside * halfW * 0.42 : 0;
    frame.position.y = wide ? 0 : s.aside * halfH * 0.4;

    // Turn the globe so the cargo faces the camera, keeping north up. The second turn
    // allows for the globe sitting off-centre, so close views do not push the cargo out.
    CURVE.getPointAt(Math.min(1, Math.max(0, travel.current)), q.p).normalize();
    q.yaw.setFromAxisAngle(Y, -Math.atan2(q.p.x, q.p.z));
    q.pitch.setFromAxisAngle(X, Math.asin(q.p.y) - 0.16);
    q.aim.set(-frame.position.x, -frame.position.y, s.distance).normalize();
    q.target.setFromUnitVectors(Z, q.aim).multiply(q.pitch).multiply(q.yaw);
    if (!s.started) globe.quaternion.copy(q.target);
    else globe.quaternion.slerp(q.target, ease);
    s.started = true;
    // Portrait screens pull back so the globe fits the width.
    const fit = wide ? 1 : Math.max(1, 0.9 / (size.width / size.height));

    const sway = animate ? 1 : 0;
    camera.position.x += (pointer.x * 0.16 * sway - camera.position.x) * ease;
    camera.position.y += (pointer.y * 0.1 * sway - camera.position.y) * ease;
    camera.position.z = s.distance * fit;
    camera.lookAt(0, 0, 0);
    frame.rotation.y = Math.sin(clock.elapsedTime * 0.18) * 0.05 * sway;
  });

  return (
    <group ref={frameRef}>
      <group ref={globeRef}>
        <Earth animate={animate} />
        <Corridor journey={journey} travel={travel} animate={animate} />
        <Cargo travel={travel} animate={animate} />
      </group>
    </group>
  );
}

export default function LandingScene({ journey, animate }: { journey: RefObject<Journey>; animate: boolean }) {
  return (
    <Canvas camera={{ fov: 35, near: 0.1, far: 60, position: [0, 0, 6.5] }} dpr={[1, 1.75]} gl={{ antialias: true, alpha: true }} eventSource={document.body} eventPrefix="client">
      <ambientLight intensity={0.75} />
      <directionalLight position={[-3.5, 2.5, 4]} intensity={2.3} color="#fff4e6" />
      <directionalLight position={[4, -1, 1]} intensity={0.5} color="#6ea8ff" />
      <Stars animate={animate} />
      <World journey={journey} animate={animate} />
    </Canvas>
  );
}
