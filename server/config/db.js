const mongoose = require('mongoose');

// Build indexes only after connecting, including after an in-process restart.
mongoose.set('autoCreate', false);
mongoose.set('autoIndex', false);

async function connectDB(uri, production) {
  if (!uri) return false;
  await mongoose.connect(uri, { bufferCommands: false, serverSelectionTimeoutMS: 5000, socketTimeoutMS: 12000 });
  const hello = await mongoose.connection.db.admin().command({ hello: 1 });
  const transactions = Boolean(hello.setName || hello.msg === 'isdbgrid');
  if (production && !transactions) throw Error('Rated production play requires a MongoDB replica set');
  await Promise.all(Object.values(mongoose.models).map(model => model.createIndexes()));
  return transactions;
}
module.exports = connectDB;
