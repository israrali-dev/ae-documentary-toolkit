# ae-documentary-toolkit

Free After Effects scripts for documentary and explainer videos made from still images: AI stills, cut-out photos, illustrated layers. MIT licensed.

## Depth Stack

Turns a flat, layered scene into real 3D parallax without changing how the frame looks.

1. Select two or more layers. The top one in the timeline is the nearest.
2. Set **Spacing** (300 to 600 px suits 1080p).
3. Pick a camera move (push, pull, pan) and an amount, or None.
4. Click **Stack selected layers**.

Each layer is pushed back in Z and scaled by `(zoom + z) / zoom`, with its X/Y moved out from the centre by the same amount, and a one-node camera is added. The first frame stays pixel-identical. Once the camera moves, near layers move more than far ones.

It skips cameras, lights, nulls, adjustment layers, parented layers and layers with animated position or scale, and tells you which. Everything is one Undo step.

Tested in After Effects 27.0.1 on Windows.

## Install

Copy `scripts/DepthStack.jsx` into `Scripts/ScriptUI Panels` in your After Effects folder, restart, and open it from the **Window** menu. Or run it once with **File > Scripts > Run Script File**.

## Contributing

Issues and pull requests are welcome. Please include your After Effects version.
