import { useCallback, useEffect, useMemo, useRef } from 'react';
import { RobotSim } from '../robot/sim';
import { RobotController } from '../robot/controller';
import { BridgeClient, type BridgeFrame } from '../robot/bridge';
import { Assistant, type Speak } from '../core/assistant';
import { actions, useStore } from '../state/store';
import { useSpeech } from './useSpeech';
import { memory } from '../core/memory';

function makeSpeak(speakFn: (t: string) => void, stopFn: () => void): Speak {
  const fn = (t: string) => speakFn(t) as void;
  fn.stop = stopFn;
  return fn as Speak;
}

/** Composition root: robot core, controller, dialogue brain, voice loop, render loop. */
export function useJarvis() {
  const sim = useMemo(() => new RobotSim(), []);
  const ctrl = useMemo(() => new RobotController(sim), [sim]);
  const assistRef = useRef<Assistant | null>(null);
  const speech = useSpeech({
    onCommand: (text) => {
      void assistRef.current?.submit(text, 'voice');
    },
  });

  const bridge = useRef<BridgeClient | null>(null);
  const speak = useMemo(() => makeSpeak(speech.speak, speech.speakStop), [speech.speak, speech.speakStop]);

  /* assistant instance */
  useEffect(() => {
    const a = new Assistant(ctrl, speak);
    assistRef.current = a;
    useStore.getState().attach(() => ctrl.state);
    useStore.getState().bump(); // paint the HUD on the first frame, before the loop's next tick
    useStore.getState().addMessage({
      role: 'system',
      text: 'Console online · onboard simulator engaged · 6 axes, 360-ray lidar, geofence 4.2 m. Say "help" for the command map.',
      source: 'onboard',
    });
    return () => {
      assistRef.current = null;
    };
  }, [ctrl, speak]);

  /* physics + render loop */
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let acc = 0;
    const loop = (now: number) => {
      const dt = Math.min(0.06, (now - last) / 1000);
      last = now;
      sim.step(dt);
      acc += dt;
      if (acc > 0.055) {
        acc = 0;
        useStore.getState().bump();
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [sim]);

  /* sim events → console + proactive channel */
  useEffect(() => {
    const off = sim.on((e) => {
      const st = useStore.getState();
      if (e.type === 'log') st.addLog(e.level, e.text);
      if (e.type === 'fault') {
        st.addLog('error', e.text);
        st.addMessage({ role: 'jarvis', text: e.text, source: 'safety', skill: 'fault' });
        if (st.prefs.autoSpeak) speech.speak(e.text);
      }
    });
    return off;
  }, [sim, speech]);

  /* ambient autonomy heartbeat */
  useEffect(() => {
    const iv = window.setInterval(() => void assistRef.current?.ambient(), 7000);
    return () => window.clearInterval(iv);
  }, []);

  /* bridge lifecycle */
  const wanted = useStore((s) => s.linkWanted);
  useEffect(() => {
    if (wanted) {
      const client =
        bridge.current ??
        new BridgeClient({
          onStatus: (s, detail) => {
            actions.setBridge(s, memory.prefs().bridgeUrl || undefined);
            if (detail && s === 'error') useStore.getState().addLog('error', `link error: ${detail}`);
          },
          onFrame: (f) => applyFrame(sim, f),
          onLog: (level, text) => useStore.getState().addLog(level, text),
          onFault: (text) => {
            useStore.getState().addLog('error', text);
            useStore.getState().addMessage({ role: 'jarvis', text, source: 'bridge', skill: 'remote.fault' });
          },
        });
      bridge.current = client;
      ctrl.bridge = client;
      client.connect((memory.prefs().bridgeUrl || client.socketUrl) as Parameters<BridgeClient['connect']>[0]);
      sim.state.source = 'bridge';
      return;
    }
    bridge.current?.disconnect(true);
    sim.state.source = 'simulator';
    ctrl.bridge = null;
    actions.setBridge('off');
  }, [wanted, sim, ctrl]);

  const submit = useCallback(
    (text: string) => void assistRef.current?.submit(text, 'text'),
    [],
  );

  return { ctrl, sim, speech, submit, assist: assistRef };
}

/** Map an incoming bridge frame onto the shared robot state for display. */
function applyFrame(sim: RobotSim, f: BridgeFrame) {
  const s = sim.state;
  if (f.pose) s.pose = { ...s.pose, ...f.pose };
  if (f.twist) s.twist = { ...s.twist, ...f.twist };
  if (f.battery !== undefined) s.battery = f.battery;
  if (f.cpu !== undefined) s.cpu = f.cpu;
  if (f.mode) s.mode = f.mode;
  if (f.frameRate) s.frameRate = f.frameRate;
  if (f.busRate) s.busRate = f.busRate;
  if (f.faults) s.faults = f.faults;
  if (f.lidar) {
    for (let i = 0; i < s.lidar.length && i < f.lidar.length; i++) s.lidar[i] = f.lidar[i];
  }
  if (f.joints) {
    f.joints.forEach((j) => {
      const mine = s.joints.find((x) => x.key === j.key);
      if (mine) {
        mine.pos = j.pos;
        mine.vel = j.vel;
        mine.temp = j.temp;
      }
    });
  }
  if (f.ts) s.latencyMs = Math.max(1, performance.now() - f.ts > 2000 ? s.latencyMs : Math.abs(performance.now() - f.ts) % 400);
  actions.setBridge('live');
  useStore.setState({ lastFrameTs: Date.now() });
}
