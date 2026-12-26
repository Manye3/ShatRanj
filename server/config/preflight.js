const { X509Certificate } = require('node:crypto');
const { createSecureContext } = require('node:tls');
const { isIP } = require('node:net');
const { readFileSync, existsSync } = require('node:fs');
const { join } = require('node:path');
const { fingerprint } = require('./release');

function checkCertificate(tls, origin) {
  createSecureContext(tls);
  const cert = new X509Certificate(tls.cert);
  const host = new URL(origin).hostname.replace(/^\[|\]$/g, '');
  const valid = isIP(host) ? cert.checkIP(host) : cert.checkHost(host);
  if (!valid || cert.validFromDate > new Date() || cert.validToDate <= new Date())
    throw Error('The server certificate is expired, not yet valid or does not cover CLIENT_URL');
  return Math.floor((cert.validToDate.getTime() - Date.now()) / 86400000);
}

function preflight(config, expected) {
  const revision = fingerprint(config.serveClient);
  if (expected && revision !== expected) throw Error('Unexpected application revision');
  let certificateDays;
  if (config.production && config.tls) certificateDays = checkCertificate(config.tls, config.client);
  if (config.serveClient) {
    const dist = join(__dirname,'../../client/dist');
    const entry = readFileSync(join(dist,'index.html'),'utf8');
    const assets = Array.from(entry.matchAll(/(?:href|src)="(\/assets\/[\w.-]+)"/g), m=>m[1]);
    if (!assets.some(asset=>asset.endsWith('.js')) || assets.some(asset=>!existsSync(join(dist,asset))))
      throw Error('Missing client assets. Rebuild before starting');
  }
  return { revision, certificateDays };
}
module.exports = { preflight, checkCertificate };
