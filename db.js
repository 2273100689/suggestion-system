const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');

const DB_PATH = path.join(__dirname, 'data.db');

let db = null;

// 把 sql.js 的 Result 转成方便用的格式
function rowsToArray(result) {
  const cols = result.columns;
  return result.values.map(row => {
    const obj = {};
    cols.forEach((col, i) => { obj[col] = row[i]; });
    return obj;
  });
}

function getFirst(result) {
  const arr = rowsToArray(result);
  return arr.length > 0 ? arr[0] : null;
}

function run(sql, params = []) {
  db.run(sql, params);
}

function exec(sql) {
  db.exec(sql);
}

function prepare(sql) {
  return {
    get: (...params) => {
      const stmt = db.prepare(sql);
      if (params.length > 0) stmt.bind(params);
      const result = {};
      if (stmt.step()) {
        const cols = stmt.getColumnNames();
        const vals = stmt.get();
        cols.forEach((c, i) => { result[c] = vals[i]; });
      }
      stmt.free();
      return Object.keys(result).length > 0 ? result : null;
    },
    all: (...params) => {
      const stmt = db.prepare(sql);
      if (params.length > 0) stmt.bind(params);
      const results = [];
      while (stmt.step()) {
        const cols = stmt.getColumnNames();
        const vals = stmt.get();
        const row = {};
        cols.forEach((c, i) => { row[c] = vals[i]; });
        results.push(row);
      }
      stmt.free();
      return results;
    },
    run: (...params) => {
      run(sql, params);
    }
  };
}

async function initDB() {
  const SQL = await initSqlJs();

  if (fs.existsSync(DB_PATH)) {
    const buffer = fs.readFileSync(DB_PATH);
    db = new SQL.Database(buffer);
  } else {
    db = new SQL.Database();
  }

  // 启用 WAL 模式
  db.run('PRAGMA journal_mode = WAL');
  db.run('PRAGMA foreign_keys = ON');

  // 分类表
  db.run(`
    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      sort_order INTEGER DEFAULT 0
    )
  `);

  // 建议表
  db.run(`
    CREATE TABLE IF NOT EXISTS suggestions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category_id INTEGER,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      nickname TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      status TEXT DEFAULT 'pending',
      admin_reply TEXT DEFAULT '',
      replied_at TEXT,
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (category_id) REFERENCES categories(id)
    )
  `);

  // 管理员表
  db.run(`
    CREATE TABLE IF NOT EXISTS admins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now', 'localtime'))
    )
  `);

  // 插入默认分类
  const catCount = getFirst(db.exec('SELECT COUNT(*) as c FROM categories;')[0]);
  if (!catCount || catCount.c === 0) {
    const cats = [
      ['生产工艺改进', 1],
      ['安全生产', 2],
      ['产品质量', 3],
      ['劳动保护与福利', 4],
      ['食堂宿舍管理', 5],
      ['薪酬绩效', 6],
      ['企业文化与团建', 7],
      ['其他建议', 8],
      ['小改小革', 9],
      ['科技创新', 10],
      ['交通出行', 11],
    ];
    for (const [name, order] of cats) {
      db.run('INSERT INTO categories (name, sort_order) VALUES (?, ?)', [name, order]);
    }
  }

  // 迁移：已有数据库补充新增分类
  const extraCats = [
    ['小改小革', 9],
    ['科技创新', 10],
    ['交通出行', 11],
  ];
  for (const [name, order] of extraCats) {
    const exists = getFirst(db.exec(`SELECT COUNT(*) as c FROM categories WHERE name = '${name.replace(/'/g, "''")}'`)[0]);
    if (!exists || exists.c === 0) {
      db.run('INSERT INTO categories (name, sort_order) VALUES (?, ?)', [name, order]);
    }
  }

  // 插入默认管理员 (admin / admin123)
  const adminCount = getFirst(db.exec('SELECT COUNT(*) as c FROM admins;')[0]);
  if (!adminCount || adminCount.c === 0) {
    const hash = bcrypt.hashSync('admin123', 10);
    db.run('INSERT INTO admins (username, password) VALUES (?, ?)', ['admin', hash]);
  }

  // 保存数据库文件
  saveDB();

  console.log('✅ 数据库初始化完成');
  return { prepare, run, exec, getFirst, rowsToArray, save: saveDB };
}

function saveDB() {
  if (db) {
    const data = db.export();
    const buffer = Buffer.from(data);
    fs.writeFileSync(DB_PATH, buffer);
  }
}

function getDB() {
  if (!db) throw new Error('数据库未初始化，请先调用 initDB()');
  return { prepare, run, exec, getFirst, rowsToArray, save: saveDB };
}

module.exports = { initDB, getDB };
