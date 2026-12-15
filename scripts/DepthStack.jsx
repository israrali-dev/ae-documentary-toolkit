/*
    Depth Stack for Adobe After Effects
    Part of ae-documentary-toolkit. MIT License.

    Spreads the selected layers out in 3D depth while keeping how they look
    on screen, then adds a camera so you get real parallax from flat images
    (AI stills, cut-out photos, illustrated layers).

    How it works:
      - The topmost selected layer is treated as the nearest one.
      - Each layer further down the stack is pushed back in Z by "Spacing".
      - Its scale and X/Y position are multiplied by (zoom + z) / zoom,
        so through the new camera the frame looks exactly the same as before.
      - A one-node camera is added, optionally with an eased move.

    Install: copy to After Effects > Scripts > ScriptUI Panels, restart AE,
    then open it from the Window menu. Or run it once with
    File > Scripts > Run Script File.

    Works with ExtendScript (ES3), so no let/const or arrow functions.
*/

(function depthStack(thisObj) {
    var SCRIPT_NAME = "Depth Stack";
    var VERSION = "0.1.0";

    // ---------- pure math (kept separate so it can be checked outside AE) ----------

    // Factor that keeps a layer the same size on screen when it moves from z0 to z1,
    // for a camera sitting at z = -zoom looking straight down the Z axis.
    function depthFactor(zoom, z0, z1) {
        return (zoom + z1) / (zoom + z0);
    }

    // Moves a point away from (or toward) the comp centre by the same factor,
    // so the layer stays in the same spot on screen.
    function scaleAroundCentre(value, centre, factor) {
        return centre + (value - centre) * factor;
    }

    // ---------- helpers ----------

    function isAnimated(prop) {
        if (!prop) { return false; }
        return prop.numKeys > 0 || (prop.canSetExpression && prop.expressionEnabled && prop.expression !== "");
    }

    function getComp() {
        var item = app.project ? app.project.activeItem : null;
        if (item === null || !(item instanceof CompItem)) { return null; }
        return item;
    }

    // Returns a reason string if the layer can't be moved safely, or "" if it can.
    function skipReason(layer) {
        if (layer instanceof CameraLayer) { return "it's a camera"; }
        if (layer instanceof LightLayer) { return "it's a light"; }
        if (!layer.hasVideo) { return "it has no video"; }
        if (layer.adjustmentLayer) { return "it's an adjustment layer"; }
        if (layer.nullLayer) { return "it's a null"; }
        if (layer.parent !== null) { return "it has a parent"; }

        var tr = layer.property("ADBE Transform Group");
        var pos = tr.property("ADBE Position");
        if (pos.dimensionsSeparated) {
            if (isAnimated(tr.property("ADBE Position_0")) ||
                isAnimated(tr.property("ADBE Position_1")) ||
                isAnimated(tr.property("ADBE Position_2"))) {
                return "its position is animated";
            }
        } else if (isAnimated(pos)) {
            return "its position is animated";
        }
        if (isAnimated(tr.property("ADBE Scale"))) { return "its scale is animated"; }
        return "";
    }

    function readXYZ(layer) {
        var tr = layer.property("ADBE Transform Group");
        var pos = tr.property("ADBE Position");
        if (pos.dimensionsSeparated) {
            return [
                tr.property("ADBE Position_0").value,
                tr.property("ADBE Position_1").value,
                layer.threeDLayer ? tr.property("ADBE Position_2").value : 0
            ];
        }
        var v = pos.value;
        return [v[0], v[1], (layer.threeDLayer && v.length > 2) ? v[2] : 0];
    }

    function writeXYZ(layer, xyz) {
        var tr = layer.property("ADBE Transform Group");
        var pos = tr.property("ADBE Position");
        if (pos.dimensionsSeparated) {
            tr.property("ADBE Position_0").setValue(xyz[0]);
            tr.property("ADBE Position_1").setValue(xyz[1]);
            tr.property("ADBE Position_2").setValue(xyz[2]);
        } else {
            pos.setValue(xyz);
        }
    }

    function easeKeys(prop) {
        // Position is a spatial property, so it takes a single ease value per side.
        var ease = new KeyframeEase(0, 33.33);
        for (var k = 1; k <= prop.numKeys; k++) {
            prop.setInterpolationTypeAtKey(k, KeyframeInterpolationType.BEZIER, KeyframeInterpolationType.BEZIER);
            prop.setTemporalEaseAtKey(k, [ease], [ease]);
        }
    }

    // ---------- main action ----------

    function run(opts) {
        var comp = getComp();
        if (comp === null) {
            alert("Open a composition and select the layers you want to stack.", SCRIPT_NAME);
            return;
        }

        var selected = comp.selectedLayers;
        if (selected.length < 2) {
            alert("Select at least two layers. The top one is treated as the nearest.", SCRIPT_NAME);
            return;
        }

        // Sort by index so the top of the timeline is nearest, whatever order they were clicked in.
        var layers = [];
        for (var i = 0; i < selected.length; i++) { layers.push(selected[i]); }
        layers.sort(function (a, b) { return a.index - b.index; });

        var usable = [];
        var skipped = [];
        for (i = 0; i < layers.length; i++) {
            var why = skipReason(layers[i]);
            if (why === "") { usable.push(layers[i]); }
            else { skipped.push(layers[i].name + " (" + why + ")"); }
        }
        if (usable.length < 2) {
            alert("Fewer than two layers can be stacked.\n\nSkipped:\n" + skipped.join("\n"), SCRIPT_NAME);
            return;
        }

        var otherCameras = 0;
        for (i = 1; i <= comp.numLayers; i++) {
            if (comp.layer(i) instanceof CameraLayer) { otherCameras++; }
        }

        app.beginUndoGroup(SCRIPT_NAME);
        try {
            var cx = comp.width / 2;
            var cy = comp.height / 2;

            // New camera, made one-node and placed where a default camera sits,
            // so the maths below matches what you see.
            var cam = comp.layers.addCamera("Depth Stack Camera", [cx, cy]);
            cam.autoOrient = AutoOrientType.NO_AUTO_ORIENT;
            var zoom = cam.property("ADBE Camera Options Group").property("ADBE Camera Zoom").value;
            var camPos = cam.property("ADBE Transform Group").property("ADBE Position");
            camPos.setValue([cx, cy, -zoom]);

            for (i = 0; i < usable.length; i++) {
                var layer = usable[i];
                var before = readXYZ(layer);
                var z1 = opts.frontStays ? i * opts.spacing : (i + 1) * opts.spacing;
                var f = depthFactor(zoom, before[2], z1);

                layer.threeDLayer = true;

                writeXYZ(layer, [
                    scaleAroundCentre(before[0], cx, f),
                    scaleAroundCentre(before[1], cy, f),
                    z1
                ]);

                var scale = layer.property("ADBE Transform Group").property("ADBE Scale");
                var s = scale.value;
                scale.setValue([s[0] * f, s[1] * f, s.length > 2 ? s[2] : 100]);
            }

            // Optional camera move across the comp's work area.
            if (opts.move !== "none" && opts.amount !== 0) {
                var t0 = comp.workAreaStart;
                var t1 = comp.workAreaStart + comp.workAreaDuration;
                var start = [cx, cy, -zoom];
                var end = [cx, cy, -zoom];
                if (opts.move === "push") { end[2] = -zoom + opts.amount; }
                if (opts.move === "pull") { end[2] = -zoom - opts.amount; }
                if (opts.move === "left") { end[0] = cx - opts.amount; }
                if (opts.move === "right") { end[0] = cx + opts.amount; }
                if (opts.move === "up") { end[1] = cy - opts.amount; }
                if (opts.move === "down") { end[1] = cy + opts.amount; }
                camPos.setValueAtTime(t0, start);
                camPos.setValueAtTime(t1, end);
                if (opts.ease) { easeKeys(camPos); }
            }

            var msg = "Stacked " + usable.length + " layers, " + opts.spacing + " px apart.";
            if (skipped.length > 0) { msg += "\n\nSkipped:\n" + skipped.join("\n"); }
            if (otherCameras > 0) {
                msg += "\n\nThis comp already had " + otherCameras +
                       " camera(s). The new one is at the top, so it's the one you see.";
            }
            if (opts.showReport) { alert(msg, SCRIPT_NAME); }
        } catch (err) {
            alert("Something went wrong: " + err.toString() + "\n\nUse Edit > Undo to go back.", SCRIPT_NAME);
        } finally {
            app.endUndoGroup();
        }
    }

    // ---------- UI ----------

    function buildUI(host) {
        var win = (host instanceof Panel)
            ? host
            : new Window("palette", SCRIPT_NAME + " " + VERSION, undefined, { resizeable: true });
        win.orientation = "column";
        win.alignChildren = ["fill", "top"];
        win.spacing = 8;
        win.margins = 10;

        var gDepth = win.add("panel", undefined, "Depth");
        gDepth.alignChildren = ["fill", "top"];
        var rowSpacing = gDepth.add("group");
        rowSpacing.add("statictext", undefined, "Spacing (px):");
        var spacingBox = rowSpacing.add("edittext", undefined, "400");
        spacingBox.characters = 6;
        var frontStays = gDepth.add("checkbox", undefined, "Keep the top layer where it is");
        frontStays.value = true;

        var gCam = win.add("panel", undefined, "Camera move");
        gCam.alignChildren = ["fill", "top"];
        var moveList = gCam.add("dropdownlist", undefined,
            ["None", "Push in", "Pull out", "Pan left", "Pan right", "Pan up", "Pan down"]);
        moveList.selection = 1;
        var rowAmount = gCam.add("group");
        rowAmount.add("statictext", undefined, "Amount (px):");
        var amountBox = rowAmount.add("edittext", undefined, "200");
        amountBox.characters = 6;
        var easeBox = gCam.add("checkbox", undefined, "Ease in and out");
        easeBox.value = true;

        var reportBox = win.add("checkbox", undefined, "Show a summary when done");
        reportBox.value = true;

        var go = win.add("button", undefined, "Stack selected layers");

        var moveKeys = ["none", "push", "pull", "left", "right", "up", "down"];

        go.onClick = function () {
            var spacing = parseFloat(spacingBox.text);
            var amount = parseFloat(amountBox.text);
            if (isNaN(spacing) || spacing <= 0) {
                alert("Spacing needs to be a number above 0.", SCRIPT_NAME);
                return;
            }
            if (isNaN(amount)) { amount = 0; }
            run({
                spacing: spacing,
                frontStays: frontStays.value,
                move: moveKeys[moveList.selection.index],
                amount: amount,
                ease: easeBox.value,
                showReport: reportBox.value
            });
        };

        win.onResizing = win.onResize = function () { this.layout.resize(); };

        if (win instanceof Window) {
            win.center();
            win.show();
        } else {
            win.layout.layout(true);
        }
        return win;
    }

    // Expose the maths for testing outside After Effects; harmless inside AE.
    if (typeof module !== "undefined" && module.exports) {
        module.exports = { depthFactor: depthFactor, scaleAroundCentre: scaleAroundCentre };
        return;
    }

    buildUI(thisObj);
})(this);
