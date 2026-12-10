/** Sonidos de las llamadas, generados en el navegador: sin archivo de audio
 *  que cargar ni que pueda faltar sin conexión. Cada uno devuelve cómo
 *  apagarlo. El navegador solo deja sonar si la persona ya interactuó con la
 *  página; si no, falla en silencio. */

interface Tone {
  frequency: number
  /** Cuándo empieza cada pitido dentro de un ciclo y cuánto dura, en segundos. */
  beeps: readonly (readonly [start: number, duration: number])[]
  cycleMs: number
  volume: number
  /** Parejo hasta el final, como un tono de línea, en vez de apagarse como una campanada. */
  sustained: boolean
}

function startTone({ frequency, beeps, cycleMs, volume, sustained }: Tone): () => void {
  const AudioContextClass = window.AudioContext
  if (!AudioContextClass) return () => {}
  let context: AudioContext
  try {
    context = new AudioContextClass()
  } catch {
    return () => {}
  }
  let stopped = false
  const cycle = () => {
    if (stopped) return
    const now = context.currentTime
    for (const [start, duration] of beeps) {
      const oscillator = context.createOscillator()
      const gain = context.createGain()
      oscillator.frequency.value = frequency
      gain.gain.setValueAtTime(0.0001, now + start)
      gain.gain.exponentialRampToValueAtTime(volume, now + start + 0.03)
      if (sustained) gain.gain.setValueAtTime(volume, now + start + duration - 0.05)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + start + duration)
      oscillator.connect(gain).connect(context.destination)
      oscillator.start(now + start)
      oscillator.stop(now + start + duration + 0.02)
    }
  }
  cycle()
  const interval = setInterval(cycle, cycleMs)
  return () => {
    stopped = true
    clearInterval(interval)
    void context.close().catch(() => {})
  }
}

/** Timbre de una llamada entrante. */
export function startRingtone(): () => void {
  return startTone({ frequency: 480, beeps: [[0, 0.4], [0.5, 0.4]], cycleMs: 2_500, volume: 0.15, sustained: false })
}

/** Tono de espera de una llamada saliente: lo que se oye en un teléfono
 *  mientras le suena al otro. Meta no manda ese sonido, y sin él quien llama
 *  no sabía si la llamada había salido. Un pitido largo y más bajo que el
 *  timbre, para no confundirlo con una llamada que entra. */
export function startRingback(): () => void {
  return startTone({ frequency: 425, beeps: [[0, 1]], cycleMs: 4_000, volume: 0.08, sustained: true })
}
