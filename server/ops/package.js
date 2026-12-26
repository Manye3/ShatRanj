const fs = require('node:fs');
const path = require('node:path');
const { fingerprint } = require('../config/release');
const { preflight } = require('../config/preflight');
const root = path.resolve(__dirname,'../..');
const { revision } = preflight({ serveClient:true });
const parent = path.join(root,'dist','releases');
const dest = path.join(parent,revision);
const files = ['server/server.js','server/package.json','server/package-lock.json',
  'shared/engine.mts','shared/bots.json','client/dist/index.html','client/dist/favicon.svg'];
for (const dir of ['config','controllers','game','middleware','models','ops','routes','sockets','training','utils']) {
  const folder = 'server/'+dir;
  for (const name of fs.readdirSync(path.join(root, folder))) {
    if (/^[\w.-]+\.js$/.test(name)) files.push(folder+'/'+name);
  }
}
for (const name of fs.readdirSync(path.join(root,'client/dist/assets'))) {
  if (/^[\w.-]+\.(js|css)$/.test(name)) files.push('client/dist/assets/'+name);
}
fs.mkdirSync(parent,{recursive:true});
const stage = fs.mkdtempSync(path.join(parent,'.pack-'));
try {
  for (const file of files) {
    if (!fs.lstatSync(path.join(root,file)).isFile()) throw Error('Unexpected file type');
    fs.mkdirSync(path.dirname(path.join(stage,file)),{recursive:true});
    fs.copyFileSync(path.join(root,file),path.join(stage,file));
  }
  // Check the packaged files, before installing any dependencies.
  const check = fingerprint(true, stage);
  if (check !== revision) throw Error('Release file list and working tree disagree');
  if (fs.existsSync(dest)) {
    if (fingerprint(true, dest) !== revision)
      throw Error('Existing package was changed. Preserve it and inspect before retrying.');
  } else fs.renameSync(stage,dest);
  console.log('Packaged',revision,'in',path.relative(root,dest),files.length,'files');
} finally {
  fs.rmSync(stage,{recursive:true,force:true});
}
