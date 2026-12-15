require('./src/env');
const path = require('path');
const express = require('express');
const { analyze, getMode, UserError } = require('./src/analyze');
const sample = require('./src/sample');

const app = express();
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/status', (req, res) => res.json({ mode: getMode() }));
app.get('/api/sample', (req, res) => res.json({ transcript1: sample.T1, transcript2: sample.T2 }));

app.post('/api/analyze', async (req, res) => {
  try {
    res.json(await analyze(req.body?.transcript1, req.body?.transcript2));
  } catch (err) {
    const status = err instanceof UserError ? err.status : 502;
    if (status === 502) console.error(err);
    res.status(status).json({ error: err.message });
  }
});

const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log(`\n  Deposition Contradiction Detector`);
  console.log(`  http://localhost:${port}  (${getMode()} mode)\n`);
});
