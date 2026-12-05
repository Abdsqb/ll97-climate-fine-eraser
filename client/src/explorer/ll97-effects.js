// Visual effects for the climate app: light backdrop, a glowing outline on the selected building,
// and a green burst when its fine is erased.
// Everything is drawn with basic materials so it stays cheap on the lightweight renderer.
import * as THREE from 'three';
import { pickingGeometry } from './picking.js';

const RED = new THREE.Color(0xd62828), GREEN = new THREE.Color(0x3ddc84);

e