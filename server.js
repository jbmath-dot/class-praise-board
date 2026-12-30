const express = require('express');
const cookieParser = require('cookie-parser');
const crypto = require('crypto');
const path = require('path');
const QRCode = require('qrcode');
const {
  TOPICS,
  TOPIC_IDS,
  dbMode,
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
} = require('./src/db');
const { buildStudentBehaviorWorkbook } = require('./src/excel');

const app = express();
const PORT = process.env.PORT || 3000;

app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));
app.use(cookieParser());
app.use(
  express.static(path.join(__dirname, 'public'), {
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('.html')) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      }
    },
  })
);

// ==========================================
// DB 기반 세션 관리 (서버 재시작 후에도 유지)
// ==========================================

async function createSession(data) {
  const sid = crypto.randomBytes(24).toString('hex');
  await execute(
    'INSERT INTO sessions (sid, role, student_id, created_at) VALUES (?, ?, ?, ?)',
    [sid, data.role, data.studentId || null, nowKstString()]
  );
  return sid;
}

async function getSession(req) {
  const sid = req.cookies.sid;
  if (!sid) return null;
  const row = await queryOne('SELECT sid, role, student_id FROM sessions WHERE sid = ?', [sid]);
  if (!row) return null;

  if (row.role === 'student') {
    const exists = await queryOne(
      "SELECT id, student_number, name FROM students WHERE id = ? AND status = 'approved'",
      [row.student_id]
    );
    if (!exists) {
      await execute('DELETE FROM sessions WHERE sid = ?', [sid]);
      return null;
    }
    return { role: 'student', studentId: exists.id, student: exists };
  }
  return { role: 'teacher' };
}

async function requireStudent(req, res, next) {
  const session = await getSession(req);
  if (!session || session.role !== 'student') {
    return res.status(401).json({ error: '학생 로그인이 필요합니다.' });
  }
  req.session = session;
  next();
}

async function requireTeacher(req, res, next) {
  const session = await getSession(req);
  if (!session || session.role !== 'teacher') {
    return res.status(403).json({ error: '교사(관리자) 권한이 필요합니다.' });
  }
  req.session = session;
  next();
}

function generateRandomPin8(usedSet = new Set()) {
  for (let i = 0; i < 100; i++) {
    const pin = String(crypto.randomInt(10000000, 100000000));
    if (!usedSet.has(pin)) {
      usedSet.add(pin);
      return pin;
    }
  }
  return String(crypto.randomInt(10000000, 100000000));
}

// ==========================================
// 공용 & 인증 API
// ==========================================

app.get('/api/bootstrap', async (req, res) => {
  const settings = await getSettings();
  const session = await getSession(req);

  // 비로그인 상태에서는 학생 이름/메시지를 절대 노출하지 않고, 로그인용 출석 번호 목록만 제공
  if (!session) {
    const numberRows = await queryAll(
      "SELECT DISTINCT student_number FROM students WHERE status = 'approved' ORDER BY student_number ASC"
    );
    return res.json({
      settings: {
        className: settings.className,
        isPublic: settings.isPublic,
        allowWriting: settings.allowWriting,
      },
      topics: TOPICS,
      session: null,
      students: [],
      studentNumbers: numberRows.map((r) => Number(r.student_number)),
    });
  }

  const students = await queryAll(
    "SELECT id, student_number, name, is_board_public FROM students WHERE status = 'approved' ORDER BY student_number ASC, id ASC"
  );

  const myWrittenMap = {};
  if (session.role === 'student') {
    const rows = await queryAll(
      'SELECT recipient_id, topic FROM messages WHERE author_id = ?',
      [session.studentId]
    );
    for (const r of rows) {
      if (!myWrittenMap[r.recipient_id]) myWrittenMap[r.recipient_id] = [];
      myWrittenMap[r.recipient_id].push(r.topic);
    }
  }

  // 교사/본인용 ON 전체 개수 + 친구 공개용(당사자 미숨김) 개수
  const allOnRows = await queryAll(
    'SELECT recipient_id, COUNT(*) AS cnt FROM messages WHERE is_visible = 1 GROUP BY recipient_id'
  );
  const allOnMap = {};
  for (const r of allOnRows) allOnMap[r.recipient_id] = Number(r.cnt);

  const sharedRows = await queryAll(
    'SELECT recipient_id, COUNT(*) AS cnt FROM messages WHERE is_visible = 1 AND is_hidden_by_recipient = 0 GROUP BY recipient_id'
  );
  const sharedMap = {};
  for (const r of sharedRows) sharedMap[r.recipient_id] = Number(r.cnt);

  res.json({
    settings: {
      className: settings.className,
      isPublic: settings.isPublic,
      allowWriting: settings.allowWriting,
      teacherNote: settings.teacherNote,
    },
    topics: TOPICS,
    session:
      session.role === 'teacher'
        ? { role: 'teacher' }
        : { role: 'student', student: session.student },
    students: students.map((s) => {
      const sid = Number(s.id);
      const isBoardPublic = Number(s.is_board_public) === 1;
      const isSelf = session.role === 'student' && session.studentId === sid;
      let visibleCount = null;
      if (session.role === 'teacher' || isSelf) {
        visibleCount = allOnMap[sid] || 0;
      } else if (isBoardPublic) {
        visibleCount = sharedMap[sid] || 0;
      }
      return {
        id: sid,
        student_number: Number(s.student_number),
        name: s.name,
        isBoardPublic,
        myTopics: myWrittenMap[sid] || [],
        visibleCount,
      };
    }),
  });
});

app.post('/api/auth/student-register', async (req, res) => {
  const { studentNumber, name, pin } = req.body || {};
  const num = Number(studentNumber);
  const trimmedName = String(name || '').trim();
  const trimmedPin = String(pin || '').trim();

  if (!num || num < 1 || num > 99) {
    return res.status(400).json({ error: '올바른 출석 번호를 입력해 주세요.' });
  }
  if (!trimmedName || trimmedName.length < 2) {
    return res.status(400).json({ error: '본인 이름을 정확히 입력해 주세요.' });
  }
  if (!/^\d{4,8}$/.test(trimmedPin)) {
    return res.status(400).json({ error: '비밀번호(PIN)는 숫자 4~8자리로 입력해 주세요.' });
  }

  const dup = await queryOne(
    'SELECT id, status FROM students WHERE student_number = ? AND name = ?',
    [num, trimmedName]
  );
  if (dup) {
    if (dup.status === 'pending') {
      return res.status(409).json({ error: '이미 이용신청이 접수되어 선생님 승인을 기다리고 있습니다.' });
    }
    return res.status(409).json({ error: '이미 등록된 학생입니다. 학생 로그인 탭에서 로그인해 주세요.' });
  }

  const id = await insertAndGetId(
    "INSERT INTO students (student_number, name, pin, status, created_at) VALUES (?, ?, ?, 'pending', ?)",
    [num, trimmedName, trimmedPin, nowKstString()]
  );

  res.status(201).json({
    ok: true,
    id,
    message: '이용신청이 완료되었습니다! 선생님이 승인하면 바로 로그인할 수 있습니다.',
  });
});

app.post('/api/auth/student-login', async (req, res) => {
  const { studentNumber, pin } = req.body || {};
  const num = Number(studentNumber);
  const trimmedPin = String(pin || '').trim();

  if (!num || !trimmedPin) {
    return res.status(400).json({ error: '출석 번호를 선택하고 접속 PIN을 입력해 주세요.' });
  }

  const matches = await queryAll(
    'SELECT id, student_number, name, pin, status FROM students WHERE student_number = ?',
    [num]
  );

  const student = matches.find((s) => String(s.pin).trim() === trimmedPin);

  if (!student) {
    return res.status(401).json({ error: '출석 번호 또는 접속 PIN이 일치하지 않습니다.' });
  }
  if (student.status === 'pending') {
    return res.status(403).json({ error: '선생님의 이용 승인을 기다리고 있어요. 승인 후 로그인해 주세요.' });
  }

  const sid = await createSession({ role: 'student', studentId: Number(student.id) });
  res.cookie('sid', sid, { httpOnly: true, sameSite: 'lax', maxAge: 1000 * 60 * 60 * 24 * 7 });
  res.json({
    ok: true,
    student: {
      id: Number(student.id),
      student_number: Number(student.student_number),
      name: student.name,
    },
  });
});

app.post('/api/auth/teacher-login', async (req, res) => {
  const { password } = req.body || {};
  const settings = await getSettings();
  if (!password || String(password) !== String(settings.teacherPassword)) {
    return res.status(401).json({ error: '교사 비밀번호가 올바르지 않습니다.' });
  }

  const sid = await createSession({ role: 'teacher' });
  res.cookie('sid', sid, { httpOnly: true, sameSite: 'lax', maxAge: 1000 * 60 * 60 * 24 * 7 });
  res.json({ ok: true, role: 'teacher' });
});

app.post('/api/auth/logout', async (req, res) => {
  const sid = req.cookies.sid;
  if (sid) {
    await execute('DELETE FROM sessions WHERE sid = ?', [sid]);
  }
  res.clearCookie('sid');
  res.json({ ok: true });
});

// ==========================================
// 학생별 페이지 & 작성 API (로그인 필수)
// ==========================================

app.get('/api/students/:id/board', async (req, res) => {
  const session = await getSession(req);
  if (!session) {
    return res.status(401).json({ error: '로그인한 학급 구성원만 열람할 수 있습니다.' });
  }

  const recipientId = Number(req.params.id);
  const student = await queryOne(
    "SELECT id, student_number, name, is_board_public FROM students WHERE id = ? AND status = 'approved'",
    [recipientId]
  );

  if (!student) {
    return res.status(404).json({ error: '학생을 찾을 수 없습니다.' });
  }

  const settings = await getSettings();
  const isTeacher = session.role === 'teacher';
  const isStudent = session.role === 'student';
  const isOwner = isStudent && session.studentId === recipientId;
  const isBoardPublic = Number(student.is_board_public) === 1;

  // 본인·교사는 검수 ON 메시지를 항상 열람 가능; 다른 친구는 당사자가 공개(is_board_public=1)한 경우에만 입장·열람 가능
  const canViewBoard = isTeacher || isOwner || isBoardPublic;
  if (isStudent && !isOwner && !isBoardPublic) {
    return res.status(403).json({
      error: '칭찬 보드를 공개한 친구의 페이지만 들어가 볼 수 있어요.',
    });
  }

  let publicMessages = [];
  if (canViewBoard) {
    const sql =
      isTeacher || isOwner
        ? `
          SELECT
            m.id,
            m.topic,
            m.content,
            m.is_hidden_by_recipient,
            m.created_at,
            a.student_number AS author_number,
            a.name AS author_name
          FROM messages m
          JOIN students a ON a.id = m.author_id
          WHERE m.recipient_id = ? AND m.is_visible = 1
          ORDER BY m.id ASC
        `
        : `
          SELECT
            m.id,
            m.topic,
            m.content,
            m.is_hidden_by_recipient,
            m.created_at,
            a.student_number AS author_number,
            a.name AS author_name
          FROM messages m
          JOIN students a ON a.id = m.author_id
          WHERE m.recipient_id = ? AND m.is_visible = 1 AND m.is_hidden_by_recipient = 0
          ORDER BY m.id ASC
        `;

    const rows = await queryAll(sql, [recipientId]);
    publicMessages = rows.map((m) => ({
      ...m,
      id: Number(m.id),
      is_hidden_by_recipient: Number(m.is_hidden_by_recipient) === 1,
    }));
  }

  let myMessages = [];
  if (isStudent && !isOwner) {
    myMessages = await queryAll(
      `
        SELECT id, topic, content, created_at, updated_at
        FROM messages
        WHERE author_id = ? AND recipient_id = ?
        ORDER BY id ASC
      `,
      [session.studentId, recipientId]
    );
  }

  res.json({
    student: {
      id: Number(student.id),
      student_number: Number(student.student_number),
      name: student.name,
      isBoardPublic,
    },
    isPublic: settings.isPublic,
    allowWriting: settings.allowWriting,
    isOwner,
    isBoardPublic,
    canViewBoard,
    publicMessages,
    myMessages,
  });
});

// 학생 본인이 자신의 보드 친구 공개 여부 설정
app.patch('/api/my-board/settings', requireStudent, async (req, res) => {
  const { isBoardPublic } = req.body || {};
  const val = isBoardPublic ? 1 : 0;
  await execute('UPDATE students SET is_board_public = ? WHERE id = ?', [
    val,
    req.session.studentId,
  ]);
  res.json({ ok: true, isBoardPublic: Boolean(val) });
});

// 학생 본인이 받은 메시지 중 친구에게 가릴/보일 메시지 개별 선택
app.patch('/api/my-board/messages/:id/visibility', requireStudent, async (req, res) => {
  const msgId = Number(req.params.id);
  const { isHiddenByRecipient } = req.body || {};
  const val = isHiddenByRecipient ? 1 : 0;

  const info = await execute(
    'UPDATE messages SET is_hidden_by_recipient = ? WHERE id = ? AND recipient_id = ? AND is_visible = 1',
    [val, msgId, req.session.studentId]
  );
  if (info.changes === 0) {
    return res.status(404).json({ error: '해당 메시지를 찾을 수 없습니다.' });
  }
  res.json({ ok: true, id: msgId, isHiddenByRecipient: Boolean(val) });
});

app.get('/api/my-messages', requireStudent, async (req, res) => {
  const rows = await queryAll(
    `
      SELECT
        m.id,
        m.recipient_id,
        m.topic,
        m.content,
        m.created_at,
        m.updated_at,
        r.student_number AS recipient_number,
        r.name AS recipient_name
      FROM messages m
      JOIN students r ON r.id = m.recipient_id
      WHERE m.author_id = ?
      ORDER BY r.student_number ASC, m.id ASC
    `,
    [req.session.studentId]
  );

  res.json({ messages: rows });
});

app.post('/api/messages', requireStudent, async (req, res) => {
  const settings = await getSettings();
  if (!settings.allowWriting) {
    return res.status(403).json({ error: '현재 메시지 작성이 마감되었습니다.' });
  }

  const { recipientId, topic, content } = req.body || {};
  const authorId = req.session.studentId;
  const targetId = Number(recipientId);

  if (!targetId || !topic || !content || !String(content).trim()) {
    return res.status(400).json({ error: '친구, 주제, 메시지 내용을 모두 입력해 주세요.' });
  }
  if (authorId === targetId) {
    return res.status(400).json({ error: '자기 자신에게는 글을 남길 수 없습니다.' });
  }
  if (!TOPIC_IDS.has(topic)) {
    return res.status(400).json({ error: '올바르지 않은 주제입니다.' });
  }

  const trimmed = String(content).trim();
  if (trimmed.length < 3) {
    return res.status(400).json({ error: '따뜻한 마음을 담아 3글자 이상 적어 주세요.' });
  }
  if (trimmed.length > 500) {
    return res.status(400).json({ error: '메시지는 500자 이내로 작성해 주세요.' });
  }

  const recipient = await queryOne(
    "SELECT id FROM students WHERE id = ? AND status = 'approved'",
    [targetId]
  );
  if (!recipient) {
    return res.status(404).json({ error: '받는 친구 정보를 찾을 수 없습니다.' });
  }

  try {
    const ts = nowKstString();
    // 새 메시지는 기본 비공개(OFF, is_visible = 0)로 저장되어 교사 검수 후 ON 처리해야 공개됨
    const id = await insertAndGetId(
      'INSERT INTO messages (author_id, recipient_id, topic, content, is_visible, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?)',
      [authorId, targetId, topic, trimmed, ts, ts]
    );

    const created = await queryOne(
      'SELECT id, author_id, recipient_id, topic, content, created_at FROM messages WHERE id = ?',
      [id]
    );

    res.status(201).json({ ok: true, message: created });
  } catch (err) {
    if (isUniqueViolation(err)) {
      return res.status(409).json({
        error: '이 친구에게 해당 주제로 이미 글을 작성했습니다. 다른 주제를 선택해 주세요!',
      });
    }
    throw err;
  }
});

app.put('/api/messages/:id', requireStudent, async (req, res) => {
  const settings = await getSettings();
  if (!settings.allowWriting) {
    return res.status(403).json({ error: '현재 메시지 작성이 마감되어 수정할 수 없습니다.' });
  }

  const msgId = Number(req.params.id);
  const { content } = req.body || {};
  const trimmed = String(content || '').trim();
  if (trimmed.length < 3 || trimmed.length > 500) {
    return res.status(400).json({ error: '메시지는 3자 이상 500자 이내로 작성해 주세요.' });
  }

  const existing = await queryOne('SELECT * FROM messages WHERE id = ?', [msgId]);
  if (!existing) {
    return res.status(404).json({ error: '메시지를 찾을 수 없습니다.' });
  }
  if (Number(existing.author_id) !== req.session.studentId) {
    return res.status(403).json({ error: '본인이 작성한 글만 수정할 수 있습니다.' });
  }

  // 수정된 메시지는 재검수 대기(OFF, is_visible = 0)로 전환
  await execute('UPDATE messages SET content = ?, is_visible = 0, updated_at = ? WHERE id = ?', [
    trimmed,
    nowKstString(),
    msgId,
  ]);

  res.json({ ok: true });
});

app.delete('/api/messages/:id', requireStudent, async (req, res) => {
  const settings = await getSettings();
  if (!settings.allowWriting) {
    return res.status(403).json({ error: '현재 메시지 작성이 마감되어 삭제할 수 없습니다.' });
  }

  const msgId = Number(req.params.id);
  const existing = await queryOne('SELECT * FROM messages WHERE id = ?', [msgId]);
  if (!existing) {
    return res.status(404).json({ error: '메시지를 찾을 수 없습니다.' });
  }
  if (Number(existing.author_id) !== req.session.studentId) {
    return res.status(403).json({ error: '본인이 작성한 글만 삭제할 수 있습니다.' });
  }

  await execute('DELETE FROM messages WHERE id = ?', [msgId]);
  res.json({ ok: true });
});

// ==========================================
// 교사(관리자) 전용 API
// ==========================================

app.get('/api/admin/overview', requireTeacher, async (req, res) => {
  const settings = await getSettings();
  const students = await queryAll(
    "SELECT id, student_number, name, pin, status, created_at FROM students WHERE status = 'approved' ORDER BY student_number ASC, id ASC"
  );
  const pendingStudents = await queryAll(
    "SELECT id, student_number, name, pin, status, created_at FROM students WHERE status = 'pending' ORDER BY created_at ASC, id ASC"
  );

  const messages = await queryAll(`
    SELECT
      m.id,
      m.author_id,
      m.recipient_id,
      m.topic,
      m.content,
      m.is_visible,
      m.created_at,
      m.updated_at,
      a.student_number AS author_number,
      a.name AS author_name,
      r.student_number AS recipient_number,
      r.name AS recipient_name
    FROM messages m
    JOIN students a ON a.id = m.author_id
    JOIN students r ON r.id = m.recipient_id
    ORDER BY m.created_at DESC, m.id DESC
  `);

  const totalVisible = messages.filter((m) => Number(m.is_visible) === 1).length;
  const totalHidden = messages.length - totalVisible;

  res.json({
    dbMode,
    settings: {
      className: settings.className,
      isPublic: settings.isPublic,
      allowWriting: settings.allowWriting,
      teacherNote: settings.teacherNote,
    },
    topics: TOPICS,
    students: students.map((s) => ({
      ...s,
      id: Number(s.id),
      student_number: Number(s.student_number),
    })),
    pendingStudents: pendingStudents.map((s) => ({
      ...s,
      id: Number(s.id),
      student_number: Number(s.student_number),
    })),
    messages: messages.map((m) => ({
      ...m,
      id: Number(m.id),
      author_id: Number(m.author_id),
      recipient_id: Number(m.recipient_id),
      is_visible: Number(m.is_visible) === 1,
    })),
    stats: {
      studentCount: students.length,
      pendingCount: pendingStudents.length,
      messageCount: messages.length,
      visibleCount: totalVisible,
      hiddenCount: totalHidden,
    },
  });
});

app.patch('/api/admin/messages/:id/visibility', requireTeacher, async (req, res) => {
  const msgId = Number(req.params.id);
  const { isVisible } = req.body || {};
  const val = isVisible ? 1 : 0;

  const info = await execute('UPDATE messages SET is_visible = ? WHERE id = ?', [val, msgId]);
  if (info.changes === 0) {
    return res.status(404).json({ error: '메시지를 찾을 수 없습니다.' });
  }
  res.json({ ok: true, id: msgId, isVisible: Boolean(val) });
});

app.patch('/api/admin/messages/bulk-visibility', requireTeacher, async (req, res) => {
  const { ids, isVisible } = req.body || {};
  if (!Array.isArray(ids) || ids.length === 0) {
    return res.status(400).json({ error: '대상 메시지가 없습니다.' });
  }
  const cleanIds = ids.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0);
  if (cleanIds.length === 0) {
    return res.status(400).json({ error: '유효한 대상 메시지가 없습니다.' });
  }

  const val = isVisible ? 1 : 0;
  const CHUNK_SIZE = 200;
  let updated = 0;

  await runTransaction(async (tx) => {
    for (let i = 0; i < cleanIds.length; i += CHUNK_SIZE) {
      const chunk = cleanIds.slice(i, i + CHUNK_SIZE);
      const placeholders = chunk.map(() => '?').join(', ');
      const info = await tx.execute(
        `UPDATE messages SET is_visible = ? WHERE id IN (${placeholders})`,
        [val, ...chunk]
      );
      updated += info.changes || 0;
    }
  });

  res.json({ ok: true, updated, isVisible: Boolean(val) });
});

app.delete('/api/admin/messages/:id', requireTeacher, async (req, res) => {
  await execute('DELETE FROM messages WHERE id = ?', [Number(req.params.id)]);
  res.json({ ok: true });
});

app.patch('/api/admin/settings', requireTeacher, async (req, res) => {
  const {
    className,
    isPublic,
    allowWriting,
    teacherPassword,
    teacherNoteEnabled,
    teacherNoteTitle,
    teacherNoteContent,
    teacherNoteSign,
  } = req.body || {};
  if (typeof className === 'string' && className.trim()) {
    await updateSetting('class_name', className.trim());
  }
  if (typeof isPublic === 'boolean') {
    await updateSetting('is_public', isPublic ? '1' : '0');
  }
  if (typeof allowWriting === 'boolean') {
    await updateSetting('allow_writing', allowWriting ? '1' : '0');
  }
  if (typeof teacherPassword === 'string' && teacherPassword.trim().length >= 4) {
    await updateSetting('teacher_password', teacherPassword.trim());
  }
  if (typeof teacherNoteEnabled === 'boolean') {
    await updateSetting('teacher_note_enabled', teacherNoteEnabled ? '1' : '0');
  }
  if (typeof teacherNoteTitle === 'string') {
    await updateSetting('teacher_note_title', teacherNoteTitle.trim());
  }
  if (typeof teacherNoteContent === 'string') {
    await updateSetting('teacher_note_content', teacherNoteContent.trim());
  }
  if (typeof teacherNoteSign === 'string') {
    await updateSetting('teacher_note_sign', teacherNoteSign.trim());
  }
  const updated = await getSettings();
  res.json({
    ok: true,
    settings: {
      className: updated.className,
      isPublic: updated.isPublic,
      allowWriting: updated.allowWriting,
      teacherNote: updated.teacherNote,
    },
  });
});

app.post('/api/admin/students', requireTeacher, async (req, res) => {
  const { studentNumber, name, pin } = req.body || {};
  if (!studentNumber || !name || !String(name).trim()) {
    return res.status(400).json({ error: '번호와 이름을 입력해 주세요.' });
  }
  const num = Number(studentNumber);
  const existingRows = await queryAll('SELECT pin FROM students');
  const existingPins = new Set(existingRows.map((r) => r.pin));
  const finalPin =
    pin && String(pin).trim().length >= 4
      ? String(pin).trim()
      : generateRandomPin8(existingPins);

  const id = await insertAndGetId(
    "INSERT INTO students (student_number, name, pin, status, created_at) VALUES (?, ?, ?, 'approved', ?)",
    [num, String(name).trim(), finalPin, nowKstString()]
  );

  res.status(201).json({
    ok: true,
    student: { id, student_number: num, name: String(name).trim(), pin: finalPin },
  });
});

app.post('/api/admin/students/bulk', requireTeacher, async (req, res) => {
  const { lines, replaceExisting } = req.body || {};
  if (!Array.isArray(lines) || lines.length === 0) {
    return res.status(400).json({ error: '등록할 학생 명단을 입력해 주세요.' });
  }

  const usedPins = replaceExisting
    ? new Set()
    : new Set((await queryAll('SELECT pin FROM students')).map((r) => r.pin));

  const parsed = [];
  let autoNum = 1;
  for (const raw of lines) {
    const line = String(raw || '').trim();
    if (!line) continue;
    const parts = line.split(/[,\t]+/).map((p) => p.trim()).filter(Boolean);
    let number;
    let name;
    let pin;

    if (parts.length === 1) {
      const spaceMatch = parts[0].match(/^(\d+)\s+(.+?)(?:\s+(\d{4,}))?$/);
      if (spaceMatch) {
        number = Number(spaceMatch[1]);
        name = spaceMatch[2].trim();
        pin = spaceMatch[3];
      } else {
        number = autoNum;
        name = parts[0];
      }
    } else if (parts.length === 2) {
      if (/^\d+$/.test(parts[0])) {
        number = Number(parts[0]);
        name = parts[1];
      } else {
        number = autoNum;
        name = parts[0];
        pin = parts[1];
      }
    } else {
      number = /^\d+$/.test(parts[0]) ? Number(parts[0]) : autoNum;
      name = parts[1];
      pin = parts[2];
    }

    autoNum = Math.max(autoNum + 1, number + 1);
    const finalPin = pin && pin.length >= 4 ? pin : generateRandomPin8(usedPins);
    usedPins.add(finalPin);
    if (name) {
      parsed.push({ number, name, pin: finalPin });
    }
  }

  if (parsed.length === 0) {
    return res.status(400).json({ error: '유효한 학생 명단이 없습니다.' });
  }

  const ts = nowKstString();
  await runTransaction(async (tx) => {
    if (replaceExisting) {
      await tx.execute('DELETE FROM messages');
      await tx.execute('DELETE FROM students');
    }
    for (const s of parsed) {
      await tx.execute(
        "INSERT INTO students (student_number, name, pin, status, created_at) VALUES (?, ?, ?, 'approved', ?)",
        [s.number, s.name, s.pin, ts]
      );
    }
  });

  res.status(201).json({ ok: true, added: parsed.length });
});

app.post('/api/admin/students/regenerate-pins', requireTeacher, async (req, res) => {
  const students = await queryAll('SELECT id FROM students ORDER BY student_number ASC, id ASC');
  const usedPins = new Set();
  await runTransaction(async (tx) => {
    for (const s of students) {
      const newPin = generateRandomPin8(usedPins);
      await tx.execute('UPDATE students SET pin = ? WHERE id = ?', [newPin, s.id]);
    }
  });
  res.json({ ok: true, updated: students.length });
});

app.put('/api/admin/students/:id', requireTeacher, async (req, res) => {
  const id = Number(req.params.id);
  const { studentNumber, name, pin } = req.body || {};
  if (!studentNumber || !name || !pin) {
    return res.status(400).json({ error: '번호, 이름, PIN을 모두 입력해 주세요.' });
  }
  await execute('UPDATE students SET student_number = ?, name = ?, pin = ? WHERE id = ?', [
    Number(studentNumber),
    String(name).trim(),
    String(pin).trim(),
    id,
  ]);
  res.json({ ok: true });
});

app.patch('/api/admin/students/:id/status', requireTeacher, async (req, res) => {
  const id = Number(req.params.id);
  const { status } = req.body || {};
  if (status === 'approved') {
    await execute("UPDATE students SET status = 'approved' WHERE id = ?", [id]);
    return res.json({ ok: true, status: 'approved' });
  }
  if (status === 'rejected') {
    await execute("DELETE FROM students WHERE id = ? AND status = 'pending'", [id]);
    return res.json({ ok: true, status: 'rejected' });
  }
  return res.status(400).json({ error: '올바르지 않은 상태 값입니다.' });
});

app.post('/api/admin/students/approve-all', requireTeacher, async (req, res) => {
  const info = await execute("UPDATE students SET status = 'approved' WHERE status = 'pending'");
  res.json({ ok: true, approvedCount: info.changes });
});

app.get('/api/admin/qr', requireTeacher, async (req, res) => {
  const rawUrl = String(req.query.url || '').trim();
  const fallbackUrl = `${req.protocol}://${req.get('host')}`;
  const targetUrl = rawUrl || fallbackUrl;
  const svg = await QRCode.toString(targetUrl, {
    type: 'svg',
    margin: 2,
    width: 280,
    color: { dark: '#1f2937', light: '#ffffff' },
  });
  res.json({ ok: true, url: targetUrl, svg });
});

app.delete('/api/admin/students/:id', requireTeacher, async (req, res) => {
  await execute('DELETE FROM students WHERE id = ?', [Number(req.params.id)]);
  res.json({ ok: true });
});

app.post('/api/admin/reset-messages', requireTeacher, async (req, res) => {
  await execute('DELETE FROM messages');
  res.json({ ok: true });
});

app.post('/api/admin/seed-demo', requireTeacher, async (req, res) => {
  await seedDemoData();
  res.json({ ok: true });
});

app.get('/api/admin/print-all', requireTeacher, async (req, res) => {
  const settings = await getSettings();
  const students = await queryAll(
    "SELECT id, student_number, name FROM students WHERE status = 'approved' ORDER BY student_number ASC, id ASC"
  );

  const messages = await queryAll(`
    SELECT
      m.id,
      m.recipient_id,
      m.topic,
      m.content,
      m.created_at,
      a.student_number AS author_number,
      a.name AS author_name
    FROM messages m
    JOIN students a ON a.id = m.author_id
    WHERE m.is_visible = 1
    ORDER BY m.id ASC
  `);

  const byRecipient = new Map();
  for (const m of messages) {
    const rid = Number(m.recipient_id);
    if (!byRecipient.has(rid)) byRecipient.set(rid, []);
    byRecipient.get(rid).push(m);
  }

  res.json({
    className: settings.className,
    teacherNote: settings.teacherNote,
    topics: TOPICS,
    boards: students.map((s) => ({
      student: { id: Number(s.id), student_number: Number(s.student_number), name: s.name },
      messages: byRecipient.get(Number(s.id)) || [],
    })),
  });
});

app.get('/api/admin/export-excel', requireTeacher, async (req, res) => {
  const workbook = await buildStudentBehaviorWorkbook();
  const settings = await getSettings();
  const dateStr = new Date().toISOString().slice(0, 10);
  const safeClass = settings.className.replace(/[\\/:*?"<>|]/g, '_');
  const filename = `${safeClass}_학생별_행동특성_참고자료_${dateStr}.xlsx`;

  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  res.setHeader(
    'Content-Disposition',
    `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`
  );

  await workbook.xlsx.write(res);
  res.end();
});

// SPA 폴백 (Express 5 호환)
app.use((req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// 공통 에러 핸들러
app.use((err, req, res, next) => {
  console.error('Server error:', err);
  res.status(500).json({ error: '서버 처리 중 오류가 발생했습니다.' });
});

initDb()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Class Praise server running at http://localhost:${PORT} (DB: ${dbMode})`);
    });
  })
  .catch((err) => {
    console.error('Database initialization failed:', err);
    process.exit(1);
  });
