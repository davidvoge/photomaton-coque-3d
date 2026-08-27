import * as THREE from 'three';
import { GLTFLoader }     from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader }     from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

/* ==================================================================== *
 *  THE MOVE
 *
 *  The phone lies flat on a table (we're looking straight down at it).
 *  Every `interval` seconds it crouches, pops up off the surface, turns a
 *  full circle around its long axis, drops back down and settles.
 *
 *  There is deliberately NO keyframe timeline here.  The turn is a single
 *  continuous angle driven by a critically-damped spring towards a target
 *  that only ever moves forward, in whole turns:
 *
 *      click / tick  ->  spinTo += 2π
 *      every frame   ->  spin eases towards spinTo, never reset
 *
 *  Everything else is derived from that one state.  The pop is a function of
 *  how fast it happens to be spinning, so it cannot drift out of sync, and a
 *  click landing mid-flight EXTENDS the turn instead of restarting it — which
 *  is what makes spam-clicking impossible to break.  `maxSpins` caps how far
 *  the target may run ahead so a hammered pointer can't wind up forever.
 *
 *  Press D for the panel that drives all of it.
 * ==================================================================== */

const TAU = Math.PI * 2;

const ANIM = {
  interval : 3.40,   // s between automatic turns
  maxSpins : 3,      // most turns the target may run ahead of the phone

  /* the spring that carries the turn */
  stiff    : 36.0,   // ω² — ω ≈ 6 rad/s gives roughly 1.1 s per turn
  damp     : 1.00,   // 1 = critically damped: fast, and no wobble at the end
  kick     : 0.00,   // rad/s injected on launch (0 keeps the start perfectly smooth)

  /* the pop, derived from spin speed */
  lift     : 0.150,  // scale gained at full airspeed
  airVel   : 11.0,   // rad/s that counts as "fully airborne"
  airLag   : 0.10,   // s of lag, so the pop swells instead of snapping open
  tiltAir  : 0.035,  // rad of extra x-tilt at the top

  /* anticipation */
  antic    : 0.13,   // s of crouch before the spring is released
  squash   : 0.022,  // how deep the crouch goes

  /* touchdown — 'flex': one soft absorption, no oscillation, no hop */
  land     : 'flex',
  rest     : 0.22,   // coefficient of restitution, for the 'restitution' model
  landTime : 0.17,   // s of the first hop, for the 'restitution' model
  flex     : 0.008,  // dip depth for the 'flex' and 'spring' models

  /* resting pose */
  yaw   : 0.135,
  tilt  : -0.050,
  idle  : 0.45,      // amplitude of the resting drift (0 = dead still)
  auto  : true,
};

const LAND_MODELS = ['restitution', 'flex', 'spring', 'none'];

const smoothstep = t => (t = THREE.MathUtils.clamp(t, 0, 1)) * t * (3 - 2 * t);

/* ==================================================================== *
 *  CONTENT — each life moment owns its own photo, so the phrase that rolls
 *  in and the print that appears on the case are always the same beat.
 *  Each photo lives in assets/; the pairing is what matters.
 * ==================================================================== */

/* CMS-driven: the Webflow Collection List writes the moments into the DOM.
   Each item is [data-moment] with a [data-moment-title] and a [data-moment-photo].
   Falls back to the three seed moments if the list is empty or absent. */
const MOMENTS = (() => {
  const nodes = [...document.querySelectorAll('[data-moment], .moment_row')];
  const fromDom = nodes.map(el => {
    const t = el.querySelector('[data-moment-title], .moment_title');
    const p = el.querySelector('[data-moment-photo], .moment_photo');
    return {
      title: t ? t.textContent.trim() : '',
      photo: p ? (p.currentSrc || p.src || p.getAttribute('data-src') || '') : ''
    };
  }).filter(m => m.title && m.photo);
  if (fromDom.length) return fromDom;
  return [
    { title: 'entre amis',       photo: 'https://cdn.prod.website-files.com/6a8fe6656820e6586d4a6a68/6a8ff34ca396eb251224f1c3_moment-entre-amis.png'    },
    { title: 'en voyage',        photo: 'https://cdn.prod.website-files.com/6a8fe6656820e6586d4a6a68/6a8ff34cd9f6dfb20cb2c9af_moment-en-voyage.webp' },
    { title: 'avec tes animaux', photo: 'https://cdn.prod.website-files.com/6a8fe6656820e6586d4a6a68/6a8ff34d7a1224ac052ba74c_moment-avec-tes-animaux.png' },
  ];
})();
const photoURL = p => p;

/* ---- scene constants ------------------------------------------------ */
const CFG = { scale: 7 };

/* iPhone 17 Pro geometry in metres — measured off the GLB itself, not guessed.
   Body straddles z = 0: cover glass at -4.38 mm, rear glass at +4.38 mm,
   camera plateau rises from +4.38 to +8.88 mm.                              */
const PHONE = { w: 0.0731, h: 0.1500, r: 0.0112, backZ: 0.00438 };

const CASE = {
  gap  : 0.0002,   // clearance around the phone
  wall : 0.0016,   // side-wall thickness
  back : 0.0012,   // back-plate thickness
  lip  : 0.0010,   // how far the wall rises past the screen
  /* cut-out for the camera plateau — its base footprint is
     x ±33.55, y 29 → 73.5, corner radius ≈ 10 mm. Plus 0.7 mm clearance. */
  cam  : { w: 0.0685, top: 0.0742, bottom: 0.0283, r: 0.0107 },
};

/* ==================================================================== *
 *  RENDERER / SCENE
 * ==================================================================== */

/* Scoped to the Webflow section so nothing collides with the rest of the page. */
const ROOT   = document.querySelector('[data-3d-root], .section_moments') || document;
const canvas = ROOT.querySelector('[data-3d="canvas"], .moments_canvas, canvas');
const stage  = ROOT.querySelector('[data-3d="stage"], .moments_stage');

/* alpha, so the phone sits straight on the page gradient with no panel seam */
const renderer = new THREE.WebGLRenderer({
  canvas, antialias: true, alpha: true, powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.06;

const scene  = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 100);
camera.position.set(0, 0.02, 3.35);

/* image-based lighting — a hand-built softbox studio, so the aluminium gets a
   long clean specular streak instead of a boxy room reflection */
const pmrem = new THREE.PMREMGenerator(renderer);
pmrem.compileEquirectangularShader();
const envSource = studioEnvMap();
scene.environment = pmrem.fromEquirectangular(envSource).texture;
scene.environmentIntensity = 1.0;
envSource.dispose();
pmrem.dispose();

const key = new THREE.DirectionalLight(0xffffff, 2.1);
key.position.set(-1.6, 2.2, 2.4);
scene.add(key);
const rim = new THREE.DirectionalLight(0xdce6f5, 1.15);
rim.position.set(2.4, -0.6, -1.8);
scene.add(rim);

/* rig: float = resting drift, flip = the move, model = phone + case */
const float = new THREE.Group();
const flip  = new THREE.Group();
const model = new THREE.Group();
scene.add(float); float.add(flip); flip.add(model);
model.scale.setScalar(CFG.scale);

const tableShadow = makeShadow();
scene.add(tableShadow);

/* ==================================================================== *
 *  CASE GEOMETRY
 * ==================================================================== */

/* rounded rectangle, centred on (cx, cy) — returns a Shape or a Path */
function roundedRect(w, h, r, cx = 0, cy = 0, asShape = false) {
  const p = asShape ? new THREE.Shape() : new THREE.Path();
  const x = cx - w / 2, y = cy - h / 2;
  p.moveTo(x + r, y);
  p.lineTo(x + w - r, y);     p.absarc(x + w - r, y + r,     r, -Math.PI / 2, 0, false);
  p.lineTo(x + w, y + h - r); p.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2, false);
  p.lineTo(x + r, y + h);     p.absarc(x + r, y + h - r,     r, Math.PI / 2, Math.PI, false);
  p.lineTo(x, y + r);         p.absarc(x + r, y + r,         r, Math.PI, Math.PI * 1.5, false);
  p.closePath();
  return p;
}
const rectShape = (w, h, r, cx, cy) => roundedRect(w, h, r, cx, cy, true);

/* planar UVs across the whole plate, so the print bleeds over the rounded edge */
function planarUV(geo) {
  geo.computeBoundingBox();
  const bb = geo.boundingBox, pos = geo.attributes.position, uv = geo.attributes.uv;
  const w = bb.max.x - bb.min.x, h = bb.max.y - bb.min.y;
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, (pos.getX(i) - bb.min.x) / w, (pos.getY(i) - bb.min.y) / h);
  }
  uv.needsUpdate = true;
}

const innerW = PHONE.w + CASE.gap * 2;
const innerH = PHONE.h + CASE.gap * 2;
const innerR = PHONE.r + CASE.gap;
const outerW = innerW + CASE.wall * 2;
const outerH = innerH + CASE.wall * 2;
const outerR = innerR + CASE.wall;

/* --- printed back plate --------------------------------------------- */
const plateShape = rectShape(outerW, outerH, outerR);
plateShape.holes.push(
  roundedRect(CASE.cam.w, CASE.cam.top - CASE.cam.bottom, CASE.cam.r,
              0, (CASE.cam.top + CASE.cam.bottom) / 2)
);

const plateGeo = new THREE.ExtrudeGeometry(plateShape, {
  depth: CASE.back - 0.0006, bevelEnabled: true,
  bevelThickness: 0.0003, bevelSize: 0.00035, bevelSegments: 3, curveSegments: 26,
});
plateGeo.translate(0, 0, PHONE.backZ + 0.0003);
planarUV(plateGeo);
plateGeo.computeVertexNormals();

const printMat = new THREE.MeshPhysicalMaterial({
  color: 0xffffff, roughness: 0.34, metalness: 0.0,
  clearcoat: 1.0, clearcoatRoughness: 0.055, envMapIntensity: 0.85,
});
model.add(new THREE.Mesh(plateGeo, printMat));

/* --- side walls ------------------------------------------------------ */
const wallShape = rectShape(outerW, outerH, outerR);
wallShape.holes.push(roundedRect(innerW, innerH, innerR));

const wallGeo = new THREE.ExtrudeGeometry(wallShape, {
  depth: PHONE.backZ * 2 + CASE.lip, bevelEnabled: false, curveSegments: 26,
});
wallGeo.translate(0, 0, -PHONE.backZ - CASE.lip);

model.add(new THREE.Mesh(wallGeo, new THREE.MeshPhysicalMaterial({
  color: 0x111318, roughness: 0.58, metalness: 0.0,
  clearcoat: 0.55, clearcoatRoughness: 0.35, envMapIntensity: 0.7,
})));

/* ==================================================================== *
 *  LOCK SCREEN — black, with the real date and time
 * ==================================================================== */

const lockCanvas = document.createElement('canvas');
lockCanvas.width = 540; lockCanvas.height = 1170;
const lockTex = new THREE.CanvasTexture(lockCanvas);
lockTex.colorSpace = THREE.SRGBColorSpace;
/* the GLB's screen UVs run bottom-up / right-to-left — turn the map to match */
lockTex.center.set(0.5, 0.5);
lockTex.rotation = Math.PI;
let lockStamp = '', lockDirty = false;

function drawLockScreen(force) {
  const now  = new Date();
  const time = now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const date = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
                 .format(now);
  const stamp = date + time;
  if (stamp === lockStamp && !force) return;
  lockStamp = stamp;

  const g = lockCanvas.getContext('2d');
  const W = lockCanvas.width, H = lockCanvas.height;
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);

  const sans = 'Montserrat,"SF Pro Display","Helvetica Neue",Helvetica,Arial,sans-serif';
  g.textAlign = 'center';

  g.fillStyle = 'rgba(255,255,255,0.92)';
  g.font = `500 34px ${sans}`;
  g.fillText(date.charAt(0).toUpperCase() + date.slice(1), W / 2, 196);

  g.fillStyle = '#fff';
  g.font = `300 176px ${sans}`;
  g.fillText(time, W / 2, 352);

  // lock glyph above the date, and the home indicator at the foot
  g.strokeStyle = 'rgba(255,255,255,0.82)';
  g.lineWidth = 5;
  g.beginPath(); g.arc(W / 2, 122, 11, Math.PI, 0); g.stroke();
  g.fillStyle = 'rgba(255,255,255,0.82)';
  g.fillRect(W / 2 - 15, 122, 30, 22);

  g.fillStyle = 'rgba(255,255,255,0.55)';
  g.fillRect(W / 2 - 70, H - 44, 140, 7);

  /* the re-upload is a spike, so hold it until the phone is flat and still */
  lockDirty = true;
}
drawLockScreen(true);
lockTex.needsUpdate = true; lockDirty = false;
setInterval(drawLockScreen, 2000);

/* ==================================================================== *
 *  PHOTOS
 * ==================================================================== */

const texLoader = new THREE.TextureLoader();
texLoader.setCrossOrigin('anonymous');
const maxAniso = renderer.capabilities.getMaxAnisotropy();

function loadPhoto(id) {
  return new Promise(res => {
    texLoader.load(photoURL(id), t => {
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = maxAniso;
      t.minFilter  = THREE.LinearMipmapLinearFilter;
      /* cover-crop: the plate is narrower than the photos — scale the UV
         window so the image keeps its ratio and center-crops the excess */
      const plateAspect = outerW / outerH;
      const imgAspect   = t.image.width / t.image.height;
      if (imgAspect > plateAspect) {
        t.repeat.set(plateAspect / imgAspect, 1);
        t.offset.set((1 - t.repeat.x) / 2, 0);
      } else {
        t.repeat.set(1, imgAspect / plateAspect);
        t.offset.set(0, (1 - t.repeat.y) / 2);
      }
      /* push it to the GPU now, while nothing is moving.  Left to the renderer
         this upload plus its mipmap chain lands on the exact frame of the swap
         — which is a visible hitch in the middle of the turn.                */
      renderer.initTexture(t);
      res(t);
    }, undefined, () => res(null));
  });
}

let momentCursor = Math.floor(Math.random() * MOMENTS.length);
let nextTexture  = null;

function queueNextPhoto() {
  const next = MOMENTS[(momentCursor + 1) % MOMENTS.length];
  loadPhoto(next.photo).then(t => { if (t) nextTexture = t; });
}

/* ==================================================================== *
 *  THE ROLLING PHRASE
 * ==================================================================== */

const roller = ROOT.querySelector('[data-3d="roller"], .moments_roller');

function rollTitle(text, instant) {
  const el = document.createElement('span');
  el.textContent = text;

  if (instant) {                       // first paint, or reduced motion
    roller.replaceChildren(el);
    el.className = 'in';
    return;
  }

  el.className = 'pre';
  roller.appendChild(el);

  /* two frames, so the browser has definitely observed the start state before
     we flip to the end one — otherwise the transition is skipped */
  requestAnimationFrame(() => requestAnimationFrame(() => {
    for (const s of roller.children) {
      if (s === el || s.classList.contains('out')) continue;
      s.className = 'out';
      setTimeout(() => s.remove(), 1000);
    }
    el.className = 'in';
  }));
}

/* ==================================================================== *
 *  SPIN STATE — one continuous angle, plus what it drives
 * ==================================================================== */

const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;

let spin    = 0;      // live angle, radians. Never reset, never rewound.
let spinVel = 0;
let spinTo  = 0;      // resting target, always a whole number of turns

let air     = 0;      // smoothed 0..1 "how airborne", drives scale and tilt
let anticT  = 1e3;    // s since the crouch began
let pending = false;  // crouching now, spring released when the crouch peaks
let landT   = 1e3;    // s since touchdown
let wasAir  = false;

/* the moment advances when the printed back is facing away, at half a turn */
let swapAt  = Math.PI;

let ready = false, nextFlipAt = 1e9;

function advanceMoment() {
  /* only move if the next print is actually decoded — the phrase and the photo
     are one beat, and letting them separate is worse than skipping a turn */
  if (!nextTexture) return false;

  momentCursor = (momentCursor + 1) % MOMENTS.length;

  const old = printMat.map;
  printMat.map = nextTexture;
  printMat.needsUpdate = true;
  nextTexture = null;
  if (old) old.dispose();

  rollTitle(MOMENTS[momentCursor].title, REDUCED);
  queueNextPhoto();
  return true;
}

function launchFlip() {
  if (REDUCED) { advanceMoment(); return; }

  /* refuse to wind the target more than maxSpins turns past the phone */
  const ceiling = (Math.floor(spin / TAU) + ANIM.maxSpins) * TAU;
  if (spinTo + TAU > ceiling + 1e-6) return;

  if (air < 0.05 && anticT > ANIM.antic) {
    anticT = 0; pending = true;          // flat and still: crouch, then go
  } else {
    spinTo += TAU;                       // already turning: just carry on further
    spinVel += ANIM.kick;
  }
}

/* ==================================================================== *
 *  TOUCHDOWN
 *
 *  A rigid phone dropped on a hard table does not oscillate about its resting
 *  height — that is a spring, and it reads as rubber.  It makes a short run of
 *  ballistic hops, each one e² as tall and e as long as the last, and it never
 *  goes below the surface.  The first hop is derived from `lift`, so the
 *  landing stays honest if the height of the pop is retuned.
 * ==================================================================== */

function reboundAt(s) {
  if (s < 0 || ANIM.land === 'none') return 0;

  if (ANIM.land === 'flex') {
    /* a soft case gives on impact and recovers — no rebound above the table */
    const x = s / ANIM.landTime;
    return x > 7 ? 0 : -ANIM.flex * x * Math.exp(1 - x);
  }

  if (ANIM.land === 'spring') {
    /* the old wobble, rectified so it can at least never sink through */
    return s > 1.2 ? 0
      : ANIM.flex * Math.exp(-6 * s) * Math.abs(Math.sin(TAU * 7 * s));
  }

  let h = ANIM.lift * ANIM.rest * ANIM.rest;   // rebound height = e² × drop
  let d = ANIM.landTime;
  for (let i = 0; i < 5; i++) {
    if (s < d) { const x = s / d; return h * 4 * x * (1 - x); }
    s -= d;
    h *= ANIM.rest * ANIM.rest;
    d *= ANIM.rest;
  }
  return 0;
}

/* ==================================================================== *
 *  LOAD
 * ==================================================================== */

const bar    = ROOT.querySelector('[data-3d="bar"], .moments_bar-fill');
const loader = ROOT.querySelector('[data-3d="loader"], .moments_loader');

const ktx2 = new KTX2Loader()
  .setTranscoderPath('https://cdn.jsdelivr.net/npm/three@0.180.0/examples/jsm/libs/basis/')
  .detectSupport(renderer);

const gltfLoader = new GLTFLoader().setKTX2Loader(ktx2).setMeshoptDecoder(MeshoptDecoder);

rollTitle(MOMENTS[momentCursor].title, true);

Promise.all([
  new Promise((res, rej) => gltfLoader.load(
    new URL('./iphone-17-pro-fast-normal.glb', import.meta.url).href, res,
    e => { if (e.lengthComputable) bar.style.width = (e.loaded / e.total * 78) + '%'; },
    rej
  )),
  loadPhoto(MOMENTS[momentCursor].photo),
]).then(([gltf, tex]) => {

  const phone = gltf.scene;
  const box   = new THREE.Box3().setFromObject(phone);
  const ctr   = box.getCenter(new THREE.Vector3());
  phone.position.x -= ctr.x;
  phone.position.y -= ctr.y;          // z is left alone: the body already
  model.add(phone);                   // straddles z = 0

  phone.traverse(o => {
    if (!o.isMesh) return;
    const m = o.material;
    if (m.name === 'OLED') {
      /* the GLB ships an abstract wallpaper at emissiveStrength 10, which ACES
         folds into metallic ribbons — swap in a plain black lock screen */
      m.map = lockTex; m.emissiveMap = lockTex;
      m.emissive.setHex(0xffffff);
      m.emissiveIntensity = 1.15;
      m.needsUpdate = true;
    } else if (m.name === 'Glass') {
      /* ships as transmission = 1, which turns the display into a lens */
      m.transmission = 0; m.transparent = false; m.opacity = 1;
      m.color.setHex(0x05070b);
      m.roughness = 0.05; m.metalness = 0;
      m.envMapIntensity = 0.5;
      m.needsUpdate = true;
    } else if (m.name === 'Camera_sapphire_miror') {
      /* transmission on ANY material makes three.js render the whole scene a
         second time into a transmission buffer, every single frame.  For a
         lens cover a few pixels across that is the most expensive detail on
         screen, so fake it: a very smooth dark dielectric reads the same.   */
      m.transmission = 0; m.transparent = false; m.opacity = 1;
      m.color.setHex(0x0a0d12);
      m.roughness = 0.03; m.metalness = 0;
      m.clearcoat = 1.0; m.clearcoatRoughness = 0.02;
      m.envMapIntensity = 1.6;
      m.needsUpdate = true;
    }
  });

  if (tex) { printMat.map = tex; printMat.needsUpdate = true; }
  queueNextPhoto();

  window.__PHONE3D = {
    THREE, renderer, scene, camera, flip, model, phone, printMat, ANIM, MOMENTS, lockTex,
    state: () => ({ spin, spinVel, spinTo, air, landT, momentCursor }),
    launchFlip,
  };

  bar.style.width = '100%';
  if (loader) loader.classList.add('done');
  ready = true;
  nextFlipAt = clock.elapsedTime + 1.2;
}).catch(err => {
  console.error(err);
  loader.innerHTML = '<div style="font:13px/1.6 Montserrat,system-ui;color:#1e164e;opacity:.7;' +
    'text-align:center;padding:0 24px">' +
    'Impossible de charger le modèle 3D.<br>Ouvrez la page via un serveur local (http://), pas en file://' +
    '</div>';
});

/* ==================================================================== *
 *  INPUT
 * ==================================================================== */

const ptr = { x: 0, y: 0, tx: 0, ty: 0 };
addEventListener('pointermove', e => {
  ptr.tx = (e.clientX / innerWidth  - 0.5) * 2;
  ptr.ty = (e.clientY / innerHeight - 0.5) * 2;
}, { passive: true });

/* ---- tap and swipe, on the stage only ------------------------------- *
 * A tap flips.  A horizontal drag turns the phone under the finger — the
 * spring chases the target, so it lags a beat and pops on its own — and on
 * release the turn either commits forward to the next whole revolution or
 * falls back if the gesture was only a nudge.  The turn never runs
 * backwards: a leftward drag meets elastic resistance instead, so the
 * photo/title sequence can't be wound out of sync.                        */
const drag = { on: false, x0: 0, to0: 0, moved: false, vx: 0, lastX: 0, lastT: 0 };

stage.addEventListener('pointerdown', e => {
  if (!ready) return;
  drag.on = true; drag.moved = false;
  drag.x0 = drag.lastX = e.clientX;
  drag.to0 = spinTo;
  drag.vx = 0; drag.lastT = performance.now();
  canvas.setPointerCapture?.(e.pointerId);
  nextFlipAt = clock.elapsedTime + ANIM.interval;
});

stage.addEventListener('pointermove', e => {
  if (!drag.on) return;
  const now = performance.now();
  const dxPx = e.clientX - drag.x0;
  if (Math.abs(dxPx) > 8) drag.moved = true;
  const dv = (e.clientX - drag.lastX) / Math.max(16, now - drag.lastT) * 1000;
  drag.vx = drag.vx * 0.75 + dv * 0.25;              // smoothed px/s
  drag.lastX = e.clientX; drag.lastT = now;
  if (!drag.moved) return;

  const dTurn = dxPx / Math.max(1, stage.clientWidth) * TAU * 1.15;
  const ceiling = (Math.floor(spin / TAU) + ANIM.maxSpins) * TAU;
  spinTo = dTurn >= 0
    ? Math.min(drag.to0 + dTurn, ceiling)
    : drag.to0 + Math.max(dTurn * 0.12, -0.25);      // elastic wall backwards
});

const dragEnd = e => {
  if (!drag.on) return;
  drag.on = false;
  nextFlipAt = clock.elapsedTime + ANIM.interval;

  if (!drag.moved) { launchFlip(); return; }         // it was a tap

  /* commit: past ~15% of a turn — or a real flick — rounds up to the next
     whole revolution; anything less settles back where it started */
  const dTurn = (spinTo - drag.to0) / TAU;
  const flick = drag.vx / Math.max(1, stage.clientWidth) * TAU * 1.15; // rad/s
  const turns = Math.max(
    flick > 2.2 ? 1 : 0,
    Math.ceil(Math.max(0, dTurn) - 0.15)
  );
  const ceiling = (Math.floor(spin / TAU) + ANIM.maxSpins) * TAU;
  spinTo = Math.min(drag.to0 + turns * TAU, Math.max(drag.to0, ceiling));
};
stage.addEventListener('pointerup', dragEnd);
stage.addEventListener('pointercancel', dragEnd);

/* ==================================================================== *
 *  LOOP
 * ==================================================================== */

const clock = new THREE.Clock();

function resize() {
  const w = Math.max(1, stage.clientWidth);
  const h = Math.max(1, stage.clientHeight);

  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(w, h, false);

  const aspect = w / h;
  camera.aspect = aspect;

  /* frame the phone near the mock's proportion, with headroom for the pop at
     the top and for the FULL shadow falloff at the bottom — never clip it.
     On small screens, fill tighter and drop the eye toward the true centre
     of phone + shadow, which buys size without clipping either end. */
  const mobile = w < 600;
  const grow  = 1 + ANIM.lift;
  const objH  = PHONE.h * CFG.scale * grow * 1.06;
  const objW  = outerW  * CFG.scale * grow * 1.06;
  const fracH = mobile ? 0.88 : 0.80;
  const fracW = mobile ? 0.86 : 0.70;
  camera.position.y = mobile ? -0.07 : 0.02;

  const vFov = THREE.MathUtils.degToRad(camera.fov);
  const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
  camera.position.z = Math.max(
    (objH / fracH) / (2 * Math.tan(vFov / 2)),
    (objW / fracW) / (2 * Math.tan(hFov / 2))
  );
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(stage);
resize();

renderer.setAnimationLoop(() => {
  /* getElapsedTime() calls getDelta() a second time internally, which quietly
     splits the frame in two — read the accumulated value as a property */
  const dt = Math.min(clock.getDelta(), 0.05);
  const t  = clock.elapsedTime;

  if (ready) {
    if (ANIM.auto && t >= nextFlipAt) {
      launchFlip();
      nextFlipAt = t + ANIM.interval;
    }

    /* ---- anticipation ------------------------------------------------ */
    anticT += dt;
    if (pending && anticT >= ANIM.antic) {
      spinTo += TAU;
      spinVel += ANIM.kick;
      pending = false;
    }
    const crouch = anticT < ANIM.antic
      ? -ANIM.squash * Math.sin(Math.PI * anticT / ANIM.antic)
      : 0;

    /* ---- the spring -------------------------------------------------- *
     * substepped, so a dropped frame can't overshoot it into a wobble     */
    const k = ANIM.stiff;
    const c = 2 * Math.sqrt(k) * ANIM.damp;
    const steps = Math.min(5, Math.max(1, Math.ceil(dt / 0.010)));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      spinVel += (k * (spinTo - spin) - c * spinVel) * h;
      spin    += spinVel * h;
    }
    if (Math.abs(spinTo - spin) < 1e-4 && Math.abs(spinVel) < 1e-3) {
      spin = spinTo; spinVel = 0;
    }

    /* ---- the moment turns over while the print faces away ------------ */
    if (spin >= swapAt) {
      advanceMoment();
      swapAt += TAU;
    }

    /* ---- the pop, lagging just behind the spin speed ----------------- */
    const airTarget = smoothstep(Math.abs(spinVel) / ANIM.airVel);
    air += (airTarget - air) * (1 - Math.exp(-dt / Math.max(0.01, ANIM.airLag)));

    /* ---- touchdown --------------------------------------------------- */
    if (wasAir && air <= 0.03) { landT = 0; wasAir = false; }
    if (air > 0.06) wasAir = true;
    landT += dt;

    const settled = !wasAir && Math.abs(spinVel) < 1e-3;
    if (lockDirty && settled) { lockTex.needsUpdate = true; lockDirty = false; }

    flip.rotation.y = spin + ANIM.yaw;
    flip.rotation.x = ANIM.tilt + air * ANIM.tiltAir;
    flip.scale.setScalar(1 + ANIM.lift * air + crouch + reboundAt(landT));

    /* the shadow answers to the move: it fades and drifts as the phone lifts —
       fading rather than growing, so its falloff always completes inside the
       canvas.  It pinches as the body turns edge-on; |cos| would kink at 90°
       and 270°, so soften the pinch with a floor under the square root. */
    const face   = Math.sqrt(Math.cos(spin) ** 2 + 0.035) / Math.sqrt(1.035);
    const spread = 1 + air * 0.12;
    tableShadow.scale.set(spread * (0.30 + 0.70 * face), spread, 1);
    tableShadow.material.opacity = 0.82 * (1 - air * 0.55) * (1 + crouch * 3);
    tableShadow.position.set(0.10 + air * 0.06, -0.09 - air * 0.03, -0.42);
  }

  /* resting drift */
  const a = ANIM.idle * (REDUCED ? 0.25 : 1);
  /* dt-correct, so the parallax feels the same at 60 and at 120 Hz */
  const ease = 1 - Math.exp(-dt * 3.0);
  ptr.x += (ptr.tx - ptr.x) * ease;
  ptr.y += (ptr.ty - ptr.y) * ease;
  float.position.y = (Math.sin(t * 0.85) * 0.028 + Math.sin(t * 0.41 + 1.3) * 0.012) * a;
  float.position.x = (Math.sin(t * 0.63 + 0.7) * 0.014) * a + ptr.x * 0.06;
  float.rotation.x = (Math.sin(t * 0.52) * 0.028) * a + ptr.y * 0.10;
  float.rotation.z = (Math.sin(t * 0.37 + 2.1) * 0.022) * a - ptr.x * 0.05;
  float.rotation.y = ptr.x * 0.13;

  renderer.render(scene, camera);

  if (dbgLive) {
    const deg = ((spin % TAU) * 180 / Math.PI + 360) % 360;
    dbgLive.innerHTML =
      `turn <code>${deg.toFixed(0)}°</code> · ` +
      `ω <code>${spinVel.toFixed(2)}</code> · ` +
      `air <code>${air.toFixed(2)}</code> · ` +
      `queue <code>${Math.round((spinTo - spin) / TAU * 10) / 10}</code>`;
  }
});

/* ==================================================================== *
 *  DEBUG PANEL  (press D)
 * ==================================================================== */

const dbg = ROOT.querySelector('[data-3d="dbg"]');
let dbgLive = null;

const CONTROLS = [
  ['h', 'Turn'],
  ['r', 'interval',        'interval', 0.8,  10,  0.05, ' s'],
  ['r', 'stiffness',       'stiff',    6,    120, 1],
  ['r', 'damping',         'damp',     0.6,  1.6, 0.02],
  ['r', 'launch kick',     'kick',     0,    8,   0.1,  ' rad/s'],
  ['r', 'max turns queued','maxSpins', 1,    6,   1],
  ['h', 'Pop'],
  ['r', 'lift (scale +)',  'lift',     0,    0.60, 0.005],
  ['r', 'full-pop speed',  'airVel',   3,    20,   0.5, ' rad/s'],
  ['r', 'pop lag',         'airLag',   0.01, 0.40, 0.01, ' s'],
  ['r', 'tilt in air',     'tiltAir',  0,    0.15, 0.005],
  ['h', 'Anticipation'],
  ['r', 'crouch time',     'antic',    0.02, 0.40, 0.01, ' s'],
  ['r', 'crouch depth',    'squash',   0,    0.08, 0.002],
  ['h', 'Landing'],
  ['s', 'model',           'land',     LAND_MODELS],
  ['r', 'restitution',     'rest',     0,    0.60, 0.01],
  ['r', 'first hop',       'landTime', 0.05, 0.60, 0.01, ' s'],
  ['r', 'flex / wobble',   'flex',     0,    0.05, 0.002],
  ['h', 'Pose'],
  ['r', 'yaw',             'yaw',     -0.6,  0.6,  0.005],
  ['r', 'tilt',            'tilt',    -0.5,  0.3,  0.005],
  ['r', 'idle drift',      'idle',     0,    1.5,  0.01],
];

function buildPanel() {
  const frag = document.createDocumentFragment();

  for (const c of CONTROLS) {
    if (c[0] === 'h') {
      const h = document.createElement('h2'); h.textContent = c[1];
      frag.appendChild(h); continue;
    }
    const row = document.createElement('div'); row.className = 'row';
    const lab = document.createElement('label'); lab.textContent = c[1];
    const val = document.createElement('span'); val.className = 'val';
    row.append(lab, val);
    const prop = c[2];

    if (c[0] === 'r') {
      const [, , , min, max, step, unit = ''] = c;
      const inp = document.createElement('input');
      Object.assign(inp, { type: 'range', min, max, step, value: ANIM[prop] });
      const show = () => {
        const dp = step >= 1 ? 0 : step < 0.01 ? 3 : 2;
        val.textContent = (+ANIM[prop]).toFixed(dp) + unit;
      };
      inp.addEventListener('input', () => {
        ANIM[prop] = +inp.value; show();
        if (prop === 'lift') resize();      // framing depends on the headroom
      });
      show(); row.appendChild(inp);
    } else {
      val.textContent = '';
      const sel = document.createElement('select');
      for (const n of c[3]) {
        const o = document.createElement('option'); o.value = o.textContent = n;
        if (n === ANIM[prop]) o.selected = true;
        sel.appendChild(o);
      }
      sel.addEventListener('change', () => { ANIM[prop] = sel.value; landT = 1e3; });
      row.appendChild(sel);
    }
    frag.appendChild(row);
  }

  const btns = document.createElement('div'); btns.className = 'btns';
  const replay = document.createElement('button'); replay.textContent = '▶ turn';
  replay.onclick = () => { launchFlip(); nextFlipAt = clock.elapsedTime + ANIM.interval; };
  const auto = document.createElement('button');
  const syncAuto = () => { auto.textContent = ANIM.auto ? '⏸ auto on' : '▷ auto off';
                           auto.classList.toggle('on', ANIM.auto); };
  auto.onclick = () => { ANIM.auto = !ANIM.auto;
                         nextFlipAt = clock.elapsedTime + ANIM.interval; syncAuto(); };
  syncAuto();
  const dump = document.createElement('button'); dump.textContent = '⧉ copy';
  dump.onclick = () => {
    navigator.clipboard.writeText(JSON.stringify(ANIM, null, 2));
    dump.textContent = '✓ copied';
    setTimeout(() => { dump.textContent = '⧉ copy'; }, 1200);
  };
  btns.append(replay, auto, dump);
  frag.appendChild(btns);

  dbgLive = document.createElement('div'); dbgLive.className = 'live';
  frag.appendChild(dbgLive);

  if (dbg) dbg.appendChild(frag);
}
buildPanel();

addEventListener('keydown', e => {
  if (dbg && (e.key === 'd' || e.key === 'D')) dbg.classList.toggle('open');
});
if (dbg && (location.hash === '#debug' || location.search.includes('debug'))) dbg.classList.add('open');

/* ==================================================================== *
 *  DECOR
 *
 *  Neither of these uses ctx.filter.  Canvas 2D filters are not carried
 *  everywhere WebKit goes, and when they are dropped the fill lands raw: the
 *  drop shadow turns into a hard-edged rounded rectangle and the softboxes
 *  into hard ellipses.  Both are computed instead, so every browser gets the
 *  same pixels.
 * ==================================================================== */

/* equirectangular studio: gradient sky, soft vertical softboxes, floor bounce */
function studioEnvMap() {
  const W = 1024, H = 512;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');

  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0.00, '#ffffff');
  sky.addColorStop(0.34, '#e9edf2');
  sky.addColorStop(0.52, '#c6ccd4');
  sky.addColorStop(0.56, '#9aa2ac');
  sky.addColorStop(1.00, '#40454c');
  g.fillStyle = sky; g.fillRect(0, 0, W, H);

  /* a radial ramp scaled into an ellipse — the falloff IS the softbox */
  const blob = (x, y, w, h, a, col = '255,255,255') => {
    g.save();
    g.translate(x, y); g.scale(w, h);
    const rg = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    rg.addColorStop(0.00, `rgba(${col},${a})`);
    rg.addColorStop(0.42, `rgba(${col},${a * 0.72})`);
    rg.addColorStop(0.74, `rgba(${col},${a * 0.24})`);
    rg.addColorStop(1.00, `rgba(${col},0)`);
    g.fillStyle = rg;
    g.beginPath(); g.arc(0, 0, 1, 0, TAU); g.fill();
    g.restore();
  };

  blob(200, 120, 186, 232, 1.00);
  blob(200, 120, 112, 158, 1.00);
  blob(690, 165,  96, 182, 0.85);
  blob(880, 210,  64, 112, 0.45);
  blob(460, 300, 250, 116, 0.55, '196,214,240');

  const tex = new THREE.CanvasTexture(c);
  tex.mapping    = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* the shadow the phone drops on the table it's lying on.  The penumbra is a
   smoothstep over the signed distance to a rounded rectangle, so the softness
   is arithmetic rather than a filter. */
function makeShadow() {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');

  const img = g.createImageData(S, S);
  const d   = img.data;

  const hw = S * 0.175;    // half-extents of the core — the phone's footprint
  const hh = S * 0.340;    //   with a little spill, no more
  const r  = S * 0.055;    // its corner radius
  const blur = S * 0.100;  // penumbra width, each side
  const peak = 106;        // alpha at the centre, 0..255

  for (let y = 0; y < S; y++) {
    const py = y - S / 2;
    for (let x = 0; x < S; x++) {
      const px = x - S / 2;

      /* signed distance to the rounded rect: negative inside */
      const qx = Math.abs(px) - (hw - r);
      const qy = Math.abs(py) - (hh - r);
      const dist = Math.hypot(Math.max(qx, 0), Math.max(qy, 0))
                 + Math.min(Math.max(qx, qy), 0) - r;

      const s = THREE.MathUtils.clamp(0.5 - dist / blur, 0, 1);
      const i = (y * S + x) * 4;
      d[i] = 36; d[i + 1] = 44; d[i + 2] = 56;
      d[i + 3] = s * s * (3 - 2 * s) * peak;
    }
  }
  g.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;

  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(1.55, 1.55),
    new THREE.MeshBasicMaterial({
      map: tex, transparent: true, depthWrite: false, opacity: 0.82,
      toneMapped: false,     // it is a shadow, not lit geometry — keep ACES off it
    })
  );
  m.position.set(0.10, -0.09, -0.42);
  m.renderOrder = -1;
  return m;
}