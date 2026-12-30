# J.A.R.V.I.S. — Robotics AGI Assistant

A voice-first assistant console for a 6-axis arm on a differential-drive base (**ATLAS-7**).
It speaks and listens, parses commands with an onboard intent engine, plans multi-step
missions, enforces a safety envelope, and can drive either a built-in simulator or a real
robot over a rosbridge-style WebSocket link.

```
npm install
npm run dev        # console  → http://localhost:5173
npm run bridge     # robot link → ws://0.0.0.0:8090   (second terminal, optional)
```

In the browser: click **⚙ → 03 · Robot link → CONNECT** to hand control to the bridge process.
If it is not running, the console falls back to the onboard simulator automatically.

---

## What you can say

| Family | Examples |
| --- | --- |
| Robot state | `status report`, `run diagnostics`, `how is the battery`, `what's your position` |
| Arm | `move the shoulder to forty five degrees`, `set elbow to -30`, `assume the wave pose`, `open the gripper` |
| Base | `drive forward one meter`, `turn left 90 degrees`, `reverse two meters`, `navigate to the charging dock` |
| Perception | `scan the room`, `full sweep`, `look around` |
| Manipulation | `pick up the crate`, `place it` — compiled into an abortable step list |
| Safety | `stop`, `E-STOP`, `resume`, `switch to safe mode` |
| Missions | `run the patrol routine`, `morning protocol` |
| Memory | `remember that the crate labels face outward`, `what do you remember`, `forget everything` |
| Knowledge | `explain inverse kinematics`, `what is a costmap`, `tell me about ROS 2 topics` |
| Utility | `help`, `what's the time`, `what is 12 * 8 + 5`, `settings` |

**Voice** — press the mic or hold `Space`; with the wake word on, say **“Jarvis”** to open a
capture window. Replies are spoken through the platform voice list, biased toward a British
male timbre. **Keyboard** — `Ctrl/⌘ K` focus, `Ctrl/⌘ E` latch E-stop, `Ctrl/⌘ ⇧ E` reset,
`Esc` hush, and `s · d · h · w · p · m · r` for status / diagnostics / home / wave / patrol /
memory / resume.

## Architecture

```
src/
  core/
    nlu.ts          normalise → scored intent match → slot fill (spoken numbers, negatives)
    assistant.ts    the brain: routing, skills, mission planner, fallback chain, ambient remarks
    knowledge.ts    16-entry robotics/AI library (FK, IK, PID, SLAM, Kalman, ROS, safety …)
    memory.ts       localStorage: operator notes, prefs, transcript, mission history, usage
    llm.ts          optional OpenAI-compatible connector (streaming, abortable)
    persona.ts      voice/style rules + live state snapshot for model context
  robot/
    model.ts        joint topology, limits, poses, FK, lidar raycast, safety guards
    sim.ts          physics-lite core: servo + thermal + power models, motion queue
    controller.ts   one action vocabulary, two backends (simulator | bridge)
    bridge.ts       rosbridge-flavoured JSON/WebSocket client with reconnect + heartbeat
  hooks/
    useJarvis.ts    composition root: sim clock, assistant instance, bridge lifecycle
    useSpeech.ts    Web Speech STT (wake word + push to talk) and TTS
    useCanvas.ts    DPR-correct canvas loop so physics never re-renders React
  components/       HUD: reactor orb, lidar radar, arm rig, telemetry, mission, memory, console
bridge/server.mjs   standalone robot endpoint (mock ATLAS-7 at 20 Hz)
```

Every motion request — voice, keyboard, slider, planner or D-pad — passes through
`guardTwist` / `guardJointTarget` before it reaches an actuator: joint limits, rate caps,
a 4.2 m geofence, per-axis thermal trips, battery floors and a latched E-stop. **The model
never gets direct authority over a motor**; a wrong answer can still move nothing.

### Wiring a real robot

The client speaks `subscribe` / `advertise` / `publish` / `call_service` on
`/jarvis/state`, `/jarvis/fault`, `/jarvis/action` — the same envelope as
`rosbridge_suite`. Point the Vite proxy (or the endpoint field in settings) at your
robot's rosbridge and the HUD reads live state; actions publish back unchanged.

## Tests

```
npm run smoke     # 54 checks: intents, slots, arithmetic, retrieval, safety, end-to-end turns
npm run render    # 28 checks: mounts in jsdom, drives the UI, tabs, modal, bridge lifecycle
npm run check     # both, plus a production build
```

## Notes on scope

The simulator's physics, thermal and power models are real code; the world is synthetic.
With the bridge connected, robot state comes from whatever answers on the socket. “AGI”
here describes an agentic shape — perception, memory, planning, actuation, voice — not a
general intelligence. The console is built so the language layer can be wrong without the
robot being unsafe.

Browser support: speech recognition needs Chrome, Edge or Safari (Web Speech API); every
feature except ASR works in Firefox via keyboard and text.
