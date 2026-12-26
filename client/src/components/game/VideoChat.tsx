import { useEffect, useRef, useState } from 'react'
import type { Socket } from 'socket.io-client'
import { request } from '@/lib/socket'

type Signal = { kind: 'invite' | 'accept' | 'end' }
  | { kind: 'sdp'; sdp: RTCSessionDescriptionInit }
  | { kind: 'ice'; candidate: RTCIceCandidateInit }
type Phase = 'idle' | 'ringing' | 'incoming' | 'connecting' | 'connected'
type Props = { socket: Socket; roomId: string; round: string }

export default function VideoChat({ socket, roomId, round }: Props) {
  const local = useRef<HTMLVideoElement>(null)
  const remote = useRef<HTMLVideoElement>(null)
  const controls = useRef<{ send: (s: Signal) => void; end: () => void } | null>(null)
  const [phase, setPhase] = useState<Phase>('idle')
  const [error, setError] = useState('')
  const [video, setVideo] = useState(true)
  const [audio, setAudio] = useState(true)

  useEffect(() => {
    let pc: RTCPeerConnection | null = null
    let stream: MediaStream | null = null
    let pending: RTCIceCandidateInit[] = []
    let version = 0
    let disposed = false
    let stage: Phase = 'idle'
    let timeout: number | undefined

    function show(next: Phase) {
      stage = next
      if (!disposed) setPhase(next)
    }
    function end(notify: boolean, message = '') {
      version++
      clearTimeout(timeout)
      if (notify && socket.connected && stage !== 'idle') socket.emit('signal', { roomId, round, data: { kind: 'end' } })
      const old = pc
      pc = null
      old?.close()
      stream?.getTracks().forEach(t => t.stop())
      stream = null
      pending = []
      if (local.current) local.current.srcObject = null
      if (remote.current) remote.current.srcObject = null
      show('idle')
      if (!disposed) {
        setError(message)
        setVideo(true)
        setAudio(true)
      }
    }

    async function send(data: Signal) {
      const attempt = version
      const reply = await request(socket, 'signal', { roomId, round, data })
      if (!disposed && version === attempt && !reply.ok) end(true, reply.message || 'Call unavailable')
    }

    async function init() {
      const attempt = version
      if (typeof RTCPeerConnection !== 'function' || !navigator.mediaDevices?.getUserMedia) {
        end(true, 'Video calls are unavailable in this browser. You can keep playing.')
        return
      }
      show('connecting')
      clearTimeout(timeout)
      timeout = window.setTimeout(() => end(true, 'Could not connect the call.'), 25000)
      const media = await navigator.mediaDevices.getUserMedia({ audio: true, video: true })
      if (disposed || version !== attempt) {
        media.getTracks().forEach(t => t.stop())
        return
      }
      stream = media
      if (local.current) local.current.srcObject = stream
      const reply = await request(socket, 'callRelay', { roomId, round })
      if (disposed || version !== attempt) return
      if (!reply.ok) {
        end(true, reply.message || 'Call unavailable')
        return
      }
      const iceServers: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }]
      if (reply.relay) iceServers.push(reply.relay)
      const peer = new RTCPeerConnection({ iceServers })
      pc = peer
      peer.ontrack = event => {
        if (pc === peer && remote.current) remote.current.srcObject = event.streams[0]
      }
      peer.onicecandidate = ({ candidate }) => {
        if (candidate && pc === peer) void send({ kind: 'ice', candidate: candidate.toJSON() })
      }
      peer.onconnectionstatechange = () => {
        if (pc !== peer) return
        if (peer.connectionState === 'connected') {
          clearTimeout(timeout)
          show('connected')
        } else if (peer.connectionState === 'failed') end(true, 'Connection failed')
      }
      stream.getTracks().forEach(track => peer.addTrack(track, media))
      return peer
    }

    async function process(data: Signal) {
      if (data.kind === 'invite') {
        if (stage === 'idle') { show('incoming'); setError('') }
      } else if (data.kind === 'end') {
        if (stage !== 'idle') end(false, stage === 'ringing' ? 'No answer. You can try again.' : 'Call ended.')
      }
      else if (data.kind === 'accept' && stage === 'ringing') {
        const peer = await init()
        if (!peer) return
        await peer.setLocalDescription(await peer.createOffer())
        if (pc === peer && peer.localDescription) await send({ kind: 'sdp', sdp: peer.localDescription })
      } else if (data.kind === 'sdp' && pc) {
        const peer = pc
        await peer.setRemoteDescription(data.sdp)
        for (const candidate of pending.splice(0)) await peer.addIceCandidate(candidate)
        if (data.sdp.type === 'offer') {
          await peer.setLocalDescription(await peer.createAnswer())
          if (pc === peer && peer.localDescription) await send({ kind: 'sdp', sdp: peer.localDescription })
        }
      } else if (data.kind === 'ice' && pc) {
        if (pc.remoteDescription) await pc.addIceCandidate(data.candidate)
        else pending.push(data.candidate)
      }
    }

    function failure(attempt: number) {
      return (reason: unknown) => {
        if (disposed || version !== attempt) return
        const denied = reason instanceof DOMException && ['NotAllowedError', 'NotFoundError', 'NotReadableError'].includes(reason.name)
        end(true, denied ? 'Check camera and microphone permissions or device availability.' : 'Call unavailable. Please retry.')
      }
    }
    const onSignal = (msg: { roomId: string; round: string; data: Signal }) => {
      if (roomId === msg.roomId && round === msg.round) void process(msg.data).catch(failure(version))
    }
    controls.current = {
      end: () => end(true),
      send: data => {
        if (data.kind === 'invite') {
          setError('')
          show('ringing')
          void send(data)
        } else if (data.kind === 'accept' && stage === 'incoming') {
          void init().then(peer => { if (peer) void send(data) }).catch(failure(version))
        }
      },
    }
    const stop = () => end(true)
    const disconnected = () => {
      if (stage !== 'idle') end(false, 'Call stopped. Reconnect to try again.')
    }
    socket.on('disconnect', disconnected)
    socket.on('signal', onSignal)
    window.addEventListener('pagehide', stop)
    return () => {
      disposed = true
      socket.off('disconnect', disconnected)
      socket.off('signal', onSignal)
      window.removeEventListener('pagehide', stop)
      controls.current = null
      end(true)
    }
  }, [socket, roomId, round])

  function toggle(kind: 'audio' | 'video') {
    const stream = local.current?.srcObject as MediaStream | null
    const enabled = kind === 'audio' ? !audio : !video
    stream?.getTracks().filter(t => t.kind === kind).forEach(t => { t.enabled = enabled })
    if (kind === 'audio') setAudio(enabled)
    else setVideo(enabled)
  }

  return (
    <div className="bg-dark-card rounded-lg p-3 space-y-3">
      <p className="text-sm" role="status">{error || ({
        idle: 'Both players must open Video before a call.',
        incoming: 'Incoming video call. Accept to share camera and microphone.',
        ringing: 'Waiting for your opponent…', connecting: 'Connecting…', connected: 'Call in progress',
      })[phase]}</p>
      <div className="grid grid-cols-2 gap-2">
        <video ref={local} autoPlay muted playsInline className="w-full aspect-video bg-black rounded" />
        <video ref={remote} autoPlay playsInline className="w-full aspect-video bg-black rounded" />
      </div>
      <div className="flex flex-wrap gap-3 text-sm text-gold">
        {phase === 'idle' && <button onClick={() => controls.current?.send({ kind: 'invite' })}>Start Call</button>}
        {phase === 'incoming' && <button onClick={() => controls.current?.send({ kind: 'accept' })}>Accept call</button>}
        {phase === 'connected' && <>
          <button onClick={() => toggle('video')}>{video ? 'Camera off' : 'Camera on'}</button>
          <button onClick={() => toggle('audio')}>{audio ? 'Mute' : 'Unmute'}</button>
        </>}
        {phase !== 'idle' && <button className="text-red-300" onClick={() => controls.current?.end()}>
          {phase === 'incoming' ? 'Decline' : 'End call'}
        </button>}
      </div>
    </div>
  )
}
