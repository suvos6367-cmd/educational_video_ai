import { useCallback } from 'react';
import { useStore } from '../state/store';
import type { useSpeech } from './useSpeech';

/** Keyboard control surface — everything reachable by voice is reachable by key. */
export function useHotkeys(submit: (text: string) => void, speech: ReturnType<typeof useSpeech>) {
  return useCallback(
    (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
      const st = useStore.getState();

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        (document.getElementById('jarvis-input') as HTMLInputElement | null)?.focus();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        submit('reset');
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        submit('e-stop');
        return;
      }
      if (e.key === 'Escape') {
        if (st.settingsOpen) {
          st.set('settingsOpen', false);
          return;
        }
        speech.speakStop();
        if (st.listening) speech.stopListening();
        return;
      }
      if (e.code === 'Space' && !typing) {
        e.preventDefault();
        speech.toggleMic();
        return;
      }
      if (typing) return;
      const map: Record<string, string> = {
        s: 'status report',
        d: 'run diagnostics',
        h: 'assume the home pose',
        w: 'assume the wave pose',
        p: 'run the patrol routine',
        m: 'what do you remember',
        r: 'resume',
        '?': 'help',
      };
      const cmd = map[e.key.toLowerCase()];
      if (cmd) {
        e.preventDefault();
        submit(cmd);
      }
    },
    [speech, submit],
  );
}
