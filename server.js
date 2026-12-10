const express = require('express');
const cookieParser = require('cookie-parser');
const crypto = require('crypto');
const path = require('path');
const QRCode = require('qrcode');
const { db, TOPICS, TOPIC_IDS, getSettings, updateSetting, seedDemoData } = require('./src/db');
const { buildStudentBehaviorWorkbook } = require('./src/excel');

const app = express();
const PORT = process.env.PORT || 3000;

app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));

// 인메모리 세션 저장소
const sessions = new Map();

function createSession(data) {
  const sid = crypto.randomBytes(24).toString('hex');
  sessions.set(sid, { ...data, createdAt: Date.now() });
  return sid;
}

function getSession(req) {
  const sid = req.cookies.sid;
  if (!sid) return null;
  const session = sessions.get(sid);
  if (!session) return null;
  // 승인된 학생이 존재하는지 확인
  if (session.role === 'student') {
    const exists = db
      .prepare("SELECT id, student_number, name FROM students WHERE id = ? AND status = 'approved'")
      .get(session.studentId);
    if (!exists) {
      sessions.delete(sid);
      return null;
    }
    session.student = exists;
  }
  return session;
}

function requireStudent(req, res, next) {
  const session = getSession(req);
  if (!session || session.role !== 'student') {
    return res.status(401).json({ error: '학생 로그인이 필요합니다.' });
  }
  req.session = session;
  next();
}

function requireTeacher(req, res, next) {
  const session = getSession(req);
  if (!session || session.role !== 'teacher') {
    return res.status(403).json({ error: '교사(관리자) 권한이 필요합니다.' });
  }
  req.session = session;
  next();
}

// ==========================================
// 공용 & 인증 API
// ==========================================

app.get('/api/bootstrap', (req, res) => {
  const settings = getSettings();
  const session = getSession(req);

  // 비로그인 상태에서는 학생 이름/메시지를 절대 노출하지 않고, 로그인용 출석 번호 목록만 제공
  if (!session) {
    const numberRows = db
      .prepare("SELECT DISTINCT student_number FROM students WHERE status = 'approved' ORDER BY student_number ASC")
      .all();
    return res.json({
      settings: {
        className: settings.className,
        isPublic: settings.isPublic,
        allowWriting: settings.allowWriting,
      },
      topics: TOPICS,
      session: null,
      students: [],
      studentNumbers: numberRows.map((r) => r.student_number),
    });
  }

  const students = db
    .prepare("SELECT id, student_number, name FROM students WHERE status = 'approved' ORDER BY student_number ASC, id ASC")
    .all();

  let myWrittenMap = {};
  if (session.role === 'student') {
    const rows = db
      .prepare('SELECT recipient_id, topic FROM messages WHERE author_id = ?')
      .all(session.studentId);
    for (const r of rows) {
      if (!myWrittenMap[r.recipient_id]) myWrittenMap[r.recipient_id] = [];
      myWrittenMap[r.recipient_id].push(r.topic);
    }
  }

  // 공개 모드이거나 교사인 경우 학생별 공개(ON) 메시지 개수 표시
  let visibleCountMap = {};
  if (settings.isPublic || session.role === 'teacher') {
    const rows = db
      .prepare('SELECT recipient_id, COUNT(*) AS cnt FROM messages WHERE is_visible = 1 GROUP BY recipient_id')
      .all();
    for (const r of rows) {
      visibleCountMap[r.recipient_id] = r.cnt;
    }
  }

  res.json({
    settings: {
      className: settings.className,
      isPublic: settings.isPublic,
      allowWriting: settings.allowWriting,
    },
    topics: TOPICS,
    session:
      session.role === 'teacher'
        ? { role: 'teacher' }
        : { role: 'student', student: session.student },
    students: students.map((s) => ({
      ...s,
      myTopics: myWrittenMap[s.id] || [],
      visibleCount: visibleCountMap[s.id] ?? null,
    })),
  });
});

app.post('/api/auth/student-register', (req, res) => {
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

  const dup = db
    .prepare('SELECT id, status FROM students WHERE student_number = ? AND name = ?')
    .get(num, trimmedName);
  if (dup) {
    if (dup.status === 'pending') {
      return res.status(409).json({ error: '이미 이용신청이 접수되어 선생님 승인을 기다리고 있습니다.' });
    }
    return res.status(409).json({ error: '이미 등록된 학생입니다. 학생 로그인 탭에서 로그인해 주세요.' });
  }

  const info = db
    .prepare("INSERT INTO students (student_number, name, pin, status) VALUES (?, ?, ?, 'pending')")
    .run(num, trimmedName, trimmedPin);

  res.status(201).json({
    ok: true,
    id: info.lastInsertRowid,
    message: '이용신청이 완료되었습니다! 선생님이 승인하면 바로 로그인할 수 있습니다.',
  });
});

app.post('/api/auth/student-login', (req, res) => {
  const { studentNumber, pin } = req.body || {};
  const num = Number(studentNumber);
  const trimmedPin = String(pin || '').trim();

  if (!num || !trimmedPin) {
    return res.status(400).json({ error: '출석 번호를 선택하고 접속 PIN을 입력해 주세요.' });
  }

  const matches = db
    .prepare('SELECT id, student_number, name, pin, status FROM students WHERE student_number = ?')
    .all(num);

  const student = matches.find((s) => String(s.pin).trim() === trimmedPin);

  if (!student) {
    return res.status(401).json({ error: '출석 번호 또는 접속 PIN이 일치하지 않습니다.' });
  }
  if (student.status === 'pending') {
    return res.status(403).json({ error: '선생님의 이용 승인을 기다리고 있어요. 승인 후 로그인해 주세요.' });
  }

  const sid = createSession({ role: 'student', studentId: student.id });
  res.cookie('sid', sid, { httpOnly: true, sameSite: 'lax', maxAge: 1000 * 60 * 60 * 12 });
  res.json({
    ok: true,
    student: { id: student.id, student_number: student.student_number, name: student.name },
  });
});

app.post('/api/auth/teacher-login', (req, res) => {
  const { password } = req.body || {};
  const settings = getSettings();
  if (!password || String(password) !== String(settings.teacherPassword)) {
    return res.status(401).json({ error: '교사 비밀번호가 올바르지 않습니다.' });
  }

  const sid = createSession({ role: 'teacher' });
  res.cookie('sid', sid, { httpOnly: true, sameSite: 'lax', maxAge: 1000 * 60 * 60 * 12 });
  res.json({ ok: true, role: 'teacher' });
});

app.post('/api/auth/logout', (req, res) => {
  const sid = req.cookies.sid;
  if (sid) sessions.delete(sid);
  res.clearCookie('sid');
  res.json({ ok: true });
});

// ==========================================
// 학생별 페이지 & 작성 API (로그인 필수)
// ==========================================

app.get('/api/students/:id/board', (req, res) => {
  const session = getSession(req);
  if (!session) {
    return res.status(401).json({ error: '로그인한 학급 구성원만 열람할 수 있습니다.' });
  }

  const recipientId = Number(req.params.id);
  const student = db
    .prepare("SELECT id, student_number, name FROM students WHERE id = ? AND status = 'approved'")
    .get(recipientId);

  if (!student) {
    return res.status(404).json({ error: '학생을 찾을 수 없습니다.' });
  }

  const settings = getSettings();
  const isTeacher = session.role === 'teacher';
  const isStudent = session.role === 'student';

  // 공개 보드 메시지: 공개 모드가 켜져 있거나 교사인 경우에만 ON(is_visible = 1) 메시지 반환
  let publicMessages = [];
  if (settings.isPublic || isTeacher) {
    publicMessages = db
      .prepare(`
        SELECT
          m.id,
          m.topic,
          m.content,
          m.created_at,
          a.student_number AS author_number,
          a.name AS author_name
        FROM messages m
        JOIN students a ON a.id = m.author_id
        WHERE m.recipient_id = ? AND m.is_visible = 1
        ORDER BY m.id ASC
      `)
      .all(recipientId);
  }

  // 로그인한 학생이 이 친구에게 직접 작성한 메시지 (비공개 기간에도 본인 작성 글만 확인 가능)
  let myMessages = [];
  if (isStudent && session.studentId !== recipientId) {
    myMessages = db
      .prepare(`
        SELECT id, topic, content, created_at, updated_at
        FROM messages
        WHERE author_id = ? AND recipient_id = ?
        ORDER BY id ASC
      `)
      .all(session.studentId, recipientId);
  }

  res.json({
    student,
    isPublic: settings.isPublic,
    allowWriting: settings.allowWriting,
    canViewBoard: settings.isPublic || isTeacher,
    publicMessages,
    myMessages,
  });
});

app.get('/api/my-messages', requireStudent, (req, res) => {
  const rows = db
    .prepare(`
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
    `)
    .all(req.session.studentId);

  res.json({ messages: rows });
});

app.post('/api/messages', requireStudent, (req, res) => {
  const settings = getSettings();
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

  const recipient = db.prepare('SELECT id FROM students WHERE id = ?').get(targetId);
  if (!recipient) {
    return res.status(404).json({ error: '받는 친구 정보를 찾을 수 없습니다.' });
  }

  try {
    const info = db
      .prepare('INSERT INTO messages (author_id, recipient_id, topic, content, is_visible) VALUES (?, ?, ?, ?, 1)')
      .run(authorId, targetId, topic, trimmed);

    const created = db
      .prepare('SELECT id, author_id, recipient_id, topic, content, created_at FROM messages WHERE id = ?')
      .get(info.lastInsertRowid);

    res.status(201).json({ ok: true, message: created });
  } catch (err) {
    if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return res.status(409).json({
        error: '이 친구에게 해당 주제로 이미 글을 작성했습니다. 다른 주제를 선택해 주세요!',
      });
    }
    console.error(err);
    res.status(500).json({ error: '메시지 저장 중 오류가 발생했습니다.' });
  }
});

app.put('/api/messages/:id', requireStudent, (req, res) => {
  const settings = getSettings();
  if (!settings.allowWriting) {
    return res.status(403).json({ error: '현재 메시지 작성이 마감되어 수정할 수 없습니다.' });
  }

  const msgId = Number(req.params.id);
  const { content } = req.body || {};
  const trimmed = String(content || '').trim();
  if (trimmed.length < 3 || trimmed.length > 500) {
    return res.status(400).json({ error: '메시지는 3자 이상 500자 이내로 작성해 주세요.' });
  }

  const existing = db.prepare('SELECT * FROM messages WHERE id = ?').get(msgId);
  if (!existing) {
    return res.status(404).json({ error: '메시지를 찾을 수 없습니다.' });
  }
  if (existing.author_id !== req.session.studentId) {
    return res.status(403).json({ error: '본인이 작성한 글만 수정할 수 있습니다.' });
  }

  db.prepare(
    "UPDATE messages SET content = ?, updated_at = datetime('now', 'localtime') WHERE id = ?"
  ).run(trimmed, msgId);

  res.json({ ok: true });
});

app.delete('/api/messages/:id', requireStudent, (req, res) => {
  const settings = getSettings();
  if (!settings.allowWriting) {
    return res.status(403).json({ error: '현재 메시지 작성이 마감되어 삭제할 수 없습니다.' });
  }

  const msgId = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM messages WHERE id = ?').get(msgId);
  if (!existing) {
    return res.status(404).json({ error: '메시지를 찾을 수 없습니다.' });
  }
  if (existing.author_id !== req.session.studentId) {
    return res.status(403).json({ error: '본인이 작성한 글만 삭제할 수 있습니다.' });
  }

  db.prepare('DELETE FROM messages WHERE id = ?').run(msgId);
  res.json({ ok: true });
});

// ==========================================
// 교사(관리자) 전용 API
// ==========================================

app.get('/api/admin/overview', requireTeacher, (req, res) => {
  const settings = getSettings();
  const students = db
    .prepare("SELECT id, student_number, name, pin, status, created_at FROM students WHERE status = 'approved' ORDER BY student_number ASC, id ASC")
    .all();
  const pendingStudents = db
    .prepare("SELECT id, student_number, name, pin, status, created_at FROM students WHERE status = 'pending' ORDER BY created_at ASC, id ASC")
    .all();

  const messages = db
    .prepare(`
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
    `)
    .all();

  const totalVisible = messages.filter((m) => m.is_visible === 1).length;
  const totalHidden = messages.length - totalVisible;

  res.json({
    settings: {
      className: settings.className,
      isPublic: settings.isPublic,
      allowWriting: settings.allowWriting,
    },
    topics: TOPICS,
    students,
    pendingStudents,
    messages: messages.map((m) => ({ ...m, is_visible: Boolean(m.is_visible) })),
    stats: {
      studentCount: students.length,
      pendingCount: pendingStudents.length,
      messageCount: messages.length,
      visibleCount: totalVisible,
      hiddenCount: totalHidden,
    },
  });
});

app.patch('/api/admin/messages/:id/visibility', requireTeacher, (req, res) => {
  const msgId = Number(req.params.id);
  const { isVisible } = req.body || {};
  const val = isVisible ? 1 : 0;

  const info = db.prepare('UPDATE messages SET is_visible = ? WHERE id = ?').run(val, msgId);
  if (info.changes === 0) {
    return res.status(404).json({ error: '메시지를 찾을 수 없습니다.' });
  }
  res.json({ ok: true, id: msgId, isVisible: Boolean(val) });
});

app.patch('/api/admin/messages/bulk-visibility', requireTeacher, (req, res) => {
  const { ids, isVisible } = req.body || {};
  if (!Array.isArray(ids) || ids.length === 0) {
    return res.status(400).json({ error: '대상 메시지가 없습니다.' });
  }
  const val = isVisible ? 1 : 0;
  const stmt = db.prepare('UPDATE messages SET is_visible = ? WHERE id = ?');
  const tx = db.transaction(() => {
    for (const id of ids) {
      stmt.run(val, Number(id));
    }
  });
  tx();
  res.json({ ok: true, updated: ids.length, isVisible: Boolean(val) });
});

app.delete('/api/admin/messages/:id', requireTeacher, (req, res) => {
  const msgId = Number(req.params.id);
  db.prepare('DELETE FROM messages WHERE id = ?').run(msgId);
  res.json({ ok: true });
});

app.patch('/api/admin/settings', requireTeacher, (req, res) => {
  const { className, isPublic, allowWriting, teacherPassword } = req.body || {};
  if (typeof className === 'string' && className.trim()) {
    updateSetting('class_name', className.trim());
  }
  if (typeof isPublic === 'boolean') {
    updateSetting('is_public', isPublic ? '1' : '0');
  }
  if (typeof allowWriting === 'boolean') {
    updateSetting('allow_writing', allowWriting ? '1' : '0');
  }
  if (typeof teacherPassword === 'string' && teacherPassword.trim().length >= 4) {
    updateSetting('teacher_password', teacherPassword.trim());
  }
  const updated = getSettings();
  res.json({
    ok: true,
    settings: {
      className: updated.className,
      isPublic: updated.isPublic,
      allowWriting: updated.allowWriting,
    },
  });
});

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

app.post('/api/admin/students', requireTeacher, (req, res) => {
  const { studentNumber, name, pin } = req.body || {};
  if (!studentNumber || !name || !String(name).trim()) {
    return res.status(400).json({ error: '번호와 이름을 입력해 주세요.' });
  }
  const num = Number(studentNumber);
  const existingPins = new Set(db.prepare('SELECT pin FROM students').all().map((r) => r.pin));
  const finalPin =
    pin && String(pin).trim().length >= 4
      ? String(pin).trim()
      : generateRandomPin8(existingPins);

  const info = db
    .prepare('INSERT INTO students (student_number, name, pin) VALUES (?, ?, ?)')
    .run(num, String(name).trim(), finalPin);

  res.status(201).json({
    ok: true,
    student: { id: info.lastInsertRowid, student_number: num, name: String(name).trim(), pin: finalPin },
  });
});

app.post('/api/admin/students/bulk', requireTeacher, (req, res) => {
  const { lines, replaceExisting } = req.body || {};
  if (!Array.isArray(lines) || lines.length === 0) {
    return res.status(400).json({ error: '등록할 학생 명단을 입력해 주세요.' });
  }

  const usedPins = replaceExisting
    ? new Set()
    : new Set(db.prepare('SELECT pin FROM students').all().map((r) => r.pin));

  const parsed = [];
  let autoNum = 1;
  for (const raw of lines) {
    const line = String(raw || '').trim();
    if (!line) continue;
    // 형식 지원: "이름" 또는 "번호, 이름" 또는 "번호, 이름, PIN" 또는 "번호 이름 PIN"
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

  const tx = db.transaction(() => {
    if (replaceExisting) {
      db.prepare('DELETE FROM messages').run();
      db.prepare('DELETE FROM students').run();
    }
    const stmt = db.prepare('INSERT INTO students (student_number, name, pin) VALUES (?, ?, ?)');
    for (const s of parsed) {
      stmt.run(s.number, s.name, s.pin);
    }
  });
  tx();

  res.status(201).json({ ok: true, added: parsed.length });
});

app.post('/api/admin/students/regenerate-pins', requireTeacher, (req, res) => {
  const students = db.prepare('SELECT id FROM students ORDER BY student_number ASC, id ASC').all();
  const usedPins = new Set();
  const stmt = db.prepare('UPDATE students SET pin = ? WHERE id = ?');
  const tx = db.transaction(() => {
    for (const s of students) {
      const newPin = generateRandomPin8(usedPins);
      stmt.run(newPin, s.id);
    }
  });
  tx();
  res.json({ ok: true, updated: students.length });
});

app.put('/api/admin/students/:id', requireTeacher, (req, res) => {
  const id = Number(req.params.id);
  const { studentNumber, name, pin } = req.body || {};
  if (!studentNumber || !name || !pin) {
    return res.status(400).json({ error: '번호, 이름, PIN을 모두 입력해 주세요.' });
  }
  db.prepare('UPDATE students SET student_number = ?, name = ?, pin = ? WHERE id = ?').run(
    Number(studentNumber),
    String(name).trim(),
    String(pin).trim(),
    id
  );
  res.json({ ok: true });
});

app.patch('/api/admin/students/:id/status', requireTeacher, (req, res) => {
  const id = Number(req.params.id);
  const { status } = req.body || {};
  if (status === 'approved') {
    db.prepare("UPDATE students SET status = 'approved' WHERE id = ?").run(id);
    return res.json({ ok: true, status: 'approved' });
  }
  if (status === 'rejected') {
    db.prepare("DELETE FROM students WHERE id = ? AND status = 'pending'").run(id);
    return res.json({ ok: true, status: 'rejected' });
  }
  return res.status(400).json({ error: '올바르지 않은 상태 값입니다.' });
});

app.post('/api/admin/students/approve-all', requireTeacher, (req, res) => {
  const info = db.prepare("UPDATE students SET status = 'approved' WHERE status = 'pending'").run();
  res.json({ ok: true, approvedCount: info.changes });
});

app.get('/api/admin/qr', requireTeacher, async (req, res) => {
  try {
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
  } catch (err) {
    console.error('QR generation error:', err);
    res.status(500).json({ error: 'QR 코드 생성 중 오류가 발생했습니다.' });
  }
});

app.delete('/api/admin/students/:id', requireTeacher, (req, res) => {
  const id = Number(req.params.id);
  db.prepare('DELETE FROM students WHERE id = ?').run(id);
  res.json({ ok: true });
});

app.post('/api/admin/reset-messages', requireTeacher, (req, res) => {
  db.prepare('DELETE FROM messages').run();
  res.json({ ok: true });
});

app.post('/api/admin/seed-demo', requireTeacher, (req, res) => {
  seedDemoData();
  res.json({ ok: true });
});

app.get('/api/admin/print-all', requireTeacher, (req, res) => {
  const settings = getSettings();
  const students = db
    .prepare("SELECT id, student_number, name FROM students WHERE status = 'approved' ORDER BY student_number ASC, id ASC")
    .all();

  const messages = db
    .prepare(`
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
    `)
    .all();

  const byRecipient = new Map();
  for (const m of messages) {
    if (!byRecipient.has(m.recipient_id)) byRecipient.set(m.recipient_id, []);
    byRecipient.get(m.recipient_id).push(m);
  }

  res.json({
    className: settings.className,
    topics: TOPICS,
    boards: students.map((s) => ({
      student: s,
      messages: byRecipient.get(s.id) || [],
    })),
  });
});

app.get('/api/admin/export-excel', requireTeacher, async (req, res) => {
  try {
    const workbook = await buildStudentBehaviorWorkbook();
    const settings = getSettings();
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
  } catch (err) {
    console.error('Excel export error:', err);
    res.status(500).json({ error: '엑셀 파일 생성 중 오류가 발생했습니다.' });
  }
});

// SPA 폴백 (Express 5 호환)
app.use((req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Class Praise server running at http://localhost:${PORT}`);
});
