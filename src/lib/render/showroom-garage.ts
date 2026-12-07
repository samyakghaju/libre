import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { tokenColor } from "@/components/ui/token-color";
import { withBasePath } from "@/lib/base-path";

/** The hall round the car (m): wide and deep enough that every showroom shot stays inside it */
const HALL_W = 36;
const HALL_D = 40;
const HALL_H = 7.5;
/** The turntable the car stands on (m) */
const DISC_R = 3.9;

/** A canvas texture drawn once, repeated */
function canvasTexture(size: number, draw: (g: CanvasRenderingContext2D, size: number) => void, repeat: [number, number]): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d")!;
  draw(g, size);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat[0], repeat[1]);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * The showroom's garage: a dark hall with an epoxy floor, a turntable under the car, panelled walls, a roller door,
 * light bars in the roof and the wordmark on the back wall. While the showroom is up the circuit and everything on it
 * is hidden for each draw (`begin` / `end` round the reflection probe's face and the frame), so nothing else in the
 * game sees the change; the car films the hall in its paint through the probe.
 */
export class ShowroomGarage {
  private readonly group = new THREE.Group();
  private built = false;
  private env: THREE.Texture | null = null;
  private readonly fog = new THREE.FogExp2(0x000000, 0.012);
  private readonly background = new THREE.Color();
  private readonly hidden: THREE.Object3D[] = [];
  private readonly dimmed: { light: THREE.Light; intensity: number }[] = [];
  private saved: { environment: THREE.Texture | null; background: THREE.Scene["background"]; fog: THREE.Scene["fog"]; envIntensity: number } | null =
    null;
  private readonly disposables: { dispose(): void }[] = [];

  constructor(
    private readonly scene: THREE.Scene,
    private readonly renderer: THREE.WebGLRenderer
  ) {
    this.group.name = "showroom-garage";
    this.group.visible = false;
    scene.add(this.group);
  }

  /**
   * Stands the hall round the car: its floor on the car's road plane (a grid on a slope or a banked start tilts the
   * hall with it, and the showroom camera works in the same plane), the car on the turntable facing down the hall
   */
  place(position: THREE.Vector3, quaternion: THREE.Quaternion): void {
    this.group.position.copy(position);
    this.group.quaternion.copy(quaternion);
  }

  /** Hides all of the scene but the hall and `keep` (the car), lights the hall; `end` puts everything back */
  begin(keep: THREE.Object3D): void {
    if (this.saved) return;
    if (!this.built) this.build();
    const scene = this.scene;
    for (const child of scene.children) {
      if (child === this.group || child === keep) continue;
      if ((child as THREE.Light).isLight) {
        const light = child as THREE.Light;
        this.dimmed.push({ light, intensity: light.intensity });
        light.intensity = 0;
      } else if (child.visible) {
        child.visible = false;
        this.hidden.push(child);
      }
    }
    this.saved = { environment: scene.environment, background: scene.background, fog: scene.fog, envIntensity: scene.environmentIntensity };
    scene.environment = this.env;
    scene.environmentIntensity = 0.32;
    scene.background = this.background.set(tokenColor("void"));
    this.fog.color.set(tokenColor("void"));
    scene.fog = this.fog;
    this.group.visible = true;
  }

  end(): void {
    const s = this.saved;
    if (!s) return;
    for (const o of this.hidden) o.visible = true;
    this.hidden.length = 0;
    for (const d of this.dimmed) d.light.intensity = d.intensity;
    this.dimmed.length = 0;
    this.scene.environment = s.environment;
    this.scene.background = s.background;
    this.scene.fog = s.fog;
    this.scene.environmentIntensity = s.envIntensity;
    this.saved = null;
    this.group.visible = false;
  }

  dispose(): void {
    this.end();
    this.scene.remove(this.group);
    for (const d of this.disposables) d.dispose();
    this.env?.dispose();
  }

  private keep<T extends { dispose(): void }>(d: T): T {
    this.disposables.push(d);
    return d;
  }

  private build(): void {
    this.built = true;
    const g = this.group;
    const carbon = tokenColor("carbon");
    const titanium = tokenColor("titanium");
    const chalk = tokenColor("chalk");

    // Studio light for the hall's own surfaces (the car takes the probe's film of the hall)
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.env = pmrem.fromScene(room, 0.04).texture;
    room.dispose();
    pmrem.dispose();

    // Floor: dark epoxy, joints every 4 m
    const floorTex = this.keep(
      canvasTexture(
        512,
        (c, n) => {
          c.fillStyle = carbon;
          c.fillRect(0, 0, n, n);
          c.strokeStyle = "rgba(0,0,0,0.6)";
          c.lineWidth = 3;
          c.strokeRect(0, 0, n, n);
          // A little mottle, so the epoxy is not a flat colour
          for (let i = 0; i < 900; i++) {
            c.fillStyle = `rgba(255,255,255,${(Math.random() * 0.025).toFixed(3)})`;
            c.fillRect(Math.random() * n, Math.random() * n, 2 + Math.random() * 6, 2 + Math.random() * 6);
          }
        },
        [HALL_W / 4, HALL_D / 4]
      )
    );
    const floorMat = this.keep(new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.24, metalness: 0, envMapIntensity: 0.8 }));
    const floor = new THREE.Mesh(this.keep(new THREE.PlaneGeometry(HALL_W, HALL_D)), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = 0.002;
    g.add(floor);

    // A pool of light round the turntable: the floor falls off to the dark towards the walls
    const poolTex = this.keep(
      canvasTexture(
        256,
        (c, n) => {
          const grad = c.createRadialGradient(n / 2, n / 2, n * 0.1, n / 2, n / 2, n / 2);
          grad.addColorStop(0, "rgba(0,0,0,0)");
          grad.addColorStop(0.55, "rgba(0,0,0,0.55)");
          grad.addColorStop(1, "rgba(0,0,0,0.92)");
          c.fillStyle = grad;
          c.fillRect(0, 0, n, n);
        },
        [1, 1]
      )
    );
    poolTex.wrapS = poolTex.wrapT = THREE.ClampToEdgeWrapping;
    const poolMat = this.keep(new THREE.MeshBasicMaterial({ map: poolTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }));
    const pool = new THREE.Mesh(this.keep(new THREE.PlaneGeometry(HALL_W * 1.15, HALL_W * 1.15)), poolMat);
    pool.rotation.x = -Math.PI / 2;
    pool.position.y = 0.012;
    pool.renderOrder = 1;
    g.add(pool);

    // The turntable: a disc a shade lighter, ringed
    const discMat = this.keep(new THREE.MeshStandardMaterial({ color: titanium, roughness: 0.18, metalness: 0.15, polygonOffset: true, polygonOffsetFactor: -1 }));
    const disc = new THREE.Mesh(this.keep(new THREE.CircleGeometry(DISC_R, 96)), discMat);
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.006;
    g.add(disc);
    const ringMat = this.keep(new THREE.MeshBasicMaterial({ color: chalk, transparent: true, opacity: 0.32, polygonOffset: true, polygonOffsetFactor: -2 }));
    const ring = new THREE.Mesh(this.keep(new THREE.RingGeometry(DISC_R, DISC_R + 0.06, 128)), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.008;
    g.add(ring);

    // Bay lines either side, as a pit box's
    const bayMat = this.keep(new THREE.MeshBasicMaterial({ color: chalk, transparent: true, opacity: 0.14, polygonOffset: true, polygonOffsetFactor: -2 }));
    const bayGeo = this.keep(new THREE.PlaneGeometry(0.1, 16));
    for (const x of [-5.5, 5.5]) {
      const bay = new THREE.Mesh(bayGeo, bayMat);
      bay.rotation.x = -Math.PI / 2;
      bay.position.set(x, 0.008, 0);
      g.add(bay);
    }

    // Walls: panels with seams, a light line along the top of the dado
    const wallTex = this.keep(
      canvasTexture(
        256,
        (c, n) => {
          c.fillStyle = carbon;
          c.fillRect(0, 0, n, n);
          c.fillStyle = "rgba(0,0,0,0.55)";
          c.fillRect(0, 0, 3, n);
          c.fillStyle = "rgba(255,255,255,0.035)";
          c.fillRect(3, 0, 2, n);
        },
        [HALL_W / 2.4, 1]
      )
    );
    const wallMat = this.keep(new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.75, metalness: 0.05, envMapIntensity: 0.6 }));
    const doorTex = this.keep(
      canvasTexture(
        256,
        (c, n) => {
          c.fillStyle = titanium;
          c.fillRect(0, 0, n, n);
          for (let y = 0; y < n; y += 16) {
            c.fillStyle = "rgba(0,0,0,0.5)";
            c.fillRect(0, y, n, 2);
            c.fillStyle = "rgba(255,255,255,0.05)";
            c.fillRect(0, y + 2, n, 1);
          }
        },
        [3, 3]
      )
    );
    const doorMat = this.keep(new THREE.MeshStandardMaterial({ map: doorTex, roughness: 0.55, metalness: 0.35, envMapIntensity: 0.7 }));
    const wallGeoX = this.keep(new THREE.PlaneGeometry(HALL_W, HALL_H));
    const wallGeoZ = this.keep(new THREE.PlaneGeometry(HALL_D, HALL_H));
    const walls: [THREE.PlaneGeometry, number, number, number][] = [
      [wallGeoX, 0, -HALL_D / 2, 0],
      [wallGeoX, 0, HALL_D / 2, Math.PI],
      [wallGeoZ, -HALL_W / 2, 0, Math.PI / 2],
      [wallGeoZ, HALL_W / 2, 0, -Math.PI / 2],
    ];
    for (const [geo, x, z, ry] of walls) {
      const w = new THREE.Mesh(geo, wallMat);
      w.position.set(x, HALL_H / 2, z);
      w.rotation.y = ry;
      g.add(w);
    }
    // The roller door, on the wall the car faces
    const door = new THREE.Mesh(this.keep(new THREE.PlaneGeometry(14, 5.4)), doorMat);
    door.position.set(0, 2.7, HALL_D / 2 - 0.05);
    door.rotation.y = Math.PI;
    g.add(door);

    // A lit line round the hall at shoulder height, and the roof's light bars
    const barMat = this.keep(new THREE.MeshBasicMaterial({ color: new THREE.Color(chalk).multiplyScalar(2.4) }));
    const stripMat = this.keep(new THREE.MeshBasicMaterial({ color: new THREE.Color(chalk).multiplyScalar(0.9) }));
    const stripGeoX = this.keep(new THREE.BoxGeometry(HALL_W - 0.4, 0.05, 0.05));
    const stripGeoZ = this.keep(new THREE.BoxGeometry(0.05, 0.05, HALL_D - 0.4));
    for (const [geo, x, z] of [
      [stripGeoX, 0, -HALL_D / 2 + 0.06],
      [stripGeoX, 0, HALL_D / 2 - 0.06],
      [stripGeoZ, -HALL_W / 2 + 0.06, 0],
      [stripGeoZ, HALL_W / 2 - 0.06, 0],
    ] as const) {
      const s = new THREE.Mesh(geo, stripMat);
      s.position.set(x, 2.4, z);
      g.add(s);
    }
    const barGeo = this.keep(new THREE.BoxGeometry(0.32, 0.06, 12));
    for (const x of [-4.5, -1.5, 1.5, 4.5]) {
      const bar = new THREE.Mesh(barGeo, barMat);
      bar.position.set(x, HALL_H - 0.6, 0);
      g.add(bar);
    }
    const roofMat = this.keep(new THREE.MeshStandardMaterial({ color: tokenColor("void"), roughness: 0.9, envMapIntensity: 0.3 }));
    const roof = new THREE.Mesh(this.keep(new THREE.PlaneGeometry(HALL_W, HALL_D)), roofMat);
    roof.rotation.x = Math.PI / 2;
    roof.position.y = HALL_H;
    g.add(roof);

    // The wordmark on the back wall (loads after; the hall shows without it until then)
    const logoMat = this.keep(new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false }));
    const logo = new THREE.Mesh(this.keep(new THREE.PlaneGeometry(1, 1)), logoMat);
    logo.position.set(0, 4.4, -HALL_D / 2 + 0.08);
    logo.visible = false;
    g.add(logo);
    new THREE.TextureLoader().load(withBasePath("/branding/librecorsa-logo.svg"), (tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      this.keep(tex);
      const img = tex.image as { width?: number; height?: number };
      const aspect = img.width && img.height ? img.width / img.height : 4;
      logo.scale.set(8, 8 / aspect, 1);
      logoMat.map = tex;
      logoMat.needsUpdate = true;
      logo.visible = true;
    });

    // Along the walls: tyre stacks on the left, tool chests on the right, a pit board rack at the back
    const tyreMat = this.keep(new THREE.MeshStandardMaterial({ color: tokenColor("well"), roughness: 0.85, envMapIntensity: 0.4 }));
    const tyreGeo = this.keep(new THREE.CylinderGeometry(0.34, 0.34, 0.3, 28));
    const stacks: [number, number][] = [];
    for (let z = -12; z <= 12; z += 3) stacks.push([-HALL_W / 2 + 0.9, z], [-HALL_W / 2 + 1.7, z + 1.4]);
    const tyres = new THREE.InstancedMesh(tyreGeo, tyreMat, stacks.length * 4);
    const m = new THREE.Matrix4();
    let n = 0;
    for (const [x, z] of stacks) for (let k = 0; k < 4; k++) tyres.setMatrixAt(n++, m.makeTranslation(x, 0.15 + k * 0.31, z));
    g.add(tyres);
    const chestTex = this.keep(
      canvasTexture(
        128,
        (c, n2) => {
          c.fillStyle = titanium;
          c.fillRect(0, 0, n2, n2);
          for (let y = 10; y < n2; y += 22) {
            c.fillStyle = "rgba(0,0,0,0.55)";
            c.fillRect(6, y, n2 - 12, 2);
            c.fillStyle = "rgba(255,255,255,0.35)";
            c.fillRect(n2 * 0.35, y + 8, n2 * 0.3, 2);
          }
        },
        [1, 1]
      )
    );
    const chestMat = this.keep(new THREE.MeshStandardMaterial({ map: chestTex, roughness: 0.45, metalness: 0.4, envMapIntensity: 0.7 }));
    const chestGeo = this.keep(new THREE.BoxGeometry(0.7, 1.05, 1.6));
    for (let z = -10; z <= 10; z += 2.2) {
      const chest = new THREE.Mesh(chestGeo, chestMat);
      chest.position.set(HALL_W / 2 - 0.5, 0.525, z);
      g.add(chest);
    }

    // Lights for the car: a key from the roof, a soft fill
    const key = new THREE.DirectionalLight(0xffffff, 1.5);
    key.position.set(2, HALL_H, 4);
    key.target.position.set(0, 0, 0);
    g.add(key, key.target);
    const fill = new THREE.HemisphereLight(0xffffff, 0x202430, 0.3);
    g.add(fill);
  }
}
