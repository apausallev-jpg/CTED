// ============================================================
// src/utils/liveBus.js — In-process pub/sub for real-time SSE
// ============================================================
'use strict';

const { EventEmitter } = require('events');

const liveBus = new EventEmitter();
liveBus.setMaxListeners(100);

function broadcastLive(event, payload) {
  liveBus.emit('live', {
    event,
    payload,
    timestamp: new Date().toISOString(),
  });
}

module.exports = { liveBus, broadcastLive };
