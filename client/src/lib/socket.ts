import { ensureAwake } from './availability'
import { serverOrigin } from './origin'
import { io, Socket } from 'socket.io-client'

let socket: Socket | null = null
export function getSocket(): Socket {
  if (!socket) {
    socket = io(serverOrigin, {
      withCredentials: true, autoConnect: false, timeout: 8000,
    })
  }
  return socket
}

export function disconnectSocket() {
  socket?.disconnect()
  socket = null
}

export type Reply = { ok: boolean; message?: string; roomId?: string; resume?: string; relay?: RTCIceServer }
export async function request(socket: Socket, name: string, body: object): Promise<Reply> {
  if (!socket.connected) return { ok: false, message: 'Reconnecting. Please try again.' }
  try {
    return await socket.timeout(9000).emitWithAck(name, body)
  } catch {
    return { ok: false, message: 'The server did not confirm your request. Reconnect to check the game.' }
  }
}

export async function connect(socket: Socket): Promise<void> {
  if (socket.connected) return
  await ensureAwake()
  if (socket.connected) return
  return new Promise<void>((resolve, reject) => {
    function clear() {
      socket.off('connect', success)
      socket.off('connect_error', failure)
    }
    function success() { clear(); resolve() }
    function failure(error: Error) { clear(); reject(error) }
    socket.once('connect', success)
    socket.once('connect_error', failure)
    socket.connect()
  })
}
