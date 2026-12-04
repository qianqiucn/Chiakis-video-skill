// lib/film3d_boot.mjs — ESM bootstrap for T3.film3d (Route A 3D pipeline on Three.js r187).
// Does not touch the locked lib/three_boot.mjs. Requires a page <script type="importmap">
// mapping "three" -> "./lib/three/build/three.module.min.js" and "three/addons/" -> "./lib/three/examples/jsm/".
// Mounts window.THREE (if not already present) and window.THREE_FILM3D, then calls window.T3_FILM3D_OK().
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

if (!window.THREE) window.THREE = THREE;
window.THREE_FILM3D = {
  THREE,
  EffectComposer,
  RenderPass,
  ShaderPass,
  UnrealBloomPass,
  OutputPass,
  GTAOPass,
  RoomEnvironment,
  HDRLoader,
  GLTFLoader,
};
if (typeof window.T3_FILM3D_OK === 'function') window.T3_FILM3D_OK();
