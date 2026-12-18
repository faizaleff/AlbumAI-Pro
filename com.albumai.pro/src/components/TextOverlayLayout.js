// Coordinates are local to the preview. Keep controls clear of the selected
// text first, then neighbouring text, without changing the canvas layout.
export function textOverlayPosition(anchor, obstacles, bounds, size) {
    const gap=8,w=Math.min(size.width,bounds.width),h=Math.min(size.height,bounds.height);
    const clamp=(n,max)=>Math.max(0,Math.min(Math.max(0,max),n));
    const candidates=[
        [anchor.left,anchor.top-h-gap],
        [anchor.left+anchor.width+gap,anchor.top],
        [anchor.left-w-gap,anchor.top],
        [anchor.left,anchor.top+anchor.height+gap],
        [bounds.width-w,0],[0,0],[bounds.width-w,bounds.height-h],[0,bounds.height-h]
    ];
    const overlap=(a,b)=>Math.max(0,Math.min(a.left+w,b.left+b.width)-Math.max(a.left,b.left))*Math.max(0,Math.min(a.top+h,b.top+b.height)-Math.max(a.top,b.top));
    return candidates.map(([left,top],i)=>{
        const box={left:clamp(left,bounds.width-w),top:clamp(top,bounds.height-h)};
        return {...box,score:overlap(box,anchor)*100+obstacles.reduce((n,b)=>n+overlap(box,b),0)+i*.01};
    }).sort((a,b)=>a.score-b.score)[0];
}

// All returned coordinates are relative to the preview frame, not the text
// layer. Compute this once for both states: opening the picker must not move its
// trigger. The picker grows away from the selected text and scrolls internally
// when there is less room, rather than moving to a distant viewport corner.
export function textControlsLayout(anchor, bounds, obstacles = []) {
    const gap = 6;
    const frame = {width: Math.max(0, bounds.width), height: Math.max(0, bounds.height)};
    const width = Math.min(220, frame.width), height = Math.min(26, frame.height);
    const clamp = (value, maximum) => Math.max(0, Math.min(Math.max(0, maximum), value));
    const overlap = (a, b) => Math.max(0, Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left)) *
        Math.max(0, Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top));
    const occupied = box => obstacles.reduce((total, other) => total + overlap(box, other), 0);
    const left = clamp(anchor.left, frame.width - width);
    const candidates = [
        {left, top: anchor.top - height - gap, side: "above"},
        {left, top: anchor.top + anchor.height + gap, side: "below"}
    ].map((position, index) => {
        const bar = {left: position.left, top: clamp(position.top, frame.height - height), width, height};
        const available = Math.max(0, position.side === "above" ? bar.top - gap : frame.height - bar.top - height - gap);
        const menuHeight = Math.min(180, available);
        const menu = {left: bar.left, top: clamp(position.side === "above" ? bar.top - gap - menuHeight : bar.top + height + gap, frame.height - menuHeight),
            width, height: menuHeight};
        // Keeping all of the selected text visible takes precedence. Neighbour
        // collisions and an unusably short picker favour the opposite side,
        // but the bar remains directly above or below the selected text.
        const score = overlap(bar, anchor) * 1000000 + overlap(menu, anchor) * 1000000 +
            occupied(bar) * 100 + Math.max(0, 80 - menuHeight) * 1000 + occupied(menu) + index;
        return {bar, menu, score};
    });
    const best = candidates.sort((a, b) => a.score - b.score)[0];
    // A very short preview can offer less than the nominal 80px menu minimum.
    // Keep that small scrollable area next to its trigger; never cover the text
    // just to maintain the preferred menu height.
    return {bar: best.bar, menu: best.menu};
}
