import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import AmmoFactory from "ammojs-typed";

type GameStatus = "title" | "playing" | "paused" | "gameover" | "victory";

type AlienPattern = "straight" | "sine" | "aim" | "spread";

type BulletKind = "laser" | "mega";

type Bullet = {
  mesh: THREE.Mesh;
  kind: BulletKind;
  r: number;
  body: Ammo.btRigidBody;
  ttl: number;
  damage: number;
};

type Alien = {
  mesh: THREE.Mesh;
  pattern: AlienPattern;
  hp: number;
  maxHp: number;
  cooldown: number;
  cooldownBase: number;
  t: number;
  w: number;
  h: number;
};

type Player = {
  mesh: THREE.Mesh;
  body: Ammo.btRigidBody;
  r: number;
  speed: number;
  lives: number;
  invuln: number;
  heat: number;
};

type Sfx = {
  ctx: AudioContext;
  master: GainNode;
  music: GainNode;
  sfx: GainNode;
  musicOn: boolean;
  musicNodes: OscillatorNode[];
};

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const rand = (a: number, b: number) => a + Math.random() * (b - a);

function makeRectMesh(w: number, h: number, color: number) {
  const geom = new THREE.PlaneGeometry(w, h);
  const mat = new THREE.MeshBasicMaterial({ color });
  const mesh = new THREE.Mesh(geom, mat);
  return { geom, mat, mesh };
}

function ensureAudio(sfxRef: React.MutableRefObject<Sfx | null>) {
  if (sfxRef.current) return sfxRef.current;
  const ctx = new AudioContext();
  const master = ctx.createGain();
  master.gain.value = 0.35;
  master.connect(ctx.destination);

  const music = ctx.createGain();
  music.gain.value = 0.22;
  music.connect(master);

  const sfx = ctx.createGain();
  sfx.gain.value = 0.9;
  sfx.connect(master);

  sfxRef.current = { ctx, master, music, sfx, musicOn: true, musicNodes: [] };
  return sfxRef.current;
}

function playZap(sfxRef: React.MutableRefObject<Sfx | null>, freq = 880, dur = 0.06) {
  const s = ensureAudio(sfxRef);
  const { ctx } = s;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = "square";
  o.frequency.setValueAtTime(freq, ctx.currentTime);
  o.frequency.exponentialRampToValueAtTime(Math.max(80, freq * 0.45), ctx.currentTime + dur);
  g.gain.setValueAtTime(0.0001, ctx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.6, ctx.currentTime + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
  o.connect(g);
  g.connect(s.sfx);
  o.start();
  o.stop(ctx.currentTime + dur + 0.01);
}

function playBoom(sfxRef: React.MutableRefObject<Sfx | null>) {
  const s = ensureAudio(sfxRef);
  const { ctx } = s;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = "sawtooth";
  o.frequency.setValueAtTime(140, ctx.currentTime);
  o.frequency.exponentialRampToValueAtTime(40, ctx.currentTime + 0.18);
  g.gain.setValueAtTime(0.0001, ctx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.8, ctx.currentTime + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.22);
  o.connect(g);
  g.connect(s.sfx);
  o.start();
  o.stop(ctx.currentTime + 0.24);
}

function setMusic(sfxRef: React.MutableRefObject<Sfx | null>, on: boolean) {
  const s = ensureAudio(sfxRef);
  s.musicOn = on;
  for (const n of s.musicNodes) n.stop();
  s.musicNodes = [];
  if (!on) return;

  const { ctx } = s;
  const base = ctx.currentTime;
  const chord = [196, 247, 294]; // heroic-ish minor-ish triad vibe
  chord.forEach((f, i) => {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = i === 0 ? "triangle" : "sine";
    o.frequency.setValueAtTime(f, base);
    g.gain.setValueAtTime(0.0001, base);
    g.gain.exponentialRampToValueAtTime(0.18, base + 0.08);
    g.gain.setValueAtTime(0.14, base + 0.25);
    g.gain.exponentialRampToValueAtTime(0.0001, base + 6.0);
    o.connect(g);
    g.connect(s.music);
    o.start();
    o.stop(base + 6.05);
    s.musicNodes.push(o);
  });
}

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const sfxRef = useRef<Sfx | null>(null);

  const [status, setStatus] = useState<GameStatus>("title");
  const [level, setLevel] = useState(1);
  const [lives, setLives] = useState(3);
  const [enemies, setEnemies] = useState(0);
  const [musicOn, setMusicOn] = useState(true);

  const statusRef = useRef<GameStatus>("title");
  const levelRef = useRef<number>(1);
  const musicOnRef = useRef<boolean>(true);

  const gameApiRef = useRef<{
    restart: () => void;
    resume: () => void;
  } | null>(null);

  const setStatusSafe = (next: GameStatus | ((prev: GameStatus) => GameStatus)) => {
    setStatus((prev) => {
      const resolved = typeof next === "function" ? (next as (p: GameStatus) => GameStatus)(prev) : next;
      statusRef.current = resolved;
      return resolved;
    });
  };

  const setLevelSafe = (next: number) => {
    levelRef.current = next;
    setLevel(next);
  };

  const setMusicOnSafe = (next: boolean) => {
    musicOnRef.current = next;
    setMusicOn(next);
  };

  const palette = useMemo(
    () => ({
      sky: 0x05070d,
      neonCyan: 0x8de7ff,
      neonPink: 0xa33b3b,
      posterYellow: 0xd9a441,
      ash: 0x101319,
      ruin: 0x2a1f1f,
      alienGreen: 0x8dff6f,
      laserRed: 0xff3d29
    }),
    []
  );

  useEffect(() => {
    let world: Ammo.btDiscreteDynamicsWorld | null = null;
    let ammo: typeof Ammo | null = null;

    let raf = 0;
    let last = performance.now();

    const init = async () => {
      const mount = mountRef.current;
      if (!mount) return;

      // Initialize Ammo.js (ammojs-typed assigns the compiled module onto `this.Ammo`).
      // In ESM/strict mode, calling it as a plain function makes `this` undefined → crash.
      // So we bind `this` to a plain object, then read back `root.Ammo`.
      const root: Record<string, unknown> = {};
      await (AmmoFactory as unknown as (this: Record<string, unknown>, root: Record<string, unknown>) => Promise<unknown>).call(
        root,
        root
      );
      ammo = root.Ammo as typeof Ammo;

      // --- Scene setup (2D) ---
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(palette.sky);

      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.setSize(mount.clientWidth, mount.clientHeight);
      mount.appendChild(renderer.domElement);

      const camera = new THREE.OrthographicCamera(-8, 8, 4.5, -4.5, 0.1, 50);
      camera.position.set(0, 0, 10);
      camera.lookAt(0, 0, 0);

      // --- Ammo world (top-down, no gravity) ---
      const collisionConfiguration = new ammo.btDefaultCollisionConfiguration();
      const dispatcher = new ammo.btCollisionDispatcher(collisionConfiguration);
      const broadphase = new ammo.btDbvtBroadphase();
      const solver = new ammo.btSequentialImpulseConstraintSolver();
      world = new ammo.btDiscreteDynamicsWorld(dispatcher, broadphase, solver, collisionConfiguration);
      world.setGravity(new ammo.btVector3(0, 0, 0));

      const tmpVec3 = new ammo.btVector3(0, 0, 0);
      const tmpQuat = new ammo.btQuaternion(0, 0, 0, 1);
      const tmpTrans = new ammo.btTransform();

      const createBody = (shape: Ammo.btCollisionShape, mass: number, x: number, y: number): Ammo.btRigidBody => {
        const isDynamic = mass !== 0;
        tmpTrans.setIdentity();
        tmpTrans.setOrigin(new ammo.btVector3(x, y, 0));
        const motionState = new ammo.btDefaultMotionState(tmpTrans);
        const localInertia = new ammo.btVector3(0, 0, 0);
        if (isDynamic) shape.calculateLocalInertia(mass, localInertia);
        const rbInfo = new ammo.btRigidBodyConstructionInfo(mass, motionState, shape, localInertia);
        const body = new ammo.btRigidBody(rbInfo);
        world!.addRigidBody(body);
        return body;
      };

      const setBodyPos = (body: Ammo.btRigidBody, x: number, y: number) => {
        body.getWorldTransform(tmpTrans);
        tmpTrans.setOrigin(new ammo.btVector3(x, y, 0));
        body.setWorldTransform(tmpTrans);
        body.getMotionState()?.setWorldTransform(tmpTrans);
        body.setLinearVelocity(new ammo.btVector3(0, 0, 0));
        body.setAngularVelocity(new ammo.btVector3(0, 0, 0));
      };

      const getBodyPos = (body: Ammo.btRigidBody, target: THREE.Vector3) => {
        const trans = new ammo!.btTransform();
        body.getMotionState()?.getWorldTransform(trans);
        const origin = trans.getOrigin();
        target.set(origin.x(), origin.y(), 0.2);
        ammo!.destroy(trans);
      };

      // --- Background: cracked-road poster vibe ---
      const bgGroup = new THREE.Group();
      scene.add(bgGroup);

      const grid = new THREE.GridHelper(40, 20, palette.ruin, palette.ash);
      grid.rotation.x = Math.PI / 2;
      grid.position.z = -2;
      (grid.material as THREE.Material).transparent = true;
      (grid.material as THREE.Material).opacity = 0.25;
      bgGroup.add(grid);

      const ruins: THREE.Mesh[] = [];
      for (let i = 0; i < 10; i++) {
        const w = rand(0.7, 1.8);
        const h = rand(0.8, 2.6);
        const { mesh } = makeRectMesh(w, h, palette.ruin);
        mesh.position.set(rand(-9, 9), rand(-4.8, -2.2), -1.5);
        mesh.rotation.z = rand(-0.06, 0.06);
        bgGroup.add(mesh);
        ruins.push(mesh);
      }

      // --- Entities ---
      const playerShape = new ammo.btCapsuleShape(0.4, 0.4);
      const playerBody = createBody(playerShape, 1, 0, -3.2);
      playerBody.setAngularFactor(new ammo.btVector3(0, 0, 0)); // no rotation

      const playerMeshWrap = (() => {
        const { mesh } = makeRectMesh(0.8, 1.1, palette.neonCyan);
        mesh.position.set(0, -3.2, 0.2);
        bgGroup.add(mesh);
        const cape = makeRectMesh(0.95, 0.55, palette.neonPink).mesh;
        cape.position.set(0, -0.55, -0.01);
        mesh.add(cape);
        return mesh;
      })();

      const player: Player = {
        mesh: playerMeshWrap,
        body: playerBody,
        r: 0.42,
        speed: 12,
        lives: 3,
        invuln: 0,
        heat: 0
      };

      const bullets: Bullet[] = [];
      const aliens: Alien[] = [];

      const vfxGroup = new THREE.Group();
      scene.add(vfxGroup);

      const beam = (() => {
        const { mesh } = makeRectMesh(0.12, 7.6, palette.laserRed);
        (mesh.material as THREE.MeshBasicMaterial).transparent = true;
        (mesh.material as THREE.MeshBasicMaterial).opacity = 0.0;
        mesh.position.set(0, 0.6, 0.15);
        vfxGroup.add(mesh);
        return mesh;
      })();

      // --- Input ---
      const keys = new Set<string>();
      let fireHeld = false;

      const onKeyDown = (e: KeyboardEvent) => {
        keys.add(e.key.toLowerCase());
        if (e.key === " " || e.key.toLowerCase() === "k") fireHeld = true;
        if (e.key.toLowerCase() === "p") {
          setStatusSafe((s) => (s === "playing" ? "paused" : s === "paused" ? "playing" : s));
        }
        if (e.key === "enter") {
          const s = statusRef.current;
          if (s === "paused") {
            gameApiRef.current?.resume();
          } else if (s === "title" || s === "gameover" || s === "victory") {
            gameApiRef.current?.restart();
          }
        }
      };
      const onKeyUp = (e: KeyboardEvent) => {
        keys.delete(e.key.toLowerCase());
        if (e.key === " " || e.key.toLowerCase() === "k") fireHeld = false;
      };

      const onPointerDown = () => {
        fireHeld = true;
        const s = ensureAudio(sfxRef);
        if (s.ctx.state !== "running") void s.ctx.resume();
        setMusic(sfxRef, musicOnRef.current);
      };
      const onPointerUp = () => {
        fireHeld = false;
      };

      window.addEventListener("keydown", onKeyDown);
      window.addEventListener("keyup", onKeyUp);
      renderer.domElement.addEventListener("pointerdown", onPointerDown);
      renderer.domElement.addEventListener("pointerup", onPointerUp);
      renderer.domElement.addEventListener("pointerleave", onPointerUp);

      // --- Game / level helpers ---
      const setHud = () => {
        setLives(player.lives);
        setEnemies(aliens.length);
      };

      const clearBullets = () => {
        for (const b of bullets) {
          scene.remove(b.mesh);
          world?.removeRigidBody(b.body);
          (b.mesh.geometry as THREE.BufferGeometry).dispose();
          ((b.mesh.material as THREE.Material) ?? null)?.dispose?.();
        }
        bullets.length = 0;
      };

      const clearAliens = () => {
        for (const a of aliens) {
          scene.remove(a.mesh);
          (a.mesh.geometry as THREE.BufferGeometry).dispose();
          ((a.mesh.material as THREE.Material) ?? null)?.dispose?.();
        }
        aliens.length = 0;
      };

      const spawnLevel = (lvl: number) => {
        clearBullets();
        clearAliens();

        const baseCount = 4;
        const extra = Math.min(12, Math.max(0, (lvl - 1) * 2));
        const count = baseCount + extra;

        const patterns: AlienPattern[] = ["straight", "sine", "aim", "spread"];
        const cols = Math.min(count, 8);
        const rows = Math.ceil(count / cols);
        const startX = -((cols - 1) * 1.7) / 2;
        const startY = 2.8;

        for (let i = 0; i < count; i++) {
          const col = i % cols;
          const row = Math.floor(i / cols);
          const pattern = patterns[i % patterns.length];
          const { mesh } = makeRectMesh(1.1, 0.85, palette.alienGreen);
          mesh.position.set(startX + col * 1.7, startY - row * 1.2, 0.2);
          scene.add(mesh);

          const horn = makeRectMesh(0.25, 0.25, palette.posterYellow).mesh;
          horn.position.set(0.35, 0.32, 0.01);
          mesh.add(horn);

          const maxHp = 2 + Math.floor((lvl - 1) / 2);
          const cooldownBase = Math.max(0.18, 0.75 - lvl * 0.06);
          aliens.push({
            mesh,
            pattern,
            hp: maxHp,
            maxHp,
            cooldown: rand(0.1, 0.6),
            cooldownBase,
            t: rand(0, 10),
            w: 1.1,
            h: 0.85
          });
        }

        setBodyPos(player.body, 0, -3.2);
        player.invuln = 1.0;
        player.heat = 0;
        setHud();
      };

      const restartGame = () => {
        player.lives = 3;
        player.invuln = 0.8;
        player.heat = 0;
        setLives(player.lives);
        setLevelSafe(1);
        spawnLevel(1);
        setStatusSafe("playing");

        const s = ensureAudio(sfxRef);
        if (s.ctx.state !== "running") void s.ctx.resume();
        setMusic(sfxRef, musicOnRef.current);
      };

      const resumeGame = () => {
        setStatusSafe("playing");
      };

      gameApiRef.current = { restart: restartGame, resume: resumeGame };

      const shootAlien = (a: Alien) => {
        if (!ammo || !world) return;
        const s = ensureAudio(sfxRef);
        if (s.ctx.state !== "running") return;

        const from = new THREE.Vector2(a.mesh.position.x, a.mesh.position.y - a.h / 2);
        const megaChance = clamp((levelRef.current - 1) * 0.05, 0, 0.35);
        const doMega = Math.random() < megaChance && Math.random() < 0.35;

        const kind: BulletKind = doMega ? "mega" : "laser";
        const speed = kind === "mega" ? 16 : 30;
        const r = kind === "mega" ? 0.32 : 0.14;
        const damage = kind === "mega" ? 2 : 1;

        let dir = new THREE.Vector2(0, -1);
        if (a.pattern === "aim") {
          const p = new THREE.Vector3();
          getBodyPos(player.body, p);
          dir = new THREE.Vector2(p.x, p.y).sub(from).normalize();
        } else if (a.pattern === "sine") {
          const x = Math.sin(a.t * 2.2) * 0.55;
          dir = new THREE.Vector2(x, -1).normalize();
        } else if (a.pattern === "spread") {
          const ang = rand(-0.55, 0.55);
          dir = new THREE.Vector2(Math.sin(ang), -Math.cos(ang)).normalize();
        }

        const color = kind === "mega" ? palette.neonPink : palette.posterYellow;
        const { mesh } = makeRectMesh(r * 2, kind === "mega" ? r * 2 : r * 5.5, color);
        mesh.position.set(from.x, from.y, 0.21);
        mesh.rotation.z = Math.atan2(dir.y, dir.x) + Math.PI / 2;
        scene.add(mesh);

        const shape = new ammo.btSphereShape(r);
        const body = createBody(shape, kind === "mega" ? 0.2 : 0.05, from.x, from.y);
        body.setFriction(0);
        body.setDamping(0, 0);
        const vel = new ammo.btVector3(dir.x * speed, dir.y * speed, 0);
        body.setLinearVelocity(vel);
        ammo.destroy(vel);

        bullets.push({
          mesh,
          kind,
          r,
          body,
          ttl: kind === "mega" ? 5.2 : 3.4,
          damage
        });

        playZap(sfxRef, kind === "mega" ? 180 : 520, kind === "mega" ? 0.09 : 0.06);
      };

      // --- Resize (keep poster-ish 16:9 world) ---
      const setCamera = () => {
        const w = Math.max(1, mount.clientWidth);
        const h = Math.max(1, mount.clientHeight);
        renderer.setSize(w, h);

        const aspect = w / h;
        const worldH = 9;
        const worldW = worldH * aspect;
        camera.left = -worldW / 2;
        camera.right = worldW / 2;
        camera.top = worldH / 2;
        camera.bottom = -worldH / 2;
        camera.updateProjectionMatrix();
      };
      setCamera();
      const ro = new ResizeObserver(setCamera);
      ro.observe(mount);

      // --- Start initial level ---
      spawnLevel(1);

      // --- Main loop ---
      const tick = (now: number) => {
        const dt = Math.min(0.033, (now - last) / 1000);
        last = now;

        const st = statusRef.current;
        if (st === "playing" && world && ammo) {
          // Movement input and steering force for Mendi (applied to physics body)
          const move = new THREE.Vector2(0, 0);
          if (keys.has("arrowleft") || keys.has("a")) move.x -= 1;
          if (keys.has("arrowright") || keys.has("d")) move.x += 1;
          if (keys.has("arrowup") || keys.has("w")) move.y += 1;
          if (keys.has("arrowdown") || keys.has("s")) move.y -= 1;
          if (move.lengthSq() > 0) move.normalize();

          const arenaPad = 0.7;
          const arenaLeft = camera.left + arenaPad;
          const arenaRight = camera.right - arenaPad;
          const arenaBottom = camera.bottom + 0.8;
          const arenaTop = camera.top - 1.0;

          const desiredSpeed = player.speed;
          const vel = new ammo.btVector3(move.x * desiredSpeed, move.y * desiredSpeed, 0);
          player.body.setLinearVelocity(vel);
          ammo.destroy(vel);

          // Step physics
          world.stepSimulation(dt, 5);

          // Clamp player inside arena and sync mesh with body
          const playerPos = new THREE.Vector3();
          getBodyPos(player.body, playerPos);
          playerPos.x = clamp(playerPos.x, arenaLeft, arenaRight);
          playerPos.y = clamp(playerPos.y, arenaBottom, arenaTop - 2.0);
          setBodyPos(player.body, playerPos.x, playerPos.y);
          player.mesh.position.copy(playerPos);

          player.invuln = Math.max(0, player.invuln - dt);
          player.heat = Math.max(0, player.heat - dt);

          // Heat-vision beam (same rules, now pushes bullets slightly)
          const firing = fireHeld && player.heat <= 0;
          const beamMat = beam.material as THREE.MeshBasicMaterial;
          if (firing) {
            beamMat.opacity = 0.9;
            beam.position.x = playerPos.x;
            beam.position.y = (camera.top + playerPos.y) / 2;
            playZap(sfxRef, 860, 0.03);
            player.heat = 0.12;

            // Damage first alien hit in column
            let best: Alien | null = null;
            let bestDy = Number.POSITIVE_INFINITY;
            for (const a of aliens) {
              const dx = Math.abs(a.mesh.position.x - playerPos.x);
              if (dx > 0.7) continue;
              const dy = a.mesh.position.y - playerPos.y;
              if (dy <= 0) continue;
              if (dy < bestDy) {
                bestDy = dy;
                best = a;
              }
            }
            if (best) {
              best.hp -= 1;
              const mat = best.mesh.material as THREE.MeshBasicMaterial;
              mat.color.setHex(best.hp <= 0 ? palette.neonPink : palette.alienGreen);
              if (best.hp <= 0) {
                playBoom(sfxRef);
                scene.remove(best.mesh);
                (best.mesh.geometry as THREE.BufferGeometry).dispose();
                (best.mesh.material as THREE.Material).dispose();
                const idx = aliens.indexOf(best);
                if (idx >= 0) aliens.splice(idx, 1);
                setEnemies(aliens.length);
              }
            }

            // Apply push force to bullets in the beam column for extra juice
            for (const b of bullets) {
              const bp = new THREE.Vector3();
              getBodyPos(b.body, bp);
              const dx = Math.abs(bp.x - playerPos.x);
              if (dx < 0.4 && bp.y > playerPos.y) {
                const push = new ammo.btVector3(0, 40, 0);
                b.body.applyCentralImpulse(push);
                ammo.destroy(push);
              }
            }
          } else {
            beamMat.opacity = Math.max(0, beamMat.opacity - dt * 10);
          }

          // Alien behavior + shooting
          for (const a of aliens) {
            a.t += dt;
            a.cooldown -= dt;

            const wobble = Math.sin(a.t * 2.1) * 0.18;
            a.mesh.position.x += wobble * dt;

            if (a.cooldown <= 0) {
              a.cooldown = a.cooldownBase * rand(0.75, 1.25);
              shootAlien(a);
            }
          }

          // Bullets: update TTL, sync mesh from body, detect hits via distance (using physics-driven positions)
          for (let i = bullets.length - 1; i >= 0; i--) {
            const b = bullets[i];
            b.ttl -= dt;

            const bp = new THREE.Vector3();
            getBodyPos(b.body, bp);
            b.mesh.position.copy(bp);

            const br = b.r;
            const px = playerPos.x;
            const py = playerPos.y;

            const dx = bp.x - px;
            const dy = bp.y - py;
            const rr = (br + player.r) * (br + player.r);

            if (player.invuln <= 0 && dx * dx + dy * dy <= rr) {
              player.lives = Math.max(0, player.lives - b.damage);
              player.invuln = 1.1;
              setLives(player.lives);
              playBoom(sfxRef);

              // Knockback impulse on Mendi
              const knockDir = new ammo.btVector3(dx, dy, 0);
              player.body.applyCentralImpulse(knockDir);
              ammo.destroy(knockDir);

              // remove bullet
              scene.remove(b.mesh);
              world.removeRigidBody(b.body);
              (b.mesh.geometry as THREE.BufferGeometry).dispose();
              (b.mesh.material as THREE.Material).dispose();
              bullets.splice(i, 1);

              if (player.lives <= 0) {
              setStatusSafe("gameover");
              }
              continue;
            }

            const out =
              bp.x < camera.left - 2 ||
              bp.x > camera.right + 2 ||
              bp.y < camera.bottom - 2 ||
              bp.y > camera.top + 2;
            if (b.ttl <= 0 || out) {
              scene.remove(b.mesh);
              world.removeRigidBody(b.body);
              (b.mesh.geometry as THREE.BufferGeometry).dispose();
              (b.mesh.material as THREE.Material).dispose();
              bullets.splice(i, 1);
            }
          }

          // Player blinking when invulnerable
          const pm = player.mesh.material as THREE.MeshBasicMaterial;
          pm.opacity = player.invuln > 0 ? (Math.sin(now * 0.02) > 0 ? 0.35 : 1) : 1;
          pm.transparent = player.invuln > 0;

          // Win / next level
          if (aliens.length === 0) {
            if (levelRef.current >= 6) {
              setStatusSafe("victory");
            } else {
              const next = levelRef.current + 1;
              setLevelSafe(next);
              spawnLevel(next);
            }
          }
        }

        renderer.render(scene, camera);
        raf = window.requestAnimationFrame(tick);
      };

      raf = window.requestAnimationFrame(tick);

      return () => {
        window.cancelAnimationFrame(raf);
        ro.disconnect();
        window.removeEventListener("keydown", onKeyDown);
        window.removeEventListener("keyup", onKeyUp);
        renderer.domElement.removeEventListener("pointerdown", onPointerDown);
        renderer.domElement.removeEventListener("pointerup", onPointerUp);
        renderer.domElement.removeEventListener("pointerleave", onPointerUp);

        clearBullets();
        clearAliens();

        for (const r of ruins) {
          (r.geometry as THREE.BufferGeometry).dispose();
          (r.material as THREE.Material).dispose();
        }

        (beam.geometry as THREE.BufferGeometry).dispose();
        (beam.material as THREE.Material).dispose();

        mount.removeChild(renderer.domElement);
        renderer.dispose();
        gameApiRef.current = null;
      };
    };

    void init();

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [palette]);

  const startOrRestart = () => {
    const s = ensureAudio(sfxRef);
    if (s.ctx.state !== "running") void s.ctx.resume();
    gameApiRef.current?.restart();
  };

  const toggleMusic = () => {
    const next = !musicOn;
    setMusicOnSafe(next);
    const s = ensureAudio(sfxRef);
    if (s.ctx.state !== "running") void s.ctx.resume();
    setMusic(sfxRef, next);
  };

  return (
    <div className="app">
      <header className="hud">
        <div className="hudLeft">
          <div className="title">nodtap</div>
          <div className="subtitle">Mendi vs. the Invaders</div>
        </div>
        <div className="hudRight">
          <div className="stat">
            <span className="statLabel">LEVEL</span>
            <span className="statValue">{level}</span>
          </div>
          <div className="stat">
            <span className="statLabel">LIVES</span>
            <span className="statValue">{lives}</span>
          </div>
          <div className="stat">
            <span className="statLabel">ALIENS</span>
            <span className="statValue">{enemies}</span>
          </div>
          <button className="btn" type="button" onClick={toggleMusic}>
            {musicOn ? "Music: ON" : "Music: OFF"}
          </button>
        </div>
      </header>

      <main className="stage" ref={mountRef} />

      {(status === "title" || status === "gameover" || status === "victory" || status === "paused") && (
        <div className="overlay" role="dialog" aria-modal="true">
          <div className="card">
            <div className="cardTitle">
              {status === "title" && "Protect what remains."}
              {status === "paused" && "Paused"}
              {status === "gameover" && "Earth fell... for now."}
              {status === "victory" && "The sky is clear (for today)."}
            </div>

            <div className="cardBody">
              <div className="blurb">
                You are <b>Mendi</b>, a retro hero in a ruined future. Dodge alien lasers and mega blasts. Use heat-vision
                to erase invaders. Three lives only—make them count.
              </div>

              <ul className="controls">
                <li>
                  <b>Move</b>: WASD / Arrow keys
                </li>
                <li>
                  <b>Heat-vision</b>: Hold mouse / Space / K
                </li>
                <li>
                  <b>Pause</b>: P
                </li>
              </ul>

              <div className="hint">Tip: the beam hits the nearest alien above you—line up, then fire.</div>
            </div>

            <div className="cardActions">
              <button className="btn primary" type="button" onClick={startOrRestart}>
                {status === "title" ? "Start" : status === "paused" ? "Resume" : "Restart"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

