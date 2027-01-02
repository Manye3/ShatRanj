const mongoose = require('mongoose');
const { Schema } = mongoose;

const item = new Schema({
  game: { type:Schema.Types.ObjectId, required:true, ref:'Game' },
  status: { type:String, enum:['queued','running','retrying','completed','failed'], default:'queued' },
  attempts: { type:Number, default:0 },
  nextAt: Date, reason: String, durationMs: Number,
}, { _id:false });

// One document freezes the accepted set of games and owns one admission slot.
// Only a single item in a scan may be running. No PGNs or answers are copied.
const scan = new Schema({
  player: { type:Schema.Types.ObjectId, required:true, ref:'User' },
  analysisVersion: { type:Number, required:true },
  items: { type:[item], validate:v=>v.length > 0 && v.length <= 3 },
  active: { type:Boolean, default:true },
  slot: { type:Number, min:0, max:7 },
  status: { type:String, enum:['queued','running','retrying','completed','partial','failed'], default:'queued' },
  turnAt: { type:Date, default:Date.now },
  availableAt: { type:Date, default:Date.now },
  token: String, lastStartedAt: Date, finishedAt: Date,
  revision: { type:Number, default:0 },
}, { timestamps:true, versionKey:false, writeConcern:{w:'majority',j:true} });

const reserved = { unique:true, partialFilterExpression:{active:true} };
scan.index({player:1}, reserved);
scan.index({slot:1}, reserved);
scan.index({player:1,analysisVersion:1,'items.game':1}, {unique:true});
scan.index({active:1,turnAt:1,_id:1});
scan.index({player:1,active:-1,updatedAt:-1,_id:-1});
module.exports = mongoose.model('Scan',scan);
