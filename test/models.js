'use strict';
// List models that support the Live API (bidiGenerateContent) for this key.
const key = process.env.GEMINI_API_KEY || '';
const version = process.env.GEMINI_API_VERSION || 'v1beta';
(async () => {
  const r = await fetch('https://generativelanguage.googleapis.com/' + version + '/models?pageSize=200&key=' + encodeURIComponent(key));
  const j = await r.json();
  if (!r.ok) { console.log('HTTP', r.status, JSON.stringify(j).slice(0, 500)); process.exit(1); }
  const models = (j.models || []).map(m => ({ name: m.name, methods: m.supportedGenerationMethods || [], input: m.inputTokenLimit, output: m.outputTokenLimit }));
  const live = models.filter(m => m.methods.includes('bidiGenerateContent'));
  console.log('total models:', models.length);
  console.log('live-capable:', JSON.stringify(live, null, 2));
  console.log('all:', models.map(m => m.name + ' [' + m.methods.join(',') + ']').join('\n'));
})();
