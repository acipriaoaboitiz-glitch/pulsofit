/**
 * Voice notes for the chat: recording with the microphone, and conversion of any audio (recorded, attached or
 * pasted) to a small mono 16 kHz WAV, which every browser can produce and the AI always understands.
 */
export const MAX_AUDIO_SECONDS = 60
const RATE = 16_000

export interface VoiceNote {
  /** WAV as a data URL: used both to play it and to send it */
  url: string
  seconds: number
  /** the original was longer: only the first minute is kept */
  trimmed?: boolean
}

export class MicError extends Error {}

export interface Recording {
  /** 0–1, how loud it sounds right now */
  level: () => number
  stop: () => Promise<Blob>
  cancel: () => void
}

export async function startRecording(): Promise<Recording> {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') throw new MicError('Este navegador no deja grabar audio. Puedes escribirlo o adjuntar un audio.')
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
  } catch (e) {
    const name = (e as { name?: string }).name
    throw new MicError(name === 'NotAllowedError' || name === 'SecurityError' ? 'No tengo permiso para usar el micrófono. Actívalo en los ajustes del navegador.' : 'No encuentro ningún micrófono disponible.')
  }
  const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find((t) => MediaRecorder.isTypeSupported(t))
  const recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined)
  const chunks: Blob[] = []
  recorder.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data)

  const ctx = new AudioContext()
  void ctx.resume().catch(() => {})
  const analyser = ctx.createAnalyser()
  analyser.fftSize = 512
  ctx.createMediaStreamSource(stream).connect(analyser)
  const samples = new Uint8Array(analyser.fftSize)

  // stopping every track turns the phone's microphone indicator off
  const release = () => {
    stream.getTracks().forEach((t) => t.stop())
    void ctx.close().catch(() => {})
  }
  recorder.start()

  return {
    level: () => {
      analyser.getByteTimeDomainData(samples)
      let peak = 0
      for (const s of samples) peak = Math.max(peak, Math.abs(s - 128))
      return Math.min(1, peak / 60)
    },
    stop: () =>
      new Promise<Blob>((resolve) => {
        recorder.onstop = () => {
          release()
          resolve(new Blob(chunks, { type: recorder.mimeType }))
        }
        recorder.stop()
      }),
    cancel: () => {
      recorder.onstop = null
      if (recorder.state !== 'inactive') recorder.stop()
      release()
    },
  }
}

function encodeWav(samples: Float32Array): Blob {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2))
  const text = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(at + i, s.charCodeAt(i))
  }
  text(0, 'RIFF')
  view.setUint32(4, 36 + samples.length * 2, true)
  text(8, 'WAVE')
  text(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, RATE, true)
  view.setUint32(28, RATE * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  text(36, 'data')
  view.setUint32(40, samples.length * 2, true)
  samples.forEach((s, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 0x7fff, true))
  return new Blob([view.buffer], { type: 'audio/wav' })
}

/** Any audio file → voice note (first 60 seconds). Throws with a message ready to show. */
export async function toVoiceNote(source: Blob): Promise<VoiceNote> {
  const ctx = new AudioContext()
  let decoded: AudioBuffer
  try {
    decoded = await ctx.decodeAudioData(await source.arrayBuffer())
  } catch {
    throw new Error('No puedo leer ese audio. Prueba a grabarlo aquí.')
  } finally {
    void ctx.close().catch(() => {})
  }
  const seconds = Math.min(MAX_AUDIO_SECONDS, decoded.duration)
  if (seconds < 0.6) throw new Error('El audio es demasiado corto.')

  const offline = new OfflineAudioContext(1, Math.ceil(seconds * RATE), RATE)
  const node = offline.createBufferSource()
  node.buffer = decoded
  node.connect(offline.destination)
  node.start()
  const samples = (await offline.startRendering()).getChannelData(0)
  if (!samples.some((s) => Math.abs(s) > 0.02)) throw new Error('No se oye nada en el audio. Comprueba el micrófono.')

  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('No se pudo preparar el audio.'))
    reader.readAsDataURL(encodeWav(samples))
  })
  return { url, seconds: Math.round(seconds), trimmed: decoded.duration > MAX_AUDIO_SECONDS + 1 }
}
