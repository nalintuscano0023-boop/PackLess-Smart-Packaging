import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RotateCcw } from 'lucide-react';
import { isWebGLAvailable, prefersReducedMotion } from '../utils/webgl';
import { useTheme } from '../theme/useTheme';

interface HeroPackaging3DProps {
  onWebGLUnavailable: () => void;
}

/**
 * Purposeful 3D landing illustration comparing a right-sized carton (36x18x9 cm)
 * hugging a rotated 33x15x5 cm product against the ghosted outline of an
 * oversized legacy carton (44x34x24 cm). Uses real PackLess sample dimensions.
 */
export const HeroPackaging3D: React.FC<HeroPackaging3DProps> = ({
  onWebGLUnavailable,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const defaultCamPos = new THREE.Vector3(4.9, 3.6, 5.4);
  const defaultTarget = new THREE.Vector3(0, 1.0, 0);
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === 'dark';

  useEffect(() => {
    if (!isWebGLAvailable()) {
      onWebGLUnavailable();
      return;
    }

    const container = containerRef.current;
    if (!container) return;

    const geometries: THREE.BufferGeometry[] = [];
    const materials: THREE.Material[] = [];
    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      geometries.push(g);
      return g;
    };
    const trackMat = <T extends THREE.Material>(m: T): T => {
      materials.push(m);
      return m;
    };

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      onWebGLUnavailable();
      return;
    }

    const reducedMotion = prefersReducedMotion();
    const width = container.clientWidth || 440;
    const height = container.clientHeight || 300;

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      onWebGLUnavailable();
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(isDark ? '#18241d' : '#eef3ef');

    const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 50);
    camera.position.copy(defaultCamPos);
    cameraRef.current = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !reducedMotion;
    controls.dampingFactor = 0.08;
    controls.enableZoom = false; // Keep page scroll smooth over hero
    controls.maxPolarAngle = Math.PI / 2 - 0.06;
    controls.target.copy(defaultTarget);
    controls.update();
    controlsRef.current = controls;

    const ambient = new THREE.AmbientLight('#ffffff', isDark ? 1.1 : 0.9);
    const key = new THREE.DirectionalLight('#fffdf8', isDark ? 1.15 : 0.9);
    key.position.set(5, 8, 6);
    scene.add(ambient, key);

    const grid = new THREE.GridHelper(
      10,
      14,
      isDark ? '#32483a' : '#c3d3c7',
      isDark ? '#233128' : '#dce6de'
    );
    scene.add(grid);

    // 1 unit = 10 cm (100 mm)
    // Ghosted Oversized Legacy Shipper L: 44 x 24(H) x 34 cm
    const legacyGeo = trackGeo(new THREE.BoxGeometry(4.4, 2.4, 3.4));
    const legacyEdges = trackGeo(new THREE.EdgesGeometry(legacyGeo));
    const legacyLine = new THREE.LineSegments(
      legacyEdges,
      trackMat(
        new THREE.LineBasicMaterial({
          color: isDark ? '#9aa89f' : '#848f87',
          transparent: true,
          opacity: isDark ? 0.55 : 0.45,
        })
      )
    );
    legacyLine.position.y = 1.2;
    scene.add(legacyLine);

    const legacyFill = new THREE.Mesh(
      legacyGeo,
      trackMat(
        new THREE.MeshBasicMaterial({
          color: isDark ? '#6f7d73' : '#9aa59d',
          transparent: true,
          opacity: isDark ? 0.08 : 0.06,
          depthWrite: false,
        })
      )
    );
    legacyFill.position.y = 1.2;
    scene.add(legacyFill);

    // Recommended Slim Tech Carton M: 36 x 9(H) x 18 cm
    const recGeo = trackGeo(new THREE.BoxGeometry(3.6, 0.9, 1.8));
    const recMesh = new THREE.Mesh(
      recGeo,
      trackMat(
        new THREE.MeshStandardMaterial({
          color: isDark ? '#3c7651' : '#cfe2d4',
          transparent: true,
          opacity: isDark ? 0.34 : 0.42,
          roughness: 0.75,
          depthWrite: false,
          side: THREE.DoubleSide,
        })
      )
    );
    recMesh.position.y = 0.45;
    scene.add(recMesh);

    const recEdges = new THREE.LineSegments(
      trackGeo(new THREE.EdgesGeometry(recGeo)),
      trackMat(
        new THREE.LineBasicMaterial({
          color: isDark ? '#6ee7a0' : '#14532d',
        })
      )
    );
    recEdges.position.y = 0.45;
    scene.add(recEdges);

    // Protective clearance zone: 34 x 6(H) x 16 cm (5 mm/side)
    const cushGeo = trackGeo(new THREE.BoxGeometry(3.4, 0.6, 1.6));
    const cushEdges = new THREE.LineSegments(
      trackGeo(new THREE.EdgesGeometry(cushGeo)),
      trackMat(
        new THREE.LineBasicMaterial({
          color: isDark ? '#4ade80' : '#16a34a',
          transparent: true,
          opacity: 0.65,
        })
      )
    );
    cushEdges.position.y = 0.45;
    scene.add(cushEdges);

    // Product (Wireless Mechanical Keyboard rotated): 33 x 5(H) x 15 cm
    const prodGeo = trackGeo(new THREE.BoxGeometry(3.3, 0.5, 1.5));
    const prodMesh = new THREE.Mesh(
      prodGeo,
      trackMat(
        new THREE.MeshStandardMaterial({
          color: isDark ? '#14b8a6' : '#0f766e',
          roughness: 0.4,
          metalness: 0.1,
        })
      )
    );
    prodMesh.position.y = 0.45;
    scene.add(prodMesh);

    let animId = 0;
    const renderLoop = () => {
      animId = window.requestAnimationFrame(renderLoop);
      controls.update();
      renderer.render(scene, camera);
    };
    renderLoop();

    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = Math.max(200, Math.floor(entry.contentRect.width));
      const h = Math.max(200, Math.floor(entry.contentRect.height));
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    return () => {
      window.cancelAnimationFrame(animId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      controls.dispose();
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [isDark, onWebGLUnavailable]);

  const handleReset = () => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;
    cam.position.copy(defaultCamPos);
    ctrl.target.copy(defaultTarget);
    ctrl.update();
  };

  return (
    <div className="relative rounded-xl border border-[var(--border-sage)] bg-[var(--bg-sage)] overflow-hidden">
      <div
        ref={containerRef}
        className="w-full h-64 sm:h-76 cursor-grab active:cursor-grabbing"
        role="img"
        aria-label="Interactive 3D packaging illustration comparing oversized and right-sized cartons"
      />
      <div className="pointer-events-none absolute top-3 left-3 bg-[var(--bg-surface)]/92 border border-[var(--border-default)] rounded-lg px-2.5 py-1.5 text-[11px] shadow-2xs">
        <span className="font-semibold text-[var(--brand-text)] block">Sample Right-Sizing</span>
        <span className="text-[var(--text-secondary)] font-mono">44×34×24 → 36×18×9 cm</span>
      </div>
      <button
        type="button"
        onClick={handleReset}
        aria-label="Reset 3D hero view"
        className="absolute top-3 right-3 inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[var(--bg-surface)]/92 border border-[var(--border-default)] hover:bg-[var(--bg-surface)] text-[11px] font-medium text-[var(--text-primary)] cursor-pointer"
      >
        <RotateCcw className="w-3 h-3" />
        Reset
      </button>
      <div className="pointer-events-none absolute bottom-2.5 left-3 right-3 flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
        <span className="bg-[var(--bg-surface)]/90 border border-[var(--border-default)] rounded-md px-2 py-0.5">
          Ghosted: oversized box · Green: PackLess fit
        </span>
        <span className="hidden sm:inline bg-[var(--bg-surface)]/90 border border-[var(--border-default)] rounded-md px-2 py-0.5">
          Drag to rotate
        </span>
      </div>
    </div>
  );
};

export default HeroPackaging3D;
