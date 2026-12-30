import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { actions, useStore } from '../state/store';
import { memory } from '../core/memory';

/* eslint-disable @typescript-eslint/no-explicit-any */
type SR = any;

interface SpeechOpts {
  onCommand: (text: string, viaWake: boolean) => void;
}

const WAKE = /\b(jarvis|jervis|java is|harvest|service|superman|davis|javis|marvis|servants)\b/i;

function preferredVoice(list: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  if (!list.length) return null;
  const uri = memory.prefs().voiceURI;
  if (uri) {
    const exact = list.find((v) => v.voiceURI === uri);
    if (exact) return exact;
  }
  const british = list.filter((v) => /^en[-_]GB/i.test(v.lang));
  const rank = (v: SpeechSynthesisVoice) => {
    let s = 0;
    if (/google/i.test(v.name)) s += 3;
    if (/daniel|george|arthur|oliver|ryan|male|stephen/i.test(v.name)) s += 4;
    if (/female|zira|susan|kate|serena|moira|tessa|samantha/i.test(v.name)) s -= 3;
    if (british.includes(v)) s += 3;
    if (/natural|neural|premium|enhanced/i.test(v.name)) s += 2;
    return s;
  };
  return [...list].sort((a, b) => rank(b) - rank(a))[0];
}

/**
 * Voice I/O. Recognition uses the Web Speech API (Chrome/Edge/Safari); synthesis
 * uses the platform voice list, biased toward a British male timbre so replies
 * read as J.A.R.V.I.S. rather than a generic assistant.
 */
export function useSpeech({ onCommand }: SpeechOpts) {
  const supported = useMemo(
    () => typeof window !== 'undefined' && Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition),
    [],
  );
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const recRef = useRef<SR | null>(null);
  const wakeRef = useRef<SR | null>(null);
  const wakeOn = useRef(false);
  const currentUtter = useRef<SpeechSynthesisUtterance | null>(null);
  const cmdCb = useRef(onCommand);
  cmdCb.current = onCommand;

  useEffect(() => {
    actions.setMicReady(supported);
    if (!('speechSynthesis' in window)) return;
    const load = () => setVoices(window.speechSynthesis.getVoices());
    load();
    window.speechSynthesis.onvoiceschanged = load;
    return () => {
      window.speechSynthesis.onvoiceschanged = null;
    };
  }, [supported]);

  const stopWake = useCallback(() => {
    wakeOn.current = false;
    try {
      wakeRef.current?.stop();
    } catch {
      /* noop */
    }
    wakeRef.current = null;
  }, []);

  const startWake = useCallback(() => {
    if (!supported || wakeOn.current) return;
    const Ctor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    const rec: SR = new Ctor();
    rec.lang = memory.prefs().wakeWord ? 'en-GB' : 'en-US';
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (e: any) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const text = e.results[i][0].transcript as string;
        if (WAKE.test(text)) {
          actions.setInterim('');
          stopWake();
          startListening(true);
          return;
        }
      }
    };
    rec.onerror = (e: any) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        actions.setMicReady(false);
        stopWake();
      }
    };
    rec.onend = () => {
      if (wakeOn.current) setTimeout(() => startWake(), 350);
    };
    wakeOn.current = true;
    wakeRef.current = rec;
    try {
      rec.start();
    } catch {
      /* already started */
    }
  }, [supported, stopWake]);

  const recRefStart = useCallback(
    (fromWake: boolean) => {
      if (!supported) return;
      try {
        recRef.current?.stop();
      } catch {
        /* noop */
      }
      const Ctor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      const rec: SR = new Ctor();
      rec.lang = 'en-US';
      rec.continuous = false;
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      let finalText = '';
      rec.onresult = (e: any) => {
        let interim = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i];
          if (r.isFinal) finalText += r[0].transcript;
          else interim += r[0].transcript;
        }
        actions.setInterim(interim || finalText);
      };
      rec.onend = () => {
        actions.setListening(false);
        actions.setInterim('');
        const clean = finalText.trim();
        if (clean) cmdCb.current(clean, fromWake);
        if (memory.prefs().wakeWord) startWake();
      };
      rec.onerror = (e: any) => {
        actions.setListening(false);
        actions.setInterim('');
        if (e.error === 'not-allowed') actions.setMicReady(false);
        if (memory.prefs().wakeWord) startWake();
      };
      recRef.current = rec;
      actions.setListening(true);
      speakStop();
      try {
        rec.start();
      } catch {
        actions.setListening(false);
      }
    },
    [supported, startWake],
  );

  const startListening = useCallback(
    (fromWake = false) => {
      speakStop();
      recRefStart(fromWake);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [recRefStart],
  );

  const stopListening = useCallback(() => {
    try {
      recRef.current?.stop();
    } catch {
      /* noop */
    }
    actions.setListening(false);
  }, []);

  const toggleMic = useCallback(() => {
    if (useStore.getState().listening) stopListening();
    else startListening(false);
  }, [startListening, stopListening]);

  const speak = useCallback(
    (text: string) => {
      if (!('speechSynthesis' in window) || !text) return;
      const prefs = memory.prefs();
      if (!prefs.autoSpeak) return;
      speakStop();
      const u = new SpeechSynthesisUtterance(text.replace(/[*_`#]/g, ''));
      const v = preferredVoice(window.speechSynthesis.getVoices());
      if (v) u.voice = v;
      u.rate = prefs.rate;
      u.pitch = prefs.pitch;
      u.volume = prefs.volume;
      u.onstart = () => actions.setSpeaking(true);
      u.onend = () => actions.setSpeaking(false);
      u.onerror = () => actions.setSpeaking(false);
      currentUtter.current = u;
      window.speechSynthesis.speak(u);
    },
    [],
  );

  const speakStop = useCallback(() => {
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    actions.setSpeaking(false);
    currentUtter.current = null;
  }, []);

  useEffect(() => {
    if (memory.prefs().wakeWord && supported) startWake();
    return () => {
      stopWake();
      speakStop();
    };
  }, [supported, startWake, stopWake, speakStop]);

  const setWakeEnabled = useCallback(
    (on: boolean) => {
      memory.setPrefs({ wakeWord: on });
      if (on) startWake();
      else stopWake();
    },
    [startWake, stopWake],
  );

  return {
    speak,
    speakStop,
    startListening,
    stopListening,
    toggleMic,
    supported,
    voices,
    setWakeEnabled,
    currentVoice: preferredVoice(voices)?.name ?? 'system default',
  };
}
