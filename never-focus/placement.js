export const CORNERS = ['top-left', 'top-right', 'bottom-right', 'bottom-left'];

export function nearestCorner(area, frame) {
    const left = frame.x + frame.width / 2 < area.x + area.width / 2;
    const top = frame.y + frame.height / 2 < area.y + area.height / 2;
    if (top)
        return left ? 'top-left' : 'top-right';
    return left ? 'bottom-left' : 'bottom-right';
}

export function rotateCorner(corner, step) {
    return CORNERS[(CORNERS.indexOf(corner) + step + CORNERS.length) % CORNERS.length];
}

export function cornerPosition(corner, offset, area, frame) {
    // When space is tight, shrink both margins equally and keep the title bar reachable.
    function position(origin, available, farEdge) {
        const space = Math.max(0, available);
        const margin = Math.min(offset, Math.floor(space / 2));
        return origin + (farEdge ? space - margin : margin);
    }

    return {
        x: position(area.x, area.width - frame.width, corner.endsWith('right')),
        y: position(area.y, area.height - frame.height, corner.startsWith('bottom')),
    };
}

export function fitsAutoPiP(area, frame, active, percent) {
    // Hysteresis keeps a resize near the threshold from toggling PiP repeatedly.
    const limit = percent + (active ? 5 : 0);
    return frame.width > 0 && frame.height > 0 &&
        frame.width * 100 <= area.width * limit && frame.height * 100 <= area.height * limit;
}
