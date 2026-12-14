import { CORNERS, cornerPosition, fitsAutoPiP, nearestCorner, rotateCorner } from '../placement.js';

function equal(actual, expected) {
    if (JSON.stringify(actual) !== JSON.stringify(expected))
        throw new Error(`Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const area = { x: -1600, y: 30, width: 1600, height: 900 };
const frame = { width: 320, height: 180 };
const positions = [
    { x: -1580, y: 50 }, { x: -340, y: 50 },
    { x: -340, y: 730 }, { x: -1580, y: 730 },
];
for (const [i, corner] of CORNERS.entries()) {
    equal(cornerPosition(corner, 20, area, frame), positions[i]);
    equal(nearestCorner(area, { ...frame, ...positions[i] }), corner);
    equal(rotateCorner(corner, 1), CORNERS[(i + 1) % 4]);
    equal(rotateCorner(corner, -1), CORNERS[(i + 3) % 4]);
}
equal(cornerPosition('bottom-right', 50, area, { width: 1610, height: 880 }),
    { x: -1600, y: 40 });
equal(fitsAutoPiP(area, { width: 560, height: 315 }, false, 35), true);
equal(fitsAutoPiP(area, { width: 561, height: 315 }, false, 35), false);
equal(fitsAutoPiP(area, { width: 640, height: 360 }, true, 35), true);
equal(fitsAutoPiP(area, { width: 640, height: 361 }, true, 35), false);
equal(fitsAutoPiP(area, { width: 0, height: 0 }, false, 35), false);
equal(fitsAutoPiP(area, { width: 800, height: 450 }, false, 50), true);
equal(fitsAutoPiP(area, { width: 800, height: 451 }, false, 50), false);
equal(fitsAutoPiP(area, { width: 800, height: 451 }, true, 50), true);
// 29 / 100 has an inexact binary representation. Include the exact pixel boundary.
equal(fitsAutoPiP(area, { width: 464, height: 261 }, false, 29), true);
console.log('Placement tests passed');
