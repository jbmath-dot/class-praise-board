const path = require('path');
const fs = require('fs');

const TOPICS = [
  { id: 'praise', label: '칭찬하기', shortLabel: '칭찬', color: 'yellow', description: '친구의 멋졌던 행동이나 노력을 칭찬해 보세요.' },
  { id: 'thanks', label: '고마움 전달하기', shortLabel: '고마움', color: 'peach', description: '올해 친구에게 고마웠던 순간을 전해 보세요.' },
  { id: 'strength', label: '이 친구의 장점', shortLabel: '장점', color: 'mint', description: '내가 본 이 친구만의 좋은 점이나 성격을 적어 보세요.' },
  { id: 'together', label: '올해 같은반이어서 좋았던점', shortLabel: '같은반', color: 'sky', description: '함께 같은 반에서 지내며 좋았던 기억을 나눠 보세요.' },
];

const TOPIC_IDS = new Set(TOPICS.map((t) => t.id));

const DATABASE_URL = (process.env.DATABASE_URL || '').trim();
const isPostgres = Boolean(DATABASE_URL);
const dbMode = isPostgres ? 'postgres' : 'sqlite';

let pgPool = null;
let sqliteDb = null;

if (isPostgres) {
  const { Pool } = require('pg');
  const isLocal = DATABASE_URL.includes('localhost') || DATABASE_URL.includes('127.0.0.1');
  pgPool = new Pool({
    connectionString: DATABASE_URL,
    ssl: isLocal ? false : { rejectUnauthorized: false },
    max: 10,
    idleTimeoutMillis: 30000,
  });
} else {
  const Database = require('better-sqlite3');
  const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const DB_PATH = path.join(DATA_DIR, 'class_praise.db');
  sqliteDb = new Database(DB_PATH);
  sqliteDb.pragma('journal_mode = WAL');
  sqliteDb.pragma('foreign_keys = ON');
}

function nowKstString() {
  const now = new Date();
  const kst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  return kst.toISOString().slice(0, 19).replace('T', ' ');
}

function toPgSql(sql) {
  let idx = 0;
  return sql.replace(/\?/g, () => `$${++idx}`);
}

function isUniqueViolation(err) {
  return err && (err.code === 'SQLITE_CONSTRAINT_UNIQUE' || err.code === '23505');
}

async function queryAll(sql, params = [], client = null) {
  if (isPostgres) {
    const runner = client || pgPool;
    const res = await runner.query(toPgSql(sql), params);
    return res.rows;
  }
  return sqliteDb.prepare(sql).all(...params);
}

async function queryOne(sql, params = [], client = null) {
  if (isPostgres) {
    const rows = await queryAll(sql, params, client);
    return rows[0] || null;
  }
  return sqliteDb.prepare(sql).get(...params) || null;
}

async function execute(sql, params = [], client = null) {
  if (isPostgres) {
    const runner = client || pgPool;
    const res = await runner.query(toPgSql(sql), params);
    return { changes: res.rowCount || 0 };
  }
  const info = sqliteDb.prepare(sql).run(...params);
  return { changes: info.changes, lastInsertRowid: Number(info.lastInsertRowid) };
}

async function insertAndGetId(sql, params = [], client = null) {
  if (isPostgres) {
    const runner = client || pgPool;
    const res = await runner.query(`${toPgSql(sql)} RETURNING id`, params);
    return Number(res.rows[0]?.id);
  }
  const info = sqliteDb.prepare(sql).run(...params);
  return Number(info.lastInsertRowid);
}

async function runTransaction(fn) {
  if (isPostgres) {
    const client = await pgPool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn({
        queryAll: (s, p) => queryAll(s, p, client),
        queryOne: (s, p) => queryOne(s, p, client),
        execute: (s, p) => execute(s, p, client),
        insertAndGetId: (s, p) => insertAndGetId(s, p, client),
      });
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  sqliteDb.exec('BEGIN');
  try {
    const result = await fn({
      queryAll: (s, p) => queryAll(s, p),
      queryOne: (s, p) => queryOne(s, p),
      execute: (s, p) => execute(s, p),
      insertAndGetId: (s, p) => insertAndGetId(s, p),
    });
    sqliteDb.exec('COMMIT');
    return result;
  } catch (err) {
    sqliteDb.exec('ROLLBACK');
    throw err;
  }
}

async function initDb() {
  if (isPostgres) {
    await pgPool.query(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS students (
        id SERIAL PRIMARY KEY,
        student_number INTEGER NOT NULL,
        name TEXT NOT NULL,
        pin TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'approved',
        is_board_public INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS messages (
        id SERIAL PRIMARY KEY,
        author_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
        recipient_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
        topic TEXT NOT NULL,
        content TEXT NOT NULL,
        is_visible INTEGER NOT NULL DEFAULT 0,
        is_hidden_by_recipient INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL DEFAULT '',
        UNIQUE(author_id, recipient_id, topic),
        CHECK(author_id != recipient_id)
      );

      CREATE TABLE IF NOT EXISTS sessions (
        sid TEXT PRIMARY KEY,
        role TEXT NOT NULL,
        student_id INTEGER,
        created_at TEXT NOT NULL
      );

      ALTER TABLE students ADD COLUMN IF NOT EXISTS is_board_public INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE messages ADD COLUMN IF NOT EXISTS is_hidden_by_recipient INTEGER NOT NULL DEFAULT 0;
    `);
  } else {
    sqliteDb.exec(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS students (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        student_number INTEGER NOT NULL,
        name TEXT NOT NULL,
        pin TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'approved',
        is_board_public INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        author_id INTEGER NOT NULL,
        recipient_id INTEGER NOT NULL,
        topic TEXT NOT NULL,
        content TEXT NOT NULL,
        is_visible INTEGER NOT NULL DEFAULT 0,
        is_hidden_by_recipient INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL DEFAULT '',
        FOREIGN KEY (author_id) REFERENCES students(id) ON DELETE CASCADE,
        FOREIGN KEY (recipient_id) REFERENCES students(id) ON DELETE CASCADE,
        UNIQUE(author_id, recipient_id, topic),
        CHECK(author_id != recipient_id)
      );

      CREATE TABLE IF NOT EXISTS sessions (
        sid TEXT PRIMARY KEY,
        role TEXT NOT NULL,
        student_id INTEGER,
        created_at TEXT NOT NULL
      );
    `);

    const stuCols = sqliteDb.prepare('PRAGMA table_info(students)').all();
    if (!stuCols.some((c) => c.name === 'status')) {
      sqliteDb.exec("ALTER TABLE students ADD COLUMN status TEXT NOT NULL DEFAULT 'approved'");
    }
    if (!stuCols.some((c) => c.name === 'is_board_public')) {
      sqliteDb.exec('ALTER TABLE students ADD COLUMN is_board_public INTEGER NOT NULL DEFAULT 0');
    }
    const msgCols = sqliteDb.prepare('PRAGMA table_info(messages)').all();
    if (!msgCols.some((c) => c.name === 'is_hidden_by_recipient')) {
      sqliteDb.exec('ALTER TABLE messages ADD COLUMN is_hidden_by_recipient INTEGER NOT NULL DEFAULT 0');
    }
  }

  const DEFAULT_TEACHER_NOTE_TITLE = '2학년 1반, 올 한 해도 참 고마웠다!';
  const DEFAULT_TEACHER_NOTE_CONTENT = [
    '솔직히 고백할게. 올해 우리 반, 조용할 날이 별로 없었지? 각자 개성이 어찌나 뚜렷한지 쉬는 시간마다 웃음이 끊이질 않았고, 가끔 티격태격할 때도 있었지만 결국엔 서로를 제일 먼저 챙기던 너희였어.',
    '체육대회와 축제, 체험학습에서 하나로 뭉쳐 눈을 반짝이던 순간도, 보이지 않는 곳에서 묵묵히 자기 자리를 지켜 주던 성실한 모습도 선생님은 다 기억하고 있단다.',
    '아래에 붙은 포스트잇을 하나씩 읽어 보렴. 우리가 건넨 작은 칭찬과 고마움 한마디가 누군가에겐 힘든 날을 버티게 하는 가장 단단한 힘이 되거든. 앞으로 어떤 길을 가든, 남의 좋은 점을 먼저 발견하고 따뜻하게 말해 줄 줄 아는 멋진 사람으로 자라길 바랄게. 2학년 1반에서 너희와 함께여서 선생님도 정말 행복했어!',
  ].join('\n\n');
  const DEFAULT_TEACHER_NOTE_SIGN = 'From. 언제나 너희 편인 담임선생님';

  const defaultSettings = {
    class_name: '2026학년도 2학년 1반',
    is_public: '0',
    allow_writing: '1',
    teacher_password: process.env.TEACHER_PASSWORD || '1234',
    teacher_note_enabled: '1',
    teacher_note_title: DEFAULT_TEACHER_NOTE_TITLE,
    teacher_note_content: DEFAULT_TEACHER_NOTE_CONTENT,
    teacher_note_sign: DEFAULT_TEACHER_NOTE_SIGN,
  };

  for (const [k, v] of Object.entries(defaultSettings)) {
    await execute(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING',
      [k, v]
    );
  }

  // 최초 1회만 샘플 데이터 시드 (한 번이라도 초기화/등록 후에는 다시 시드하지 않음)
  const initialized = await queryOne("SELECT value FROM settings WHERE key = 'db_initialized'");
  if (!initialized) {
    const countRow = await queryOne('SELECT COUNT(*) AS cnt FROM students');
    if (Number(countRow?.cnt || 0) === 0) {
      await seedDemoData();
    }
    await updateSetting('db_initialized', '1');
  }
}

async function seedDemoData() {
  const ts = nowKstString();
  await runTransaction(async (tx) => {
    await tx.execute('DELETE FROM messages');
    await tx.execute('DELETE FROM students');

    const sampleStudents = [
      { number: 1, name: '김민준', pin: '1001' },
      { number: 2, name: '이서연', pin: '1002' },
      { number: 3, name: '박도윤', pin: '1003' },
      { number: 4, name: '최지우', pin: '1004' },
      { number: 5, name: '정하준', pin: '1005' },
      { number: 6, name: '강수아', pin: '1006' },
      { number: 7, name: '조은우', pin: '1007' },
      { number: 8, name: '윤서현', pin: '1008' },
    ];

    const idByNum = {};
    for (const s of sampleStudents) {
      const id = await tx.insertAndGetId(
        "INSERT INTO students (student_number, name, pin, status, created_at) VALUES (?, ?, ?, 'approved', ?)",
        [s.number, s.name, s.pin, ts]
      );
      idByNum[s.number] = id;
    }

    const sampleMessages = [
      [2, 1, 'praise', '모둠 발표할 때 긴장한 친구들을 차분하게 이끌어줘서 정말 멋졌어! 항상 책임감 있게 맡은 일을 끝까지 해내는 모습이 대단해.', 1],
      [3, 1, 'thanks', '체육대회 계주 연습할 때 내가 바통 실수했는데도 괜찮다고 격려해줘서 너무 고마웠어.', 1],
      [4, 1, 'strength', '어려운 수학 문제를 포기하지 않고 끝까지 풀고, 모르는 친구에게도 친절하게 설명해 주는 배려심이 큰 장점이야.', 1],
      [5, 1, 'together', '점심시간마다 같이 농구하면서 웃었던 기억이 올해 제일 즐거웠어. 같은 반이어서 정말 든든했어!', 1],
      [6, 1, 'praise', '학급 회의 때마다 다른 친구 의견을 귀 기울여 듣고 정리해줘서 고마웠어.', 1],
      [7, 1, 'thanks', '우산 안 가져온 날 같이 써줘서 진짜 감동이었어!', 1],
      [8, 1, 'strength', '장난칠 때는 유쾌하지만 수업 시간에는 딱 집중하는 모습이 멋있어.', 1],

      [1, 2, 'praise', '학급 환경 미화할 때 아이디어를 정말 많이 내고 꼼꼼하게 마무리해줘서 우리 반이 제일 예뻐졌어.', 1],
      [3, 2, 'strength', '누구에게나 먼저 웃으면서 인사해줘서 주변 분위기를 항상 밝게 만들어 줘.', 1],
      [4, 2, 'thanks', '내가 아파서 결석했을 때 필기 노트 빌려주고 숙제까지 챙겨줘서 정말 고마웠어.', 1],
      [6, 2, 'together', '수련회 장기자랑 연습하면서 서연이 덕분에 우리 조가 끝까지 포기 안 하고 완주할 수 있었어!', 1],
      [7, 2, 'praise', '발표 자료를 깔끔하게 만드는 센스가 정말 뛰어나.', 1],
      [8, 2, 'thanks', '고민 있을 때 진지하게 들어줘서 큰 위로가 됐어. 고마워!', 1],

      [1, 3, 'strength', '분위기가 어색할 때마다 재치 있는 말로 모두를 웃게 만들어 주는 유머 감각이 최고야.', 1],
      [2, 3, 'thanks', '무거운 급식판이나 청소 도구 옮길 때 먼저 도와줘서 늘 고마웠어.', 1],
      [5, 3, 'together', '도윤이랑 같은 반이라 1년 내내 지루할 틈이 없었어. 내년에도 같은 반이면 좋겠다!', 1],
      [4, 3, 'praise', '청소 시간에 아무도 안 하려는 구석까지 묵묵히 닦는 모습이 진짜 멋졌어.', 1],
      [6, 3, 'praise', 'ㅋㅋㅋ 그냥 웃김 (검수 OFF 예시 메시지)', 0],

      [1, 4, 'strength', '차분하고 꼼꼼하게 계획을 세워서 실천하는 모습이 본받을 점이 많아.', 1],
      [2, 4, 'together', '점심시간에 같이 책 얘기하고 그림 그리며 보낸 시간들이 정말 소중했어.', 1],
      [3, 4, 'thanks', '모둠 보고서 오타 다 잡아주고 깔끔하게 정리해줘서 덕분에 좋은 점수 받았어!', 1],
      [8, 4, 'praise', '자기 생각을 조리 있게 발표하는 모습이 매번 인상 깊었어.', 1],

      [1, 5, 'praise', '운동할 때 승부욕도 멋지지만 진 팀에게 먼저 악수 건네는 스포츠맨십이 최고야.', 1],
      [3, 5, 'together', '방과 후에 같이 문제 풀고 간식 먹던 날들이 오래 기억에 남을 것 같아.', 1],
      [6, 5, 'thanks', '과학 실험할 때 기구 다루는 걸 침착하게 도와줘서 무사히 끝냈어. 고마워!', 1],

      [2, 6, 'strength', '친구들의 작은 변화도 잘 알아채고 따뜻하게 말 걸어주는 섬세함이 정말 좋아.', 1],
      [4, 6, 'thanks', '미술 시간에 물감 부족할 때 선뜻 나눠줘서 너무 고마웠어.', 1],
      [7, 6, 'together', '수아 덕분에 우리 모둠 분위기가 항상 평화롭고 즐거웠어!', 1],

      [1, 7, 'strength', '조용하지만 맡은 일은 누구보다 성실하게 해내는 믿음직한 친구야.', 1],
      [5, 7, 'thanks', '컴퓨터 발표 자료 안 열릴 때 바로 해결해줘서 진짜 살았어. 고마워!', 1],
      [8, 7, 'praise', '항상 약속 시간을 잘 지키고 정직하게 행동하는 모습이 멋있어.', 1],

      [2, 8, 'praise', '합창대회 연습할 때 음정 맞춰주고 끝까지 열심히 이끌어줘서 멋졌어!', 1],
      [4, 8, 'strength', '긍정적인 에너지가 넘쳐서 같이 있으면 나까지 기분이 좋아져.', 1],
      [6, 8, 'together', '올해 서현이랑 같은 반에서 여러 행사 함께 준비해서 정말 행복한 1년이었어.', 1],
    ];

    for (const [authorNum, recipientNum, topic, content, isVisible] of sampleMessages) {
      await tx.execute(
        'INSERT INTO messages (author_id, recipient_id, topic, content, is_visible, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [idByNum[authorNum], idByNum[recipientNum], topic, content, isVisible, ts, ts]
      );
    }
  });
}

async function getSettings() {
  const rows = await queryAll('SELECT key, value FROM settings');
  const map = {};
  for (const r of rows) {
    map[r.key] = r.value;
  }
  return {
    className: map.class_name || '2026학년도 2학년 1반',
    isPublic: map.is_public === '1',
    allowWriting: map.allow_writing !== '0',
    teacherPassword: map.teacher_password || '1234',
    teacherNote: {
      enabled: map.teacher_note_enabled !== '0',
      title: map.teacher_note_title ?? '2학년 1반, 올 한 해도 참 고마웠다!',
      content: map.teacher_note_content ?? '',
      sign: map.teacher_note_sign ?? 'From. 언제나 너희 편인 담임선생님',
    },
  };
}

async function updateSetting(key, value) {
  await execute(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
    [key, String(value)]
  );
}

module.exports = {
  TOPICS,
  TOPIC_IDS,
  dbMode,
  isPostgres,
  nowKstString,
  isUniqueViolation,
  queryAll,
  queryOne,
  execute,
  insertAndGetId,
  runTransaction,
  initDb,
  getSettings,
  updateSetting,
  seedDemoData,
};
