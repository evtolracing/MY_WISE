import { useState, useRef, useCallback, useEffect } from 'react'

// ─── Speech Recognition (STT) ──────────────────────────────────────────────
const SpeechRecognition =
  typeof window !== 'undefined'
    ? window.SpeechRecognition || window.webkitSpeechRecognition
    : null

/**
 * useVoiceInput – push-to-talk or toggle-to-talk speech recognition.
 * Returns { listening, transcript, startListening, stopListening, supported }
 */
export function useVoiceInput({ onResult, continuous = true, lang = 'en-US' } = {}) {
  const [listening, setListening]   = useState(false)
  const [transcript, setTranscript] = useState('')
  const recognitionRef              = useRef(null)
  const supported                   = !!SpeechRecognition

  // Build / reuse a SpeechRecognition instance
  const getRecognition = useCallback(() => {
    if (recognitionRef.current) return recognitionRef.current
    if (!SpeechRecognition) return null

    const recognition        = new SpeechRecognition()
    recognition.continuous   = continuous
    recognition.interimResults = true
    recognition.lang         = lang
    recognition.maxAlternatives = 1

    recognition.onresult = (e) => {
      let interim = ''
      let final   = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript
        if (e.results[i].isFinal) final += t
        else interim += t
      }
      const current = final || interim
      setTranscript(current)
      if (final && onResult) onResult(final)
    }

    recognition.onerror = (e) => {
      console.warn('[Voice] recognition error:', e.error)
      // "aborted" is expected when we call stop()
      if (e.error !== 'aborted') setListening(false)
    }

    recognition.onend = () => {
      setListening(false)
    }

    recognitionRef.current = recognition
    return recognition
  }, [continuous, lang, onResult])

  const startListening = useCallback(() => {
    const r = getRecognition()
    if (!r) return
    setTranscript('')
    try { r.start() } catch { /* already started */ }
    setListening(true)
  }, [getRecognition])

  const stopListening = useCallback(() => {
    recognitionRef.current?.stop()
    setListening(false)
  }, [])

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      recognitionRef.current?.abort()
      recognitionRef.current = null
    }
  }, [])

  return { listening, transcript, startListening, stopListening, supported }
}


// ─── Text-to-Speech (TTS) ──────────────────────────────────────────────────
const synth = typeof window !== 'undefined' ? window.speechSynthesis : null

/**
 * useTextToSpeech – speak any text aloud using the Web Speech API.
 * Returns { speak, stop, speaking, supported }
 */
export function useTextToSpeech({ rate = 1, pitch = 1, lang = 'en-US' } = {}) {
  const [speaking, setSpeaking] = useState(false)
  const utteranceRef            = useRef(null)
  const supported               = !!synth

  const speak = useCallback((text) => {
    if (!synth || !text) return
    // Cancel any current speech
    synth.cancel()

    // Strip markdown formatting for cleaner speech
    const clean = text
      .replace(/#{1,6}\s/g, '')          // headings
      .replace(/\*\*(.+?)\*\*/g, '$1')   // bold
      .replace(/\*(.+?)\*/g, '$1')       // italic
      .replace(/`(.+?)`/g, '$1')         // inline code
      .replace(/```[\s\S]*?```/g, '')    // code blocks
      .replace(/^\s*[-*]\s/gm, '')       // bullets
      .replace(/\[(.+?)\]\(.+?\)/g, '$1') // links
      .trim()

    const utterance   = new SpeechSynthesisUtterance(clean)
    utterance.rate    = rate
    utterance.pitch   = pitch
    utterance.lang    = lang

    // Pick a good voice (prefer a natural-sounding one)
    const voices = synth.getVoices()
    const preferred = voices.find(
      (v) => v.lang.startsWith('en') && (v.name.includes('Natural') || v.name.includes('Google') || v.name.includes('Samantha'))
    ) || voices.find((v) => v.lang.startsWith('en'))
    if (preferred) utterance.voice = preferred

    utterance.onstart = () => setSpeaking(true)
    utterance.onend   = () => setSpeaking(false)
    utterance.onerror = () => setSpeaking(false)

    utteranceRef.current = utterance
    synth.speak(utterance)
  }, [rate, pitch, lang])

  const stop = useCallback(() => {
    synth?.cancel()
    setSpeaking(false)
  }, [])

  // Cleanup
  useEffect(() => {
    return () => synth?.cancel()
  }, [])

  return { speak, stop, speaking, supported }
}
