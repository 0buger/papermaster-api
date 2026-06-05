const express = require('express');
const cors = require('cors');
const sqlite3 = require('sqlite3').verbose();
const { v4: uuidv4 } = require('uuid');

const app = express();
app.use(cors());
app.use(express.json());

const db = new sqlite3.Database('./licenses.db');
db.serialize(() => {
  db.run(`CREATE TABLE IF NOT EXISTS licenses (
    code TEXT PRIMARY KEY,
    plan TEXT,
    expires_at INTEGER,
    max_devices INTEGER DEFAULT 1,
    status TEXT DEFAULT 'active'
  )`);
  db.run(`CREATE TABLE IF NOT EXISTS devices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    license_code TEXT,
    device_id TEXT,
    last_seen INTEGER
  )`);
});

function generateCode() {
  return uuidv4().replace(/-/g, '').substring(0, 16).toUpperCase();
}

app.post('/api/generate', (req, res) => {
  const { days, maxDevices } = req.body;
  const code = generateCode();
  const expires_at = Date.now() + days * 86400000;
  db.run(`INSERT INTO licenses (code, plan, expires_at, max_devices) VALUES (?, ?, ?, ?)`,
    [code, 'trial', expires_at, maxDevices || 1], (err) => {
      if (err) return res.json({ success: false, error: err.message });
      res.json({ success: true, code });
    });
});

app.post('/api/activate', (req, res) => {
  const { license_code, device_id } = req.body;
  db.get(`SELECT * FROM licenses WHERE code = ? AND status = 'active'`, [license_code], (err, license) => {
    if (err || !license) return res.json({ success: false, message: '激活码无效' });
    if (license.expires_at < Date.now()) return res.json({ success: false, message: '激活码已过期' });
    db.get(`SELECT COUNT(*) as count FROM devices WHERE license_code = ?`, [license_code], (err, row) => {
      if (err) return res.json({ success: false, message: '数据库错误' });
      db.get(`SELECT * FROM devices WHERE license_code = ? AND device_id = ?`, [license_code, device_id], (err, existing) => {
        if (!existing && row.count >= license.max_devices) {
          return res.json({ success: false, message: '设备数已达上限' });
        }
        if (existing) {
          db.run(`UPDATE devices SET last_seen = ? WHERE license_code = ? AND device_id = ?`, [Date.now(), license_code, device_id]);
        } else {
          db.run(`INSERT INTO devices (license_code, device_id, last_seen) VALUES (?, ?, ?)`, [license_code, device_id, Date.now()]);
        }
        const remainingDays = Math.ceil((license.expires_at - Date.now()) / 86400000);
        res.json({ success: true, remaining_days: remainingDays, expires_at: license.expires_at });
      });
    });
  });
});

app.post('/api/check', (req, res) => {
  const { license_code, device_id } = req.body;
  db.get(`SELECT * FROM licenses WHERE code = ? AND status = 'active'`, [license_code], (err, license) => {
    if (err || !license) return res.json({ success: false });
    if (license.expires_at < Date.now()) return res.json({ success: false });
    db.run(`UPDATE devices SET last_seen = ? WHERE license_code = ? AND device_id = ?`, [Date.now(), license_code, device_id]);
    res.json({ success: true, expires_at: license.expires_at });
  });
});

app.get('/admin', (req, res) => {
  res.send(`
    <!DOCTYPE html>
    <html>
    <head><title>PaperMaster 激活码管理</title></head>
    <body>
      <h2>生成激活码</h2>
      <input type="number" id="days" placeholder="天数" value="30">
      <input type="number" id="devices" placeholder="设备数" value="1">
      <button onclick="generate()">生成</button>
      <pre id="result"></pre>
      <script>
        async function generate() {
          const days = document.getElementById('days').value;
          const maxDevices = document.getElementById('devices').value;
          const res = await fetch('/api/generate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ days: parseInt(days), maxDevices: parseInt(maxDevices) })
          });
          const data = await res.json();
          if (data.success) document.getElementById('result').innerText = '激活码：' + data.code;
          else document.getElementById('result').innerText = '错误：' + data.error;
        }
      </script>
    </body>
    </html>
  `);
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
