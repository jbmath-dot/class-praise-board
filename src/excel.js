const ExcelJS = require('exceljs');
const { db, TOPICS, getSettings } = require('./db');

async function buildStudentBehaviorWorkbook() {
  const settings = getSettings();
  const students = db
    .prepare("SELECT id, student_number, name FROM students WHERE status = 'approved' ORDER BY student_number ASC, id ASC")
    .all();

  const visibleMessages = db
    .prepare(`
      SELECT
        m.id,
        m.topic,
        m.content,
        m.created_at,
        m.recipient_id,
        r.student_number AS recipient_number,
        r.name AS recipient_name,
        a.student_number AS author_number,
        a.name AS author_name
      FROM messages m
      JOIN students r ON r.id = m.recipient_id
      JOIN students a ON a.id = m.author_id
      WHERE m.is_visible = 1
      ORDER BY r.student_number ASC, m.topic ASC, m.id ASC
    `)
    .all();

  const topicLabelMap = Object.fromEntries(TOPICS.map((t) => [t.id, t.label]));

  const workbook = new ExcelJS.Workbook();
  workbook.creator = settings.className;
  workbook.created = new Date();

  // --- 시트 1: 학생별 행동특성 종합 ---
  const summarySheet = workbook.addWorksheet('학생별 행동특성 종합', {
    views: [{ state: 'frozen', ySplit: 2 }],
  });

  summarySheet.mergeCells('A1:H1');
  const titleCell = summarySheet.getCell('A1');
  titleCell.value = `${settings.className} — 학생별 행동특성 참고 자료 (검수 ON 메시지만 포함)`;
  titleCell.font = { name: '맑은 고딕', size: 13, bold: true, color: { argb: 'FF1F2937' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left' };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3F0E8' } };
  summarySheet.getRow(1).height = 28;

  const summaryHeaders = [
    { header: '번호', key: 'number', width: 8 },
    { header: '학생 이름', key: 'name', width: 13 },
    { header: '포함 메시지 수', key: 'count', width: 14 },
    { header: '칭찬하기', key: 'praise', width: 32 },
    { header: '고마움 전달하기', key: 'thanks', width: 32 },
    { header: '이 친구의 장점', key: 'strength', width: 32 },
    { header: '올해 같은반이어서 좋았던점', key: 'together', width: 32 },
    { header: '전체 종합 (행동특성 참고용)', key: 'combined', width: 46 },
  ];

  summarySheet.columns = summaryHeaders.map(({ key, width }) => ({ key, width }));
  const headerRow = summarySheet.getRow(2);
  summaryHeaders.forEach((h, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = h.header;
    cell.font = { name: '맑은 고딕', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2E4057' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFD1D5DB' } },
      bottom: { style: 'thin', color: { argb: 'FFD1D5DB' } },
      left: { style: 'thin', color: { argb: 'FFD1D5DB' } },
      right: { style: 'thin', color: { argb: 'FFD1D5DB' } },
    };
  });
  headerRow.height = 26;

  // 학생별 메시지 그룹핑
  const msgsByRecipient = new Map();
  for (const s of students) {
    msgsByRecipient.set(s.id, []);
  }
  for (const m of visibleMessages) {
    if (!msgsByRecipient.has(m.recipient_id)) {
      msgsByRecipient.set(m.recipient_id, []);
    }
    msgsByRecipient.get(m.recipient_id).push(m);
  }

  students.forEach((student, idx) => {
    const msgs = msgsByRecipient.get(student.id) || [];
    const byTopic = { praise: [], thanks: [], strength: [], together: [] };
    for (const m of msgs) {
      if (byTopic[m.topic]) {
        byTopic[m.topic].push(`• ${m.content} (${m.author_name})`);
      }
    }

    const combinedSections = [];
    for (const topic of TOPICS) {
      const items = byTopic[topic.id];
      if (items.length > 0) {
        combinedSections.push(`[${topic.label}]\n${items.join('\n')}`);
      }
    }

    const rowData = {
      number: student.student_number,
      name: student.name,
      count: msgs.length,
      praise: byTopic.praise.join('\n\n') || '-',
      thanks: byTopic.thanks.join('\n\n') || '-',
      strength: byTopic.strength.join('\n\n') || '-',
      together: byTopic.together.join('\n\n') || '-',
      combined: combinedSections.join('\n\n') || '포함된 메시지가 없습니다.',
    };

    const row = summarySheet.addRow(rowData);
    const isEven = idx % 2 === 1;
    row.eachCell((cell, colNumber) => {
      cell.font = { name: '맑은 고딕', size: 10, color: { argb: 'FF1F2937' } };
      cell.alignment = {
        vertical: 'top',
        horizontal: colNumber <= 3 ? 'center' : 'left',
        wrapText: true,
      };
      if (isEven) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFAF8F5' } };
      }
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE5E7EB' } },
        bottom: { style: 'thin', color: { argb: 'FFE5E7EB' } },
        left: { style: 'thin', color: { argb: 'FFE5E7EB' } },
        right: { style: 'thin', color: { argb: 'FFE5E7EB' } },
      };
    });

    // 줄 수에 맞춰 적절한 행 높이 추정
    const lineCount = Math.max(
      2,
      ...Object.values(rowData)
        .filter((v) => typeof v === 'string')
        .map((text) =>
          text.split('\n').reduce((acc, line) => acc + Math.max(1, Math.ceil(line.length / 26)), 0)
        )
    );
    row.height = Math.min(360, Math.max(28, lineCount * 16 + 10));
  });

  summarySheet.autoFilter = {
    from: { row: 2, column: 1 },
    to: { row: Math.max(2, students.length + 2), column: 8 },
  };

  // --- 시트 2: 전체 메시지 상세 (ON) ---
  const detailSheet = workbook.addWorksheet('전체 메시지 상세 (ON)', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });

  detailSheet.columns = [
    { header: '받는 학생 번호', key: 'recipient_number', width: 14 },
    { header: '받는 학생', key: 'recipient_name', width: 14 },
    { header: '주제', key: 'topic_label', width: 24 },
    { header: '메시지 내용', key: 'content', width: 54 },
    { header: '적은 학생', key: 'author_name', width: 14 },
    { header: '작성일시', key: 'created_at', width: 20 },
  ];

  const detailHeader = detailSheet.getRow(1);
  detailHeader.height = 24;
  detailHeader.eachCell((cell) => {
    cell.font = { name: '맑은 고딕', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2E4057' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
  });

  for (const m of visibleMessages) {
    const row = detailSheet.addRow({
      recipient_number: m.recipient_number,
      recipient_name: m.recipient_name,
      topic_label: topicLabelMap[m.topic] || m.topic,
      content: m.content,
      author_name: m.author_name,
      created_at: m.created_at,
    });
    row.eachCell((cell, colNumber) => {
      cell.font = { name: '맑은 고딕', size: 10 };
      cell.alignment = {
        vertical: 'top',
        horizontal: colNumber === 4 ? 'left' : 'center',
        wrapText: true,
      };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE5E7EB' } },
        bottom: { style: 'thin', color: { argb: 'FFE5E7EB' } },
        left: { style: 'thin', color: { argb: 'FFE5E7EB' } },
        right: { style: 'thin', color: { argb: 'FFE5E7EB' } },
      };
    });
  }

  detailSheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: Math.max(1, visibleMessages.length + 1), column: 6 },
  };

  return workbook;
}

module.exports = { buildStudentBehaviorWorkbook };
