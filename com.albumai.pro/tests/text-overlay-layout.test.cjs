const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// This dependency-free module only has named function exports.
const source = fs.readFileSync(path.join(__dirname, "../src/components/TextOverlayLayout.js"), "utf8")
    .replace(/export function /g, "function ");
const scope = {};
vm.runInNewContext(source + "\nthis.layout = textControlsLayout; this.legacy = textOverlayPosition;", scope);
const {layout} = scope;
let checks = 0;
const check = (condition, description) => { assert.ok(condition, description); checks++; };
const overlaps = (a, b) => a.left < b.left + b.width && a.left + a.width > b.left && a.top < b.top + b.height && a.top + a.height > b.top;
const within = (box, frame) => box.left >= 0 && box.top >= 0 && box.left + box.width <= frame.width && box.top + box.height <= frame.height;
const frame = {width: 474, height: 317};

for (const anchor of [
    {left: 20, top: 12, width: 95, height: 22},
    {left: 100, top: 145, width: 95, height: 22},
    {left: 360, top: 285, width: 100, height: 22},
    {left: 190, top: 80, width: 80, height: 22}
]) {
    const first = layout(anchor, frame), reopened = layout(anchor, frame);
    check(JSON.stringify(first.bar) === JSON.stringify(reopened.bar), "picker opening/reopening does not relocate the toolbar");
    check(within(first.bar, frame) && within(first.menu, frame), "both controls remain in the preview frame");
    check(!overlaps(first.bar, anchor) && !overlaps(first.menu, anchor), "controls never cover the selected text");
    check(!overlaps(first.bar, first.menu), "font choices do not cover their toolbar trigger");
    check(first.bar.left === first.menu.left, "font menu remains aligned with its trigger");
    check(Math.min(Math.abs(first.bar.top - anchor.top - anchor.height), Math.abs(anchor.top - first.bar.top - first.bar.height)) === 6,
        "toolbar stays immediately beside the edited text instead of moving to a viewport corner");
    check(Math.min(Math.abs(first.menu.top - first.bar.top - first.bar.height), Math.abs(first.bar.top - first.menu.top - first.menu.height)) === 6,
        "popup remains attached to its trigger with a small gap");
    check(first.menu.height >= 80 && first.menu.height <= 180, "normal preview provides a usable compact font list");
}

const caption = {left: 60, top: 78, width: 95, height: 22};
const title = {left: 20, top: 38, width: 160, height: 29};
const adjacent = layout(caption, frame, [title]);
check(!overlaps(adjacent.bar, title) && !overlaps(adjacent.menu, title), "caption toolbar and picker avoid the neighbouring title");
check(adjacent.bar.top > caption.top, "picker opens beneath a caption whose title occupies the space above");

const compactFrame = {width: 200, height: 150};
const compactText = {left: 40, top: 64, width: 110, height: 20};
const compact = layout(compactText, compactFrame);
check(within(compact.bar, compactFrame) && within(compact.menu, compactFrame), "small preview clips neither toolbar nor menu");
check(compact.menu.height < 80 && compact.menu.height > 0, "short preview shrinks its scrollable picker instead of jumping away");
check(!overlaps(compact.menu, compactText), "small preview keeps edited text exposed");

const largeFrame = {width: 900, height: 600};
const large = layout({left: 80, top: 300, width: 100, height: 30}, largeFrame);
check(large.menu.height === 180 && large.menu.left === 80, "ample space retains compact maximum size next to the text");
check(typeof scope.legacy === "function", "legacy positioning export remains available");
process.stdout.write(`${checks} text overlay layout checks passed.\n`);
