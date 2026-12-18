import React, {useEffect, useRef, useState} from "react";
import SidebarButton from "./SidebarButton";

// A hold only reveals the all-spreads action. It never applies/rejects by itself.
export function bindHoldAction(node, onHold, doc = document, host = window) {
    let timer, origin, held = false;
    const cancel = () => { clearTimeout(timer); timer = null; origin = null; };
    const down = e => {
        cancel(); held = false;
        if (e.button != null && e.button !== 0) return;
        origin = {x: e.clientX, y: e.clientY};
        timer = setTimeout(() => { timer = null; held = true; onHold(); }, 600);
    };
    const move = e => { if (origin && Math.hypot(e.clientX - origin.x, e.clientY - origin.y) > 6) { held = true; cancel(); } };
    const click = e => { if (held) { e.preventDefault(); e.stopPropagation(); held = false; } };
    const key = e => {
        if (e.key === "Escape") cancel();
        if (e.key === "ArrowDown") { e.preventDefault(); cancel(); onHold(); }
    };
    const bindings = [[node, "mousedown", down], [doc, "mousemove", move], [doc, "mouseup", cancel],
        [node, "click", click], [node, "keydown", key], [host, "blur", cancel]];
    bindings.forEach(([target, type, fn]) => target.addEventListener(type, fn, true));
    return () => { cancel(); bindings.forEach(([target, type, fn]) => target.removeEventListener(type, fn, true)); };
}

export function DraftAction({label, count, scopeKey, disabled, singleDisabled, onSingle, onAll}) {
    const root = useRef(null), primary = useRef(null);
    const [open, setOpen] = useState(false);
    useEffect(() => {
        setOpen(false);
        if (disabled || !count || !primary.current) return;
        return bindHoldAction(primary.current, () => setOpen(true));
    }, [disabled, count, scopeKey]);
    useEffect(() => {
        if (!open) return;
        const outside = e => { if (!root.current?.contains(e.target)) setOpen(false); };
        const key = e => { if (e.key === "Escape") { setOpen(false); primary.current?.focus(); } };
        const close = () => setOpen(false);
        document.addEventListener("mousedown", outside, true);
        document.addEventListener("keydown", key, true);
        window.addEventListener("blur", close);
        return () => { document.removeEventListener("mousedown", outside, true); document.removeEventListener("keydown", key, true); window.removeEventListener("blur", close); };
    }, [open]);
    return <div className="design-draft-action" ref={root}>
        <div ref={primary}>
            <SidebarButton className={"design-draft-primary" + (singleDisabled ? " no-current-draft" : "")}
                disabled={disabled || !count} aria-label={label + " changes — click for this spread; hold for all"}
                title={singleDisabled ? "No changes in this spread. Hold for all pending spreads." : label + " this spread · Hold for all"}
                aria-haspopup="true" aria-expanded={open} onClick={() => {
                    if (open) setOpen(false); else if (!singleDisabled) onSingle();
                }}>{label}</SidebarButton>
        </div>
        <SidebarButton className="design-draft-more" disabled={disabled || !count}
            aria-label={label + " options"} title={label + " options"} aria-expanded={open}
            onClick={() => setOpen(!open)}>▾</SidebarButton>
        {open && <div className="design-draft-menu">
            <SidebarButton className="design-control" disabled={disabled || !count}
                aria-label={`${label} all (${count})`} onClick={() => { setOpen(false); onAll(); }}>
                {label} all ({count})
            </SidebarButton>
        </div>}
    </div>;
}
