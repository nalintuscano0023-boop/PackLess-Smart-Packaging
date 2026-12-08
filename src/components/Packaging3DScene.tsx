import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { BoxEvaluation, DimensionUnit, DimensionsMm } from '../types/packaging';
import { formatDim, formatDimsTriple } from '../engine/units';
import { isWebGLAvailable, prefersReducedMotion } from '../utils/webgl';
import { Eye, EyeOff, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';

export interface Packaging3DSceneProps {
  productName: string;
  productDimsMm: DimensionsMm;
  clearancePerSideMm: number;
  unit: DimensionUnit;
  baseline: BoxEvaluation | null;
  recommended: BoxEvaluation | null;
  onWebGLUnavailable: () => void;
}

type FocusMode = 'both' | 'recommended' | 'baseline';

const MM_TO_WORLD = 0.01; // 100 mm (10 cm) = 1.0 world unit

export const Packaging3DScene: React.FC<Packaging3DSceneProps> = ({
  productName,
  productDimsMm,
  clearancePerSideMm,
  unit,
  baseline,
  recommended,
  onWebGLUnavailable,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const defaultCamPosRef = useRef<THREE.Vector3>(new THREE.Vector3(5.5, 4.2, 6.2));
  const defaultTargetRef = useRef<THREE.Vector3>(new THREE.Vector3(0, 0.8, 0));

  const [focusMode, setFocusMode] = useState<FocusMode>(
    baseline && recommended ? 'both' : recommended ? 'recommended' : 'baseline'
  );
  const [showClearance, setShowClearance] = useState(true);

  // Sync focusMode if baseline/recommended availability changes
  useEffect(() => {
    if (!baseline && recommended && focusMode === 'baseline') {
      setFocusMode('recommended');
    } else if (baseline && !recommended && focusMode === 'recommended') {
      setFocusMode('baseline');
    } else if ((!baseline || !recommended) && focusMode === 'both') {
      setFocusMode(recommended ? 'recommended' : 'baseline');
    }
  }, [baseline, recommended, focusMode]);

  useEffect(() => {
    if (!isWebGLAvailable()) {
      onWebGLUnavailable();
      return;
    }

    const container = containerRef.current;
    if (!container) return;

    const disposableGeometries: THREE.BufferGeometry[] = [];
    const disposableMaterials: THREE.Material[] = [];

    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      disposableGeometries.push(g);
      return g;
    };
    const trackMat = <T extends THREE.Material>(m: T): T => {
      disposableMaterials.push(m);
      return m;
    };

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      onWebGLUnavailable();
      return;
    }

    const reducedMotion = prefersReducedMotion();
    const width = container.clientWidth || 640;
    const height = container.clientHeight || 360;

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
    scene.background = new THREE.Color('#F7F6F2');

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 100);
    cameraRef.current = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !reducedMotion;
    controls.dampingFactor = 0.08;
    controls.minDistance = 1.8;
    controls.maxDistance = 24;
    controls.maxPolarAngle = Math.PI / 2 - 0.04; // Prevent going beneath floor
    controlsRef.current = controls;

    // Soft studio lighting
    const ambient = new THREE.AmbientLight('#ffffff', 0.85);
    const keyLight = new THREE.DirectionalLight('#fffdf8', 0.95);
    keyLight.position.set(6, 10, 7);
    const fillLight = new THREE.DirectionalLight('#e6f0ea', 0.45);
    fillLight.position.set(-6, 4, -5);
    scene.add(ambient, keyLight, fillLight);

    // Subtle studio floor grid
    const grid = new THREE.GridHelper(16, 24, '#d6d3cb', '#eae7e0');
    grid.position.y = 0;
    scene.add(grid);

    const buildBoxAssembly = (
      ev: BoxEvaluation,
      centerX: number,
      variant: 'baseline' | 'recommended'
    ) => {
      const group = new THREE.Group();
      group.position.set(centerX, 0, 0);

      const boxL = Math.max(0.2, ev.internalMm.length * MM_TO_WORLD);
      const boxH = Math.max(0.2, ev.internalMm.height * MM_TO_WORLD);
      const boxW = Math.max(0.2, ev.internalMm.width * MM_TO_WORLD);

      const isRec = variant === 'recommended';
      const isRejected = ev.status === 'rejected';

      // Kraft floor pad inside box
      const floorGeo = trackGeo(new THREE.BoxGeometry(boxL, 0.02, boxW));
      const floorMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: isRec ? '#dbe9df' : '#e6e2d8',
          roughness: 0.9,
          metalness: 0.02,
        })
      );
      const floorMesh = new THREE.Mesh(floorGeo, floorMat);
      floorMesh.position.y = 0.01;
      group.add(floorMesh);

      // Translucent cardboard walls
      const boxGeo = trackGeo(new THREE.BoxGeometry(boxL, boxH, boxW));
      const boxMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: isRec ? '#c6decb' : '#d5cfc2',
          transparent: true,
          opacity: isRec ? 0.24 : 0.22,
          roughness: 0.8,
          depthWrite: false,
          side: THREE.DoubleSide,
        })
      );
      const boxMesh = new THREE.Mesh(boxGeo, boxMat);
      boxMesh.position.y = boxH / 2;
      group.add(boxMesh);

      // Crisp cardboard wireframe edges
      const edgesGeo = trackGeo(new THREE.EdgesGeometry(boxGeo));
      const edgesMat = trackMat(
        new THREE.LineBasicMaterial({
          color: isRec ? '#14532d' : isRejected ? '#b91c1c' : '#646b65',
          transparent: true,
          opacity: isRec ? 0.95 : 0.75,
        })
      );
      const edgesLine = new THREE.LineSegments(edgesGeo, edgesMat);
      edgesLine.position.y = boxH / 2;
      group.add(edgesLine);

      // Product oriented inside box
      const prodDims = ev.bestOrientation?.dimsMm ?? productDimsMm;
      const pL = Math.max(0.1, prodDims.length * MM_TO_WORLD);
      const pH = Math.max(0.1, prodDims.height * MM_TO_WORLD);
      const pW = Math.max(0.1, prodDims.width * MM_TO_WORLD);

      const prodGeo = trackGeo(new THREE.BoxGeometry(pL, pH, pW));
      const prodMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: isRejected ? '#dc2626' : '#0f766e',
          roughness: 0.45,
          metalness: 0.08,
        })
      );
      const prodMesh = new THREE.Mesh(prodGeo, prodMat);
      prodMesh.position.y = boxH / 2;
      group.add(prodMesh);

      const prodEdgeGeo = trackGeo(new THREE.EdgesGeometry(prodGeo));
      const prodEdgeMat = trackMat(
        new THREE.LineBasicMaterial({
          color: '#0f172a',
          transparent: true,
          opacity: 0.35,
        })
      );
      const prodEdgeLine = new THREE.LineSegments(prodEdgeGeo, prodEdgeMat);
      prodEdgeLine.position.y = boxH / 2;
      group.add(prodEdgeLine);

      // Protective clearance envelope (visible buffer between product & walls)
      if (showClearance && !isRejected && clearancePerSideMm > 0) {
        const cL = Math.min(boxL, (prodDims.length + clearancePerSideMm * 2) * MM_TO_WORLD);
        const cH = Math.min(boxH, (prodDims.height + clearancePerSideMm * 2) * MM_TO_WORLD);
        const cW = Math.min(boxW, (prodDims.width + clearancePerSideMm * 2) * MM_TO_WORLD);

        const envGeo = trackGeo(new THREE.BoxGeometry(cL, cH, cW));
        const envMat = trackMat(
          new THREE.MeshBasicMaterial({
            color: '#22c55e',
            transparent: true,
            opacity: 0.14,
            depthWrite: false,
          })
        );
        const envMesh = new THREE.Mesh(envGeo, envMat);
        envMesh.position.y = boxH / 2;
        group.add(envMesh);

        const envEdgeGeo = trackGeo(new THREE.EdgesGeometry(envGeo));
        const envEdgeMat = trackMat(
          new THREE.LineBasicMaterial({
            color: '#15803d',
            transparent: true,
            opacity: 0.55,
          })
        );
        const envEdge = new THREE.LineSegments(envEdgeGeo, envEdgeMat);
        envEdge.position.y = boxH / 2;
        group.add(envEdge);
      }

      scene.add(group);
    };

    const showBoth = focusMode === 'both' && baseline && recommended;
    let maxSpan = 3;

    if (showBoth && baseline && recommended) {
      const baseL = baseline.internalMm.length * MM_TO_WORLD;
      const recL = recommended.internalMm.length * MM_TO_WORLD;
      const gap = 0.85;
      const totalWidth = baseL + recL + gap;
      const baseCenterX = -totalWidth / 2 + baseL / 2;
      const recCenterX = totalWidth / 2 - recL / 2;

      buildBoxAssembly(baseline, baseCenterX, 'baseline');
      buildBoxAssembly(recommended, recCenterX, 'recommended');

      maxSpan = Math.max(
        totalWidth,
        baseline.internalMm.height * MM_TO_WORLD,
        baseline.internalMm.width * MM_TO_WORLD,
        recommended.internalMm.height * MM_TO_WORLD
      );
    } else if (focusMode === 'baseline' && baseline) {
      buildBoxAssembly(baseline, 0, 'baseline');
      maxSpan = Math.max(
        baseline.internalMm.length * MM_TO_WORLD,
        baseline.internalMm.height * MM_TO_WORLD,
        baseline.internalMm.width * MM_TO_WORLD
      );
    } else if (recommended) {
      buildBoxAssembly(recommended, 0, 'recommended');
      maxSpan = Math.max(
        recommended.internalMm.length * MM_TO_WORLD,
        recommended.internalMm.height * MM_TO_WORLD,
        recommended.internalMm.width * MM_TO_WORLD
      );
    }

    const focusBox =
      focusMode === 'baseline' && baseline
        ? baseline
        : recommended ?? baseline;
    const focusH = focusBox ? focusBox.internalMm.height * MM_TO_WORLD : 1.5;

    const camDist = Math.max(3.6, maxSpan * 1.48);
    const defaultPos = new THREE.Vector3(camDist * 0.65, camDist * 0.58, camDist * 0.92);
    const defaultTarget = new THREE.Vector3(0, focusH * 0.45, 0);

    defaultCamPosRef.current.copy(defaultPos);
    defaultTargetRef.current.copy(defaultTarget);

    camera.position.copy(defaultPos);
    controls.target.copy(defaultTarget);
    controls.update();

    let animId = 0;
    const animate = () => {
      animId = window.requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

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
      disposableGeometries.forEach((g) => g.dispose());
      disposableMaterials.forEach((m) => m.dispose());
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [
    baseline,
    recommended,
    productDimsMm,
    clearancePerSideMm,
    focusMode,
    showClearance,
    onWebGLUnavailable,
  ]);

  const handleZoom = (factor: number) => {
    const cam = cameraRef.current;
    const controls = controlsRef.current;
    if (!cam || !controls) return;
    const offset = cam.position.clone().sub(controls.target);
    offset.multiplyScalar(factor);
    const len = offset.length();
    if (len >= 1.8 && len <= 24) {
      cam.position.copy(controls.target).add(offset);
      controls.update();
    }
  };

  const handleResetView = () => {
    const cam = cameraRef.current;
    const controls = controlsRef.current;
    if (!cam || !controls) return;
    cam.position.copy(defaultCamPosRef.current);
    controls.target.copy(defaultTargetRef.current);
    controls.update();
  };

  return (
    <div className="space-y-3">
      {/* 3D Controls Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          {baseline && recommended && (
            <div className="inline-flex rounded-lg border border-[#e6e3dc] bg-[#f7f6f2] p-0.5">
              <button
                type="button"
                onClick={() => setFocusMode('both')}
                className={`px-2.5 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                  focusMode === 'both'
                    ? 'bg-white text-[#181a18] shadow-xs'
                    : 'text-[#5c645e] hover:text-[#181a18]'
                }`}
              >
                Side-by-Side
              </button>
              <button
                type="button"
                onClick={() => setFocusMode('recommended')}
                className={`px-2.5 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                  focusMode === 'recommended'
                    ? 'bg-white text-[#14532d] shadow-xs'
                    : 'text-[#5c645e] hover:text-[#181a18]'
                }`}
              >
                Recommended
              </button>
              <button
                type="button"
                onClick={() => setFocusMode('baseline')}
                className={`px-2.5 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                  focusMode === 'baseline'
                    ? 'bg-white text-[#181a18] shadow-xs'
                    : 'text-[#5c645e] hover:text-[#181a18]'
                }`}
              >
                Current
              </button>
            </div>
          )}

          {clearancePerSideMm > 0 && (
            <button
              type="button"
              onClick={() => setShowClearance((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border font-medium cursor-pointer transition-colors ${
                showClearance
                  ? 'bg-[#eef3ef] border-[#b7d3be] text-[#14532d]'
                  : 'bg-white border-[#e6e3dc] text-[#5c645e]'
              }`}
            >
              {showClearance ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              Protection Cushion ({formatDim(clearancePerSideMm, unit)} {unit}/side)
            </button>
          )}
        </div>

        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            onClick={() => handleZoom(0.82)}
            aria-label="Zoom in 3D view"
            className="p-1.5 rounded-lg border border-[#e6e3dc] bg-white hover:bg-[#f7f6f2] text-[#181a18] cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => handleZoom(1.22)}
            aria-label="Zoom out 3D view"
            className="p-1.5 rounded-lg border border-[#e6e3dc] bg-white hover:bg-[#f7f6f2] text-[#181a18] cursor-pointer"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleResetView}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#e6e3dc] bg-white hover:bg-[#f7f6f2] text-[#181a18] font-medium cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>
        </div>
      </div>

      {/* Interactive WebGL Viewport */}
      <div className="relative rounded-xl border border-[#e6e3dc] bg-[#f7f6f2] overflow-hidden">
        <div
          ref={containerRef}
          className="w-full h-72 sm:h-88 cursor-grab active:cursor-grabbing"
          role="img"
          aria-label={`Interactive 3D packaging comparison for ${productName || 'product'}`}
        />

        {/* Subtle Non-Obstructive Overlay Legend & Dimensions */}
        <div className="pointer-events-none absolute top-3 left-3 right-3 flex flex-wrap justify-between gap-2">
          {baseline && (focusMode === 'both' || focusMode === 'baseline') && (
            <div className="bg-white/90 border border-[#e6e3dc] rounded-lg px-2.5 py-1.5 text-[11px] shadow-2xs">
              <span className="font-semibold text-[#5c645e] uppercase tracking-wider block text-[10px]">
                Original Box {focusMode === 'both' ? '(Left)' : ''}
              </span>
              <span className="font-semibold text-[#181a18]">{baseline.box.name}</span>
              <span className="block font-mono text-[#5c645e]">
                {formatDimsTriple(baseline.internalMm, unit)}
              </span>
            </div>
          )}

          {recommended && (focusMode === 'both' || focusMode === 'recommended') && (
            <div className="bg-white/92 border border-[#b7d3be] rounded-lg px-2.5 py-1.5 text-[11px] shadow-2xs ml-auto">
              <span className="font-semibold text-[#14532d] uppercase tracking-wider block text-[10px]">
                Recommended {focusMode === 'both' ? '(Right)' : ''}
              </span>
              <span className="font-semibold text-[#181a18]">{recommended.box.name}</span>
              <span className="block font-mono text-[#14532d]">
                {formatDimsTriple(recommended.internalMm, unit)}
              </span>
            </div>
          )}
        </div>

        <div className="pointer-events-none absolute bottom-2.5 left-3 right-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#5c645e]">
          <div className="flex flex-wrap items-center gap-3 bg-white/88 border border-[#e6e3dc] rounded-md px-2.5 py-1">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#0f766e] inline-block" /> Product
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#22c55e]/40 border border-[#15803d] inline-block" />{' '}
              Protection Gap
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#c6decb] border border-[#14532d] inline-block" />{' '}
              Box Boundary
            </span>
          </div>
          <span className="hidden sm:inline bg-white/88 border border-[#e6e3dc] rounded-md px-2 py-1">
            Drag to rotate · Scroll to zoom
          </span>
        </div>
      </div>
    </div>
  );
};

export default Packaging3DScene;
