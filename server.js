require('dotenv').config();
const express = require('express');
const session = require('express-session');
const path = require('path');
const bcrypt = require('bcryptjs');
const QRCode = require('qrcode');
const { initDB, getDB } = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;

// --- 配置 ---
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

// --- Session (MemoryStore, 重启后需重新登录) ---
app.use(session({
  secret: process.env.SESSION_SECRET || 'jiuxiang-gonghui-secret-2026',
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 24 * 60 * 60 * 1000 } // 24小时
}));

// --- 数据库句柄快捷访问 ---
let DB;

// --- 路由中间件 ---
function requireAdmin(req, res, next) {
  if (req.session && req.session.adminId) return next();
  res.redirect('/admin/login');
}

// =================== 公开页面 ===================

// 首页
app.get('/', (req, res) => {
  const categories = DB.prepare('SELECT * FROM categories ORDER BY sort_order').all();
  const baseUrl = `${req.protocol}://${req.get('host')}`;
  res.render('index', { categories, baseUrl });
});

// 提交页面
app.get('/submit', (req, res) => {
  const categories = DB.prepare('SELECT * FROM categories ORDER BY sort_order').all();
  res.render('submit', { categories, success: null, error: null });
});

// 提交处理
app.post('/submit', (req, res) => {
  const { category_id, title, content, nickname, phone } = req.body;

  if (!title || !content) {
    const categories = DB.prepare('SELECT * FROM categories ORDER BY sort_order').all();
    return res.render('submit', { categories, success: null, error: '请填写建议标题和内容' });
  }

  DB.prepare(`
    INSERT INTO suggestions (category_id, title, content, nickname, phone)
    VALUES (?, ?, ?, ?, ?)
  `).run(category_id || null, title.trim(), content.trim(), (nickname || '').trim(), (phone || '').trim());

  DB.save(); // 持久化

  const categories = DB.prepare('SELECT * FROM categories ORDER BY sort_order').all();
  const lastId = DB.prepare('SELECT id FROM suggestions ORDER BY id DESC LIMIT 1').get();
  res.render('submit', { categories, success: lastId.id, error: null });
});

// 查询页面 - 职工查回复
app.get('/status', (req, res) => {
  res.render('status', { suggestion: null, error: null, searched: false });
});

// 查询处理
app.post('/status', (req, res) => {
  const { query_type, query_value } = req.body;

  if (!query_value) {
    return res.render('status', { suggestion: null, error: '请输入查询条件', searched: false });
  }

  let suggestion = null;
  if (query_type === 'id') {
    suggestion = DB.prepare(`
      SELECT s.*, c.name as category_name
      FROM suggestions s
      LEFT JOIN categories c ON s.category_id = c.id
      WHERE s.id = ?
    `).get(parseInt(query_value) || 0);
  } else if (query_type === 'phone') {
    suggestion = DB.prepare(`
      SELECT s.*, c.name as category_name
      FROM suggestions s
      LEFT JOIN categories c ON s.category_id = c.id
      WHERE s.phone = ?
      ORDER BY s.created_at DESC
      LIMIT 10
    `).all(query_value.trim());
  }

  if (!suggestion || (Array.isArray(suggestion) && suggestion.length === 0)) {
    return res.render('status', { suggestion: null, error: '未找到匹配的建议记录', searched: true });
  }

  res.render('status', { suggestion, error: null, searched: true });
});

// =================== 管理员页面 ===================

// /admin 自动跳转到登录页
app.get('/admin', (req, res) => {
  res.redirect('/admin/login');
});

// 登录页
app.get('/admin/login', (req, res) => {
  res.render('admin/login', { error: null });
});

// 登录处理
app.post('/admin/login', (req, res) => {
  const { username, password } = req.body;

  if (!username || !password) {
    return res.render('admin/login', { error: '请输入用户名和密码' });
  }

  const admin = DB.prepare('SELECT * FROM admins WHERE username = ?').get(username);
  if (!admin || !bcrypt.compareSync(password, admin.password)) {
    return res.render('admin/login', { error: '用户名或密码错误' });
  }

  req.session.adminId = admin.id;
  req.session.username = admin.username;
  res.redirect('/admin/dashboard');
});

// 管理员主页
app.get('/admin/dashboard', requireAdmin, (req, res) => {
  const page = parseInt(req.query.page) || 1;
  const limit = 20;
  const offset = (page - 1) * limit;
  const status = req.query.status || '';

  let whereClause = '';
  const params = [];
  if (status && ['pending', 'reviewing', 'resolved', 'rejected'].includes(status)) {
    whereClause = 'WHERE s.status = ?';
    params.push(status);
  }

  const countRow = DB.prepare(`SELECT COUNT(*) as total FROM suggestions s ${whereClause}`).get(...params);
  const total = countRow ? countRow.total : 0;
  const totalPages = Math.ceil(total / limit);

  const sql = `
    SELECT s.*, c.name as category_name
    FROM suggestions s
    LEFT JOIN categories c ON s.category_id = c.id
    ${whereClause}
    ORDER BY s.created_at DESC
    LIMIT ? OFFSET ?
  `;
  const suggestions = DB.prepare(sql).all(...params, limit, offset);

  const stats = DB.prepare(`SELECT status, COUNT(*) as count FROM suggestions GROUP BY status`).all();

  res.render('admin/dashboard', {
    suggestions,
    stats,
    page,
    totalPages,
    total,
    currentStatus: status,
    username: req.session.username
  });
});

// 建议详情 & 回复
app.get('/admin/suggestion/:id', requireAdmin, (req, res) => {
  const suggestion = DB.prepare(`
    SELECT s.*, c.name as category_name
    FROM suggestions s
    LEFT JOIN categories c ON s.category_id = c.id
    WHERE s.id = ?
  `).get(req.params.id);

  if (!suggestion) return res.redirect('/admin/dashboard');

  res.render('admin/detail', { suggestion, username: req.session.username, success: null });
});

// 回复处理
app.post('/admin/suggestion/:id', requireAdmin, (req, res) => {
  const { admin_reply, status } = req.body;
  const id = req.params.id;

  DB.prepare(`
    UPDATE suggestions
    SET admin_reply = ?, status = ?, replied_at = datetime('now', 'localtime')
    WHERE id = ?
  `).run(admin_reply || '', status || 'resolved', id);

  DB.save(); // 持久化

  const suggestion = DB.prepare(`
    SELECT s.*, c.name as category_name
    FROM suggestions s
    LEFT JOIN categories c ON s.category_id = c.id
    WHERE s.id = ?
  `).get(id);

  res.render('admin/detail', { suggestion, username: req.session.username, success: '回复已提交' });
});

// 导出 CSV
app.get('/admin/export', requireAdmin, (req, res) => {
  const suggestions = DB.prepare(`
    SELECT s.id, c.name as category_name, s.title, s.content, s.nickname, s.phone,
           s.status, s.admin_reply, s.created_at, s.replied_at
    FROM suggestions s
    LEFT JOIN categories c ON s.category_id = c.id
    ORDER BY s.created_at DESC
  `).all();

  const statusMap = { pending: '待处理', reviewing: '处理中', resolved: '已解决', rejected: '已驳回' };

  let csv = '\uFEFF编号,分类,标题,内容,昵称,手机号,状态,回复内容,提交时间,回复时间\n';
  for (const s of suggestions) {
    const esc = (v) => `"${(v || '').toString().replace(/"/g, '""')}"`;
    csv += `${s.id},${esc(s.category_name)},${esc(s.title)},${esc(s.content)},${esc(s.nickname)},${esc(s.phone)},${esc(statusMap[s.status] || s.status)},${esc(s.admin_reply)},${s.created_at},${s.replied_at || ''}\n`;
  }

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename=意见建议汇总.csv');
  res.send(csv);
});

// 生成二维码页面
app.get('/admin/qrcode', requireAdmin, (req, res) => {
  const baseUrl = `${req.protocol}://${req.get('host')}`;
  QRCode.toDataURL(baseUrl, { width: 400, margin: 2, color: { dark: '#8B0000', light: '#FFFFFF' } }, (err, qrUrl) => {
    if (err) {
      return res.send('二维码生成失败');
    }
    res.render('admin/qrcode', { qrUrl, baseUrl, username: req.session.username });
  });
});

// 二维码 API (首页动态加载)
app.get('/api/qr', async (req, res) => {
  const baseUrl = `${req.protocol}://${req.get('host')}`;
  try {
    const qr = await QRCode.toDataURL(baseUrl, { width: 360, margin: 2, color: { dark: '#8B0000', light: '#FFFFFF' } });
    res.json({ qr, url: baseUrl });
  } catch (e) {
    res.status(500).json({ error: '生成失败' });
  }
});

// 退出
app.get('/admin/logout', (req, res) => {
  req.session.destroy();
  res.redirect('/admin/login');
});

// =================== 健康检查（云平台需要） ===================
app.get('/health', (req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

// =================== 启动 ===================
async function start() {
  const dbModule = await initDB();
  DB = dbModule;

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`
╔══════════════════════════════════════════════════════════════╗
║          🏭 职工意见建议征集系统                            ║
║                    质量技术工会                                 ║
║                                                              ║
║  🌐 职工提交:  http://localhost:${PORT}/submit                  ║
║  🔍 查询回复:  http://localhost:${PORT}/status                  ║
║  🔐 管理员入口: http://localhost:${PORT}/admin                  ║
║                                                              ║
║  📱 管理员账号: admin / admin123                              ║
║  🖨️ 建议将此系统地址生成二维码（/admin/qrcode）                ║
║     张贴在车间、食堂等处供职工扫码提交                        ║
╚══════════════════════════════════════════════════════════════╝
    `);
  });
}

start().catch(err => {
  console.error('启动失败:', err);
  process.exit(1);
});
