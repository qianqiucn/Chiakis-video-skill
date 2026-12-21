// lib/three_boot.mjs —— 把 three@0.160.0（本地文件 lib/three/，页面的 importmap 指过去）和要用的 addons 挂到 window.THREE3，给普通脚本（lib/gl_three.js）用；载完 resolve window.T3_THREE_OK
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
window.THREE3 = { THREE, EffectComposer, RenderPass, UnrealBloomPass, OutputPass, LineSegments2, LineSegmentsGeometry, LineMaterial };
if (window.T3_THREE_OK) window.T3_THREE_OK();
