# Scene template contract

The isolated bakery implementation is at `director-safe.html`. It loads `scene-template.js` and `stage-safe.js`, then uses the existing `rig.js` and `director.js` unchanged.

## For each new lesson

Define one scene object with:

- `artPrompt`: fixed palette, outline, camera angle, and isolated-object instructions appended to every live prop prompt.
- `surfaceLabel`: the labeled backdrop SVG part that supports objects. Add a measured fallback `surfaces` entry.
- `zones`: screen regions that objects must never cover. Dialogue is also measured live.
- `objectScale`: size relative to the on-screen character face.
- `overflow: 'tray'`: if no valid spot remains, keep the item in the tray below the scene.

Keep the backdrop, main cast, and expression sets as prepared assets. Generate incidental props live. Supply each prop's physical width in `cm`; the stage manager owns its placement and visual size.

The stage manager rejects unusable or unsafe SVG content and displays a prepared placeholder when drawing fails. It checks every candidate against faces, dialogue, static zones, other objects, and stage edges. It never accepts an overlapping candidate. Items scale down only to 70%; after that they enter the tray. Layout recalculates when the scene resizes or the cast/dialogue changes.

## Integration

The new manager preserves the existing `StageManager.create()` API: `place`, `remove`, `reset`, `showDebug`, `preload`, `items`, and `toPct`. It adds `reflow`. The original `stage.js`, `director.html`, and `director.js` were not edited, so another agent can continue work in them. Once that work settles, integrate the template and manager into the main page in one owner-controlled change.

## Visual check

Run the existing local server and open `/director-safe.html`. Play the scripted scene, then try several distinct orders and a new object name. Check desktop and narrow widths with the Zones overlay. Important faces and dialogue should stay clear; crowded props should move to the tray. Live drawing requires the espresso API configured for the server.
