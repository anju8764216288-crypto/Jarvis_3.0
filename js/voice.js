/**
 * J.A.R.V.I.S. 3.0 — Web Speech API wrapper with configurable TTS rate/pitch
 * and live listening / speaking state callbacks.
 */

export function isVoiceInputSupported() {
  return typeof window !== 'undefined' && Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
}

export function isSpeechOutputSupported() {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

export function createVoiceRecognizer({ lang = 'en-IN', onResult, onInterim, onStart, onEnd, onError }) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return null;

  const recognition = new SR();
  recognition.lang = lang;
  recognition.continuous = false;
  recognition.interimResults = true;

  recognition.onstart = () => onStart?.();
  recognition.onend = () => onEnd?.();
  recognition.onerror = (e) => onError?.(e?.error || 'voice-error');
  recognition.onresult = (event) => {
    let interim = '';
    let finalText = '';
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const transcript = event.results[i][0].transcript;
      if (event.results[i].isFinal) finalText += transcript;
      else interim += transcript;
    }
    if (interim) onInterim?.(interim);
    if (finalText.trim()) onResult?.(finalText.trim());
  };

  return recognition;
}

let speakingCallbacks = { onStart: null, onEnd: null };
export function setSpeakingCallbacks({ onStart, onEnd }) {
  speakingCallbacks = { onStart, onEnd };
}

export function speakText(text, lang = 'en-IN', { rate = 1.0, pitch = 1.0 } = {}) {
  if (!isSpeechOutputSupported()) return;
  window.speechSynthesis.cancel();
  const clean = String(text || '')
    .replace(/```[\s\S]*?```/g, 'Code block omitted.')
    .replace(/[*_`>#\[\]()~|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 750);
  if (!clean) return;
  const utter = new SpeechSynthesisUtterance(clean);
  utter.lang = lang;
  utter.rate = Math.min(1.6, Math.max(0.7, Number(rate) || 1.0));
  utter.pitch = Math.min(1.5, Math.max(0.6, Number(pitch) || 1.0));
  utter.onstart = () => speakingCallbacks.onStart?.();
  utter.onend = () => speakingCallbacks.onEnd?.();
  utter.onerror = () => speakingCallbacks.onEnd?.();
  window.speechSynthesis.speak(utter);
}

export function stopSpeaking() {
  if (!isSpeechOutputSupported()) return;
  window.speechSynthesis.cancel();
  speakingCallbacks.onEnd?.();
}

export function isSpeaking() {
  return isSpeechOutputSupported() && window.speechSynthesis.speaking;
}
