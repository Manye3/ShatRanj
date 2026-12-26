const http = require('node:http');
const https = require('node:https');
const { once } = require('node:events');

// Loopback-only test fixture for a single TLS terminator with a private HTTP upstream.
async function ingress({ host, port, tls }, upstream) {
  function forward(req) {
    return http.request({
      host, port: upstream, method: req.method, path: req.url, agent: false,
      headers: {
        ...req.headers, 'x-forwarded-proto': 'https', 'x-forwarded-for': req.socket.remoteAddress,
      },
    });
  }

  const proxy = https.createServer(tls, (req, res) => {
    const outbound = forward(req);
    outbound.on('response', received => {
      res.writeHead(received.statusCode, received.headers);
      received.on('error', () => res.destroy()).pipe(res);
    });
    outbound.on('error', () => res.destroy());
    res.on('close', () => outbound.destroy());
    req.pipe(outbound);
  });

  proxy.on('upgrade', (req, client, head) => {
    const outbound = forward(req);
    client.on('error', () => client.destroy());
    outbound.on('error', () => client.destroy());
    outbound.on('response', res => { res.resume(); client.destroy(); });
    outbound.on('upgrade', (res, origin, initial) => {
      if (client.destroyed) return origin.destroy();
      origin.on('error', () => origin.destroy());
      origin.on('close', () => client.destroy());
      client.on('close', () => origin.destroy());
      client.write('HTTP/1.1 101 Switching Protocols\r\n');
      for (let i = 0; i < res.rawHeaders.length; i += 2)
        client.write(res.rawHeaders[i] + ': ' + res.rawHeaders[i+1] + '\r\n');
      client.write('\r\n');
      if (initial.length) client.write(initial);
      if (head.length) origin.write(head);
      origin.pipe(client).pipe(origin);
    });
    outbound.end();
  });

  const sockets = new Set();
  proxy.on('connection', socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  proxy.listen(port, host);
  await once(proxy, 'listening');
  return () => new Promise(resolve => {
    proxy.close(resolve);
    for (const socket of sockets) socket.destroy();
  });
}
module.exports = ingress;
