"use client"

// Browser WebRTC connection to OpenAI Realtime (brief D2), confirmed against
// OpenAI's docs and a live client-secret mint on Dec 3 2026:
//   SDP offer -> POST https://api.openai.com/v1/realtime/calls
//   Authorization: Bearer <ephemeral ek_ secret>, Content-Type: application/sdp
//   events over the "oai-events" data channel.
// Audio plays straight from the remote track and is never recorded (D6).

export type ToolCall = { name: string; call_id: string; arguments: string }

export type RealtimeHandlers = {
  onToolCall: (call: ToolCall) => Promise<unknown> | unknown
  onUserTranscript: (text: string, final: boolean, itemId: string) => void
  onGuideTranscript: (text: string, final: boolean, responseId: string) => void
  /** response.done usage and input-transcription usage, as raw objects. */
  onUsage: (kind: "response" | "transcription", usage: Record<string, unknown>) => void
  onSpeaking: (who: "user" | "guide" | null) => void
  /** The guide's audio finished playing out (WebRTC output buffer drained). */
  onAudioIdle: () => void
  /** The guide's audio started playing (the reply is audible). */
  onAudioStart?: () => void
  onLevel: (level: number) => void
  onError: (message: string) => void
  onClosed: () => void
}

export class RealtimeVoice {
  private pc: RTCPeerConnection | null = null
  private dc: RTCDataChannel | null = null
  private mic: MediaStream | null = null
  private audioEl: HTMLAudioElement | null = null
  private meterStop: (() => void) | null = null
  private guideText = new Map<string, string>()
  private handled = new Set<string>()
  /** Tool outputs were sent during the current response: ask for one reply when it finishes. */
  private replyOwed = false
  private ending = false
  private guideSpeaking = false

  constructor(private h: RealtimeHandlers) {}

  /** Ask for the mic. Call before connect() so the level check can run first. */
  async openMic(): Promise<MediaStream> {
    if (this.mic) return this.mic
    this.mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
    this.startMeter(this.mic)
    return this.mic
  }

  private startMeter(stream: MediaStream) {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    const ctx = new AC()
    const src = ctx.createMediaStreamSource(stream)
    const an = ctx.createAnalyser()
    an.fftSize = 512
    src.connect(an)
    const buf = new Uint8Array(an.fftSize)
    // setInterval, not requestAnimationFrame, so the meter runs in a background tab too.
    const t = window.setInterval(() => {
      an.getByteTimeDomainData(buf)
      let sum = 0
      for (const v of buf) sum += ((v - 128) / 128) ** 2
      this.h.onLevel(Math.min(1, Math.sqrt(sum / buf.length) * 4))
    }, 80)
    this.meterStop = () => {
      window.clearInterval(t)
      void ctx.close()
    }
  }

  async connect(clientSecret: string): Promise<void> {
    const mic = await this.openMic()
    const pc = new RTCPeerConnection()
    this.pc = pc
    this.audioEl = document.createElement("audio")
    this.audioEl.autoplay = true
    pc.ontrack = (e) => {
      if (this.audioEl) this.audioEl.srcObject = e.streams[0]
    }
    for (const track of mic.getAudioTracks()) pc.addTrack(track, mic)
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed" || pc.connectionState === "closed" || pc.connectionState === "disconnected") this.h.onClosed()
    }

    const dc = pc.createDataChannel("oai-events")
    this.dc = dc
    dc.onmessage = (e) => this.onEvent(e.data)

    const offer = await pc.createOffer()
    await pc.setLocalDescription(offer)
    const res = await fetch("https://api.openai.com/v1/realtime/calls", {
      method: "POST",
      body: offer.sdp,
      headers: { Authorization: `Bearer ${clientSecret}`, "Content-Type": "application/sdp" },
    })
    if (!res.ok) throw new Error(`Voice connection failed (${res.status})`)
    await pc.setRemoteDescription({ type: "answer", sdp: await res.text() })
    await new Promise<void>((resolve, reject) => {
      if (dc.readyState === "open") return resolve()
      const timer = window.setTimeout(() => reject(new Error("Voice channel did not open")), 15000)
      dc.onopen = () => {
        window.clearTimeout(timer)
        resolve()
      }
    })
  }

  send(event: Record<string, unknown>) {
    if (this.dc?.readyState === "open") this.dc.send(JSON.stringify(event))
  }

  /** Ask the guide to speak now (first greeting), optionally with a nudge. */
  respond(instructions?: string) {
    this.send(instructions ? { type: "response.create", response: { instructions } } : { type: "response.create" })
  }

  /** A typed reply from the person: interrupts the guide if it is talking,
   *  then goes in as a user message and asks for a reply. */
  sendText(text: string) {
    if (this.guideSpeaking) {
      this.send({ type: "response.cancel" })
      this.send({ type: "output_audio_buffer.clear" })
    }
    this.send({ type: "conversation.item.create", item: { type: "message", role: "user", content: [{ type: "input_text", text }] } })
    this.respond()
  }

  /** Tell the guide something without asking it to reply (the person edited the draft). */
  context(text: string) {
    this.send({ type: "conversation.item.create", item: { type: "message", role: "system", content: [{ type: "input_text", text }] } })
  }

  /** Tell the guide something as a system note, then let it reply. */
  note(text: string) {
    this.send({ type: "conversation.item.create", item: { type: "message", role: "system", content: [{ type: "input_text", text }] } })
    this.respond()
  }

  setMuted(muted: boolean) {
    for (const t of this.mic?.getAudioTracks() ?? []) t.enabled = !muted
    if (this.audioEl) this.audioEl.muted = muted
    if (muted) this.send({ type: "response.cancel" })
  }

  close() {
    this.meterStop?.()
    this.meterStop = null
    try {
      this.dc?.close()
      this.pc?.getSenders().forEach((s) => s.track?.stop())
      this.pc?.close()
    } catch {
      /* already closed */
    }
    this.mic?.getTracks().forEach((t) => t.stop())
    this.mic = null
    this.pc = null
    this.dc = null
    if (this.audioEl) this.audioEl.srcObject = null
  }

  private async onEvent(raw: string) {
    let ev: Record<string, unknown>
    try {
      ev = JSON.parse(raw)
    } catch {
      return
    }
    const type = ev.type as string
    switch (type) {
      case "input_audio_buffer.speech_started":
        this.h.onSpeaking("user")
        break
      case "input_audio_buffer.speech_stopped":
        this.h.onSpeaking(null)
        break
      case "conversation.item.input_audio_transcription.delta":
        this.h.onUserTranscript(String(ev.delta ?? ""), false, String(ev.item_id ?? ""))
        break
      case "conversation.item.input_audio_transcription.completed":
        this.h.onUserTranscript(String(ev.transcript ?? ""), true, String(ev.item_id ?? ""))
        if (ev.usage && typeof ev.usage === "object") this.h.onUsage("transcription", ev.usage as Record<string, unknown>)
        break
      case "response.output_audio_transcript.delta": {
        const id = String(ev.response_id ?? "")
        const next = (this.guideText.get(id) ?? "") + String(ev.delta ?? "")
        this.guideText.set(id, next)
        this.h.onSpeaking("guide")
        this.h.onGuideTranscript(next, false, id)
        break
      }
      case "response.output_audio_transcript.done": {
        const id = String(ev.response_id ?? "")
        const text = typeof ev.transcript === "string" ? ev.transcript : (this.guideText.get(id) ?? "")
        this.guideText.delete(id)
        this.h.onGuideTranscript(text, true, id)
        break
      }
      case "response.function_call_arguments.done":
        await this.runTool({ name: String(ev.name), call_id: String(ev.call_id), arguments: String(ev.arguments ?? "{}") })
        break
      case "response.done": {
        const resp = ev.response as { usage?: Record<string, unknown>; output?: { type?: string; name?: string; call_id?: string; arguments?: string }[] } | undefined
        if (resp?.usage) this.h.onUsage("response", resp.usage)
        // Fallback: a function call seen only on response.done.
        for (const o of resp?.output ?? []) {
          if (o.type === "function_call" && o.call_id && o.name) await this.runTool({ name: o.name, call_id: o.call_id, arguments: o.arguments ?? "{}" })
        }
        this.h.onSpeaking(null)
        if (this.replyOwed && !this.ending) this.respond()
        this.replyOwed = false
        break
      }
      case "output_audio_buffer.started":
        this.guideSpeaking = true
        this.h.onAudioStart?.()
        break
      case "output_audio_buffer.stopped":
      case "output_audio_buffer.cleared":
        this.guideSpeaking = false
        this.h.onAudioIdle()
        break
      case "error": {
        const err = ev.error as { message?: string; code?: string } | undefined
        // A cancel with nothing to cancel is harmless.
        if (err?.code !== "response_cancel_not_active") this.h.onError(err?.message ?? "Voice error")
        break
      }
    }
  }

  private async runTool(call: ToolCall) {
    if (this.handled.has(call.call_id)) return
    this.handled.add(call.call_id)
    let output: unknown
    try {
      output = await this.h.onToolCall(call)
    } catch (e) {
      output = { error: e instanceof Error ? e.message : "Tool failed" }
    }
    this.send({ type: "conversation.item.create", item: { type: "function_call_output", call_id: call.call_id, output: JSON.stringify(output ?? { ok: true }) } })
    if (call.name === "end_session") this.ending = true
    else this.replyOwed = true
  }
}

/** Convert raw usage objects into GuideUsage increments. */
export function usageDelta(kind: "response" | "transcription", u: Record<string, unknown>) {
  const n = (v: unknown) => (typeof v === "number" ? v : 0)
  if (kind === "transcription") {
    return { transcribe_in: n(u.input_tokens), transcribe_out: n(u.output_tokens) }
  }
  const inD = (u.input_token_details ?? {}) as Record<string, unknown>
  const cached = (inD.cached_tokens_details ?? {}) as Record<string, unknown>
  const outD = (u.output_token_details ?? {}) as Record<string, unknown>
  const cachedAudio = n(cached.audio_tokens)
  const cachedText = n(cached.text_tokens)
  return {
    audio_in: Math.max(0, n(inD.audio_tokens) - cachedAudio),
    audio_in_cached: cachedAudio,
    text_in: Math.max(0, n(inD.text_tokens) - cachedText),
    text_in_cached: cachedText,
    audio_out: n(outD.audio_tokens),
    text_out: n(outD.text_tokens),
    responses: 1,
  }
}
