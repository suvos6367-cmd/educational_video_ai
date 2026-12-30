import { useEffect, useMemo } from 'react';
import { useJarvis } from './hooks/useJarvis';
import { useStore } from './state/store';
import { useHotkeys } from './hooks/useHotkeys';
import { TopBar } from './components/TopBar';
import { Conversation } from './components/Conversation';
import { CommandBar } from './components/CommandBar';
import { ReactorOrb } from './components/ReactorOrb';
import { LidarRadar } from './components/LidarRadar';
import { ArmRig } from './components/ArmRig';
import { RightPanel } from './components/RightPanel';
import { ControlDeck } from './components/ControlDeck';
import { SettingsModal } from './components/SettingsModal';

export function App() {
  const { ctrl, speech, submit } = useJarvis();
  const accent = useStore((s) => s.prefs.accent);
  const settingsOpen = useStore((s) => s.settingsOpen);
  const onKey = useHotkeys(submit, speech);

  useEffect(() => {
    document.documentElement.dataset.accent = accent;
  }, [accent]);

  useEffect(() => {
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onKey]);

  const deck = useMemo(
    () => ({
      estop: () => submit('e-stop'),
      reset: () => submit('resume'),
      teleop: (v: number, w: number) => ctrl.teleop(v, w),
      quick: submit,
    }),
    [ctrl, submit],
  );

  return (
    <div className="shell">
      <div className="backdrop" aria-hidden>
        <div className="grid-plane" />
        <div className="vignette" />
        <div className="scanlines" />
      </div>

      <TopBar speech={speech} />

      <main className="stage">
        <aside className="col col-left">
          <section className="panel panel-orb">
            <ReactorOrb />
          </section>
          <section className="panel">
            <header className="panel-head">
              <span className="panel-title">Spatial / lidar</span>
              <span className="panel-tag">360 RAYS · 6.0 M</span>
            </header>
            <LidarRadar />
          </section>
        </aside>

        <section className="col col-center">
          <Conversation submit={submit} />
          <CommandBar speech={speech} submit={submit} />
        </section>

        <aside className="col col-right">
          <section className="panel">
            <header className="panel-head">
              <span className="panel-title">Arm rig · FK</span>
              <span className="panel-tag">6-AXIS</span>
            </header>
            <ArmRig ctrl={ctrl} />
          </section>
          <RightPanel />
        </aside>
      </main>

      <ControlDeck deck={deck} />

      {settingsOpen && <SettingsModal speech={speech} />}
    </div>
  );
}
