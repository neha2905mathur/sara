'use strict';
// Setup token nikaalo: node tools/setup-token.js <epoch>
// SARA_SETUP_TOKEN env me hona chahiye. epoch 'r0' = seedha env token.
const crypto = require('crypto');
const epoch = (process.argv[2] || 'r0').trim();
const raw = (process.env.SARA_SETUP_TOKEN || '').trim();
if (!raw) { console.error('SARA_SETUP_TOKEN set karo'); process.exit(1); }
if (epoch === 'r0') { console.log(raw); process.exit(0); }
console.log(crypto.createHmac('sha256', raw).update('sara-setup|' + epoch).digest('hex').slice(0, 32));
