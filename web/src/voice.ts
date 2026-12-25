import { useEffect, useRef, useState } from "react";

const Recognition = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
/** Chrome, Edge and Safari can listen. Elsewhere the microphone is not shown. */
export const canListen = Boolean(Recognition);

const PROBLEMS: Record<string, string> = {
  "not-allowed": "Allow the microphone in your browser to talk to Genie.",
  "service-not-allowed": "This browser does not allow voice input here.",
  "audio-capture": "No microphone was found.",
  "no-speech": "I did not hear anything. Tap the microphone and try again.",
  network: "Voice needs an internet connection. You can type instead.",
};

export function stopSpeaking() {
  window.speechSynthesis?.cancel();
}

export function speak(text: string) {
  if (!window.speechSynthesis) return;
  stopSpeaking();
  const words = text
    .replace(/\*\*/g, "")
    .replace(/₹\s?(\d+)/g, "$1 rupees")
    .replace(/\p{Extended_Pictographic}/gu, "");
  const speech = new SpeechSynthesisUtterance(words);
  speech.lang = "en-IN";
  const voice = speechSynthesis.getVoices().find((v) => v.lang.replace("_", "-") === "en-IN");
  if (voice) speech.voice = voice;
  speechSynthesis.speak(speech);
}

/** One sentence at a time: listens, shows the words as they come, then hands over the final text. */
export function useVoice(onHeard: (text: string) => void, onProblem: (message: string) => void) {
  const [listening, setListening] = useState(false);
  const [partial, setPartial] = useState("");
  const active = useRef<any>(null);
  useEffect(
    () => () => {
      active.current?.abort();
      stopSpeaking();
    },
    [],
  );

  function toggle() {
    if (active.current) return active.current.stop();
    // Otherwise the microphone would hear Genie itself say "reply yes".
    stopSpeaking();
    const recognition = new Recognition();
    // Indian English writes Hinglish in Latin letters, which is what Genie reads.
    recognition.lang = "en-IN";
    recognition.interimResults = true;
    let heard = "";
    recognition.onresult = (event: any) => {
      const results = [...event.results];
      setPartial(results.map((r) => r[0].transcript).join(""));
      heard = results.filter((r) => r.isFinal).map((r) => r[0].transcript).join("");
    };
    recognition.onerror = (event: any) => {
      if (event.error !== "aborted") onProblem(PROBLEMS[event.error] ?? "Voice input stopped. Please try again.");
    };
    recognition.onend = () => {
      active.current = null;
      setListening(false);
      setPartial("");
      if (heard.trim()) onHeard(heard.trim());
    };
    active.current = recognition;
    setListening(true);
    recognition.start();
  }

  return { listening, partial, toggle };
}
