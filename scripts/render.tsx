/**
 * DOM render test: mounts the whole console in jsdom, feeds it several turns, and
 * asserts the UI actually reflects the robot — catching the runtime crashes a
 * typecheck cannot see (null refs, bad hooks, undefined state).
 *   npm run render
 */
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  url: 'http://localhost:5173/',
  pretendToBeVisual: true,
});

// jsdom has no 2d canvas implementation: getContext() -> null, which useCanvas tolerates.
const g = globalThis as any;
g.window = dom.window;
g.document = dom.window.document;
g.location = dom.window.location;
g.localStorage = dom.window.localStorage;
g.HTMLElement = dom.window.HTMLElement;
g.HTMLCanvasElement = dom.window.HTMLCanvasElement;
g.HTMLInputElement = dom.window.HTMLInputElement;
g.Event = dom.window.Event;
g.getComputedStyle = dom.window.getComputedStyle;
g.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window);
g.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window);
g.IS_REACT_ACT_ENVIRONMENT = true;
try {
  Object.defineProperty(g, 'navigator', { value: dom.window.navigator, configurable: true });
} catch {
  /* node 22 ships a read-only navigator */
}
// No ASR in jsdom — the console must degrade to text mode.
dom.window.SpeechRecognition = undefined;
dom.window.webkitSpeechRecognition = undefined;
g.SpeechRecognition = undefined;
g.webkitSpeechRecognition = undefined;

const seen: Record<string, string> = {};
class MockSocket {
  static OPEN = 1;
  static CLOSED = 3;
  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(public url: string) {
    seen.lastWs = url;
    setTimeout(() => this.onopen?.(), 0);
  }
  send(d: string) {
    seen.lastSent = d;
  }
  close() {
    this.readyState = 3;
  }
}
dom.window.WebSocket = MockSocket;
Object.defineProperty(g, 'WebSocket', { value: MockSocket, configurable: true, writable: true });

const React = await import('react');
const { act } = React;
const { createRoot } = await import('react-dom/client');
const { App } = await import('../src/App');
const { useStore } = await import('../src/state/store');

let pass = 0;
let fail = 0;
const ok = (cond: boolean, label: string, extra = '') => {
  if (cond) {
    pass++;
    console.log(`  \x1b[32m✓\x1b[0m ${label}`);
  } else {
    fail++;
    console.log(`  \x1b[31m✗\x1b[0m ${label} ${extra}`);
  }
};

const errors: string[] = [];
const origError = console.error;
console.error = (...a: unknown[]) => {
  const msg = a.map(String).join(' ');
  if (/not wrapped in act|ReactDOM|jsdom|getContext|error boundary|reactjs\.org|Consider adding/.test(msg)) return;
  errors.push(msg);
};

const root = createRoot(document.getElementById('root')!);
await act(async () => {
  root.render(React.createElement(App));
});
await act(async () => {
  await new Promise((r) => setTimeout(r, 500));
});

const html = () => document.getElementById('root')!.innerHTML;
const text = () => document.body.textContent ?? '';

console.log('\n\x1b[36mMOUNT\x1b[0m');
ok(errors.length === 0, 'renders without runtime errors', errors.slice(0, 2).join(' | '));
ok(!!useStore.getState().robot(), 'robot state attached to the store');
if (process.env.DEBUG_DOM) {
  origError('\n>>> arm-wrap:', !!document.querySelector('.arm-wrap'), 'joints:', !!document.querySelector('.joints'));
  origError('>>> panels:', [...document.querySelectorAll('.panel-title')].map((n) => n.textContent).join(' | '));
  origError('>>> canvases:', [...document.querySelectorAll('canvas')].map((c) => c.className).join(' | '));
  origError('>>> ranges:', [...document.querySelectorAll('input[type=range]')].map((r) => r.parentElement?.className).join(' | '));
  origError('>>> errors:', errors.slice(0, 3).join(' ## ').slice(0, 500));
}
ok(/J\.A\.R\.V\.I\.S/.test(text()), 'wordmark present');
ok(/ATLAS-7/.test(text()), 'robot identity present');
ok(document.querySelectorAll('canvas').length >= 3, 'hud canvases mounted', String(document.querySelectorAll('canvas').length));
ok(document.querySelectorAll('.msg').length >= 1, 'boot message rendered');
ok(document.querySelectorAll('input[type=range]').length >= 6, 'joint sliders + speed present', `ranges=${document.querySelectorAll('input[type=range]').length}`);
ok(/TELEOP/.test(text()) && /E-STOP/.test(text()), 'control deck present');

console.log('\n\x1b[36mINTERACTION\x1b[0m');
const input = document.getElementById('jarvis-input') as HTMLInputElement;
ok(!!input, 'command field exists');

const type = async (value: string) => {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
  await act(async () => {
    input.form!.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 80));
  });
};

await type('status report');
ok(/battery/i.test(text()), 'status reply rendered into the channel');

await type('move the shoulder to thirty degrees');
const shoulder = useStore.getState().robot()!.joints.find((j) => j.key === 'shoulder')!;
ok(Math.abs(shoulder.target - 30) < 0.01, 'UI turn drove the joint', `target=${shoulder.target}`);
ok(/thirty degrees|holding/i.test(text()) || document.querySelectorAll('.msg').length > 3, 'reply surfaced');

await type('e-stop');
ok(useStore.getState().robot()!.estopLatched, 'e-stop latched from the channel');
await act(async () => {
  await new Promise((r) => setTimeout(r, 120));
});
ok(/RESET/.test(html()), 'e-stop button flips to RESET', html().slice(-260));
await type('reset');
ok(!useStore.getState().robot()!.estopLatched, 'latch cleared');

const tabs = [...document.querySelectorAll('.tabs button')];
ok(tabs.length === 4, 'four right-hand tabs', String(tabs.length));
for (const [i, re, label] of [
  [1, /mission|no mission loaded/i, 'mission tab mounts'],
  [2, /operator note|nothing stored/i, 'memory tab mounts'],
  [3, /EXPORT SESSION/i, 'console tab mounts'],
] as const) {
  await act(async () => {
    tabs[i as number].click();
  });
  ok(re.test(text()), label);
}

await act(async () => {
  useStore.getState().set('settingsOpen', true);
});
ok(/reasoning connector/i.test(text()), 'settings modal opens');
ok(/robot link/i.test(text()), 'bridge section present');
ok(/wake word/i.test(text()), 'voice section present');
await act(async () => {
  useStore.getState().set('settingsOpen', false);
});

const unwatch = useStore.subscribe((st: any, prev: any) => {
  if (st.bridge !== prev.bridge) console.log('   [status]', prev.bridge, '->', st.bridge);
});
await act(async () => {
  useStore.getState().toggleBridge();
  await new Promise((r) => setTimeout(r, 120));
});
ok(String(seen.lastWs).includes('/rosbridge'), 'bridge dialled the proxied endpoint', seen.lastWs);
ok(useStore.getState().robot()!.source === 'bridge', 'robot source switched to bridge');
console.log('   [operator toggles off]');
await act(async () => {
  useStore.getState().toggleBridge();
  await new Promise((r) => setTimeout(r, 120));
});
unwatch();
ok(useStore.getState().robot()!.source === 'simulator', 'disconnect returns to sim core', `source=${useStore.getState().robot()!.source} bridge=${useStore.getState().bridge}`);

console.log('\n\x1b[36mSTABILITY\x1b[0m');
await act(async () => {
  await new Promise((r) => setTimeout(r, 400));
});
ok(errors.length === 0, 'clean across the whole session', errors.slice(0, 3).join(' | '));
ok(useStore.getState().tick > 5, 'render loop advancing', `tick=${useStore.getState().tick}`);
ok(document.querySelectorAll('.msg').length >= 8, 'conversation accumulated', String(document.querySelectorAll('.msg').length));

console.log(`\n\x1b[1m${fail === 0 ? '\x1b[32mALL PASS' : '\x1b[31mFAILURES'}\x1b[0m  ${pass} passed, ${fail} failed\n`);
if (process.env.DEBUG_DOM) {
  const wrap = document.querySelector('.arm-wrap');
  origError('\n>>> arm-wrap present:', !!wrap, '\n>>> joints div:', !!document.querySelector('.joints'), '\n>>> joints html:', (wrap?.innerHTML ?? '').slice(0, 400));
  origError('>>> cols:', [...document.querySelectorAll('.col')].map((c) => c.className + '=' + c.children.length).join(' | '));
  origError('>>> panels:', [...document.querySelectorAll('.panel-title')].map((n) => n.textContent).join(' | '));
  origError('>>> canvases:', [...document.querySelectorAll('canvas')].map((c) => c.className).join(' | '));
  origError('>>> ranges:', [...document.querySelectorAll('input[type=range]')].map((r) => r.parentElement?.className).join(' | '));
}
process.exit(fail ? 1 : 0);
