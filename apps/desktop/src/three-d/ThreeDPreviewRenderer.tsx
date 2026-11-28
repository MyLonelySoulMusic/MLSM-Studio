import { useEffect, useRef, useState } from "react";
import {
  ACESFilmicToneMapping, Box3, Color, GridHelper, Group, HemisphereLight, DirectionalLight,
  Mesh, MeshBasicMaterial, MeshNormalMaterial, MeshStandardMaterial, PerspectiveCamera, PMREMGenerator,
  Scene, SRGBColorSpace, Vector3, WebGLRenderer, type Material, type Object3D, type Texture,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import type { CameraView, Display, Surface } from "./model";

const directions: Record<CameraView, [number, number, number]> = {
  reset: [1.4, 0.85, -1.2], front: [1, 0, 0], back: [-1, 0, 0], left: [0, 0, 1],
  right: [0, 0, -1], top: [0.001, 1, 0], bottom: [0.001, -1, 0],
};

function disposeObject(object: Object3D) {
  const materials = new Set<Material>();
  const textures = new Set<Texture>();
  const bitmaps = new Set<ImageBitmap>();
  object.traverse(node => {
    if (!(node instanceof Mesh)) return;
    node.geometry.dispose();
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
      materials.add(material);
      for (const value of Object.values(material) as unknown[]) {
        if (value && typeof value === "object" && "isTexture" in value) textures.add(value as Texture);
      }
    }
  });
  for (const texture of textures) {
    if (typeof ImageBitmap !== "undefined" && texture.image instanceof ImageBitmap) bitmaps.add(texture.image);
    texture.dispose();
  }
  for (const bitmap of bitmaps) bitmap.close();
  for (const material of materials) material.dispose();
}

interface Props {
  data: ArrayBuffer | null;
  loading: boolean;
  display: Display;
  camera: { view: CameraView; revision: number };
  grid: boolean;
  autoRotate: boolean;
  background: string;
  light: number;
  surface?: Surface | undefined;
  emptyText: string;
}

export function ThreeDPreviewRenderer(props: Props) {
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState("");
  const [rendererError, setRendererError] = useState("");
  const [decoding, setDecoding] = useState(false);
  const renderState = useRef<{
    frame: (view: CameraView) => void; show: (settings: Props) => void; zoom: (factor: number) => void;
    set: (object: Object3D | null) => void;
  } | null>(null);
  const latest = useRef(props);
  useEffect(() => { latest.current = props; }, [props]);

  useEffect(() => {
    const element = host.current;
    const surface = canvas.current;
    if (!element || !surface) return;
    let renderer: WebGLRenderer;
    try {
      renderer = new WebGLRenderer({ canvas: surface, antialias: true });
    } catch {
      setRendererError("WebGL is unavailable on this device.");
      return;
    }
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.toneMapping = ACESFilmicToneMapping;
    const scene = new Scene();
    const content = new Group();
    const camera = new PerspectiveCamera(40, 1, 0.001, 10000);
    // Leave ordinary wheel gestures to the surrounding workspace scroller.
    const pageWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) event.stopImmediatePropagation();
    };
    surface.addEventListener("wheel", pageWheel, { capture: true, passive: true });
    const controls = new OrbitControls(camera, surface);
    const hemi = new HemisphereLight(0xffffff, 0x555167, 1.45);
    const key = new DirectionalLight(0xffffff, 2.1);
    key.position.set(3, 5, -5);
    const grid = new GridHelper(10, 20, 0x85818d, 0x676374);
    const environment = new RoomEnvironment();
    const generator = new PMREMGenerator(renderer);
    let environmentMap: ReturnType<PMREMGenerator["fromScene"]> | undefined;
    try {
      environmentMap = generator.fromScene(environment, 0.04);
      scene.environment = environmentMap.texture;
    } catch (cause) {
      console.warn("3D preview environment map unavailable", cause);
    } finally {
      environment.dispose();
      generator.dispose();
    }
    scene.add(content, grid, hemi, key);
    let object: Object3D | null = null;
    let bounds = new Box3();
    const originals = new Map<Mesh, Material | Material[]>();
    const applied = new Set<Material>();
    let displayed: Pick<Props, "surface" | "display"> | null = null;

    let frameRequest: number | null = null;
    let visible = false;
    let contextLost = false;
    let width = 0;
    let height = 0;
    let pixelRatio = 0;
    const draw = () => {
      frameRequest = null;
      if (!visible || contextLost) return;
      if (controls.autoRotate) controls.update();
      renderer.render(scene, camera);
      if (controls.autoRotate) render();
    };
    const render = () => {
      if (frameRequest === null && visible && !contextLost) frameRequest = window.requestAnimationFrame(draw);
    };
    controls.addEventListener("change", render);
    const resize = () => {
      const nextWidth = element.clientWidth;
      const nextHeight = element.clientHeight;
      visible = nextWidth > 0 && nextHeight > 0;
      if (!visible || contextLost) return;
      const nextPixelRatio = Math.min(1.5, window.devicePixelRatio || 1);
      if (width !== nextWidth || height !== nextHeight || pixelRatio !== nextPixelRatio) {
        width = nextWidth;
        height = nextHeight;
        pixelRatio = nextPixelRatio;
        renderer.setDrawingBufferSize(width, height, pixelRatio);
        renderer.setViewport(0, 0, width, height);
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
      }
      render();
    };
    const lost = (event: Event) => { event.preventDefault(); contextLost = true; setRendererError("The graphics context was interrupted. Waiting for WebGL to recover…"); };
    const restored = () => { contextLost = false; width = 0; setRendererError(""); resize(); };
    surface.addEventListener("webglcontextlost", lost);
    surface.addEventListener("webglcontextrestored", restored);
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    const frame = (view: CameraView) => {
      const center = bounds.isEmpty() ? new Vector3() : bounds.getCenter(new Vector3());
      const radius = bounds.isEmpty() ? 0.6 : bounds.getSize(new Vector3()).length() / 2;
      const halfVertical = camera.getEffectiveFOV() * Math.PI / 360;
      const halfHorizontal = Math.atan(Math.tan(halfVertical) * camera.aspect);
      const distance = Math.max(0.01, radius * 1.08 / Math.sin(Math.min(halfVertical, halfHorizontal)));
      controls.target.copy(center);
      camera.position.copy(center).add(new Vector3(...directions[view]).normalize().multiplyScalar(distance));
      controls.minDistance = distance * 0.05;
      controls.maxDistance = distance * 12;
      camera.near = Math.max(distance / 1500, 0.00001);
      camera.far = distance * 120;
      camera.updateProjectionMatrix();
      controls.update();
      render();
    };
    const restore = () => {
      for (const [mesh, material] of originals) mesh.material = material;
      for (const material of applied) material.dispose();
      applied.clear();
    };
    const show = (settings: Props) => {
      scene.background = new Color(settings.background);
      grid.visible = settings.grid;
      const intensity = settings.light / 100;
      scene.environmentIntensity = intensity;
      hemi.intensity = 1.45 * intensity;
      key.intensity = 2.1 * intensity;
      if (displayed?.surface !== settings.surface || displayed?.display !== settings.display) {
        restore();
        displayed = settings;
        for (const [mesh, original] of originals) {
          const replace = (source: Material) => {
            let material: Material;
            const surface = settings.surface;
            if (settings.display === "Normals") material = new MeshNormalMaterial({ side: source.side });
            else if (settings.display === "Wireframe") material = new MeshBasicMaterial({ wireframe: true, color: 0xc6b9ef, side: source.side });
            else if (settings.display === "Clay") material = new MeshStandardMaterial({ color: 0xbc8f7c, roughness: 0.76, side: source.side });
            else if (settings.display === "Solid") material = new MeshStandardMaterial({ color: surface?.color ?? 0xd0cbda, roughness: 0.7, side: source.side });
            else if (settings.display === "Textured") {
              const pbr = source instanceof MeshStandardMaterial ? source : null;
              material = new MeshBasicMaterial({ map: surface ? null : pbr?.map ?? null, color: surface?.color ?? pbr?.color ?? 0xffffff,
                side: source.side, vertexColors: surface ? false : source.vertexColors, transparent: surface ? false : source.transparent, alphaTest: surface ? 0 : source.alphaTest });
            } else if (surface) material = new MeshStandardMaterial({ color: surface.color, roughness: surface.roughness / 100,
              metalness: surface.metalness / 100, side: source.side });
            else return source;
            applied.add(material);
            return material;
          };
          mesh.material = Array.isArray(original) ? original.map(replace) : replace(original);
        }
      }
      controls.autoRotate = settings.autoRotate && object !== null;
      render();
    };
    const set = (next: Object3D | null) => {
      restore();
      originals.clear();
      if (object) { content.remove(object); disposeObject(object); }
      displayed = null;
      object = next;
      bounds = new Box3();
      if (object) {
        content.add(object);
        object.traverse(node => { if (node instanceof Mesh) originals.set(node, node.material as Material | Material[]); });
        bounds.setFromObject(object);
        const size = bounds.getSize(new Vector3()).length();
        const center = bounds.getCenter(new Vector3());
        grid.position.set(center.x, bounds.min.y - Math.max(size * 0.007, 0.0001), center.z);
        grid.scale.setScalar(Math.max(size / 5, 0.001));
      }
      frame(latest.current.camera.view);
      show(latest.current);
    };
    const zoom = (factor: number) => {
      camera.position.sub(controls.target).multiplyScalar(factor).add(controls.target);
      controls.update();
      render();
    };
    renderState.current = { frame, show, set, zoom };
    resize();
    frame("reset");
    show(latest.current);
    return () => {
      observer.disconnect();
      if (frameRequest !== null) window.cancelAnimationFrame(frameRequest);
      surface.removeEventListener("wheel", pageWheel, true);
      surface.removeEventListener("webglcontextlost", lost);
      surface.removeEventListener("webglcontextrestored", restored);
      controls.removeEventListener("change", render);
      controls.dispose();
      restore();
      if (object) disposeObject(object);
      environmentMap?.dispose();
      grid.dispose();
      renderer.dispose();
      renderState.current = null;
    };
  }, []);

  useEffect(() => {
    const current = renderState.current;
    if (!current) return;
    let cancelled = false;
    setError("");
    setDecoding(false);
    current.set(null);
    if (!props.data) return;
    setDecoding(true);
    new GLTFLoader().parseAsync(props.data, "")
      .then(({ scene }) => {
        if (!cancelled) { current.set(scene); setDecoding(false); }
        else disposeObject(scene);
      })
      .catch(cause => { if (!cancelled) { setDecoding(false); setError(String(cause)); } });
    return () => { cancelled = true; };
  }, [props.data]);

  useEffect(() => { renderState.current?.frame(props.camera.view); }, [props.camera]);
  useEffect(() => { renderState.current?.show(latest.current); }, [props.display, props.background, props.light, props.autoRotate, props.grid, props.surface]);

  const message = rendererError || error;
  return <div className="three-d-canvas" ref={host}>
    <canvas ref={canvas} role="img" aria-label="Interactive 3D model"
      title="Drag to orbit, right-drag to pan, Ctrl or Command + scroll to zoom." />
    {(!props.data || props.loading || decoding || message) && <div className="three-d-canvas-message" role={message ? "alert" : "status"}>
      {message || (props.loading || decoding ? "Loading GLB…" : props.emptyText)}
    </div>}
    {props.data && !message && !decoding && <div className="three-d-zoom">
      <button type="button" aria-label="Zoom out" onClick={() => renderState.current?.zoom(1.2)}>−</button>
      <button type="button" aria-label="Zoom in" onClick={() => renderState.current?.zoom(1 / 1.2)}>+</button>
    </div>}
  </div>;
}
