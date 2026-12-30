/* ==========================================================
   우리 반 칭찬 보드 — 프론트엔드 애플리케이션
   ========================================================== */

const state = {
  view: 'home', // 'home' | 'student' | 'write' | 'my-messages' | 'admin'
  selectedStudentId: null,
  writeRecipientId: null,
  writeTopicId: null,
  settings: {
    className: '우리 반 칭찬 보드',
    isPublic: false,
    allowWriting: true,
  },
  topics: [],
  session: null,
  students: [],
  studentNumbers: [],
  studentBoard: null,
  flippedNoteIds: new Set(),
  myMessages: [],
  admin: {
    tab: 'moderation', // 'moderation' | 'matrix' | 'graph' | 'students' | 'qr' | 'settings'
    data: null,
    filters: {
      recipientId: '',
      authorId: '',
      topic: '',
      visibility: 'all', // 'all' | 'on' | 'off'
      query: '',
    },
    graph: {
      showHigh: true,
      showMid: true,
      showLow: true,
      layout: 'circle', // 'circle' | 'cluster'
      onlyVisible: false,
      selectedStudentId: null,
      selectedPairKey: null,
    },
  },
  authModalTab: 'student',
  authSelectedNumber: null,
};

// ==========================================================
// 유틸리티
// ==========================================================

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getTopicById(topicId) {
  return state.topics.find((t) => t.id === topicId) || {
    id: topicId,
    label: topicId,
    shortLabel: topicId,
    color: 'yellow',
  };
}

// 결정론적 의사난수: 같은 메시지는 항상 같은 자연스러운 각도/오프셋 유지
function getNoteJitter(seedId, index) {
  const s = (Number(seedId) || 1) * 2654435761 + (index + 1) * 1597334677;
  const r1 = ((s >>> 0) % 1000) / 1000;
  const r2 = (((s * 31) >>> 0) % 1000) / 1000;
  const r3 = (((s * 97) >>> 0) % 1000) / 1000;
  const r4 = (((s * 53) >>> 0) % 1000) / 1000;

  // 인접한 카드끼리 반대 방향으로 자연스럽게 기울어지도록 분산 (-2.3deg ~ +2.3deg)
  const sign = index % 2 === 0 ? 1 : -1;
  const rot = (sign * (0.7 + r1 * 1.6)).toFixed(2);
  const tx = ((r2 - 0.5) * 10).toFixed(1);
  const ty = ((r3 - 0.5) * 8).toFixed(1);
  const tapeRot = ((r4 - 0.5) * 6).toFixed(2);

  return { rot, tx, ty, tapeRot };
}

function showToast(message, type = 'default') {
  const container = document.getElementById('toastContainer');
  const el = document.createElement('div');
  el.className = `toast ${type === 'error' ? 'toast-error' : type === 'success' ? 'toast-success' : ''}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, 2800);
}

async function api(url, options = {}) {
  const config = {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  };
  if (config.body && typeof config.body !== 'string') {
    config.body = JSON.stringify(config.body);
  }
  const res = await fetch(url, config);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || '요청을 처리하지 못했습니다.');
  }
  return data;
}

// ==========================================================
// 데이터 로딩
// ==========================================================

async function loadBootstrap() {
  const data = await api('/api/bootstrap');
  state.settings = data.settings;
  state.topics = data.topics;
  state.session = data.session;
  state.students = data.students || [];
  state.studentNumbers = data.studentNumbers || state.students.map((s) => s.student_number);
  if (!state.authSelectedNumber && state.studentNumbers.length > 0) {
    state.authSelectedNumber = state.studentNumbers[0];
  }
  renderHeader();
}

async function loadStudentBoard(studentId) {
  state.selectedStudentId = Number(studentId);
  state.studentBoard = await api(`/api/students/${studentId}/board`);
}

async function loadMyMessages() {
  if (!state.session || state.session.role !== 'student') {
    state.myMessages = [];
    return;
  }
  const data = await api('/api/my-messages');
  state.myMessages = data.messages;
}

async function loadAdminOverview() {
  if (!state.session || state.session.role !== 'teacher') {
    state.admin.data = null;
    return;
  }
  state.admin.data = await api('/api/admin/overview');
}

// ==========================================================
// 네비게이션
// ==========================================================

async function navigate(view, params = {}) {
  state.view = view;
  if (params.studentId) {
    state.selectedStudentId = Number(params.studentId);
  }
  if (params.recipientId) {
    state.writeRecipientId = Number(params.recipientId);
    state.writeTopicId = null;
  }

  try {
    await loadBootstrap();
    if (state.session) {
      if (view === 'student' && state.selectedStudentId) {
        if (!params.preserveFlipped) {
          state.flippedNoteIds.clear();
        }
        await loadStudentBoard(state.selectedStudentId);
      } else if (view === 'my-messages') {
        await loadMyMessages();
      } else if (view === 'admin' && state.session.role === 'teacher') {
        await loadAdminOverview();
      }
    }
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });

    if (
      view === 'student' &&
      !params.skipGuide &&
      state.session &&
      state.session.role === 'student' &&
      state.studentBoard &&
      state.studentBoard.isOwner
    ) {
      openBoardGuideModal();
    } else if (view !== 'student') {
      closeBoardGuideModal();
    }
  } catch (err) {
    showToast(err.message, 'error');
    if (view === 'student') {
      state.view = 'home';
      state.studentBoard = null;
      render();
    }
  }
}

// ==========================================================
// 헤더 렌더링
// ==========================================================

function renderHeader() {
  document.getElementById('headerClassName').textContent = state.settings.className;
  document.title = `${state.settings.className} — 온라인 학급 교류 프로그램`;

  const siteHeader = document.querySelector('.site-header');
  const mainNav = document.querySelector('.main-nav');
  const navAdmin = document.getElementById('navAdmin');
  const badge = document.getElementById('statusBadge');

  // 비로그인 상태에서는 헤더 전체를 숨기고 시안 기반 풀-스크린 로그인 게이트 표시
  if (!state.session) {
    siteHeader?.classList.add('hidden');
    mainNav?.classList.add('hidden');
    badge?.classList.add('hidden');
  } else {
    siteHeader?.classList.remove('hidden');
    mainNav?.classList.remove('hidden');
    badge?.classList.remove('hidden');
    // 학생 로그인 시에는 교사 대시보드 탭 숨김
    navAdmin?.classList.toggle('hidden', state.session.role !== 'teacher');
  }

  if (state.settings.allowWriting) {
    badge.textContent = '작성 진행 중';
    badge.className = `status-badge status-public ${!state.session ? 'hidden' : ''}`;
  } else {
    badge.textContent = '작성 마감';
    badge.className = `status-badge status-private ${!state.session ? 'hidden' : ''}`;
  }

  document.querySelectorAll('.nav-btn').forEach((btn) => {
    const isActive =
      btn.dataset.view === state.view ||
      (state.view === 'student' && btn.dataset.view === 'home');
    btn.classList.toggle('active', isActive);
  });

  const authArea = document.getElementById('authArea');
  if (!state.session) {
    authArea.innerHTML = '';
  } else if (state.session.role === 'student') {
    const s = state.session.student;
    authArea.innerHTML = `
      <span class="user-pill">${s.student_number}번 ${escapeHtml(s.name)}</span>
      <button id="logoutBtn" class="btn btn-secondary btn-sm" type="button">로그아웃</button>
    `;
    document.getElementById('logoutBtn').addEventListener('click', handleLogout);
  } else if (state.session.role === 'teacher') {
    authArea.innerHTML = `
      <span class="user-pill teacher-pill">교사 모드</span>
      <button id="logoutBtn" class="btn btn-secondary btn-sm" type="button">로그아웃</button>
    `;
    document.getElementById('logoutBtn').addEventListener('click', handleLogout);
  }
}

async function handleLogout() {
  try {
    await api('/api/auth/logout', { method: 'POST' });
    state.session = null;
    state.students = [];
    state.authModalTab = 'student';
    state.writeRecipientId = null;
    state.writeTopicId = null;
    showToast('로그아웃되었습니다.');
    await navigate('home');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// ==========================================================
// 메인 뷰 라우터
// ==========================================================

function render() {
  renderHeader();
  const main = document.getElementById('mainContent');

  // 비로그인 상태에서는 모든 콘텐츠를 숨기고 전용 로그인 게이트만 표시
  if (!state.session) {
    renderLoginGateView(main);
    return;
  }

  if (state.view === 'home') {
    renderHomeView(main);
  } else if (state.view === 'student') {
    renderStudentView(main);
  } else if (state.view === 'write') {
    renderWriteView(main);
  } else if (state.view === 'my-messages') {
    renderMyMessagesView(main);
  } else if (state.view === 'admin') {
    renderAdminView(main);
  }
}

// ==========================================================
// 0. 비로그인 전용 스플릿 게이트 (시안 1 기반, 학생 이름 비노출)
// ==========================================================

function renderLoginGateView(container) {
  const tab = state.authModalTab || 'student';
  const numbers = state.studentNumbers || [];
  if (!state.authSelectedNumber && numbers.length > 0) {
    state.authSelectedNumber = numbers[0];
  }

  container.innerHTML = `
    <div class="login-gate-wrap">
      <div class="login-gate-visual">
        <span class="gate-class-pill">${escapeHtml(state.settings.className)}</span>
        <h1 class="gate-title">우리 반 칭찬 보드</h1>
        <p class="gate-desc">
          친구의 따뜻한 말 한마디와 고마움으로 채워가는 우리 반의 기록.<br />
          학급 구성원 보호를 위해 로그인 후 이용할 수 있습니다.
        </p>
        <div class="gate-art-card">
          <img
            src="/assets/hero-classroom.jpg"
            alt="햇살이 드는 교실 창가 책상 위의 파스텔 포스트잇과 연필 일러스트"
            class="gate-art-img"
          />
        </div>
      </div>

      <section class="login-gate-card" aria-label="로그인 및 이용신청">
        <div class="gate-tabs" role="tablist">
          <button id="gateTabStudent" class="gate-tab ${tab === 'student' ? 'active' : ''}" type="button" role="tab" aria-selected="${tab === 'student'}">학생 로그인</button>
          <button id="gateTabRegister" class="gate-tab ${tab === 'register' ? 'active' : ''}" type="button" role="tab" aria-selected="${tab === 'register'}">이용신청</button>
          <button id="gateTabTeacher" class="gate-tab ${tab === 'teacher' ? 'active' : ''}" type="button" role="tab" aria-selected="${tab === 'teacher'}">교사 로그인</button>
        </div>

        <div id="gateTabBody"></div>
      </section>
    </div>
  `;

  document.getElementById('gateTabStudent').addEventListener('click', () => {
    state.authModalTab = 'student';
    renderLoginGateView(container);
  });
  document.getElementById('gateTabRegister').addEventListener('click', () => {
    state.authModalTab = 'register';
    renderLoginGateView(container);
  });
  document.getElementById('gateTabTeacher').addEventListener('click', () => {
    state.authModalTab = 'teacher';
    renderLoginGateView(container);
  });

  renderAuthFormInto(document.getElementById('gateTabBody'), tab, false);
}

// ==========================================================
// 1. 초기 페이지 (학생별 페이지 선택)
// ==========================================================

function renderHomeView(container) {
  const isStudent = state.session && state.session.role === 'student';
  const isTeacher = state.session && state.session.role === 'teacher';
  const myId = isStudent ? state.session.student.id : null;

  const myStudent = isStudent ? state.students.find((s) => s.id === myId) : null;
  const publicFriends = isStudent
    ? state.students.filter((s) => s.id !== myId && s.isBoardPublic)
    : [];
  const displayedStudents = isStudent
    ? [...(myStudent ? [myStudent] : []), ...publicFriends]
    : state.students;
  const totalPublicForTeacher = state.students.filter((s) => s.isBoardPublic).length;

  container.innerHTML = `
    <section class="hero-banner">
      <div>
        <h1 class="hero-title">${escapeHtml(state.settings.className)} 칭찬 보드</h1>
        <p class="hero-desc">
          한 해 동안 함께한 친구들에게 따뜻한 칭찬과 고마움을 남겨 보세요. 선생님 검수를 마친 메시지는 내 칭찬 보드에서 확인할 수 있으며, <strong>보드를 공개한 친구의 칭찬 보드만</strong> 아래 목록에서 들어가 볼 수 있어요.
        </p>
        <div class="hero-actions">
          ${
            isStudent
              ? `<button id="heroMyBoardBtn" class="btn btn-primary" type="button">내 칭찬 보드 보기</button>
                 <button id="heroWriteBtn" class="btn btn-secondary" type="button">친구에게 칭찬 쓰기</button>
                 <button id="heroMyBtn" class="btn btn-secondary" type="button">내가 쓴 글 모아보기</button>`
              : `<button id="heroAdminBtn" class="btn btn-warm" type="button">교사 대시보드 열기</button>`
          }
        </div>
      </div>
      <div class="hero-art-thumb">
        <img src="/assets/hero-classroom.jpg" alt="교실 창가와 파스텔 포스트잇 일러스트" />
      </div>
    </section>

    <section>
      <div class="section-header">
        <div>
          <h2 class="section-title">${isStudent ? '내 보드 · 공개된 친구 칭찬 보드' : '우리 반 학생별 페이지'}</h2>
          <p class="section-sub">
            ${
              isStudent
                ? publicFriends.length > 0
                  ? `칭찬 보드를 공개한 친구 ${publicFriends.length}명의 페이지에 들어가 볼 수 있어요. 다른 친구에게 글을 남기려면 [칭찬 쓰기]를 이용하세요.`
                  : '내 칭찬 보드와 공개 설정을 켠 친구의 보드만 이곳에 표시됩니다. 친구에게 글을 남기려면 [칭찬 쓰기]를 이용하세요.'
                : `학생 카드를 눌러 개별 칭찬 페이지로 들어가 보세요. (현재 친구 공개 ${totalPublicForTeacher}/${state.students.length}명)`
            }
          </p>
        </div>
        ${
          isStudent && publicFriends.length > 0
            ? `<div class="topic-legend" style="display:flex;gap:10px;flex-wrap:wrap;font-size:12px;color:var(--ink-secondary);">
                ${state.topics
                  .map(
                    (t) =>
                      `<span style="display:inline-flex;align-items:center;gap:5px;"><span class="topic-dot filled dot-${t.color}"></span>${escapeHtml(t.shortLabel)}</span>`
                  )
                  .join('')}
              </div>`
            : ''
        }
      </div>

      <div class="student-grid" id="homeStudentGrid">
        ${displayedStudents
          .map((s) => {
            const isSelf = myId === s.id;
            const dotsHtml = state.topics
              .map((t) => {
                const filled = s.myTopics.includes(t.id);
                return `<span class="topic-dot ${filled ? `filled dot-${t.color}` : ''}" title="${escapeHtml(t.label)}${filled ? ' (작성 완료)' : ''}"></span>`;
              })
              .join('');

            let metaText = '눌러서 페이지 들어가기';
            let boardBadge = '';
            if (isSelf) {
              metaText = `내 칭찬 보드 보기 (${s.visibleCount ?? 0}개)`;
              boardBadge = s.isBoardPublic
                ? '<span class="self-tag" style="background:var(--accent-soft);color:var(--accent);">나 · 공개 중</span>'
                : '<span class="self-tag">나 · 비공개</span>';
            } else if (isTeacher) {
              metaText = `검수 ON 포스트잇 ${s.visibleCount ?? 0}개`;
              boardBadge = s.isBoardPublic
                ? '<span class="self-tag" style="background:var(--accent-soft);color:var(--accent);">친구 공개</span>'
                : '<span class="self-tag">비공개</span>';
            } else if (isStudent) {
              boardBadge = '<span class="self-tag" style="background:var(--accent-soft);color:var(--accent);">보드 공개</span>';
              metaText = `공개 보드 ${s.visibleCount ?? 0}개 · 내가 쓴 주제 ${s.myTopics.length}/${state.topics.length}`;
            }

            return `
              <button class="student-card ${isSelf ? 'is-self' : ''}" data-student-id="${s.id}" type="button">
                <div class="student-card-top">
                  <span class="student-num-badge">${s.student_number}번</span>
                  ${boardBadge}
                </div>
                <div class="student-card-name">${escapeHtml(s.name)}</div>
                ${isStudent && !isSelf ? `<div class="topic-dots">${dotsHtml}</div>` : ''}
                <div class="student-card-meta">${escapeHtml(metaText)}</div>
              </button>
            `;
          })
          .join('')}
      </div>

      ${
        isStudent && publicFriends.length === 0
          ? `
            <div class="card" style="margin-top:16px;padding:24px;text-align:center;background:var(--bg-subtle);border-style:dashed;">
              <p style="margin:0 0 8px;font-size:15px;font-weight:700;color:var(--ink-primary);">
                아직 칭찬 보드를 공개한 친구가 없어요
              </p>
              <p style="margin:0 0 14px;font-size:13.5px;color:var(--ink-secondary);word-break:keep-all;">
                친구가 자신의 칭찬 보드에서 공개 스위치를 켜면 이곳에 카드가 나타나 들어가 볼 수 있습니다.
              </p>
              ${
                state.settings.allowWriting
                  ? '<button id="emptyHomeWriteBtn" class="btn btn-primary btn-sm" type="button">친구에게 칭찬 쓰러 가기</button>'
                  : ''
              }
            </div>
          `
          : ''
      }
    </section>
  `;

  document.getElementById('heroStudentLogin')?.addEventListener('click', () => openAuthModal('student'));
  document.getElementById('heroTeacherLogin')?.addEventListener('click', () => openAuthModal('teacher'));
  document.getElementById('heroWriteBtn')?.addEventListener('click', () => navigate('write'));
  document.getElementById('emptyHomeWriteBtn')?.addEventListener('click', () => navigate('write'));
  document.getElementById('heroMyBtn')?.addEventListener('click', () => navigate('my-messages'));
  document.getElementById('heroMyBoardBtn')?.addEventListener('click', () => {
    if (myId) navigate('student', { studentId: myId });
  });
  document.getElementById('heroAdminBtn')?.addEventListener('click', () => navigate('admin'));

  container.querySelectorAll('.student-card').forEach((card) => {
    card.addEventListener('click', () => {
      navigate('student', { studentId: Number(card.dataset.studentId) });
    });
  });
}

// ==========================================================
// 압화 아틀리에 보태니컬 엽서 HTML 생성 (단일 & 일괄 인쇄 공용)
// ==========================================================

function getBotanicalCrestSvg(color) {
  const strokeMap = {
    mint: '#68856f',
    peach: '#b17875',
    yellow: '#a88f53',
    sky: '#66849c',
  };
  const s = strokeMap[color] || '#68856f';

  if (color === 'peach') {
    return `<svg class="arch-sprig-svg" viewBox="0 0 64 26" fill="none" aria-hidden="true">
      <path d="M18 22C24 17 30 13 36 8" stroke="${s}" stroke-width="1.3" stroke-linecap="round"/>
      <path d="M27 15C24 12 24 8 27 7C29 9 29 12 27 15Z" stroke="${s}" stroke-width="1.15" fill="rgba(255,255,255,0.5)"/>
      <path d="M32 12C35 12 38 14 38 17C35 17 33 15 32 12Z" stroke="${s}" stroke-width="1.15" fill="rgba(255,255,255,0.5)"/>
      <circle cx="38" cy="7.5" r="2.2" stroke="${s}" stroke-width="1.15" fill="#fff"/>
      <circle cx="42" cy="10" r="1.8" stroke="${s}" stroke-width="1.1" fill="#fff"/>
      <circle cx="35.5" cy="11" r="1.7" stroke="${s}" stroke-width="1.1" fill="#fff"/>
    </svg>`;
  }
  if (color === 'yellow') {
    return `<svg class="arch-sprig-svg" viewBox="0 0 64 26" fill="none" aria-hidden="true">
      <path d="M14 21C22 15 32 13 48 16" stroke="${s}" stroke-width="1.25" stroke-linecap="round"/>
      <circle cx="24" cy="11" r="2.6" stroke="${s}" stroke-width="1.15" fill="#fff"/>
      <circle cx="34" cy="9.5" r="2.3" stroke="${s}" stroke-width="1.15" fill="#fff"/>
      <circle cx="43" cy="11.5" r="2.2" stroke="${s}" stroke-width="1.15" fill="#fff"/>
      <path d="M29 16L31 21M39 15L41 20" stroke="${s}" stroke-width="1.1" stroke-linecap="round"/>
    </svg>`;
  }
  if (color === 'sky') {
    return `<svg class="arch-sprig-svg" viewBox="0 0 64 26" fill="none" aria-hidden="true">
      <path d="M20 22C26 17 32 12 40 7" stroke="${s}" stroke-width="1.25" stroke-linecap="round"/>
      <ellipse cx="29" cy="13" rx="3.4" ry="1.8" transform="rotate(-38 29 13)" stroke="${s}" stroke-width="1.15" fill="rgba(255,255,255,0.55)"/>
      <ellipse cx="35" cy="14" rx="3.2" ry="1.7" transform="rotate(24 35 14)" stroke="${s}" stroke-width="1.15" fill="rgba(255,255,255,0.55)"/>
      <circle cx="41.5" cy="6.8" r="2.2" stroke="${s}" stroke-width="1.15" fill="#fff"/>
      <circle cx="44.8" cy="9.6" r="1.6" stroke="${s}" stroke-width="1.1" fill="#fff"/>
    </svg>`;
  }
  return `<svg class="arch-sprig-svg" viewBox="0 0 64 26" fill="none" aria-hidden="true">
    <path d="M19 22C26 16 33 11 43 7" stroke="${s}" stroke-width="1.25" stroke-linecap="round"/>
    <ellipse cx="27" cy="14" rx="4" ry="1.9" transform="rotate(-48 27 14)" stroke="${s}" stroke-width="1.15" fill="rgba(255,255,255,0.55)"/>
    <ellipse cx="34" cy="14.5" rx="3.8" ry="1.9" transform="rotate(18 34 14.5)" stroke="${s}" stroke-width="1.15" fill="rgba(255,255,255,0.55)"/>
    <ellipse cx="36" cy="8.5" rx="3.6" ry="1.7" transform="rotate(-35 36 8.5)" stroke="${s}" stroke-width="1.15" fill="rgba(255,255,255,0.55)"/>
    <ellipse cx="42.5" cy="10.5" rx="3.2" ry="1.6" transform="rotate(20 42.5 10.5)" stroke="${s}" stroke-width="1.15" fill="rgba(255,255,255,0.55)"/>
  </svg>`;
}

function getPostageStampSvg(color) {
  const strokeMap = {
    mint: '#68856f',
    peach: '#b17875',
    yellow: '#a88f53',
    sky: '#66849c',
  };
  const fillMap = {
    mint: '#eef5ef',
    peach: '#fbefed',
    yellow: '#fdf6e4',
    sky: '#edf4fa',
  };
  const s = strokeMap[color] || '#68856f';
  const f = fillMap[color] || '#eef5ef';
  return `<svg class="postcard-stamp-svg" viewBox="0 0 64 42" fill="none" aria-hidden="true">
    <path d="M2 15C7 12 12 18 17 15C22 12 27 18 32 15" stroke="${s}" stroke-opacity="0.42" stroke-width="1.1" stroke-linecap="round"/>
    <path d="M2 21C7 18 12 24 17 21C22 18 27 24 32 21" stroke="${s}" stroke-opacity="0.42" stroke-width="1.1" stroke-linecap="round"/>
    <path d="M2 27C7 24 12 30 17 27C22 24 27 30 32 27" stroke="${s}" stroke-opacity="0.42" stroke-width="1.1" stroke-linecap="round"/>
    <g transform="translate(31 3) rotate(5)">
      <rect x="0" y="0" width="28" height="34" rx="2.5" fill="#fffdf9" stroke="${s}" stroke-opacity="0.55" stroke-width="1.2" stroke-dasharray="2.4 1.6"/>
      <rect x="3.5" y="3.5" width="21" height="27" rx="1.5" fill="${f}" stroke="${s}" stroke-opacity="0.3" stroke-width="0.9"/>
      <path d="M14 25V15" stroke="${s}" stroke-width="1.1" stroke-linecap="round"/>
      <circle cx="14" cy="12" r="2.6" stroke="${s}" stroke-width="1.05" fill="#fff"/>
      <path d="M14 20C11.5 19.5 10.2 18 10 16.5C12 17 13.3 18.2 14 19.5Z" stroke="${s}" stroke-width="0.95" fill="#fff"/>
      <path d="M14 18.5C16.5 18 17.8 16.5 18 15C16 15.5 14.7 16.7 14 18Z" stroke="${s}" stroke-width="0.95" fill="#fff"/>
    </g>
  </svg>`;
}

function buildTeacherSpecialNoteHtml(teacherNote) {
  if (!teacherNote || !teacherNote.enabled) return '';
  const title = (teacherNote.title || '').trim();
  const content = (teacherNote.content || '').trim();
  const sign = (teacherNote.sign || '').trim();
  if (!title && !content) return '';

  return `
    <div class="teacher-special-note-wrap">
      <article class="teacher-special-note" aria-label="담임선생님의 전체 메시지">
        <img src="/assets/pressed-daisy.png?v=1" alt="" aria-hidden="true" class="teacher-note-daisy" />
        <img src="/assets/wax-seal-rose.png?v=1" alt="" aria-hidden="true" class="teacher-note-seal" />
        <div class="teacher-special-note-inner">
          <div class="teacher-special-note-head">
            <span class="teacher-special-badge">담임선생님의 한마디</span>
            ${title ? `<h2 class="teacher-special-title">${escapeHtml(title)}</h2>` : ''}
          </div>
          ${content ? `<p class="teacher-special-body">${escapeHtml(content)}</p>` : ''}
          ${
            sign
              ? `<div class="teacher-special-footer">
                  <span class="teacher-special-sign">${escapeHtml(sign)}</span>
                </div>`
              : ''
          }
        </div>
      </article>
    </div>
  `;
}

function buildStickyNoteHtml(msg, index, options = {}) {
  const topic = getTopicById(msg.topic);
  const jitter = getNoteJitter(msg.id, index);
  const isOwner = Boolean(options.isOwner);
  const isHidden = Boolean(msg.is_hidden_by_recipient);
  const isFlipped = Boolean(options.isFlipped);
  const isPrintOnly = Boolean(options.printOnly);
  const slotClass = isOwner && isHidden ? 'sticky-slot note-hidden-slot' : 'sticky-slot';
  const hiddenClass = isOwner && isHidden ? ' is-hidden-by-owner' : '';
  const crestSvg = getBotanicalCrestSvg(topic.color);
  const stampSvg = getPostageStampSvg(topic.color);

  if (isPrintOnly) {
    return `
      <div class="${slotClass}">
        <article class="sticky-note sticky-botanical sticky-${topic.color}${hiddenClass}">
          <div class="sticky-arch-dome">${crestSvg}</div>
          <div class="sticky-arch-body">
            ${stampSvg}
            <div class="sticky-meta-row">
              <span class="sticky-topic">${escapeHtml(topic.label)}</span>
            </div>
            <p class="sticky-content">${escapeHtml(msg.content)}</p>
            <div class="sticky-footer">
              <span class="sticky-author">From. ${escapeHtml(msg.author_name)}</span>
            </div>
          </div>
        </article>
      </div>
    `;
  }

  return `
    <div class="${slotClass}">
      <div
        class="sticky-flip-stage"
        style="--rot:${jitter.rot}deg; --tx:${jitter.tx}px; --ty:${jitter.ty}px;"
      >
        <div
          class="sticky-flip-card${isFlipped ? ' is-flipped' : ''}${hiddenClass}"
          data-msg-id="${msg.id}"
          role="button"
          tabindex="0"
          aria-expanded="${isFlipped ? 'true' : 'false'}"
          aria-label="From. ${escapeHtml(msg.author_name)} 친구의 칭찬 엽서 ${isFlipped ? '접기' : '펼쳐보기'}"
        >
          <!-- 앞면: 처음 들어왔을 때 보이는 엽서 커버 (보낸 사람 이름만 표시) -->
          <article class="sticky-face sticky-face-front sticky-note sticky-botanical sticky-${topic.color}">
            <div class="sticky-arch-dome">${crestSvg}</div>
            <div class="sticky-arch-body sticky-cover-body">
              ${stampSvg}
              ${
                isOwner && isHidden
                  ? '<span class="owner-hidden-badge cover-hidden-badge no-print">친구에게 가려짐</span>'
                  : ''
              }
              <div class="sticky-cover-center">
                <span class="sticky-cover-kicker">PRESSED LETTER</span>
                <div class="sticky-cover-from">From. ${escapeHtml(msg.author_name)}</div>
                <span class="sticky-cover-hint">눌러서 펼쳐보기 ↻</span>
              </div>
            </div>
          </article>

          <!-- 뒷면: 뒤집으면 펼쳐지는 메시지 본문 -->
          <article class="sticky-face sticky-face-back sticky-note sticky-botanical sticky-${topic.color}">
            <div class="sticky-arch-dome">${crestSvg}</div>
            <div class="sticky-arch-body">
              ${stampSvg}
              <div class="sticky-meta-row">
                <span class="sticky-topic">${escapeHtml(topic.label)}</span>
                ${
                  isOwner && isHidden
                    ? '<span class="owner-hidden-badge no-print">친구에게 가려짐</span>'
                    : ''
                }
              </div>
              <p class="sticky-content">${escapeHtml(msg.content)}</p>
              <div class="sticky-footer" style="${isOwner ? 'justify-content:space-between;' : ''}">
                ${
                  isOwner
                    ? `<button
                        type="button"
                        class="note-hide-btn no-print"
                        data-msg-id="${msg.id}"
                        data-hidden="${isHidden ? '1' : '0'}"
                      >${isHidden ? '다시 보이기' : '친구에게 가리기'}</button>`
                    : '<span class="sticky-flip-back-hint no-print">다시 누르면 접혀요 ↺</span>'
                }
                <span class="sticky-author">From. ${escapeHtml(msg.author_name)}</span>
              </div>
            </div>
          </article>
        </div>
      </div>
    </div>
  `;
}

// ==========================================================
// 2. 학생별 페이지 (압화 아틀리에 엽서함 + 3D 뒤집기 + 당사자 공개/가리기 + 인쇄)
// ==========================================================

function renderStudentView(container) {
  const board = state.studentBoard;
  if (!board) {
    navigate('home');
    return;
  }

  const { student, canViewBoard, isOwner, isBoardPublic, publicMessages, myMessages, allowWriting } = board;
  const isStudent = state.session && state.session.role === 'student';
  const isTeacher = state.session && state.session.role === 'teacher';
  const isSelf = Boolean(isOwner);
  const hiddenCount = publicMessages.filter((m) => m.is_hidden_by_recipient).length;
  const visibleToFriendsCount = publicMessages.length - hiddenCount;
  const allFlipped =
    publicMessages.length > 0 &&
    publicMessages.every((m) => state.flippedNoteIds.has(m.id));

  const writtenTopicSet = new Set(myMessages.map((m) => m.topic));
  const availableTopics = state.topics.filter((t) => !writtenTopicSet.has(t.id));

  let selectedTopicId =
    availableTopics.length > 0 ? availableTopics[0].id : null;

  container.innerHTML = `
    <div class="section-header no-print" style="margin-bottom:18px;">
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
        <button id="backHomeBtn" class="btn btn-secondary btn-sm" type="button">${isTeacher ? '← 전체 학생 목록' : '← 칭찬 보드 목록'}</button>
        ${isTeacher ? '<button id="backAdminBtn" class="btn btn-secondary btn-sm" type="button">교사 대시보드로</button>' : ''}
      </div>
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        ${
          isSelf
            ? `<button id="openBoardGuideBtn" class="btn btn-secondary btn-sm" type="button">? 이용 가이드</button>`
            : ''
        }
        ${
          canViewBoard
            ? `<button id="printBoardBtn" class="btn btn-primary btn-sm" type="button">이 페이지 인쇄하기</button>`
            : ''
        }
      </div>
    </div>

    ${
      isSelf
        ? `
        <section class="card no-print owner-privacy-bar" style="margin-bottom:20px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;">
            <div>
              <div style="font-size:16px;font-weight:700;color:var(--ink-primary);margin-bottom:4px;">
                내 칭찬 보드 공개 설정
              </div>
              <p style="margin:0;font-size:14px;color:var(--ink-secondary);word-break:keep-all;">
                기본적으로 내 페이지는 나만 볼 수 있어요. 스위치를 켜면 친구들도 볼 수 있으며, 아래 포스트잇을 눌러 펼친 뒤 가리고 싶은 메시지는 개별적으로 가릴 수 있습니다.
                ${
                  hiddenCount > 0
                    ? `<br /><strong style="color:var(--warm);">현재 ${hiddenCount}개의 메시지를 친구들에게 가려 두었습니다. (친구 공개 시 ${visibleToFriendsCount}개 표시)</strong>`
                    : ''
                }
              </p>
            </div>
            <label class="toggle-switch" style="background:var(--bg-subtle);padding:10px 15px;border-radius:12px;border:1px solid var(--border);">
              <input type="checkbox" id="toggleMyBoardPublic" ${isBoardPublic ? 'checked' : ''} />
              <span class="toggle-track"></span>
              <span class="toggle-label-text ${isBoardPublic ? 'toggle-on-text' : 'toggle-off-text'}" style="min-width:98px;">
                ${isBoardPublic ? '친구들에게 공개 중' : '비공개 (나만 보기)'}
              </span>
            </label>
          </div>
        </section>
      `
        : ''
    }

    <!-- 압화 엽서 보드 영역 (인쇄 대상) -->
    <section class="board-paper" id="studentBoardPaper">
      <div class="board-paper-header">
        <div>
          <div class="board-class-kicker">${escapeHtml(state.settings.className)}</div>
          <h1 class="board-student-heading">${student.student_number}번 ${escapeHtml(student.name)}의 칭찬 보드</h1>
        </div>
        <div class="board-meta-actions">
          <div class="board-meta-info">
            ${
              canViewBoard
                ? `친구들이 남긴 따뜻한 엽서 ${isSelf ? publicMessages.length : visibleToFriendsCount}장`
                : '당사자 비공개 상태'
            }
          </div>
          ${
            canViewBoard && publicMessages.length > 0
              ? `<button id="toggleAllNotesBtn" class="btn btn-secondary btn-sm no-print" type="button">
                  ${allFlipped ? '모든 엽서 접기' : '모든 엽서 펼치기'}
                </button>`
              : ''
          }
        </div>
      </div>

      ${canViewBoard ? buildTeacherSpecialNoteHtml(state.settings.teacherNote) : ''}

      ${
        canViewBoard
          ? publicMessages.length > 0
            ? `<p class="board-flip-guide no-print">✦ 각 포스트잇을 누르면 종이가 뒤집히며 친구의 메시지가 펼쳐지고, 다시 누르면 조용히 접혀요.</p>
               <div class="sticky-board">
                ${publicMessages
                  .map((m, idx) =>
                    buildStickyNoteHtml(m, idx, {
                      isOwner: isSelf,
                      isFlipped: state.flippedNoteIds.has(m.id),
                    })
                  )
                  .join('')}
              </div>`
            : `<div class="private-notice">
                <h3>아직 도착한 엽서가 없어요</h3>
                <p>친구들이 메시지를 남기고 선생님이 검수(ON)하면 이곳에 포스트잇 엽서가 붙습니다.</p>
              </div>`
          : `<div class="private-notice">
              <h3>${escapeHtml(student.name)} 친구의 칭찬 보드는 현재 비공개예요</h3>
              <p>각자의 칭찬 보드는 본인만 볼 수 있으며, 당사자가 직접 공개로 전환한 경우에만 친구들도 볼 수 있습니다.</p>
            </div>`
      }
    </section>

    <!-- 로그인한 학생이 이 친구에게 남긴 글 (비공개 상태에서도 본인 작성 글만 확인 가능) -->
    ${
      isStudent && !isSelf && myMessages.length > 0
        ? `
        <section class="card no-print" style="margin-top:22px;">
          <div class="section-header">
            <div>
              <h2 class="section-title">내가 ${escapeHtml(student.name)} 친구에게 남긴 글</h2>
              <p class="section-sub">내가 작성한 글만 보이며, 다른 친구가 작성한 글은 보이지 않습니다.</p>
            </div>
          </div>
          <div style="display:grid;gap:10px;">
            ${myMessages
              .map((m) => {
                const topic = getTopicById(m.topic);
                return `
                  <div class="my-msg-item">
                    <div class="my-msg-item-head">
                      <span class="topic-chip chip-${topic.color}">${escapeHtml(topic.label)}</span>
                      <span style="font-size:12px;color:var(--ink-muted);">From. ${escapeHtml(state.session.student.name)}</span>
                    </div>
                    <p class="my-msg-content">${escapeHtml(m.content)}</p>
                  </div>
                `;
              })
              .join('')}
          </div>
        </section>
      `
        : ''
    }

    <!-- 바로 칭찬 남기기 폼 -->
    ${
      isStudent && !isSelf
        ? `
        <section class="card no-print" style="margin-top:22px;">
          <div class="section-header">
            <div>
              <h2 class="section-title">${escapeHtml(student.name)} 친구에게 한마디 남기기</h2>
              <p class="section-sub">주제별로 한 번씩 작성할 수 있으며, 다른 주제로도 하나씩 더 남길 수 있어요.</p>
            </div>
          </div>
          ${
            !allowWriting
              ? `<p style="color:var(--ink-muted);margin:0;">현재 메시지 작성이 마감되었습니다.</p>`
              : availableTopics.length === 0
                ? `<p style="color:var(--success);font-weight:600;margin:0;">이 친구에게 4가지 주제의 메시지를 모두 작성했어요! 고마워요.</p>`
                : `
                <div class="selector-group">
                  <div class="selector-label"><span class="step-num">1</span> 주제를 골라 주세요</div>
                  <div class="topic-btn-grid" id="studentPageTopicBtns">
                    ${state.topics
                      .map((t) => {
                        const done = writtenTopicSet.has(t.id);
                        const active = !done && t.id === selectedTopicId;
                        return `
                          <button
                            type="button"
                            class="topic-btn topic-${t.color} ${active ? 'selected' : ''}"
                            data-topic-id="${t.id}"
                            ${done ? 'disabled' : ''}
                          >
                            <span class="topic-btn-title">
                              <span>${escapeHtml(t.label)}</span>
                              ${done ? '<span class="done-pill">작성 완료 ✓</span>' : ''}
                            </span>
                            <span class="topic-btn-desc">${escapeHtml(t.description)}</span>
                          </button>
                        `;
                      })
                      .join('')}
                  </div>
                </div>
                <form id="studentPageWriteForm">
                  <div class="selector-group" style="margin-bottom:14px;">
                    <div class="selector-label"><span class="step-num">2</span> 따뜻한 내용을 적어 주세요</div>
                    <textarea id="studentPageContent" class="textarea" maxlength="500" placeholder="구체적인 일화나 고마웠던 점을 적으면 친구에게 더 큰 힘이 됩니다. (최대 500자)" required></textarea>
                    <div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px;font-size:12px;color:var(--ink-muted);">
                      <span>작성자 이름: <strong>${escapeHtml(state.session.student.name)}</strong> (글 하단에 함께 표시됩니다)</span>
                      <span id="studentPageCharCount">0 / 500</span>
                    </div>
                  </div>
                  <button class="btn btn-primary" type="submit">포스트잇 남기기</button>
                </form>
              `
          }
        </section>
      `
        : ''
    }
  `;

  document.getElementById('backHomeBtn')?.addEventListener('click', () => navigate('home'));
  document.getElementById('backAdminBtn')?.addEventListener('click', () => navigate('admin'));
  document.getElementById('openBoardGuideBtn')?.addEventListener('click', () => openBoardGuideModal());
  document.getElementById('printBoardBtn')?.addEventListener('click', () => {
    document.body.classList.remove('printing-bulk');
    window.print();
  });

  // 포스트잇 엽서 3D 뒤집기 (누르면 내용 펼치기 / 다시 누르면 가리기)
  const toggleAllBtn = document.getElementById('toggleAllNotesBtn');
  const flipCards = container.querySelectorAll('.sticky-flip-card');

  function syncToggleAllLabel() {
    if (!toggleAllBtn || publicMessages.length === 0) return;
    const isAllOpen = publicMessages.every((m) => state.flippedNoteIds.has(m.id));
    toggleAllBtn.textContent = isAllOpen ? '모든 엽서 접기' : '모든 엽서 펼치기';
  }

  function toggleCardFlip(card) {
    const msgId = Number(card.dataset.msgId);
    const nextFlipped = !card.classList.contains('is-flipped');
    card.classList.toggle('is-flipped', nextFlipped);
    card.setAttribute('aria-expanded', nextFlipped ? 'true' : 'false');
    if (nextFlipped) state.flippedNoteIds.add(msgId);
    else state.flippedNoteIds.delete(msgId);
    playPaperFlipSound(nextFlipped ? 'open' : 'close');
    syncToggleAllLabel();
  }

  flipCards.forEach((card) => {
    card.addEventListener('click', (e) => {
      if (e.target.closest('.note-hide-btn')) return;
      toggleCardFlip(card);
    });
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        if (e.target.closest('.note-hide-btn')) return;
        e.preventDefault();
        toggleCardFlip(card);
      }
    });
  });

  toggleAllBtn?.addEventListener('click', () => {
    const shouldOpen = !publicMessages.every((m) => state.flippedNoteIds.has(m.id));
    flipCards.forEach((card) => {
      const msgId = Number(card.dataset.msgId);
      card.classList.toggle('is-flipped', shouldOpen);
      card.setAttribute('aria-expanded', shouldOpen ? 'true' : 'false');
      if (shouldOpen) state.flippedNoteIds.add(msgId);
      else state.flippedNoteIds.delete(msgId);
    });
    playPaperFlipSound(shouldOpen ? 'openAll' : 'closeAll');
    syncToggleAllLabel();
  });

  // 당사자: 내 보드 친구 공개 ON/OFF
  document.getElementById('toggleMyBoardPublic')?.addEventListener('change', async (e) => {
    const nextPublic = e.target.checked;
    try {
      await api('/api/my-board/settings', {
        method: 'PATCH',
        body: { isBoardPublic: nextPublic },
      });
      showToast(
        nextPublic
          ? '내 칭찬 보드를 친구들에게 공개했어요! (가린 메시지는 표시되지 않아요)'
          : '내 칭찬 보드를 비공개(나만 보기)로 변경했어요.',
        'success'
      );
      await navigate('student', { studentId: student.id, skipGuide: true, preserveFlipped: true });
    } catch (err) {
      showToast(err.message, 'error');
      e.target.checked = !nextPublic;
    }
  });

  // 당사자: 개별 포스트잇 가리기 / 다시 보이기
  container.querySelectorAll('.note-hide-btn').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const msgId = Number(btn.dataset.msgId);
      const currentlyHidden = btn.dataset.hidden === '1';
      try {
        await api(`/api/my-board/messages/${msgId}/visibility`, {
          method: 'PATCH',
          body: { isHiddenByRecipient: !currentlyHidden },
        });
        showToast(
          !currentlyHidden
            ? '이 메시지를 친구들에게 가렸습니다. (나에게는 계속 보여요)'
            : '이 메시지를 다시 친구들에게 보이도록 설정했습니다.',
          'success'
        );
        await navigate('student', { studentId: student.id, skipGuide: true, preserveFlipped: true });
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  const topicBtns = container.querySelectorAll('#studentPageTopicBtns .topic-btn:not(:disabled)');
  topicBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedTopicId = btn.dataset.topicId;
      topicBtns.forEach((b) => b.classList.toggle('selected', b.dataset.topicId === selectedTopicId));
    });
  });

  const textarea = document.getElementById('studentPageContent');
  const charCount = document.getElementById('studentPageCharCount');
  textarea?.addEventListener('input', () => {
    charCount.textContent = `${textarea.value.length} / 500`;
  });

  document.getElementById('studentPageWriteForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!selectedTopicId) {
      showToast('주제를 선택해 주세요.', 'error');
      return;
    }
    try {
      await api('/api/messages', {
        method: 'POST',
        body: {
          recipientId: student.id,
          topic: selectedTopicId,
          content: textarea.value,
        },
      });
      showToast(`${student.name} 친구에게 마음을 남겼어요! 선생님 검수 후 공개됩니다.`, 'success');
      await navigate('student', { studentId: student.id });
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

// ==========================================================
// 3. 칭찬 쓰기 (친구 & 주제 버튼식 선택)
// ==========================================================

function renderWriteView(container) {
  if (!state.session || state.session.role !== 'student') {
    container.innerHTML = `
      <section class="card" style="text-align:center;padding:44px 24px;">
        <h1 class="section-title" style="font-size:22px;margin-bottom:8px;">학생 로그인이 필요해요</h1>
        <p class="section-sub" style="margin-bottom:20px;">본인 이름과 4자리 PIN으로 로그인하면 친구들에게 칭찬을 남길 수 있습니다.</p>
        <button id="writeNeedLoginBtn" class="btn btn-primary" type="button">학생 로그인하기</button>
      </section>
    `;
    document.getElementById('writeNeedLoginBtn').addEventListener('click', () => openAuthModal('student'));
    return;
  }

  if (!state.settings.allowWriting) {
    container.innerHTML = `
      <section class="card" style="text-align:center;padding:44px 24px;">
        <h1 class="section-title" style="font-size:22px;margin-bottom:8px;">메시지 작성이 마감되었어요</h1>
        <p class="section-sub">선생님이 검수를 마친 뒤 칭찬 보드가 공개됩니다.</p>
      </section>
    `;
    return;
  }

  const myId = state.session.student.id;
  const friends = state.students.filter((s) => s.id !== myId);

  if (!state.writeRecipientId || state.writeRecipientId === myId) {
    const nextFriend = friends.find((f) => f.myTopics.length < state.topics.length) || friends[0];
    state.writeRecipientId = nextFriend ? nextFriend.id : null;
  }

  const selectedFriend = friends.find((f) => f.id === state.writeRecipientId) || null;
  const writtenSet = new Set(selectedFriend ? selectedFriend.myTopics : []);
  const availableTopics = state.topics.filter((t) => !writtenSet.has(t.id));

  if (!state.writeTopicId || writtenSet.has(state.writeTopicId)) {
    state.writeTopicId = availableTopics.length > 0 ? availableTopics[0].id : null;
  }

  container.innerHTML = `
    <section class="card">
      <div class="section-header" style="margin-bottom:22px;">
        <div>
          <h1 class="section-title" style="font-size:22px;">친구에게 따뜻한 한마디 쓰기</h1>
          <p class="section-sub">자신을 제외한 친구와 주제를 버튼으로 골라 작성하세요. 친구 한 명당 주제별로 한 번씩 적을 수 있습니다.</p>
        </div>
      </div>

      <div class="selector-group">
        <div class="selector-label"><span class="step-num">1</span> 받는 친구 선택 (본인 제외)</div>
        <div class="friend-btn-grid" id="writeFriendBtns">
          ${friends
            .map((f) => {
              const allDone = f.myTopics.length >= state.topics.length;
              const isSelected = f.id === state.writeRecipientId;
              return `
                <button
                  type="button"
                  class="choice-btn ${isSelected ? 'selected' : ''} ${allDone && !isSelected ? 'done' : ''}"
                  data-friend-id="${f.id}"
                >
                  <span>${f.student_number}번 ${escapeHtml(f.name)}</span>
                  <span class="mini-count">${f.myTopics.length}/${state.topics.length}</span>
                </button>
              `;
            })
            .join('')}
        </div>
      </div>

      <div class="selector-group">
        <div class="selector-label">
          <span class="step-num">2</span>
          ${selectedFriend ? `<strong>${escapeHtml(selectedFriend.name)}</strong> 친구에게 남길 주제 선택` : '주제 선택'}
        </div>
        <div class="topic-btn-grid" id="writeTopicBtns">
          ${state.topics
            .map((t) => {
              const done = writtenSet.has(t.id);
              const selected = !done && t.id === state.writeTopicId;
              return `
                <button
                  type="button"
                  class="topic-btn topic-${t.color} ${selected ? 'selected' : ''}"
                  data-topic-id="${t.id}"
                  ${done ? 'disabled' : ''}
                >
                  <span class="topic-btn-title">
                    <span>${escapeHtml(t.label)}</span>
                    ${done ? '<span class="done-pill">작성 완료 ✓</span>' : ''}
                  </span>
                  <span class="topic-btn-desc">${escapeHtml(t.description)}</span>
                </button>
              `;
            })
            .join('')}
        </div>
      </div>

      ${
        availableTopics.length === 0
          ? `<div class="private-notice" style="padding:26px;">
              <h3>${escapeHtml(selectedFriend?.name || '')} 친구에게는 모든 주제를 다 작성했어요!</h3>
              <p>위에서 아직 글을 남기지 않은 다른 친구를 골라 보세요.</p>
            </div>`
          : `
          <form id="quickWriteForm">
            <div class="selector-group" style="margin-bottom:16px;">
              <div class="selector-label"><span class="step-num">3</span> 메시지 작성</div>
              <textarea id="quickWriteContent" class="textarea" maxlength="500" placeholder="진심이 담긴 칭찬이나 고마웠던 기억을 적어 주세요. (최대 500자)" required></textarea>
              <div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px;font-size:12px;color:var(--ink-muted);">
                <span>보내는 사람: <strong>${escapeHtml(state.session.student.name)}</strong></span>
                <span id="quickWriteCount">0 / 500</span>
              </div>
            </div>
            <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
              <button class="btn btn-primary" type="submit">메시지 남기기</button>
              <button id="goMyWrittenBtn" class="btn btn-secondary" type="button">내가 쓴 글 확인하기</button>
            </div>
          </form>
        `
      }
    </section>
  `;

  container.querySelectorAll('#writeFriendBtns .choice-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.writeRecipientId = Number(btn.dataset.friendId);
      state.writeTopicId = null;
      renderWriteView(container);
    });
  });

  container.querySelectorAll('#writeTopicBtns .topic-btn:not(:disabled)').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.writeTopicId = btn.dataset.topicId;
      container.querySelectorAll('#writeTopicBtns .topic-btn').forEach((b) => {
        b.classList.toggle('selected', b.dataset.topicId === state.writeTopicId);
      });
    });
  });

  const ta = document.getElementById('quickWriteContent');
  const cnt = document.getElementById('quickWriteCount');
  ta?.addEventListener('input', () => {
    cnt.textContent = `${ta.value.length} / 500`;
  });

  document.getElementById('goMyWrittenBtn')?.addEventListener('click', () => navigate('my-messages'));

  document.getElementById('quickWriteForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.writeRecipientId || !state.writeTopicId) {
      showToast('친구와 주제를 선택해 주세요.', 'error');
      return;
    }
    try {
      await api('/api/messages', {
        method: 'POST',
        body: {
          recipientId: state.writeRecipientId,
          topic: state.writeTopicId,
          content: ta.value,
        },
      });
      showToast(`${selectedFriend.name} 친구에게 메시지를 저장했어요! 선생님 검수 후 공개됩니다.`, 'success');
      state.writeTopicId = null;
      await navigate('write');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

// ==========================================================
// 4. 내가 쓴 글 모아보기 (친구별로 그룹화, 남의 글 절대 노출 안 됨)
// ==========================================================

function renderMyMessagesView(container) {
  if (!state.session || state.session.role !== 'student') {
    container.innerHTML = `
      <section class="card" style="text-align:center;padding:44px 24px;">
        <h1 class="section-title" style="font-size:22px;margin-bottom:8px;">학생 로그인이 필요해요</h1>
        <p class="section-sub" style="margin-bottom:20px;">로그인하면 내가 친구들에게 작성한 글만 친구별로 모아서 볼 수 있습니다.</p>
        <button id="myMsgLoginBtn" class="btn btn-primary" type="button">학생 로그인하기</button>
      </section>
    `;
    document.getElementById('myMsgLoginBtn').addEventListener('click', () => openAuthModal('student'));
    return;
  }

  const myId = state.session.student.id;
  const groupsMap = new Map();
  for (const m of state.myMessages) {
    if (!groupsMap.has(m.recipient_id)) {
      groupsMap.set(m.recipient_id, {
        recipientId: m.recipient_id,
        recipientNumber: m.recipient_number,
        recipientName: m.recipient_name,
        messages: [],
      });
    }
    groupsMap.get(m.recipient_id).messages.push(m);
  }
  const groups = Array.from(groupsMap.values());
  const unwrittenFriends = state.students.filter(
    (s) => s.id !== myId && !groupsMap.has(s.id)
  );

  container.innerHTML = `
    <div class="section-header" style="margin-bottom:18px;">
      <div>
        <h1 class="section-title" style="font-size:22px;">내가 쓴 글 모아보기</h1>
        <p class="section-sub">
          ${escapeHtml(state.session.student.name)} 학생이 친구들에게 남긴 총 <strong>${state.myMessages.length}개</strong>의 메시지입니다. (다른 친구가 쓴 글은 볼 수 없어요)
        </p>
      </div>
      ${
        state.settings.allowWriting
          ? `<button id="myGoWriteBtn" class="btn btn-primary btn-sm" type="button">+ 새 칭찬 쓰기</button>`
          : ''
      }
    </div>

    ${
      groups.length === 0
        ? `<section class="card" style="text-align:center;padding:40px 24px;">
            <p style="margin:0 0 14px;color:var(--ink-secondary);">아직 작성한 칭찬 메시지가 없습니다.</p>
            <button id="myFirstWriteBtn" class="btn btn-primary" type="button">첫 번째 칭찬 쓰러 가기</button>
          </section>`
        : `<div class="my-groups-grid">
            ${groups
              .map(
                (g) => `
                <article class="friend-group-card">
                  <div class="friend-group-head">
                    <div>
                      <span class="student-num-badge">${g.recipientNumber}번</span>
                      <strong style="font-size:17px;margin-left:6px;">${escapeHtml(g.recipientName)}</strong>
                    </div>
                    ${
                      state.settings.allowWriting && g.messages.length < state.topics.length
                        ? `<button class="btn btn-secondary btn-sm add-more-btn" data-recipient-id="${g.recipientId}" type="button">다른 주제 더 쓰기</button>`
                        : `<span class="done-pill">${g.messages.length}/${state.topics.length} 작성</span>`
                    }
                  </div>
                  ${g.messages
                    .map((m) => {
                      const topic = getTopicById(m.topic);
                      return `
                        <div class="my-msg-item" data-msg-id="${m.id}">
                          <div class="my-msg-item-head">
                            <span class="topic-chip chip-${topic.color}">${escapeHtml(topic.label)}</span>
                            ${
                              state.settings.allowWriting
                                ? `<div style="display:flex;gap:6px;">
                                    <button class="btn btn-secondary btn-sm edit-my-msg-btn" data-msg-id="${m.id}" type="button" style="padding:3px 8px;font-size:12px;">수정</button>
                                    <button class="btn btn-danger btn-sm del-my-msg-btn" data-msg-id="${m.id}" type="button" style="padding:3px 8px;font-size:12px;">삭제</button>
                                  </div>`
                                : ''
                            }
                          </div>
                          <p class="my-msg-content">${escapeHtml(m.content)}</p>
                        </div>
                      `;
                    })
                    .join('')}
                </article>
              `
              )
              .join('')}
          </div>`
    }

    ${
      unwrittenFriends.length > 0 && state.settings.allowWriting
        ? `<section class="card" style="margin-top:22px;">
            <h2 class="section-title" style="font-size:16px;margin-bottom:10px;">아직 메시지를 남기지 않은 친구들 (${unwrittenFriends.length}명)</h2>
            <div class="friend-btn-grid">
              ${unwrittenFriends
                .map(
                  (f) => `<button class="choice-btn unwritten-btn" data-recipient-id="${f.id}" type="button">${f.student_number}번 ${escapeHtml(f.name)}에게 쓰기</button>`
                )
                .join('')}
            </div>
          </section>`
        : ''
    }
  `;

  document.getElementById('myGoWriteBtn')?.addEventListener('click', () => navigate('write'));
  document.getElementById('myFirstWriteBtn')?.addEventListener('click', () => navigate('write'));

  container.querySelectorAll('.add-more-btn, .unwritten-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      navigate('write', { recipientId: Number(btn.dataset.recipientId) });
    });
  });

  container.querySelectorAll('.edit-my-msg-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.dataset.msgId);
      const target = state.myMessages.find((m) => m.id === id);
      if (!target) return;
      const next = window.prompt('수정할 내용을 입력해 주세요:', target.content);
      if (next === null || next.trim() === target.content) return;
      try {
        await api(`/api/messages/${id}`, { method: 'PUT', body: { content: next } });
        showToast('메시지가 수정되었습니다.', 'success');
        await navigate('my-messages');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  container.querySelectorAll('.del-my-msg-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.dataset.msgId);
      if (!window.confirm('이 메시지를 삭제할까요? 삭제 후 같은 주제로 다시 작성할 수 있습니다.')) return;
      try {
        await api(`/api/messages/${id}`, { method: 'DELETE' });
        showToast('메시지가 삭제되었습니다.');
        await navigate('my-messages');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

// ==========================================================
// 5. 교사(관리자) 전용 대시보드
// ==========================================================

function renderAdminView(container) {
  if (!state.session || state.session.role !== 'teacher') {
    container.innerHTML = `
      <section class="card" style="text-align:center;padding:48px 24px;">
        <h1 class="section-title" style="font-size:22px;margin-bottom:8px;">교사 전용 대시보드</h1>
        <p class="section-sub" style="margin-bottom:20px;">작성 현황 확인, 메시지 ON/OFF 검수, 전체 인쇄 및 행동특성 엑셀 다운로드는 교사 로그인 후 이용할 수 있습니다.</p>
        <button id="adminNeedLoginBtn" class="btn btn-warm" type="button">교사 비밀번호로 로그인</button>
      </section>
    `;
    document.getElementById('adminNeedLoginBtn').addEventListener('click', () => openAuthModal('teacher'));
    return;
  }

  const data = state.admin.data;
  if (!data) return;

  container.innerHTML = `
    <div class="admin-top-bar">
      <div>
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
          <h1 class="section-title" style="font-size:24px;">교사 대시보드</h1>
          ${
            data.dbMode === 'postgres'
              ? `<span class="status-badge status-public">영구 DB 연결됨 (PostgreSQL)</span>`
              : `<span class="status-badge" style="background:var(--warm-soft);color:#9a4720;border:1px solid #eabaa1;">로컬 임시 저장 (DATABASE_URL 미설정)</span>`
          }
        </div>
        <p class="section-sub">메시지 검수(ON/OFF), 교우관계 분석, 작성 현황 확인 및 행동특성 참고용 엑셀 다운로드</p>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
        <label class="toggle-switch card" style="padding:8px 13px;border-radius:10px;" title="끄면 학생들이 새로 글을 쓰거나 수정할 수 없습니다.">
          <input type="checkbox" id="toggleAllowWriting" ${data.settings.allowWriting ? 'checked' : ''} />
          <span class="toggle-track"></span>
          <span class="toggle-label-text ${data.settings.allowWriting ? 'toggle-on-text' : 'toggle-off-text'}" style="min-width:64px;">
            ${data.settings.allowWriting ? '작성 허용' : '작성 마감'}
          </span>
        </label>

        <button id="exportExcelBtn" class="btn btn-primary btn-sm" type="button">행동특성 엑셀 다운로드 (.xlsx)</button>
        <button id="printAllBtn" class="btn btn-secondary btn-sm" type="button">전체 학생 일괄 인쇄</button>
      </div>
    </div>

    <div class="stats-row">
      <div class="stat-card">
        <div class="stat-label">등록 학생 수</div>
        <div class="stat-value">${data.stats.studentCount}명</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">총 작성 메시지</div>
        <div class="stat-value">${data.stats.messageCount}개</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">검수 완료 ON (본인 열람·출력·엑셀 포함)</div>
        <div class="stat-value text-success">${data.stats.visibleCount}개</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">검수 대기 OFF (비공개)</div>
        <div class="stat-value text-warm">${data.stats.hiddenCount}개</div>
      </div>
    </div>

    <div class="admin-tabs">
      <button class="admin-tab-btn ${state.admin.tab === 'moderation' ? 'active' : ''}" data-admin-tab="moderation" type="button">메시지 검수 (ON/OFF)</button>
      <button class="admin-tab-btn ${state.admin.tab === 'matrix' ? 'active' : ''}" data-admin-tab="matrix" type="button">작성 현황 대시보드</button>
      <button class="admin-tab-btn ${state.admin.tab === 'graph' ? 'active' : ''}" data-admin-tab="graph" type="button">교우관계</button>
      <button class="admin-tab-btn ${state.admin.tab === 'students' ? 'active' : ''}" data-admin-tab="students" type="button">
        학생 명단 & 승인${data.stats.pendingCount > 0 ? `<span class="badge-pending">${data.stats.pendingCount}</span>` : ''}
      </button>
      <button class="admin-tab-btn ${state.admin.tab === 'qr' ? 'active' : ''}" data-admin-tab="qr" type="button">접속 QR 코드</button>
      <button class="admin-tab-btn ${state.admin.tab === 'settings' ? 'active' : ''}" data-admin-tab="settings" type="button">학급 설정</button>
    </div>

    <div id="adminTabPanel"></div>
  `;

  document.getElementById('toggleAllowWriting').addEventListener('change', async (e) => {
    try {
      await api('/api/admin/settings', { method: 'PATCH', body: { allowWriting: e.target.checked } });
      showToast(e.target.checked ? '학생 메시지 작성이 허용되었습니다.' : '학생 메시지 작성이 마감되었습니다.');
      await navigate('admin');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('exportExcelBtn').addEventListener('click', () => {
    window.location.href = '/api/admin/export-excel';
    showToast('오프(OFF) 메시지를 제외한 학생별 행동특성 엑셀을 다운로드합니다.', 'success');
  });

  document.getElementById('printAllBtn').addEventListener('click', handleBulkPrint);

  container.querySelectorAll('.admin-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.admin.tab = btn.dataset.adminTab;
      renderAdminView(container);
    });
  });

  const panel = document.getElementById('adminTabPanel');
  if (state.admin.tab === 'moderation') {
    renderAdminModerationTab(panel, data);
  } else if (state.admin.tab === 'matrix') {
    renderAdminMatrixTab(panel, data);
  } else if (state.admin.tab === 'graph') {
    renderAdminGraphTab(panel, data);
  } else if (state.admin.tab === 'students') {
    renderAdminStudentsTab(panel, data);
  } else if (state.admin.tab === 'qr') {
    renderAdminQrTab(panel, data);
  } else if (state.admin.tab === 'settings') {
    renderAdminSettingsTab(panel, data);
  }
}

// ==========================================================
// 교사 전용: 교우관계 친밀도 다중그래프 분석 & 렌더링
// ==========================================================

const WARMTH_KEYWORDS = [
  '같이', '함께', '항상', '늘', '고마워', '고맙', '재밌', '재미', '웃', '최고',
  '내년에도', '행복', '위로', '고민', '소중', '든든', '친절', '감동', '좋아',
  '배려', '응원', '즐거', '오래', '친해', '베프', '단짝', '감사', '사랑', '멋져', '멋있',
];

function analyzeRelationships(students, allMessages, onlyVisible) {
  const messages = onlyVisible ? allMessages.filter((m) => m.is_visible) : allMessages;
  const directedMap = new Map();
  const recvCountMap = new Map();
  const sentCountMap = new Map();

  for (const s of students) {
    recvCountMap.set(s.id, 0);
    sentCountMap.set(s.id, 0);
  }

  for (const m of messages) {
    const key = `${m.author_id}->${m.recipient_id}`;
    if (!directedMap.has(key)) directedMap.set(key, []);
    directedMap.get(key).push(m);
    sentCountMap.set(m.author_id, (sentCountMap.get(m.author_id) || 0) + 1);
    recvCountMap.set(m.recipient_id, (recvCountMap.get(m.recipient_id) || 0) + 1);
  }

  const pairs = [];
  const studentLinks = new Map();
  for (const s of students) {
    studentLinks.set(s.id, { high: [], mid: [], low: [] });
  }

  for (let i = 0; i < students.length; i++) {
    for (let j = i + 1; j < students.length; j++) {
      const a = students[i];
      const b = students[j];
      const ab = directedMap.get(`${a.id}->${b.id}`) || [];
      const ba = directedMap.get(`${b.id}->${a.id}`) || [];
      const combined = [...ab, ...ba];
      const totalCount = combined.length;
      const isMutual = ab.length > 0 && ba.length > 0;

      // 친밀도 점수 산출 (0 ~ 100)
      let score = 0;
      let keywordHits = 0;
      let avgLen = 0;

      if (totalCount > 0) {
        if (isMutual) score += 32; // 양방향 상호 교류 가산
        score += Math.min(36, totalCount * 12); // 작성 건수(주제 다양성)
        const totalChars = combined.reduce((acc, m) => acc + String(m.content || '').trim().length, 0);
        avgLen = Math.round(totalChars / totalCount);
        score += Math.min(16, Math.round(avgLen / 4)); // 글의 정성/구체성

        const fullText = combined.map((m) => m.content || '').join(' ');
        for (const kw of WARMTH_KEYWORDS) {
          if (fullText.includes(kw)) keywordHits++;
        }
        score += Math.min(16, keywordHits * 4); // 친밀 표현 가산
      }

      score = Math.min(100, score);

      let level = 'low'; // 하 (파랑)
      if (score >= 55) level = 'high'; // 상 (빨강)
      else if (score >= 25) level = 'mid'; // 중 (노랑)

      const pairKey = `${a.id}-${b.id}`;
      const pair = {
        key: pairKey,
        a,
        b,
        ab,
        ba,
        totalCount,
        isMutual,
        score,
        avgLen,
        keywordHits,
        level,
      };
      pairs.push(pair);

      studentLinks.get(a.id)[level].push({ other: b, pair });
      studentLinks.get(b.id)[level].push({ other: a, pair });
    }
  }

  return { pairs, studentLinks, recvCountMap, sentCountMap };
}

function computeGraphPositions(students, pairs, layout, width, height) {
  const cx = width / 2;
  const cy = height / 2;
  const n = students.length;
  const radius = Math.min(width, height) * 0.39;
  const pos = new Map();

  // 기본 원형 배치
  students.forEach((s, idx) => {
    const angle = (2 * Math.PI * idx) / Math.max(1, n) - Math.PI / 2;
    pos.set(s.id, {
      x: cx + radius * Math.cos(angle),
      y: cy + radius * Math.sin(angle),
      vx: 0,
      vy: 0,
    });
  });

  if (layout !== 'cluster' || n <= 2) {
    return pos;
  }

  // 친밀도 클러스터 Force-directed 배치 (친한 학생끼리 가까이 모이도록)
  const pad = 54;
  for (let iter = 0; iter < 140; iter++) {
    // 노드 간 반발력 (겹침 방지)
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const p1 = pos.get(students[i].id);
        const p2 = pos.get(students[j].id);
        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        const dist = Math.max(18, Math.hypot(dx, dy));
        const repulse = 2600 / (dist * dist);
        const fx = (dx / dist) * repulse;
        const fy = (dy / dist) * repulse;
        p1.vx -= fx;
        p1.vy -= fy;
        p2.vx += fx;
        p2.vy += fy;
      }
    }

    // 친밀도에 따른 인력
    for (const pair of pairs) {
      if (pair.level === 'low') continue;
      const p1 = pos.get(pair.a.id);
      const p2 = pos.get(pair.b.id);
      const dx = p2.x - p1.x;
      const dy = p2.y - p1.y;
      const dist = Math.max(1, Math.hypot(dx, dy));
      const ideal = pair.level === 'high' ? 115 : 195;
      const strength = pair.level === 'high' ? 0.045 : 0.015;
      const force = (dist - ideal) * strength;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      p1.vx += fx;
      p1.vy += fy;
      p2.vx -= fx;
      p2.vy -= fy;
    }

    // 중심 중력 + 감쇠 + 경계 유지
    for (const s of students) {
      const p = pos.get(s.id);
      p.vx += (cx - p.x) * 0.008;
      p.vy += (cy - p.y) * 0.008;
      p.vx *= 0.82;
      p.vy *= 0.82;
      p.x = Math.max(pad, Math.min(width - pad, p.x + p.vx));
      p.y = Math.max(pad, Math.min(height - pad, p.y + p.vy));
    }
  }

  return pos;
}

function makeCurvedEdgePath(x1, y1, x2, y2, curveOffset, nodeRadius = 21) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.max(1, Math.hypot(dx, dy));
  const ux = dx / dist;
  const uy = dy / dist;

  // 시작/끝 점을 노드 원 테두리에 맞춤
  const sx = x1 + ux * nodeRadius;
  const sy = y1 + uy * nodeRadius;
  const ex = x2 - ux * (nodeRadius + 4);
  const ey = y2 - uy * (nodeRadius + 4);

  if (curveOffset === 0) {
    return `M ${sx.toFixed(1)} ${sy.toFixed(1)} L ${ex.toFixed(1)} ${ey.toFixed(1)}`;
  }

  // 수직 법선 벡터로 곡선 제어점 계산
  const mx = (sx + ex) / 2;
  const my = (sy + ey) / 2;
  const nx = -uy;
  const ny = ux;
  const cx = mx + nx * curveOffset;
  const cy = my + ny * curveOffset;

  return `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`;
}

function renderAdminGraphTab(panel, data) {
  const g = state.admin.graph;
  const students = data.students || [];

  if (students.length < 2) {
    panel.innerHTML = `<section class="card"><p style="margin:0;color:var(--ink-muted);">교우관계 그래프를 그리려면 최소 2명 이상의 학생이 필요합니다.</p></section>`;
    return;
  }

  const { pairs, studentLinks, recvCountMap } = analyzeRelationships(
    students,
    data.messages || [],
    g.onlyVisible
  );

  const selectedStuId = g.selectedStudentId;
  const selectedPairKey = g.selectedPairKey;

  // 학생이 선택된 경우 그 학생이 포함된 관계(선)만 남기고 나머지 선은 완전히 숨김
  const scopedPairs = selectedStuId
    ? pairs.filter((p) => p.a.id === selectedStuId || p.b.id === selectedStuId)
    : pairs;

  const highCount = scopedPairs.filter((p) => p.level === 'high').length;
  const midCount = scopedPairs.filter((p) => p.level === 'mid').length;
  const lowCount = scopedPairs.filter((p) => p.level === 'low').length;

  const isolatedStudents = students.filter(
    (s) => studentLinks.get(s.id).high.length === 0 && studentLinks.get(s.id).mid.length === 0
  );

  const W = 780;
  const H = 640;
  const positions = computeGraphPositions(students, pairs, g.layout, W, H);

  const colorMap = {
    high: '#e05252',
    mid: '#e5a91a',
    low: '#4a8fe7',
  };

  // 표시할 엣지 필터링 (파랑 → 노랑 → 빨강 순으로 그려서 친한 빨강선이 가장 선명하게 위로 올라오도록)
  const orderRank = { low: 0, mid: 1, high: 2 };
  const visiblePairs = scopedPairs
    .filter((p) => {
      if (p.level === 'high' && !g.showHigh) return false;
      if (p.level === 'mid' && !g.showMid) return false;
      if (p.level === 'low' && !g.showLow) return false;
      return true;
    })
    .sort((a, b) => orderRank[a.level] - orderRank[b.level]);

  // 다중그래프 엣지 SVG 생성 (양방향이면 A→B, B→A 두 가닥 곡선으로 표현!)
  const edgesSvg = visiblePairs
    .map((pair) => {
      const pA = positions.get(pair.a.id);
      const pB = positions.get(pair.b.id);
      const color = colorMap[pair.level];
      const isSelectedPair = selectedPairKey === pair.key;

      let opacity = pair.level === 'high' ? 0.85 : pair.level === 'mid' ? 0.72 : 0.24;
      if (selectedStuId) {
        opacity = pair.level === 'low' ? 0.65 : 0.95;
      }
      if (selectedPairKey) {
        opacity = isSelectedPair ? 1 : 0.18;
      }

      const baseWidth = pair.level === 'high' ? 2.6 : pair.level === 'mid' ? 2.0 : 1.15;
      const strokeWidth = isSelectedPair ? baseWidth + 1.4 : baseWidth;

      const paths = [];
      if (pair.isMutual) {
        // 양방향 다중 엣지: A→B 곡선 + B→A 반대 방향 곡선
        const d1 = makeCurvedEdgePath(pA.x, pA.y, pB.x, pB.y, 18);
        const d2 = makeCurvedEdgePath(pB.x, pB.y, pA.x, pA.y, 18);
        paths.push(
          `<path class="graph-edge" data-pair-key="${pair.key}" d="${d1}" stroke="${color}" stroke-width="${strokeWidth}" opacity="${opacity}" marker-end="url(#arrow-${pair.level})"><title>${escapeHtml(pair.a.name)} → ${escapeHtml(pair.b.name)} (${pair.ab.length}건)</title></path>`
        );
        paths.push(
          `<path class="graph-edge" data-pair-key="${pair.key}" d="${d2}" stroke="${color}" stroke-width="${strokeWidth}" opacity="${opacity}" marker-end="url(#arrow-${pair.level})"><title>${escapeHtml(pair.b.name)} → ${escapeHtml(pair.a.name)} (${pair.ba.length}건)</title></path>`
        );
      } else if (pair.ab.length > 0) {
        // 단방향 A→B
        const d = makeCurvedEdgePath(pA.x, pA.y, pB.x, pB.y, 10);
        paths.push(
          `<path class="graph-edge" data-pair-key="${pair.key}" d="${d}" stroke="${color}" stroke-width="${strokeWidth}" opacity="${opacity}" marker-end="url(#arrow-${pair.level})"><title>${escapeHtml(pair.a.name)} → ${escapeHtml(pair.b.name)} (${pair.ab.length}건)</title></path>`
        );
      } else if (pair.ba.length > 0) {
        // 단방향 B→A
        const d = makeCurvedEdgePath(pB.x, pB.y, pA.x, pA.y, 10);
        paths.push(
          `<path class="graph-edge" data-pair-key="${pair.key}" d="${d}" stroke="${color}" stroke-width="${strokeWidth}" opacity="${opacity}" marker-end="url(#arrow-${pair.level})"><title>${escapeHtml(pair.b.name)} → ${escapeHtml(pair.a.name)} (${pair.ba.length}건)</title></path>`
        );
      } else {
        // 교류 없음 (하 · 파랑)
        const d = makeCurvedEdgePath(pA.x, pA.y, pB.x, pB.y, 0);
        paths.push(
          `<path class="graph-edge" data-pair-key="${pair.key}" d="${d}" stroke="${color}" stroke-width="${strokeWidth}" stroke-dasharray="4 4" opacity="${opacity}"><title>${escapeHtml(pair.a.name)} ↔ ${escapeHtml(pair.b.name)} (교류 없음 · 하)</title></path>`
        );
      }
      return paths.join('');
    })
    .join('');

  // 학생 노드 SVG 생성
  const nodesSvg = students
    .map((s) => {
      const p = positions.get(s.id);
      const links = studentLinks.get(s.id);
      const highCnt = links.high.length;
      const isSelected = selectedStuId === s.id;
      const isConnectedToSelected =
        selectedStuId &&
        visiblePairs.some(
          (pr) =>
            (pr.a.id === selectedStuId && pr.b.id === s.id) ||
            (pr.b.id === selectedStuId && pr.a.id === s.id)
        );
      const nodeOpacity = !selectedStuId || isSelected || isConnectedToSelected ? 1 : 0.32;
      const r = Math.min(24, 17 + Math.min(7, Math.floor((recvCountMap.get(s.id) || 0) / 2)));
      const strokeColor = isSelected ? '#2d5e4e' : highCnt > 0 ? '#e05252' : '#94a3b8';
      const fillColor = isSelected ? '#e6f0eb' : '#ffffff';

      return `
        <g class="graph-node" data-student-id="${s.id}" opacity="${nodeOpacity}">
          <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${r}" fill="${fillColor}" stroke="${strokeColor}" stroke-width="${isSelected ? 3.5 : 2}" />
          <text x="${p.x.toFixed(1)}" y="${(p.y + 4).toFixed(1)}" text-anchor="middle" font-size="11.5" font-weight="700" fill="#1e2923">${s.student_number}</text>
          <text x="${p.x.toFixed(1)}" y="${(p.y + r + 15).toFixed(1)}" text-anchor="middle" font-size="12" font-weight="700" fill="#1e2923" stroke="#fcfbf8" stroke-width="4" paint-order="stroke">${escapeHtml(s.name)}</text>
        </g>
      `;
    })
    .join('');

  // 우측 상세 사이드바 내용 구성
  let sidebarHtml = '';
  if (selectedPairKey) {
    const pair = pairs.find((p) => p.key === selectedPairKey);
    if (pair) {
      const levelLabel = pair.level === 'high' ? '상 (친함)' : pair.level === 'mid' ? '중 (보통)' : '하 (안친함·교류 적음)';
      sidebarHtml = `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:12px;">
          <h3 style="margin:0;font-size:17px;">${pair.a.student_number}번 ${escapeHtml(pair.a.name)} ↔ ${pair.b.student_number}번 ${escapeHtml(pair.b.name)}</h3>
          <button id="clearGraphSelection" class="btn btn-secondary btn-sm" type="button" style="min-height:32px;padding:4px 10px;font-size:12px;">초기화</button>
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:14px;">
          <span class="rel-badge rel-${pair.level}">${levelLabel}</span>
          <span style="font-size:13px;color:var(--ink-secondary);font-weight:600;">친밀도 ${pair.score}점</span>
          <span style="font-size:12.5px;color:var(--ink-muted);">${pair.isMutual ? '양방향 교류' : pair.totalCount > 0 ? '단방향 교류' : '교류 없음'}</span>
        </div>
        <div style="font-size:12.5px;color:var(--ink-muted);background:var(--bg-subtle);padding:10px 12px;border-radius:10px;margin-bottom:14px;">
          총 ${pair.totalCount}건 (평균 ${pair.avgLen}자 · 친밀 표현 ${pair.keywordHits}회)
        </div>
        ${
          pair.totalCount === 0
            ? `<p style="font-size:14px;color:var(--ink-muted);margin:0;">서로 남긴 메시지가 아직 없습니다.</p>`
            : `<div style="display:grid;gap:10px;">
                ${[...pair.ab, ...pair.ba]
                  .map((m) => {
                    const t = getTopicById(m.topic);
                    return `
                      <div class="my-msg-item">
                        <div class="my-msg-item-head">
                          <span style="font-size:12.5px;font-weight:700;">${escapeHtml(m.author_name)} → ${escapeHtml(m.recipient_name)}</span>
                          <span class="topic-chip chip-${t.color}">${escapeHtml(t.shortLabel)}</span>
                        </div>
                        <p class="my-msg-content" style="font-size:13.5px;">${escapeHtml(m.content)}</p>
                      </div>
                    `;
                  })
                  .join('')}
              </div>`
        }
      `;
    }
  } else if (selectedStuId) {
    const stu = students.find((s) => s.id === selectedStuId);
    const links = studentLinks.get(selectedStuId);
    if (stu && links) {
      const renderGroup = (title, badgeClass, items) => `
        <div style="margin-bottom:14px;">
          <div style="display:flex;align-items:center;gap:6px;margin-bottom:8px;">
            <span class="rel-badge ${badgeClass}">${title} (${items.length}명)</span>
          </div>
          ${
            items.length === 0
              ? `<p style="margin:0;font-size:13px;color:var(--ink-muted);">해당 친구가 없습니다.</p>`
              : `<div style="display:flex;flex-wrap:wrap;gap:6px;">
                  ${items
                    .sort((x, y) => y.pair.score - x.pair.score)
                    .map(
                      ({ other, pair }) =>
                        `<button class="rel-friend-btn inspect-pair-btn" data-pair-key="${pair.key}" type="button">${other.student_number}번 ${escapeHtml(other.name)} <span style="font-size:11px;color:var(--ink-muted);">${pair.score}점</span></button>`
                    )
                    .join('')}
                </div>`
          }
        </div>
      `;

      sidebarHtml = `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:12px;">
          <h3 style="margin:0;font-size:18px;">${stu.student_number}번 ${escapeHtml(stu.name)} 교우관계</h3>
          <button id="clearGraphSelection" class="btn btn-secondary btn-sm" type="button" style="min-height:32px;padding:4px 10px;font-size:12px;">전체 보기</button>
        </div>
        <p style="margin:0 0 14px;font-size:13px;color:var(--ink-muted);">친구 이름을 누르면 두 학생이 주고받은 실제 메시지를 볼 수 있습니다.</p>
        ${renderGroup('상 · 친함', 'rel-high', links.high)}
        ${renderGroup('중 · 보통', 'rel-mid', links.mid)}
        ${renderGroup('하 · 안친함/교류 적음', 'rel-low', links.low)}
      `;
    }
  } else {
    sidebarHtml = `
      <h3 style="margin:0 0 8px;font-size:17px;">교우관계 분석 안내</h3>
      <p style="margin:0 0 14px;font-size:13.5px;color:var(--ink-secondary);line-height:1.6;">
        학생들이 서로 남긴 메시지의 <strong>양방향 상호성, 작성 건수, 글의 구체성, 친밀 표현</strong>을 종합해 친밀도를 <strong>상·중·하</strong>로 구분했습니다.
      </p>
      <div style="display:grid;gap:8px;margin-bottom:16px;font-size:13px;">
        <div style="display:flex;justify-content:space-between;padding:8px 11px;border-radius:10px;background:#fef2f2;color:#b91c1c;">
          <strong>빨강선 · 상 (친함, 55점↑)</strong><span>${highCount}쌍</span>
        </div>
        <div style="display:flex;justify-content:space-between;padding:8px 11px;border-radius:10px;background:#fefce8;color:#92400e;">
          <strong>노랑선 · 중 (보통, 25~54점)</strong><span>${midCount}쌍</span>
        </div>
        <div style="display:flex;justify-content:space-between;padding:8px 11px;border-radius:10px;background:#eff6ff;color:#1d4ed8;">
          <strong>파랑선 · 하 (안친함, 24점↓)</strong><span>${lowCount}쌍</span>
        </div>
      </div>
      <div style="font-size:13px;color:var(--ink-secondary);background:var(--bg-subtle);padding:12px;border-radius:12px;margin-bottom:14px;">
        <strong>사용 팁:</strong><br />
        • <strong>학생 점 클릭</strong> → 그 학생의 친한/보통/안친한 친구만 강조<br />
        • <strong>연결선 클릭</strong> → 두 학생이 주고받은 실제 글 확인<br />
        • <strong>이중 곡선(화살표 2개)</strong> → 서로 글을 주고받은 양방향 관계
      </div>
      ${
        isolatedStudents.length > 0
          ? `<div style="padding:12px;border-radius:12px;background:var(--warm-soft);border:1px solid #eabaa1;">
              <div style="font-size:13px;font-weight:700;color:#9a4720;margin-bottom:6px;">관심이 필요한 학생 (상·중 연결 0명)</div>
              <div style="display:flex;flex-wrap:wrap;gap:6px;">
                ${isolatedStudents
                  .map(
                    (s) =>
                      `<button class="rel-friend-btn select-stu-btn" data-student-id="${s.id}" type="button">${s.student_number}번 ${escapeHtml(s.name)}</button>`
                  )
                  .join('')}
              </div>
            </div>`
          : `<div style="padding:10px 12px;border-radius:12px;background:var(--success-soft);color:var(--success);font-size:13px;font-weight:600;">모든 학생이 1명 이상의 친구와 교류(상·중)하고 있습니다.</div>`
      }
    `;
  }

  panel.innerHTML = `
    <div class="graph-toolbar">
      <div class="graph-toggle-group">
        <label class="edge-toggle-pill pill-high ${g.showHigh ? 'active' : ''}">
          <input type="checkbox" id="graphToggleHigh" ${g.showHigh ? 'checked' : ''} />
          <span class="swatch" style="background:#e05252;"></span>
          <span>친함 · 빨강선 (${highCount})</span>
        </label>
        <label class="edge-toggle-pill pill-mid ${g.showMid ? 'active' : ''}">
          <input type="checkbox" id="graphToggleMid" ${g.showMid ? 'checked' : ''} />
          <span class="swatch" style="background:#e5a91a;"></span>
          <span>보통 · 노랑선 (${midCount})</span>
        </label>
        <label class="edge-toggle-pill pill-low ${g.showLow ? 'active' : ''}">
          <input type="checkbox" id="graphToggleLow" ${g.showLow ? 'checked' : ''} />
          <span class="swatch" style="background:#4a8fe7;"></span>
          <span>안친함 · 파랑선 (${lowCount})</span>
        </label>
      </div>

      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        <select id="graphLayoutSelect" class="select" style="width:auto;min-height:38px;padding:6px 12px;font-size:13.5px;">
          <option value="circle" ${g.layout === 'circle' ? 'selected' : ''}>원형 배치 (전체 보기)</option>
          <option value="cluster" ${g.layout === 'cluster' ? 'selected' : ''}>친밀도 모임 배치 (그룹 파악)</option>
        </select>
        <label style="display:inline-flex;align-items:center;gap:6px;font-size:13px;color:var(--ink-secondary);cursor:pointer;">
          <input type="checkbox" id="graphOnlyVisible" ${g.onlyVisible ? 'checked' : ''} />
          검수 ON 글만 반영
        </label>
      </div>
    </div>

    <div class="graph-layout">
      <section class="graph-stage-card">
        <svg class="graph-svg" xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="학급 교우관계 친밀도 다중그래프">
          <defs>
            <marker id="arrow-high" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse">
              <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#e05252" />
            </marker>
            <marker id="arrow-mid" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
              <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#e5a91a" />
            </marker>
            <marker id="arrow-low" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="4.5" markerHeight="4.5" orient="auto-start-reverse">
              <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#4a8fe7" />
            </marker>
          </defs>
          <g class="edges-layer">${edgesSvg}</g>
          <g class="nodes-layer">${nodesSvg}</g>
        </svg>
      </section>

      <aside class="graph-sidebar">${sidebarHtml}</aside>
    </div>
  `;

  document.getElementById('graphToggleHigh').addEventListener('change', (e) => {
    g.showHigh = e.target.checked;
    renderAdminGraphTab(panel, data);
  });
  document.getElementById('graphToggleMid').addEventListener('change', (e) => {
    g.showMid = e.target.checked;
    renderAdminGraphTab(panel, data);
  });
  document.getElementById('graphToggleLow').addEventListener('change', (e) => {
    g.showLow = e.target.checked;
    renderAdminGraphTab(panel, data);
  });
  document.getElementById('graphLayoutSelect').addEventListener('change', (e) => {
    g.layout = e.target.value;
    renderAdminGraphTab(panel, data);
  });
  document.getElementById('graphOnlyVisible').addEventListener('change', (e) => {
    g.onlyVisible = e.target.checked;
    renderAdminGraphTab(panel, data);
  });

  panel.querySelectorAll('.graph-node, .select-stu-btn').forEach((el) => {
    el.addEventListener('click', () => {
      const sid = Number(el.dataset.studentId);
      g.selectedPairKey = null;
      g.selectedStudentId = g.selectedStudentId === sid ? null : sid;
      renderAdminGraphTab(panel, data);
    });
  });

  panel.querySelectorAll('.graph-edge, .inspect-pair-btn').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      g.selectedPairKey = el.dataset.pairKey;
      renderAdminGraphTab(panel, data);
    });
  });

  document.getElementById('clearGraphSelection')?.addEventListener('click', () => {
    g.selectedStudentId = null;
    g.selectedPairKey = null;
    renderAdminGraphTab(panel, data);
  });
}

function getFilteredAdminMessages(messages) {
  const f = state.admin.filters;
  const q = f.query.trim().toLowerCase();
  return messages.filter((m) => {
    if (f.recipientId && String(m.recipient_id) !== String(f.recipientId)) return false;
    if (f.authorId && String(m.author_id) !== String(f.authorId)) return false;
    if (f.topic && m.topic !== f.topic) return false;
    if (f.visibility === 'on' && !m.is_visible) return false;
    if (f.visibility === 'off' && m.is_visible) return false;
    if (q) {
      const hay = `${m.content} ${m.author_name} ${m.recipient_name}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderAdminModerationTab(panel, data) {
  const f = state.admin.filters;
  const filtered = getFilteredAdminMessages(data.messages);

  panel.innerHTML = `
    <div class="filter-bar">
      <select id="filterRecipient" class="select">
        <option value="">받는 학생 전체</option>
        ${data.students
          .map(
            (s) =>
              `<option value="${s.id}" ${String(f.recipientId) === String(s.id) ? 'selected' : ''}>${s.student_number}번 ${escapeHtml(s.name)}</option>`
          )
          .join('')}
      </select>

      <select id="filterAuthor" class="select">
        <option value="">적은 학생 전체</option>
        ${data.students
          .map(
            (s) =>
              `<option value="${s.id}" ${String(f.authorId) === String(s.id) ? 'selected' : ''}>${s.student_number}번 ${escapeHtml(s.name)}</option>`
          )
          .join('')}
      </select>

      <select id="filterTopic" class="select">
        <option value="">주제 전체</option>
        ${data.topics
          .map(
            (t) =>
              `<option value="${t.id}" ${f.topic === t.id ? 'selected' : ''}>${escapeHtml(t.label)}</option>`
          )
          .join('')}
      </select>

      <select id="filterVisibility" class="select">
        <option value="all" ${f.visibility === 'all' ? 'selected' : ''}>ON/OFF 전체</option>
        <option value="on" ${f.visibility === 'on' ? 'selected' : ''}>ON (포함)만</option>
        <option value="off" ${f.visibility === 'off' ? 'selected' : ''}>OFF (제외)만</option>
      </select>

      <input id="filterQuery" class="input" type="search" placeholder="내용·이름 검색..." value="${escapeHtml(f.query)}" style="flex:1;min-width:160px;" />

      <button id="resetFiltersBtn" class="btn btn-secondary btn-sm" type="button">필터 초기화</button>
    </div>

    <div class="section-header" style="margin-bottom:10px;">
      <span style="font-size:13.5px;color:var(--ink-secondary);">검색 결과 <strong>${filtered.length}개</strong> (ON 스위치를 끄면 공개 페이지·출력물·엑셀에서 제외됩니다)</span>
      <div style="display:flex;gap:6px;">
        <button id="bulkOnBtn" class="btn btn-secondary btn-sm" type="button" ${filtered.length === 0 ? 'disabled' : ''}>현재 목록 모두 ON</button>
        <button id="bulkOffBtn" class="btn btn-secondary btn-sm" type="button" ${filtered.length === 0 ? 'disabled' : ''}>현재 목록 모두 OFF</button>
      </div>
    </div>

    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th style="width:110px;">공개/출력</th>
            <th style="width:110px;">받는 학생</th>
            <th style="width:155px;">주제</th>
            <th>메시지 내용</th>
            <th style="width:105px;">적은 학생</th>
            <th style="width:125px;">관리</th>
          </tr>
        </thead>
        <tbody>
          ${
            filtered.length === 0
              ? `<tr><td colspan="6" style="text-align:center;padding:28px;color:var(--ink-muted);">조건에 맞는 메시지가 없습니다.</td></tr>`
              : filtered
                  .map((m) => {
                    const topic = getTopicById(m.topic);
                    return `
                      <tr class="${m.is_visible ? '' : 'row-hidden'}">
                        <td>
                          <label class="toggle-switch">
                            <input type="checkbox" class="msg-vis-toggle" data-msg-id="${m.id}" ${m.is_visible ? 'checked' : ''} />
                            <span class="toggle-track"></span>
                            <span class="toggle-label-text ${m.is_visible ? 'toggle-on-text' : 'toggle-off-text'}">${m.is_visible ? 'ON' : 'OFF'}</span>
                          </label>
                        </td>
                        <td><strong>${m.recipient_number}번 ${escapeHtml(m.recipient_name)}</strong></td>
                        <td><span class="topic-chip chip-${topic.color}">${escapeHtml(topic.label)}</span></td>
                        <td style="white-space:pre-wrap;line-height:1.55;overflow-wrap:anywhere;word-break:break-word;max-width:420px;">${escapeHtml(m.content)}</td>
                        <td>${m.author_number}번 ${escapeHtml(m.author_name)}</td>
                        <td>
                          <div style="display:flex;gap:6px;">
                            <button class="btn btn-secondary btn-sm preview-board-btn" data-student-id="${m.recipient_id}" type="button">보드</button>
                            <button class="btn btn-danger btn-sm admin-del-msg-btn" data-msg-id="${m.id}" type="button">삭제</button>
                          </div>
                        </td>
                      </tr>
                    `;
                  })
                  .join('')
          }
        </tbody>
      </table>
    </div>
  `;

  document.getElementById('filterRecipient').addEventListener('change', (e) => {
    state.admin.filters.recipientId = e.target.value;
    renderAdminModerationTab(panel, data);
  });
  document.getElementById('filterAuthor').addEventListener('change', (e) => {
    state.admin.filters.authorId = e.target.value;
    renderAdminModerationTab(panel, data);
  });
  document.getElementById('filterTopic').addEventListener('change', (e) => {
    state.admin.filters.topic = e.target.value;
    renderAdminModerationTab(panel, data);
  });
  document.getElementById('filterVisibility').addEventListener('change', (e) => {
    state.admin.filters.visibility = e.target.value;
    renderAdminModerationTab(panel, data);
  });
  document.getElementById('filterQuery').addEventListener('input', (e) => {
    state.admin.filters.query = e.target.value;
    renderAdminModerationTab(panel, data);
  });
  document.getElementById('resetFiltersBtn').addEventListener('click', () => {
    state.admin.filters = { recipientId: '', authorId: '', topic: '', visibility: 'all', query: '' };
    renderAdminModerationTab(panel, data);
  });

  panel.querySelectorAll('.msg-vis-toggle').forEach((chk) => {
    chk.addEventListener('change', async (e) => {
      const id = Number(chk.dataset.msgId);
      const isVisible = e.target.checked;
      try {
        await api(`/api/admin/messages/${id}/visibility`, {
          method: 'PATCH',
          body: { isVisible },
        });
        await loadAdminOverview();
        renderAdminView(document.getElementById('mainContent'));
      } catch (err) {
        showToast(err.message, 'error');
        e.target.checked = !isVisible;
      }
    });
  });

  document.getElementById('bulkOnBtn')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const targetIds = filtered.map((m) => m.id);
    if (targetIds.length === 0) return;
    btn.disabled = true;
    btn.textContent = '처리 중...';
    try {
      await api('/api/admin/messages/bulk-visibility', {
        method: 'PATCH',
        body: { ids: targetIds, isVisible: true },
      });
      showToast(`${targetIds.length}개 메시지를 모두 ON 처리했습니다.`, 'success');
      await loadAdminOverview();
      renderAdminView(document.getElementById('mainContent'));
    } catch (err) {
      showToast(err.message, 'error');
      btn.disabled = false;
      btn.textContent = '현재 목록 모두 ON';
    }
  });

  document.getElementById('bulkOffBtn')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const targetIds = filtered.map((m) => m.id);
    if (targetIds.length === 0) return;
    btn.disabled = true;
    btn.textContent = '처리 중...';
    try {
      await api('/api/admin/messages/bulk-visibility', {
        method: 'PATCH',
        body: { ids: targetIds, isVisible: false },
      });
      showToast(`${targetIds.length}개 메시지를 모두 OFF 처리했습니다.`);
      await loadAdminOverview();
      renderAdminView(document.getElementById('mainContent'));
    } catch (err) {
      showToast(err.message, 'error');
      btn.disabled = false;
      btn.textContent = '현재 목록 모두 OFF';
    }
  });

  panel.querySelectorAll('.preview-board-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      navigate('student', { studentId: Number(btn.dataset.studentId) });
    });
  });

  panel.querySelectorAll('.admin-del-msg-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.dataset.msgId);
      if (!window.confirm('이 메시지를 영구 삭제할까요? (숨기기만 하려면 ON/OFF 스위치를 꺼주세요)')) return;
      try {
        await api(`/api/admin/messages/${id}`, { method: 'DELETE' });
        showToast('메시지가 삭제되었습니다.');
        await loadAdminOverview();
        renderAdminView(document.getElementById('mainContent'));
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

function renderAdminMatrixTab(panel, data) {
  // 매트릭스 데이터 구성: pairMap[`${authorId}-${recipientId}`] = [messages]
  const pairMap = new Map();
  const sentCount = new Map();
  const recvCount = new Map();
  const recvOnCount = new Map();

  for (const s of data.students) {
    sentCount.set(s.id, 0);
    recvCount.set(s.id, 0);
    recvOnCount.set(s.id, 0);
  }

  for (const m of data.messages) {
    const key = `${m.author_id}-${m.recipient_id}`;
    if (!pairMap.has(key)) pairMap.set(key, []);
    pairMap.get(key).push(m);
    sentCount.set(m.author_id, (sentCount.get(m.author_id) || 0) + 1);
    recvCount.set(m.recipient_id, (recvCount.get(m.recipient_id) || 0) + 1);
    if (m.is_visible) {
      recvOnCount.set(m.recipient_id, (recvOnCount.get(m.recipient_id) || 0) + 1);
    }
  }

  panel.innerHTML = `
    <section class="card" style="margin-bottom:20px;">
      <div class="section-header">
        <div>
          <h2 class="section-title">누가 누구에게 어떤 주제로 적었는지 한눈에 보기</h2>
          <p class="section-sub">행(보낸 학생) → 열(받은 학생). 셀을 클릭하면 해당 학생 간 메시지 검수 화면으로 바로 이동합니다.</p>
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;font-size:12px;">
          ${data.topics
            .map(
              (t) =>
                `<span style="display:inline-flex;align-items:center;gap:4px;"><span class="topic-dot filled dot-${t.color}"></span>${escapeHtml(t.shortLabel)}</span>`
            )
            .join('')}
        </div>
      </div>

      <div class="table-wrap">
        <table class="data-table matrix-table">
          <thead>
            <tr>
              <th>보낸 ↓ / 받은 →</th>
              ${data.students
                .map((s) => `<th>${s.student_number}번<br/>${escapeHtml(s.name)}</th>`)
                .join('')}
              <th>총 작성</th>
            </tr>
          </thead>
          <tbody>
            ${data.students
              .map((author) => {
                const cells = data.students
                  .map((recipient) => {
                    if (author.id === recipient.id) {
                      return `<td class="matrix-self">-</td>`;
                    }
                    const list = pairMap.get(`${author.id}-${recipient.id}`) || [];
                    if (list.length === 0) {
                      return `<td style="color:#d1d5db;">·</td>`;
                    }
                    const dots = list
                      .map((m) => {
                        const t = getTopicById(m.topic);
                        return `<span class="topic-dot filled dot-${t.color}" title="${escapeHtml(t.label)}${m.is_visible ? '' : ' (OFF)'}" style="${m.is_visible ? '' : 'opacity:0.35;'}"></span>`;
                      })
                      .join('');
                    return `
                      <td>
                        <button class="matrix-cell-btn" data-author-id="${author.id}" data-recipient-id="${recipient.id}" type="button" title="${escapeHtml(author.name)} → ${escapeHtml(recipient.name)} (${list.length}개)">
                          <span style="display:flex;gap:3px;justify-content:center;">${dots}</span>
                          <span style="font-size:11px;color:var(--ink-secondary);font-weight:600;">${list.length}</span>
                        </button>
                      </td>
                    `;
                  })
                  .join('');

                return `
                  <tr>
                    <td>${author.student_number}번 ${escapeHtml(author.name)}</td>
                    ${cells}
                    <td style="font-weight:700;color:var(--accent);">${sentCount.get(author.id) || 0}개</td>
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    </section>

    <section class="card">
      <div class="section-header">
        <div>
          <h2 class="section-title">학생별 발신·수신 요약 및 개별 보드 미리보기</h2>
          <p class="section-sub">각 학생의 포스트잇 보드를 미리보고 바로 인쇄할 수 있습니다.</p>
        </div>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>번호</th>
              <th>이름</th>
              <th>작성한 글 수</th>
              <th>받은 글 수 (전체)</th>
              <th>공개/출력 포함 (ON)</th>
              <th>개별 보드 / 인쇄</th>
            </tr>
          </thead>
          <tbody>
            ${data.students
              .map(
                (s) => `
                <tr>
                  <td>${s.student_number}번</td>
                  <td><strong>${escapeHtml(s.name)}</strong></td>
                  <td>${sentCount.get(s.id) || 0}개</td>
                  <td>${recvCount.get(s.id) || 0}개</td>
                  <td><strong style="color:var(--success);">${recvOnCount.get(s.id) || 0}개</strong></td>
                  <td>
                    <button class="btn btn-secondary btn-sm matrix-preview-btn" data-student-id="${s.id}" type="button">포스트잇 보드 보기 · 인쇄</button>
                  </td>
                </tr>
              `
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </section>
  `;

  panel.querySelectorAll('.matrix-cell-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.admin.filters.authorId = btn.dataset.authorId;
      state.admin.filters.recipientId = btn.dataset.recipientId;
      state.admin.filters.topic = '';
      state.admin.filters.visibility = 'all';
      state.admin.filters.query = '';
      state.admin.tab = 'moderation';
      renderAdminView(document.getElementById('mainContent'));
    });
  });

  panel.querySelectorAll('.matrix-preview-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      navigate('student', { studentId: Number(btn.dataset.studentId) });
    });
  });
}

function renderAdminStudentsTab(panel, data) {
  const pending = data.pendingStudents || [];

  panel.innerHTML = `
    <section class="card" style="margin-bottom:20px;${pending.length > 0 ? 'border-color:#eabaa1;background:#fffaf7;' : ''}">
      <div class="section-header">
        <div>
          <h2 class="section-title">이용신청 승인 대기 (${pending.length}명)</h2>
          <p class="section-sub">학생이 QR로 접속해 이용신청을 하면 이곳에 표시됩니다. 승인하면 즉시 로그인하여 참여할 수 있습니다.</p>
        </div>
        ${
          pending.length > 0
            ? `<button id="approveAllBtn" class="btn btn-primary btn-sm" type="button">대기 학생 모두 승인 (${pending.length}명)</button>`
            : ''
        }
      </div>
      ${
        pending.length === 0
          ? `<p style="margin:0;font-size:13.5px;color:var(--ink-muted);">현재 승인 대기 중인 학생이 없습니다.</p>`
          : `<div class="table-wrap">
              <table class="data-table">
                <thead>
                  <tr>
                    <th style="width:90px;">번호</th>
                    <th>이름</th>
                    <th style="width:120px;">신청 PIN</th>
                    <th style="width:170px;">신청 시각</th>
                    <th style="width:160px;">처리</th>
                  </tr>
                </thead>
                <tbody>
                  ${pending
                    .map(
                      (s) => `
                      <tr>
                        <td>${s.student_number}번</td>
                        <td><strong>${escapeHtml(s.name)}</strong></td>
                        <td><code style="background:var(--bg-subtle);padding:3px 8px;border-radius:6px;font-size:13px;">${escapeHtml(s.pin)}</code></td>
                        <td style="font-size:12.5px;color:var(--ink-muted);">${escapeHtml(s.created_at || '')}</td>
                        <td>
                          <div style="display:flex;gap:6px;">
                            <button class="btn btn-primary btn-sm approve-stu-btn" data-id="${s.id}" type="button">승인</button>
                            <button class="btn btn-danger btn-sm reject-stu-btn" data-id="${s.id}" type="button">거절</button>
                          </div>
                        </td>
                      </tr>
                    `
                    )
                    .join('')}
                </tbody>
              </table>
            </div>`
      }
    </section>

    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:18px;margin-bottom:20px;">
      <section class="card">
        <h2 class="section-title" style="margin-bottom:12px;">학생 개별 추가</h2>
        <form id="addStudentForm" style="display:grid;gap:10px;">
          <div style="display:grid;grid-template-columns:90px 1fr 110px;gap:8px;">
            <input id="newStuNum" class="input" type="number" min="1" placeholder="번호" required />
            <input id="newStuName" class="input" type="text" placeholder="이름" required />
            <input id="newStuPin" class="input" type="text" maxlength="8" placeholder="PIN (8자리 자동)" />
          </div>
          <button class="btn btn-primary btn-sm" type="submit">학생 추가</button>
        </form>
      </section>

      <section class="card">
        <h2 class="section-title" style="margin-bottom:6px;">학생 명단 일괄 등록</h2>
        <p class="section-sub" style="margin-bottom:10px;">한 줄에 한 명씩 입력하세요. PIN을 비워두면 <strong>8자리 난수</strong>가 자동 부여됩니다. (예: <code>김철수</code> 또는 <code>1, 김철수</code>)</p>
        <form id="bulkStudentForm" style="display:grid;gap:10px;">
          <textarea id="bulkStuText" class="textarea" style="min-height:92px;" placeholder="1, 홍길동&#10;2, 김영희"></textarea>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
            <label style="display:inline-flex;align-items:center;gap:6px;font-size:13px;">
              <input id="bulkReplaceChk" type="checkbox" /> 기존 학생 명단 교체 (기존 메시지 포함 삭제)
            </label>
            <button class="btn btn-primary btn-sm" type="submit">일괄 등록</button>
          </div>
        </form>
      </section>
    </div>

    <section class="card">
      <div class="section-header">
        <div>
          <h2 class="section-title">승인된 학생 명단 및 접속 PIN (${data.students.length}명)</h2>
          <p class="section-sub">학생들에게 본인 번호와 접속 PIN을 안내해 주세요. (교사에게만 보입니다)</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button id="regeneratePinsBtn" class="btn btn-warm btn-sm" type="button">전체 PIN 8자리 난수로 일괄 변경</button>
          <button id="copyPinsBtn" class="btn btn-secondary btn-sm" type="button">PIN 목록 복사</button>
        </div>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th style="width:90px;">번호</th>
              <th>이름</th>
              <th style="width:160px;">접속 PIN</th>
              <th style="width:160px;">관리</th>
            </tr>
          </thead>
          <tbody>
            ${data.students
              .map(
                (s) => `
                <tr>
                  <td>${s.student_number}번</td>
                  <td><strong>${escapeHtml(s.name)}</strong></td>
                  <td><code style="background:var(--bg-subtle);padding:3px 8px;border-radius:6px;font-size:13px;letter-spacing:0.06em;">${escapeHtml(s.pin)}</code></td>
                  <td>
                    <div style="display:flex;gap:6px;">
                      <button class="btn btn-secondary btn-sm edit-stu-btn" data-id="${s.id}" type="button">수정</button>
                      <button class="btn btn-danger btn-sm del-stu-btn" data-id="${s.id}" type="button">삭제</button>
                    </div>
                  </td>
                </tr>
              `
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </section>
  `;

  document.getElementById('regeneratePinsBtn')?.addEventListener('click', async () => {
    if (!window.confirm(`전체 ${data.students.length}명의 접속 PIN을 모두 새로운 8자리 난수로 일괄 변경할까요?`)) return;
    try {
      const res = await api('/api/admin/students/regenerate-pins', { method: 'POST' });
      showToast(`${res.updated}명의 PIN이 8자리 난수로 일괄 변경되었습니다!`, 'success');
      await loadAdminOverview();
      renderAdminView(document.getElementById('mainContent'));
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('copyPinsBtn')?.addEventListener('click', async () => {
    const lines = data.students.map((s) => `${s.student_number}번\t${s.name}\t${s.pin}`).join('\n');
    try {
      await navigator.clipboard.writeText(lines);
      showToast('번호·이름·PIN 목록이 복사되었습니다! (엑셀이나 메모장에 바로 붙여넣기 가능)', 'success');
    } catch {
      showToast('클립보드 복사를 지원하지 않는 환경입니다.', 'error');
    }
  });

  document.getElementById('approveAllBtn')?.addEventListener('click', async () => {
    try {
      const res = await api('/api/admin/students/approve-all', { method: 'POST' });
      showToast(`${res.approvedCount}명의 이용신청을 모두 승인했습니다!`, 'success');
      await loadAdminOverview();
      renderAdminView(document.getElementById('mainContent'));
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  panel.querySelectorAll('.approve-stu-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await api(`/api/admin/students/${btn.dataset.id}/status`, {
          method: 'PATCH',
          body: { status: 'approved' },
        });
        showToast('학생 이용신청을 승인했습니다!', 'success');
        await loadAdminOverview();
        renderAdminView(document.getElementById('mainContent'));
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  panel.querySelectorAll('.reject-stu-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!window.confirm('이 학생의 이용신청을 거절(삭제)할까요?')) return;
      try {
        await api(`/api/admin/students/${btn.dataset.id}/status`, {
          method: 'PATCH',
          body: { status: 'rejected' },
        });
        showToast('이용신청을 거절했습니다.');
        await loadAdminOverview();
        renderAdminView(document.getElementById('mainContent'));
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  document.getElementById('addStudentForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/admin/students', {
        method: 'POST',
        body: {
          studentNumber: Number(document.getElementById('newStuNum').value),
          name: document.getElementById('newStuName').value,
          pin: document.getElementById('newStuPin').value,
        },
      });
      showToast('학생이 추가되었습니다.', 'success');
      await loadAdminOverview();
      renderAdminView(document.getElementById('mainContent'));
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('bulkStudentForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = document.getElementById('bulkStuText').value;
    const replaceExisting = document.getElementById('bulkReplaceChk').checked;
    if (replaceExisting && !window.confirm('기존 학생 명단과 모든 메시지가 삭제되고 새로 등록됩니다. 계속할까요?')) {
      return;
    }
    try {
      const res = await api('/api/admin/students/bulk', {
        method: 'POST',
        body: { lines: text.split('\n'), replaceExisting },
      });
      showToast(`${res.added}명의 학생이 등록되었습니다.`, 'success');
      await loadAdminOverview();
      renderAdminView(document.getElementById('mainContent'));
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  panel.querySelectorAll('.edit-stu-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const s = data.students.find((x) => x.id === Number(btn.dataset.id));
      if (!s) return;
      const name = window.prompt('학생 이름:', s.name);
      if (name === null) return;
      const num = window.prompt('학생 번호:', String(s.student_number));
      if (num === null) return;
      const pin = window.prompt('접속 PIN (4자리 이상):', s.pin);
      if (pin === null) return;
      try {
        await api(`/api/admin/students/${s.id}`, {
          method: 'PUT',
          body: { studentNumber: Number(num), name, pin },
        });
        showToast('학생 정보가 수정되었습니다.', 'success');
        await loadAdminOverview();
        renderAdminView(document.getElementById('mainContent'));
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  panel.querySelectorAll('.del-stu-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const s = data.students.find((x) => x.id === Number(btn.dataset.id));
      if (!s) return;
      if (!window.confirm(`${s.name} 학생과 관련된 메시지가 모두 삭제됩니다. 삭제할까요?`)) return;
      try {
        await api(`/api/admin/students/${s.id}`, { method: 'DELETE' });
        showToast('학생이 삭제되었습니다.');
        await loadAdminOverview();
        renderAdminView(document.getElementById('mainContent'));
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

async function renderAdminQrTab(panel, data) {
  const defaultUrl = window.location.origin;
  panel.innerHTML = `
    <section class="card" style="text-align:center;padding:30px 24px;">
      <h2 class="section-title" style="font-size:20px;margin-bottom:6px;">${escapeHtml(data.settings.className)} 학생 접속 QR 코드</h2>
      <p class="section-sub" style="margin-bottom:18px;">
        칠판이나 프로젝터에 띄워 학생들이 스마트폰·태블릿으로 스캔하면 바로 접속해 <strong>이용신청</strong>을 할 수 있습니다.
      </p>

      <div style="display:flex;gap:8px;max-width:560px;margin:0 auto 22px;flex-wrap:wrap;justify-content:center;" class="no-print">
        <input id="qrUrlInput" class="input" type="url" value="${escapeHtml(defaultUrl)}" style="flex:1;min-width:240px;" />
        <button id="qrRefreshBtn" class="btn btn-primary btn-sm" type="button">QR 생성</button>
        <button id="qrCopyBtn" class="btn btn-secondary btn-sm" type="button">주소 복사</button>
        <button id="qrPrintBtn" class="btn btn-secondary btn-sm" type="button">QR 안내문 인쇄</button>
      </div>

      <div class="qr-frame" id="qrFrame">
        <div id="qrSvgWrap" style="min-height:240px;display:flex;align-items:center;justify-content:center;">QR 코드를 불러오는 중...</div>
        <div id="qrUrlCaption" style="margin-top:12px;font-size:13px;font-weight:700;color:var(--accent);word-break:break-all;">${escapeHtml(defaultUrl)}</div>
        <div style="margin-top:6px;font-size:12px;color:var(--ink-muted);">스캔 후 [로그인 → 이용신청]에서 번호·이름·PIN을 입력해 주세요</div>
      </div>
    </section>
  `;

  async function loadQr(urlStr) {
    try {
      const res = await api(`/api/admin/qr?url=${encodeURIComponent(urlStr)}`);
      document.getElementById('qrSvgWrap').innerHTML = res.svg;
      document.getElementById('qrUrlCaption').textContent = res.url;
    } catch (err) {
      document.getElementById('qrSvgWrap').textContent = 'QR 생성 실패';
      showToast(err.message, 'error');
    }
  }

  document.getElementById('qrRefreshBtn').addEventListener('click', () => {
    loadQr(document.getElementById('qrUrlInput').value.trim());
  });
  document.getElementById('qrCopyBtn').addEventListener('click', async () => {
    const url = document.getElementById('qrUrlInput').value.trim();
    try {
      await navigator.clipboard.writeText(url);
      showToast('접속 주소가 복사되었습니다.', 'success');
    } catch {
      showToast('주소를 직접 선택해 복사해 주세요.');
    }
  });
  document.getElementById('qrPrintBtn').addEventListener('click', () => {
    document.body.classList.remove('printing-bulk');
    window.print();
  });

  await loadQr(defaultUrl);
}

function renderAdminSettingsTab(panel, data) {
  const tn = data.settings.teacherNote || {
    enabled: true,
    title: '2학년 1반, 올 한 해도 참 고마웠다!',
    content: '',
    sign: 'From. 언제나 너희 편인 담임선생님',
  };

  panel.innerHTML = `
    <div style="display:grid;gap:18px;">
      <section class="card">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap;margin-bottom:14px;">
          <div>
            <h2 class="section-title" style="margin-bottom:4px;">담임선생님 전체 특별 포스트잇 설정</h2>
            <p class="section-sub" style="margin:0;">모든 학생의 개별 칭찬 보드 상단과 A4 인쇄물에 공통으로 붙는 담임교사 특별 포스트잇입니다.</p>
          </div>
          <label class="toggle-switch" style="background:var(--bg-subtle);padding:9px 14px;border-radius:12px;border:1px solid var(--border);">
            <input type="checkbox" id="settingTeacherNoteEnabled" ${tn.enabled ? 'checked' : ''} />
            <span class="toggle-track"></span>
            <span id="teacherNoteToggleLabel" class="toggle-label-text ${tn.enabled ? 'toggle-on-text' : 'toggle-off-text'}" style="min-width:92px;">
              ${tn.enabled ? '보드 상단 노출 ON' : '노출 꺼짐 OFF'}
            </span>
          </label>
        </div>

        <form id="teacherNoteForm" style="display:grid;gap:14px;">
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px;">
            <div>
              <label style="display:block;font-size:13px;font-weight:700;margin-bottom:6px;">제목</label>
              <input id="settingTeacherNoteTitle" class="input" type="text" value="${escapeHtml(tn.title || '')}" placeholder="예: 2학년 1반, 올 한 해도 참 고마웠다!" />
            </div>
            <div>
              <label style="display:block;font-size:13px;font-weight:700;margin-bottom:6px;">서명 (보낸 사람)</label>
              <input id="settingTeacherNoteSign" class="input" type="text" value="${escapeHtml(tn.sign || '')}" placeholder="예: From. 언제나 너희 편인 담임선생님" />
            </div>
          </div>

          <div>
            <label style="display:block;font-size:13px;font-weight:700;margin-bottom:6px;">전체 메시지 본문 (줄바꿈으로 문단 구분 가능)</label>
            <textarea id="settingTeacherNoteContent" class="textarea" rows="7" placeholder="학생들에게 전할 따뜻한 메시지를 입력해 주세요.">${escapeHtml(tn.content || '')}</textarea>
          </div>

          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
            <button class="btn btn-primary btn-sm" type="submit">특별 포스트잇 저장</button>
            <span style="font-size:12.5px;color:var(--ink-muted);">저장 즉시 모든 학생 보드 상단과 A4 인쇄물에 반영됩니다.</span>
          </div>
        </form>

        <div style="margin-top:20px;padding-top:18px;border-top:1px dashed var(--border-strong);">
          <div style="font-size:13px;font-weight:700;color:var(--ink-secondary);margin-bottom:8px;">실제 학생 보드 상단 미리보기</div>
          <div id="teacherNotePreviewBox" style="background:#f6f3ec;border:1px solid #e4dfd2;border-radius:14px;padding:12px 16px;">
            ${
              tn.enabled
                ? buildTeacherSpecialNoteHtml(tn)
                : '<p style="margin:12px 0;text-align:center;font-size:13.5px;color:var(--ink-muted);">현재 노출이 꺼져(OFF) 있어 학생 보드에 표시되지 않습니다.</p>'
            }
          </div>
        </div>
      </section>

      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:18px;">
        <section class="card">
          <h2 class="section-title" style="margin-bottom:14px;">학급 이름 및 비밀번호 설정</h2>
          <form id="settingsForm" style="display:grid;gap:14px;">
            <div>
              <label style="display:block;font-size:13px;font-weight:700;margin-bottom:6px;">학급 이름</label>
              <input id="settingClassName" class="input" type="text" value="${escapeHtml(data.settings.className)}" required />
            </div>
            <div>
              <label style="display:block;font-size:13px;font-weight:700;margin-bottom:6px;">새 교사 비밀번호 (변경 시에만 입력, 4자 이상)</label>
              <input id="settingTeacherPw" class="input" type="password" placeholder="변경하지 않으려면 비워두세요" />
            </div>
            <button class="btn btn-primary btn-sm" type="submit" style="justify-self:start;">설정 저장</button>
          </form>
        </section>

        <section class="card">
          <h2 class="section-title" style="margin-bottom:10px;">데이터 관리</h2>
          <p class="section-sub" style="margin-bottom:16px;">실제 학급 활동을 새로 시작하거나 체험용 샘플 데이터를 복원할 수 있습니다.</p>
          <div style="display:flex;flex-direction:column;gap:10px;align-items:flex-start;">
            <button id="resetMessagesBtn" class="btn btn-danger btn-sm" type="button">모든 메시지 비우기 (학생 명단 유지)</button>
            <button id="seedDemoBtn" class="btn btn-secondary btn-sm" type="button">체험용 샘플 데이터(8명 + 예시 메시지) 복원</button>
          </div>
        </section>
      </div>
    </div>
  `;

  const enabledInput = document.getElementById('settingTeacherNoteEnabled');
  const titleInput = document.getElementById('settingTeacherNoteTitle');
  const contentInput = document.getElementById('settingTeacherNoteContent');
  const signInput = document.getElementById('settingTeacherNoteSign');
  const previewBox = document.getElementById('teacherNotePreviewBox');
  const toggleLabel = document.getElementById('teacherNoteToggleLabel');

  function refreshTeacherNotePreview() {
    const draft = {
      enabled: enabledInput.checked,
      title: titleInput.value,
      content: contentInput.value,
      sign: signInput.value,
    };
    toggleLabel.textContent = draft.enabled ? '보드 상단 노출 ON' : '노출 꺼짐 OFF';
    toggleLabel.className = `toggle-label-text ${draft.enabled ? 'toggle-on-text' : 'toggle-off-text'}`;
    if (!draft.enabled) {
      previewBox.innerHTML =
        '<p style="margin:12px 0;text-align:center;font-size:13.5px;color:var(--ink-muted);">현재 노출이 꺼져(OFF) 있어 학생 보드에 표시되지 않습니다.</p>';
    } else {
      previewBox.innerHTML =
        buildTeacherSpecialNoteHtml(draft) ||
        '<p style="margin:12px 0;text-align:center;font-size:13.5px;color:var(--ink-muted);">제목이나 본문을 입력하면 이곳에 미리보기가 나타납니다.</p>';
    }
  }

  [enabledInput, titleInput, contentInput, signInput].forEach((el) => {
    el.addEventListener('input', refreshTeacherNotePreview);
    el.addEventListener('change', refreshTeacherNotePreview);
  });

  document.getElementById('teacherNoteForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/admin/settings', {
        method: 'PATCH',
        body: {
          teacherNoteEnabled: enabledInput.checked,
          teacherNoteTitle: titleInput.value,
          teacherNoteContent: contentInput.value,
          teacherNoteSign: signInput.value,
        },
      });
      showToast('담임선생님 특별 포스트잇이 저장되었습니다.', 'success');
      await navigate('admin');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('settingsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const className = document.getElementById('settingClassName').value.trim();
    const teacherPassword = document.getElementById('settingTeacherPw').value.trim();
    try {
      await api('/api/admin/settings', {
        method: 'PATCH',
        body: {
          className,
          ...(teacherPassword ? { teacherPassword } : {}),
        },
      });
      showToast('학급 설정이 저장되었습니다.', 'success');
      await navigate('admin');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('resetMessagesBtn').addEventListener('click', async () => {
    if (!window.confirm('등록된 모든 칭찬 메시지를 삭제할까요? (학생 명단은 유지됩니다)')) return;
    try {
      await api('/api/admin/reset-messages', { method: 'POST' });
      showToast('모든 메시지가 초기화되었습니다.');
      await loadAdminOverview();
      renderAdminView(document.getElementById('mainContent'));
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('seedDemoBtn').addEventListener('click', async () => {
    if (!window.confirm('현재 데이터를 체험용 샘플 학급 데이터로 초기화할까요?')) return;
    try {
      await api('/api/admin/seed-demo', { method: 'POST' });
      showToast('체험용 샘플 데이터가 복원되었습니다.', 'success');
      await navigate('admin');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

// ==========================================================
// 전체 학생 일괄 인쇄
// ==========================================================

async function handleBulkPrint() {
  try {
    const data = await api('/api/admin/print-all');
    const root = document.getElementById('bulkPrintRoot');
    const teacherNoteHtml = buildTeacherSpecialNoteHtml(data.teacherNote);
    root.innerHTML = data.boards
      .map(
        (b) => `
        <section class="bulk-print-page">
          <div class="board-paper">
            <div class="board-paper-header">
              <div>
                <div class="board-class-kicker">${escapeHtml(data.className)}</div>
                <h1 class="board-student-heading">${b.student.student_number}번 ${escapeHtml(b.student.name)}의 칭찬 보드</h1>
              </div>
              <div class="board-meta-info">친구들이 남긴 따뜻한 메시지 ${b.messages.length}개</div>
            </div>
            ${teacherNoteHtml}
            ${
              b.messages.length > 0
                ? `<div class="sticky-board">
                    ${b.messages.map((m, idx) => buildStickyNoteHtml(m, idx, { printOnly: true })).join('')}
                  </div>`
                : `<div class="private-notice"><p>포함된 메시지가 없습니다.</p></div>`
            }
          </div>
        </section>
      `
      )
      .join('');

    document.body.classList.add('printing-bulk');
    window.print();
    setTimeout(() => {
      document.body.classList.remove('printing-bulk');
    }, 500);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// ==========================================================
// 로그인 모달
// ==========================================================

function openAuthModal(tab = 'student') {
  state.authModalTab = tab;
  if (!state.authSelectedNumber && state.studentNumbers.length > 0) {
    state.authSelectedNumber = state.studentNumbers[0];
  }
  const modal = document.getElementById('authModal');
  modal.classList.remove('hidden');
  renderAuthModalBody();
}

function closeAuthModal() {
  document.getElementById('authModal').classList.add('hidden');
}

function renderAuthModalBody() {
  const tab = state.authModalTab;
  document.getElementById('tabStudentLogin').classList.toggle('active', tab === 'student');
  document.getElementById('tabStudentRegister').classList.toggle('active', tab === 'register');
  document.getElementById('tabTeacherLogin').classList.toggle('active', tab === 'teacher');

  const body = document.getElementById('authModalBody');
  renderAuthFormInto(body, tab, true);
}

function renderAuthFormInto(body, tab, isModal) {
  const numbers = state.studentNumbers || [];
  if (!state.authSelectedNumber && numbers.length > 0) {
    state.authSelectedNumber = numbers[0];
  }

  if (tab === 'student') {
    body.innerHTML = `
      <form class="student-login-form" style="display:grid;gap:15px;">
        <div>
          <label style="display:block;font-size:13px;font-weight:700;margin-bottom:8px;">1. 본인 출석 번호 선택</label>
          ${
            numbers.length === 0
              ? `<p style="margin:0;font-size:13px;color:var(--ink-muted);">등록된 번호가 없습니다. 먼저 [이용신청]을 해 주세요.</p>`
              : `<div class="friend-btn-grid number-btn-grid" style="max-height:210px;overflow-y:auto;padding:2px;">
                  ${numbers
                    .map(
                      (num) => `
                      <button
                        type="button"
                        class="choice-btn ${num === state.authSelectedNumber ? 'selected' : ''}"
                        data-student-number="${num}"
                        style="min-width:64px;justify-content:center;padding:8px 10px;font-size:13.5px;"
                      >
                        ${num}번
                      </button>
                    `
                    )
                    .join('')}
                </div>`
          }
        </div>
        <div>
          <label style="display:block;font-size:13px;font-weight:700;margin-bottom:6px;">2. 접속 PIN 입력</label>
          <input class="input student-pin-input" type="password" inputmode="numeric" maxlength="8" placeholder="선생님이 안내한 숫자 PIN 입력" required />
        </div>
        <button class="btn btn-primary" type="submit" ${numbers.length === 0 ? 'disabled' : ''}>학생 로그인</button>
      </form>
      <div class="demo-hint">
        아직 등록되지 않았나요? 위 <strong>[이용신청]</strong> 탭에서 번호·이름·PIN을 입력해 신청하면 선생님 승인 후 로그인할 수 있습니다.
      </div>
    `;

    body.querySelectorAll('.number-btn-grid .choice-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.authSelectedNumber = Number(btn.dataset.studentNumber);
        body.querySelectorAll('.number-btn-grid .choice-btn').forEach((b) => {
          b.classList.toggle('selected', Number(b.dataset.studentNumber) === state.authSelectedNumber);
        });
        body.querySelector('.student-pin-input')?.focus();
      });
    });

    body.querySelector('.student-login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const pin = body.querySelector('.student-pin-input').value;
        const res = await api('/api/auth/student-login', {
          method: 'POST',
          body: { studentNumber: state.authSelectedNumber, pin },
        });
        if (isModal) closeAuthModal();
        showToast(`${res.student.name} 학생, 환영해요!`, 'success');
        await navigate('home');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  } else if (tab === 'register') {
    body.innerHTML = `
      <form class="student-register-form" style="display:grid;gap:13px;">
        <div style="display:grid;grid-template-columns:100px 1fr;gap:10px;">
          <div>
            <label style="display:block;font-size:13px;font-weight:700;margin-bottom:6px;">출석 번호</label>
            <input class="input reg-number" type="number" min="1" max="99" placeholder="예: 1" required />
          </div>
          <div>
            <label style="display:block;font-size:13px;font-weight:700;margin-bottom:6px;">본인 이름</label>
            <input class="input reg-name" type="text" placeholder="예: 홍길동" required />
          </div>
        </div>
        <div>
          <label style="display:block;font-size:13px;font-weight:700;margin-bottom:6px;">사용할 접속 PIN (숫자 4~8자리)</label>
          <input class="input reg-pin" type="password" inputmode="numeric" minlength="4" maxlength="8" placeholder="숫자 4~8자리 입력" required />
        </div>
        <button class="btn btn-primary" type="submit">이용신청 제출하기</button>
      </form>
      <div class="demo-hint">
        <strong>이용 안내:</strong> 신청서를 제출하면 선생님이 확인 후 승인합니다. 승인되면 본인 <strong>출석 번호와 PIN</strong>으로 로그인할 수 있어요!
      </div>
    `;

    body.querySelector('.student-register-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await api('/api/auth/student-register', {
          method: 'POST',
          body: {
            studentNumber: Number(body.querySelector('.reg-number').value),
            name: body.querySelector('.reg-name').value,
            pin: body.querySelector('.reg-pin').value,
          },
        });
        showToast(res.message, 'success');
        e.target.reset();
        if (isModal) closeAuthModal();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  } else {
    body.innerHTML = `
      <form class="teacher-login-form" style="display:grid;gap:14px;">
        <div>
          <label style="display:block;font-size:13px;font-weight:700;margin-bottom:6px;">교사(관리자) 비밀번호</label>
          <input class="input teacher-pw-input" type="password" placeholder="교사 비밀번호를 입력하세요" required />
        </div>
        <button class="btn btn-warm" type="submit">교사 대시보드 로그인</button>
      </form>
    `;

    body.querySelector('.teacher-login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const password = body.querySelector('.teacher-pw-input').value;
        await api('/api/auth/teacher-login', {
          method: 'POST',
          body: { password },
        });
        if (isModal) closeAuthModal();
        showToast('교사 모드로 로그인되었습니다.', 'success');
        await navigate('admin');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  }
}

// ==========================================================
// 내 칭찬 보드 다루기 가이드 팝업 제어
// ==========================================================

function openBoardGuideModal() {
  const modal = document.getElementById('boardGuideModal');
  const body = document.getElementById('boardGuideModalBody');
  if (!modal) return;
  modal.classList.remove('hidden');
  if (body) body.scrollTop = 0;
}

function closeBoardGuideModal() {
  const modal = document.getElementById('boardGuideModal');
  if (!modal) return;
  modal.classList.add('hidden');
}

// ==========================================================
// 초기화
// ==========================================================

function bindGlobalEvents() {
  document.getElementById('brandBtn').addEventListener('click', () => navigate('home'));
  document.getElementById('navHome').addEventListener('click', () => navigate('home'));
  document.getElementById('navWrite').addEventListener('click', () => navigate('write'));
  document.getElementById('navMyMessages').addEventListener('click', () => navigate('my-messages'));
  document.getElementById('navAdmin').addEventListener('click', () => navigate('admin'));

  document.getElementById('closeAuthModal').addEventListener('click', closeAuthModal);
  document.getElementById('authModal').addEventListener('click', (e) => {
    if (e.target.id === 'authModal') closeAuthModal();
  });
  document.getElementById('tabStudentLogin').addEventListener('click', () => {
    state.authModalTab = 'student';
    renderAuthModalBody();
  });
  document.getElementById('tabStudentRegister').addEventListener('click', () => {
    state.authModalTab = 'register';
    renderAuthModalBody();
  });
  document.getElementById('tabTeacherLogin').addEventListener('click', () => {
    state.authModalTab = 'teacher';
    renderAuthModalBody();
  });

  document.getElementById('closeBoardGuideModal')?.addEventListener('click', closeBoardGuideModal);
  document.getElementById('confirmBoardGuideBtn')?.addEventListener('click', closeBoardGuideModal);
  document.getElementById('boardGuideModal')?.addEventListener('click', (e) => {
    if (e.target.id === 'boardGuideModal') closeBoardGuideModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeBoardGuideModal();
    }
  });

  window.addEventListener('afterprint', () => {
    document.body.classList.remove('printing-bulk');
  });
}

// ==========================================================
// 눈·하트·꽃잎·네잎클로버 배경 효과
// ==========================================================

function initAmbientSnowHearts() {
  const canvas = document.getElementById('ambientFxCanvas');
  const toggleBtn = document.getElementById('ambientFxToggle');
  if (!canvas || !canvas.getContext) return;

  const ctx = canvas.getContext('2d');
  const STORAGE_KEY = 'class_praise_ambient_fx';
  const prefersReduced =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let enabled = !prefersReduced;
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'on') enabled = true;
    else if (saved === 'off') enabled = false;
  } catch {
    // localStorage 접근 불가 환경 무시
  }

  let width = window.innerWidth;
  let height = window.innerHeight;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);
  let particles = [];
  let rafId = null;
  let lastTime = 0;

  const SNOW_CRYSTAL_COLORS = ['#9cc3e4', '#8eb9df', '#adcfe9'];
  const HEART_COLORS = ['#f08ca0', '#f4a3b5', '#f3a48d', '#e88298'];
  const PETAL_PALETTES = [
    ['#f7b2c4', '#fde4ec'],
    ['#f4a2b8', '#fce0e8'],
    ['#f7b9aa', '#fdeae4'],
    ['#f5aec4', '#fdf0f4'],
  ];
  const CLOVER_COLORS = ['#74b887', '#63aa78', '#85c396', '#5c9f70'];

  function rand(min, max) {
    return min + Math.random() * (max - min);
  }

  function pick(arr) {
    return arr[Math.floor(Math.random() * arr.length)];
  }

  function createParticle(randomY) {
    const roll = Math.random();
    let kind = 'snow-dot';
    if (roll < 0.24) kind = 'petal';
    else if (roll < 0.46) kind = 'clover';
    else if (roll < 0.68) kind = 'heart';
    else if (roll < 0.86) kind = 'snow-crystal';

    let size;
    if (kind === 'petal') size = rand(5.8, 9.0);
    else if (kind === 'clover') size = rand(6.8, 10.0);
    else if (kind === 'heart') size = rand(4.5, 7.6);
    else if (kind === 'snow-crystal') size = rand(4.8, 8.2);
    else size = rand(2.4, 4.4);

    let color;
    let colorTip = null;
    if (kind === 'petal') {
      const pair = pick(PETAL_PALETTES);
      color = pair[0];
      colorTip = pair[1];
    } else if (kind === 'clover') {
      color = pick(CLOVER_COLORS);
    } else if (kind === 'heart') {
      color = pick(HEART_COLORS);
    } else {
      color = pick(SNOW_CRYSTAL_COLORS);
    }

    return {
      kind,
      x: rand(0, width),
      y: randomY ? rand(-20, height) : rand(-height * 0.12, -18),
      size,
      vy:
        kind === 'petal'
          ? rand(0.36, 0.78)
          : kind === 'clover'
            ? rand(0.38, 0.8)
            : kind === 'heart'
              ? rand(0.38, 0.8)
              : rand(0.42, 0.96),
      vx: kind === 'petal' ? rand(-0.26, 0.28) : rand(-0.18, 0.18),
      swayAmp: kind === 'petal' ? rand(0.45, 1.05) : rand(0.28, 0.82),
      swaySpeed: rand(0.008, 0.022),
      phase: rand(0, Math.PI * 2),
      flutter: rand(0, Math.PI * 2),
      flutterSpeed: rand(0.018, 0.042),
      rot: rand(-Math.PI, Math.PI),
      rotSpeed:
        kind === 'petal'
          ? rand(-0.016, 0.016)
          : kind === 'clover'
            ? rand(-0.011, 0.011)
            : kind === 'snow-crystal'
              ? rand(-0.012, 0.012)
              : rand(-0.008, 0.008),
      alpha:
        kind === 'petal'
          ? rand(0.62, 0.88)
          : kind === 'clover'
            ? rand(0.55, 0.82)
            : kind === 'heart'
              ? rand(0.48, 0.76)
              : rand(0.56, 0.86),
      color,
      colorTip,
    };
  }

  function targetCount() {
    return width < 640 ? 24 : 44;
  }

  function resize() {
    width = window.innerWidth;
    height = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.floor(width * dpr));
    canvas.height = Math.max(1, Math.floor(height * dpr));
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const desired = targetCount();
    if (particles.length === 0) {
      for (let i = 0; i < desired; i++) particles.push(createParticle(true));
    } else if (particles.length < desired) {
      while (particles.length < desired) particles.push(createParticle(true));
    } else if (particles.length > desired) {
      particles.length = desired;
    }
  }

  function drawSnowDot(p) {
    ctx.save();
    ctx.globalAlpha = p.alpha;
    const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.size);
    grad.addColorStop(0, 'rgba(255, 255, 255, 0.98)');
    grad.addColorStop(0.55, 'rgba(218, 236, 250, 0.88)');
    grad.addColorStop(1, 'rgba(156, 195, 228, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawSnowCrystal(p) {
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    ctx.globalAlpha = p.alpha;
    ctx.strokeStyle = p.color;
    ctx.lineWidth = Math.max(1, p.size * 0.17);
    ctx.lineCap = 'round';
    ctx.shadowColor = 'rgba(255, 255, 255, 0.85)';
    ctx.shadowBlur = 2;

    const r = p.size;
    for (let i = 0; i < 6; i++) {
      ctx.rotate(Math.PI / 3);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, -r);
      ctx.moveTo(0, -r * 0.58);
      ctx.lineTo(-r * 0.24, -r * 0.78);
      ctx.moveTo(0, -r * 0.58);
      ctx.lineTo(r * 0.24, -r * 0.78);
      ctx.stroke();
    }

    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.18, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawHeart(p) {
    const s = p.size;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot * 0.35);
    ctx.globalAlpha = p.alpha;
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.moveTo(0, s * 0.35);
    ctx.bezierCurveTo(0, -s * 0.15, -s * 0.95, -s * 0.15, -s * 0.95, s * 0.38);
    ctx.bezierCurveTo(-s * 0.95, s * 0.82, -s * 0.32, s * 1.12, 0, s * 1.42);
    ctx.bezierCurveTo(s * 0.32, s * 1.12, s * 0.95, s * 0.82, s * 0.95, s * 0.38);
    ctx.bezierCurveTo(s * 0.95, -s * 0.15, 0, -s * 0.15, 0, s * 0.35);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function drawPetal(p) {
    const s = p.size;
    const flutterScale = 0.58 + 0.42 * Math.abs(Math.cos(p.flutter));
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    ctx.scale(flutterScale, 1);
    ctx.globalAlpha = p.alpha;

    const grad = ctx.createLinearGradient(0, s, 0, -s);
    grad.addColorStop(0, p.color);
    grad.addColorStop(1, p.colorTip || '#fde4ec');

    ctx.fillStyle = grad;
    ctx.strokeStyle = 'rgba(232, 138, 164, 0.32)';
    ctx.lineWidth = 0.7;

    ctx.beginPath();
    ctx.moveTo(0, s);
    ctx.bezierCurveTo(-s * 0.78, s * 0.52, -s * 0.86, -s * 0.54, -s * 0.24, -s * 0.96);
    ctx.quadraticCurveTo(-s * 0.08, -s * 1.02, 0, -s * 0.72);
    ctx.quadraticCurveTo(s * 0.08, -s * 1.02, s * 0.24, -s * 0.96);
    ctx.bezierCurveTo(s * 0.86, -s * 0.54, s * 0.78, s * 0.52, 0, s);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  function drawClover(p) {
    const s = p.size;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    ctx.globalAlpha = p.alpha;

    // 줄기 (아래쪽 잎 사이로 자연스럽게 휘어진 곡선)
    ctx.strokeStyle = p.color;
    ctx.lineWidth = Math.max(1.15, s * 0.14);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, s * 0.08);
    ctx.quadraticCurveTo(-s * 0.14, s * 0.78, s * 0.24, s * 1.38);
    ctx.stroke();

    // 서로 간격이 또렷한 하트 모양 잎 4장
    ctx.fillStyle = p.color;
    for (let i = 0; i < 4; i++) {
      ctx.save();
      ctx.rotate(Math.PI / 4 + i * (Math.PI / 2));
      ctx.beginPath();
      ctx.moveTo(0, -s * 0.12);
      ctx.bezierCurveTo(-s * 0.28, -s * 0.32, -s * 0.56, -s * 0.82, -s * 0.22, -s * 1.02);
      ctx.quadraticCurveTo(-s * 0.06, -s * 1.08, 0, -s * 0.82);
      ctx.quadraticCurveTo(s * 0.06, -s * 1.08, s * 0.22, -s * 1.02);
      ctx.bezierCurveTo(s * 0.56, -s * 0.82, s * 0.28, -s * 0.32, 0, -s * 0.12);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // 중심 연결점
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(0, 0, s * 0.14, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // ---- 드물게 화려하게 터지는 폭죽 효과 ----
  const FIREWORK_PALETTES = [
    ['#ff5578', '#ff9b3d', '#f5c238', '#ff7aa8'],
    ['#865ef2', '#e8529e', '#f5b838', '#48b2e8'],
    ['#22b3a2', '#47a3f0', '#f5b935', '#ff6978'],
    ['#ff654f', '#f5b42e', '#32ba74', '#9e63f2'],
  ];

  const fwShells = [];
  const fwSparks = [];
  const fwRings = [];
  let nextFireworkAt = 0;

  function scheduleNextFirework(now, isInitial) {
    const delay = isInitial ? rand(2400, 4200) : rand(9500, 17500);
    nextFireworkAt = now + delay;
  }

  function launchFirework(xOverride) {
    const palette = pick(FIREWORK_PALETTES);
    const startX =
      typeof xOverride === 'number'
        ? xOverride
        : rand(width * 0.16, width * 0.84);
    const targetX = Math.min(
      width * 0.88,
      Math.max(width * 0.12, startX + rand(-width * 0.08, width * 0.08))
    );
    const targetY = rand(height * 0.15, height * 0.42);
    const riseFrames = rand(36, 48);
    const vx = (targetX - startX) / riseFrames;
    const vy = (targetY - (height + 10)) / riseFrames;

    fwShells.push({
      x: startX,
      y: height + 10,
      vx,
      vy,
      targetY,
      color: palette[0],
      palette,
      trail: [],
      age: 0,
      maxAge: riseFrames,
    });
  }

  function burstFirework(shell) {
    const { x, y, palette } = shell;
    const isNarrow = width < 640;
    const scale = isNarrow ? 0.92 : 1.32;
    const patternRoll = Math.random();
    const pattern =
      patternRoll < 0.25 ? 'heart' : patternRoll < 0.58 ? 'chrysanthemum' : 'willow';

    // 터지는 순간 확장되는 빛 링 & 중심 플래시
    fwRings.push({
      x,
      y,
      radius: 6,
      maxRadius: rand(78, 118) * scale,
      color: palette[0],
      accent: palette[2] || '#f5c238',
      life: 0,
      maxLife: 28,
    });

    if (pattern === 'heart') {
      const count = isNarrow ? 32 : 44;
      for (let i = 0; i < count; i++) {
        const t = (Math.PI * 2 * i) / count;
        const hx = 16 * Math.pow(Math.sin(t), 3);
        const hy = -(
          13 * Math.cos(t) -
          5 * Math.cos(2 * t) -
          2 * Math.cos(3 * t) -
          Math.cos(4 * t)
        );
        const speed = rand(0.28, 0.34) * scale;
        fwSparks.push({
          x,
          y,
          vx: hx * speed + rand(-0.28, 0.28),
          vy: hy * speed + rand(-0.28, 0.28),
          drag: 0.958,
          gravity: 0.032,
          color: i % 3 === 0 ? palette[2] : palette[0],
          size: rand(2.3, 3.6),
          life: 0,
          maxLife: rand(60, 80),
          twinkle: Math.random() < 0.75,
          twinklePhase: rand(0, Math.PI * 2),
          trail: [],
          maxTrail: 8,
        });
      }
      // 하트 안쪽 반짝임
      for (let i = 0; i < 18; i++) {
        const angle = rand(0, Math.PI * 2);
        const spd = rand(1.0, 2.8) * scale;
        fwSparks.push({
          x,
          y,
          vx: Math.cos(angle) * spd,
          vy: Math.sin(angle) * spd,
          drag: 0.945,
          gravity: 0.03,
          color: palette[2],
          size: rand(1.8, 2.8),
          life: 0,
          maxLife: rand(44, 60),
          twinkle: true,
          twinklePhase: rand(0, Math.PI * 2),
          trail: [],
          maxTrail: 5,
        });
      }
      return;
    }

    if (pattern === 'chrysanthemum') {
      // 바깥쪽 화려한 메인 링
      const outerCount = isNarrow ? 40 : 56;
      for (let i = 0; i < outerCount; i++) {
        const angle = (Math.PI * 2 * i) / outerCount + rand(-0.05, 0.05);
        const spd = rand(4.0, 6.4) * scale;
        fwSparks.push({
          x,
          y,
          vx: Math.cos(angle) * spd,
          vy: Math.sin(angle) * spd,
          drag: 0.956,
          gravity: 0.044,
          color: palette[i % palette.length],
          size: rand(2.4, 3.8),
          life: 0,
          maxLife: rand(58, 82),
          twinkle: Math.random() < 0.7,
          twinklePhase: rand(0, Math.PI * 2),
          trail: [],
          maxTrail: 9,
        });
      }
      // 안쪽 금빛 이중 링
      const innerCount = isNarrow ? 18 : 26;
      for (let i = 0; i < innerCount; i++) {
        const angle = (Math.PI * 2 * i) / innerCount + rand(-0.06, 0.06);
        const spd = rand(2.0, 3.4) * scale;
        fwSparks.push({
          x,
          y,
          vx: Math.cos(angle) * spd,
          vy: Math.sin(angle) * spd,
          drag: 0.952,
          gravity: 0.036,
          color: palette[2],
          size: rand(2.0, 3.0),
          life: 0,
          maxLife: rand(46, 64),
          twinkle: true,
          twinklePhase: rand(0, Math.PI * 2),
          trail: [],
          maxTrail: 6,
        });
      }
      return;
    }

    // willow (길게 늘어지며 반짝이는 버들형 폭죽)
    const count = isNarrow ? 42 : 60;
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + rand(-0.08, 0.08);
      const spd = rand(2.6, 6.2) * scale;
      fwSparks.push({
        x,
        y,
        vx: Math.cos(angle) * spd,
        vy: Math.sin(angle) * spd,
        drag: 0.964,
        gravity: 0.056,
        color: i % 4 === 0 ? '#f5b838' : palette[i % palette.length],
        size: rand(2.2, 3.4),
        life: 0,
        maxLife: rand(66, 92),
        twinkle: true,
        twinklePhase: rand(0, Math.PI * 2),
        trail: [],
        maxTrail: 11,
      });
    }
  }

  function drawSparkleStar(x, y, r, color, alpha) {
    ctx.save();
    ctx.translate(x, y);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.quadraticCurveTo(0, 0, r, 0);
    ctx.quadraticCurveTo(0, 0, 0, r);
    ctx.quadraticCurveTo(0, 0, -r, 0);
    ctx.quadraticCurveTo(0, 0, 0, -r);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function updateAndDrawFireworks(now, dt) {
    if (!nextFireworkAt) {
      scheduleNextFirework(now, true);
    } else if (now >= nextFireworkAt && fwShells.length < 3 && fwSparks.length < 180) {
      const firstX = rand(width * 0.16, width * 0.84);
      launchFirework(firstX);
      // 35% 확률로 반대편에서 한 발 더 터지는 2연발 연출
      if (Math.random() < 0.35) {
        const secondX =
          firstX < width * 0.5
            ? rand(width * 0.54, width * 0.84)
            : rand(width * 0.16, width * 0.46);
        window.setTimeout(() => {
          if (enabled && !document.hidden) launchFirework(secondX);
        }, Math.floor(rand(420, 680)));
      }
      scheduleNextFirework(now, false);
    }

    // 1) 상승 중인 폭죽 껍질
    for (let i = fwShells.length - 1; i >= 0; i--) {
      const s = fwShells[i];
      s.trail.push({ x: s.x, y: s.y });
      if (s.trail.length > 8) s.trail.shift();

      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.age += dt;

      if (s.trail.length > 1) {
        ctx.save();
        for (let t = 1; t < s.trail.length; t++) {
          const ratio = t / s.trail.length;
          ctx.strokeStyle = s.color;
          ctx.globalAlpha = ratio * 0.55;
          ctx.lineWidth = ratio * 2.4;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(s.trail[t - 1].x, s.trail[t - 1].y);
          ctx.lineTo(s.trail[t].x, s.trail[t].y);
          ctx.stroke();
        }
        ctx.globalAlpha = 0.9;
        ctx.fillStyle = s.color;
        ctx.beginPath();
        ctx.arc(s.x, s.y, 2.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      if (s.age >= s.maxAge || s.y <= s.targetY) {
        burstFirework(s);
        fwShells.splice(i, 1);
      }
    }

    // 2) 폭발 순간 확장 링 & 부드러운 중심 광채
    for (let i = fwRings.length - 1; i >= 0; i--) {
      const ring = fwRings[i];
      ring.life += dt;
      const progress = Math.min(1, ring.life / ring.maxLife);
      const easeOut = 1 - Math.pow(1 - progress, 3);
      const r = ring.radius + (ring.maxRadius - ring.radius) * easeOut;
      const alpha = (1 - progress) * 0.45;

      ctx.save();
      if (progress < 0.45) {
        const flashR = ring.maxRadius * 0.55 * (1 - progress);
        const grad = ctx.createRadialGradient(ring.x, ring.y, 0, ring.x, ring.y, Math.max(1, flashR));
        grad.addColorStop(0, ring.accent);
        grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.globalAlpha = (0.45 - progress) * 0.9;
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(ring.x, ring.y, Math.max(1, flashR), 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.globalAlpha = alpha;
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = Math.max(0.8, 2.2 * (1 - progress));
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      if (ring.life >= ring.maxLife) {
        fwRings.splice(i, 1);
      }
    }

    // 3) 터진 불꽃 입자 및 꼬리
    for (let i = fwSparks.length - 1; i >= 0; i--) {
      const sp = fwSparks[i];
      sp.trail.push({ x: sp.x, y: sp.y });
      if (sp.trail.length > sp.maxTrail) sp.trail.shift();

      const dragFactor = Math.pow(sp.drag, dt);
      sp.vx *= dragFactor;
      sp.vy = sp.vy * dragFactor + sp.gravity * dt;
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      sp.life += dt;

      const progress = sp.life / sp.maxLife;
      if (progress >= 1) {
        fwSparks.splice(i, 1);
        continue;
      }

      const fade = progress < 0.7 ? 1 : 1 - (progress - 0.7) / 0.3;
      const flicker =
        sp.twinkle && progress > 0.35
          ? 0.55 + 0.45 * Math.sin(sp.life * 0.65 + sp.twinklePhase)
          : 1;
      const alpha = Math.max(0, fade * flicker * 0.88);

      // 꼬리 그리기
      if (sp.trail.length > 1) {
        ctx.save();
        ctx.lineCap = 'round';
        for (let t = 1; t < sp.trail.length; t++) {
          const ratio = t / sp.trail.length;
          ctx.strokeStyle = sp.color;
          ctx.globalAlpha = alpha * ratio * 0.55;
          ctx.lineWidth = Math.max(0.7, sp.size * ratio * 0.9);
          ctx.beginPath();
          ctx.moveTo(sp.trail[t - 1].x, sp.trail[t - 1].y);
          ctx.lineTo(sp.trail[t].x, sp.trail[t].y);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 불꽃 머리 점
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = sp.color;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, sp.size * (1 - progress * 0.35), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // 후반부 반짝이는 4각 별빛 글린트
      if (sp.twinkle && progress > 0.25 && progress < 0.88 && flicker > 0.82) {
        drawSparkleStar(sp.x, sp.y, sp.size * 2.1, sp.color, alpha * 0.85);
      }
    }
  }

  function step(now) {
    if (!enabled || document.hidden) {
      rafId = null;
      return;
    }

    if (!lastTime) lastTime = now;
    const dt = Math.min((now - lastTime) / 16.6667, 2.5);
    lastTime = now;

    ctx.clearRect(0, 0, width, height);

    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      p.phase += p.swaySpeed * dt;
      p.flutter += p.flutterSpeed * dt;
      p.x += (p.vx + Math.sin(p.phase) * p.swayAmp) * dt;
      p.y += p.vy * dt;
      p.rot += p.rotSpeed * dt;

      if (p.y > height + p.size * 2.5) {
        particles[i] = createParticle(false);
        continue;
      }
      if (p.x < -24) p.x = width + 24;
      else if (p.x > width + 24) p.x = -24;

      if (p.kind === 'petal') drawPetal(p);
      else if (p.kind === 'clover') drawClover(p);
      else if (p.kind === 'heart') drawHeart(p);
      else if (p.kind === 'snow-crystal') drawSnowCrystal(p);
      else drawSnowDot(p);
    }

    updateAndDrawFireworks(now, dt);

    rafId = window.requestAnimationFrame(step);
  }

  function updateToggleUI() {
    if (!toggleBtn) return;
    toggleBtn.textContent = enabled ? '❄♡🌸🍀✨ 효과 켜짐' : '❄♡🌸🍀✨ 효과 꺼짐';
    toggleBtn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
    toggleBtn.classList.toggle('is-off', !enabled);
  }

  function startLoop() {
    if (rafId !== null) return;
    canvas.style.display = '';
    lastTime = 0;
    nextFireworkAt = 0;
    rafId = window.requestAnimationFrame(step);
  }

  function stopLoop() {
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    fwShells.length = 0;
    fwSparks.length = 0;
    fwRings.length = 0;
    nextFireworkAt = 0;
    ctx.clearRect(0, 0, width, height);
    canvas.style.display = 'none';
  }

  function applyState() {
    updateToggleUI();
    if (enabled) {
      resize();
      startLoop();
    } else {
      stopLoop();
    }
  }

  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      enabled = !enabled;
      try {
        localStorage.setItem(STORAGE_KEY, enabled ? 'on' : 'off');
      } catch {
        // 무시
      }
      applyState();
    });
  }

  window.addEventListener('resize', () => {
    if (enabled) resize();
  });

  document.addEventListener('visibilitychange', () => {
    if (!enabled) return;
    if (document.hidden) {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    } else {
      startLoop();
    }
  });

  applyState();
}

// ==========================================================
// 포스트잇 접기·펼치기 종이 효과음 (Web Audio API 합성)
// ==========================================================

const paperSoundState = {
  enabled: true,
  ctx: null,
  noiseBuffer: null,
};

function getPaperAudioContext() {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return null;
  if (!paperSoundState.ctx) {
    paperSoundState.ctx = new AudioCtx();
  }
  if (paperSoundState.ctx.state === 'suspended') {
    paperSoundState.ctx.resume().catch(() => {});
  }
  if (!paperSoundState.noiseBuffer) {
    const sampleRate = paperSoundState.ctx.sampleRate;
    const length = Math.floor(sampleRate * 0.35);
    const buffer = paperSoundState.ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    // 종이 결 느낌의 부드러운 필터링 화이트 노이즈
    let prev = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      prev = prev * 0.42 + white * 0.58;
      data[i] = prev;
    }
    paperSoundState.noiseBuffer = buffer;
  }
  return paperSoundState.ctx;
}

function triggerPaperRustle(ctx, startTime, { freqStart, freqEnd, duration, peakGain, q = 1.6 }) {
  const src = ctx.createBufferSource();
  src.buffer = paperSoundState.noiseBuffer;

  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.Q.setValueAtTime(q, startTime);
  filter.frequency.setValueAtTime(freqStart, startTime);
  filter.frequency.exponentialRampToValueAtTime(freqEnd, startTime + duration);

  const highpass = ctx.createBiquadFilter();
  highpass.type = 'highpass';
  highpass.frequency.setValueAtTime(420, startTime);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, startTime);
  gain.gain.linearRampToValueAtTime(peakGain, startTime + Math.min(0.018, duration * 0.25));
  gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

  src.connect(filter);
  filter.connect(highpass);
  highpass.connect(gain);
  gain.connect(ctx.destination);

  src.start(startTime);
  src.stop(startTime + duration + 0.02);
}

function triggerSoftTone(ctx, startTime, { freqStart, freqEnd, duration, peakGain, type = 'sine' }) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freqStart, startTime);
  if (freqEnd && freqEnd !== freqStart) {
    osc.frequency.exponentialRampToValueAtTime(freqEnd, startTime + duration);
  }

  gain.gain.setValueAtTime(0.0001, startTime);
  gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(startTime);
  osc.stop(startTime + duration + 0.02);
}

function playPaperFlipSound(kind = 'open') {
  if (!paperSoundState.enabled) return;
  try {
    const ctx = getPaperAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    if (kind === 'open') {
      // 종이 펼쳐지는 산뜻한 사각임 + 은은한 두 음 오르골 반짝임
      triggerPaperRustle(ctx, now, {
        freqStart: 1050,
        freqEnd: 2850,
        duration: 0.145,
        peakGain: 0.14,
        q: 1.45,
      });
      triggerSoftTone(ctx, now + 0.028, {
        freqStart: 659.25, // E5
        duration: 0.2,
        peakGain: 0.036,
        type: 'sine',
      });
      triggerSoftTone(ctx, now + 0.082, {
        freqStart: 987.77, // B5
        duration: 0.24,
        peakGain: 0.03,
        type: 'sine',
      });
    } else if (kind === 'close') {
      // 종이 포근하게 접혀 덮이는 사각임 + 부드러운 톡 소리
      triggerPaperRustle(ctx, now, {
        freqStart: 2150,
        freqEnd: 740,
        duration: 0.115,
        peakGain: 0.12,
        q: 1.7,
      });
      triggerSoftTone(ctx, now + 0.015, {
        freqStart: 300,
        freqEnd: 165,
        duration: 0.065,
        peakGain: 0.032,
        type: 'triangle',
      });
    } else if (kind === 'openAll') {
      // 여러 장의 엽서가 차례로 펼쳐지는 팔랑임
      [0, 0.055, 0.11].forEach((offset, idx) => {
        triggerPaperRustle(ctx, now + offset, {
          freqStart: 980 + idx * 180,
          freqEnd: 2500 + idx * 240,
          duration: 0.12,
          peakGain: 0.1,
          q: 1.5,
        });
      });
      triggerSoftTone(ctx, now + 0.06, { freqStart: 587.33, duration: 0.2, peakGain: 0.03 });
      triggerSoftTone(ctx, now + 0.115, { freqStart: 783.99, duration: 0.22, peakGain: 0.03 });
      triggerSoftTone(ctx, now + 0.17, { freqStart: 1174.66, duration: 0.26, peakGain: 0.026 });
    } else if (kind === 'closeAll') {
      // 엽서 묶음을 가지런히 접어 모으는 사각임
      [0, 0.05, 0.1].forEach((offset, idx) => {
        triggerPaperRustle(ctx, now + offset, {
          freqStart: 2100 - idx * 180,
          freqEnd: 720,
          duration: 0.105,
          peakGain: 0.095,
          q: 1.7,
        });
      });
      triggerSoftTone(ctx, now + 0.11, {
        freqStart: 280,
        freqEnd: 155,
        duration: 0.075,
        peakGain: 0.03,
        type: 'triangle',
      });
    }
  } catch {
    // 오디오 재생 불가 환경에서는 조용히 무시
  }
}

function initPaperSoundFx() {
  const toggleBtn = document.getElementById('soundFxToggle');
  const STORAGE_KEY = 'class_praise_sound_fx';

  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'off') paperSoundState.enabled = false;
    else if (saved === 'on') paperSoundState.enabled = true;
  } catch {
    // 무시
  }

  function updateUI() {
    if (!toggleBtn) return;
    toggleBtn.textContent = paperSoundState.enabled ? '🔊 효과음 켜짐' : '🔇 효과음 꺼짐';
    toggleBtn.setAttribute('aria-pressed', paperSoundState.enabled ? 'true' : 'false');
    toggleBtn.classList.toggle('is-off', !paperSoundState.enabled);
  }

  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      paperSoundState.enabled = !paperSoundState.enabled;
      try {
        localStorage.setItem(STORAGE_KEY, paperSoundState.enabled ? 'on' : 'off');
      } catch {
        // 무시
      }
      updateUI();
      if (paperSoundState.enabled) {
        playPaperFlipSound('open');
      }
    });
  }

  updateUI();
}

// ==========================================================
// 배경음악 플레이어 (YouTube IFrame API · 공일오비 - 이젠 안녕)
// ==========================================================

function initClassBgmPlayer() {
  const BGM_VIDEO_ID = 'ugqX0jZouhM';
  const STORAGE_ENABLED = 'class_praise_bgm_enabled';
  const STORAGE_VOLUME = 'class_praise_bgm_volume';

  const pill = document.getElementById('bgmControlPill');
  const toggleBtn = document.getElementById('bgmToggleBtn');
  const volumeSlider = document.getElementById('bgmVolumeSlider');
  const expandBtn = document.getElementById('bgmExpandBtn');
  const miniPanel = document.getElementById('bgmMiniPanel');
  const miniCloseBtn = document.getElementById('bgmMiniCloseBtn');
  const hostEl = document.getElementById('bgmYoutubeHost');
  if (!toggleBtn || !hostEl) return;

  let desiredEnabled = true;
  let volume = 35;
  try {
    const savedEnabled = localStorage.getItem(STORAGE_ENABLED);
    if (savedEnabled === 'off') desiredEnabled = false;
    else if (savedEnabled === 'on') desiredEnabled = true;

    const savedVol = Number(localStorage.getItem(STORAGE_VOLUME));
    if (Number.isFinite(savedVol) && savedVol >= 0 && savedVol <= 100) {
      volume = Math.round(savedVol);
    }
  } catch {
    // localStorage 무시
  }

  if (volumeSlider) volumeSlider.value = String(volume);

  let player = null;
  let playerReady = false;
  let isPlaying = false;
  let pendingPlay = false;
  let hasError = false;
  let errorNotified = false;
  let miniExpanded = false;

  function updateBgmUI() {
    if (hasError) {
      toggleBtn.textContent = '🎵 BGM 연결 안 됨';
      toggleBtn.setAttribute('aria-pressed', 'false');
      pill?.classList.remove('is-playing');
      pill?.classList.add('is-off');
      return;
    }

    if (isPlaying) {
      toggleBtn.textContent = '🎵 BGM 재생 중';
      toggleBtn.setAttribute('aria-pressed', 'true');
      pill?.classList.add('is-playing');
      pill?.classList.remove('is-off');
    } else if (desiredEnabled && pendingPlay) {
      toggleBtn.textContent = '🎵 BGM 시작 중…';
      toggleBtn.setAttribute('aria-pressed', 'true');
      pill?.classList.remove('is-off');
    } else if (desiredEnabled) {
      toggleBtn.textContent = '🎵 BGM 켜기';
      toggleBtn.setAttribute('aria-pressed', 'false');
      pill?.classList.remove('is-playing');
      pill?.classList.remove('is-off');
    } else {
      toggleBtn.textContent = '🔇 BGM 꺼짐';
      toggleBtn.setAttribute('aria-pressed', 'false');
      pill?.classList.remove('is-playing');
      pill?.classList.add('is-off');
    }
  }

  function setMiniExpanded(open) {
    miniExpanded = Boolean(open);
    miniPanel?.classList.toggle('is-collapsed', !miniExpanded);
    if (expandBtn) {
      expandBtn.setAttribute('aria-expanded', miniExpanded ? 'true' : 'false');
      expandBtn.textContent = miniExpanded ? '▾' : '▴';
    }
  }

  function startPlayback() {
    if (hasError) return;
    desiredEnabled = true;
    pendingPlay = true;
    updateBgmUI();

    if (player && playerReady) {
      try {
        player.unMute();
        player.setVolume(volume);
        player.playVideo();
      } catch {
        // 무시
      }
    }
  }

  function pausePlayback() {
    desiredEnabled = false;
    pendingPlay = false;
    isPlaying = false;
    if (player && playerReady) {
      try {
        player.pauseVideo();
      } catch {
        // 무시
      }
    }
    updateBgmUI();
  }

  function createYoutubePlayer() {
    if (player || !window.YT || !window.YT.Player) return;
    player = new window.YT.Player('bgmYoutubeHost', {
      videoId: BGM_VIDEO_ID,
      width: '256',
      height: '144',
      playerVars: {
        autoplay: 0,
        loop: 1,
        playlist: BGM_VIDEO_ID,
        controls: 1,
        modestbranding: 1,
        rel: 0,
        playsinline: 1,
        origin: window.location.origin,
      },
      events: {
        onReady: (e) => {
          playerReady = true;
          try {
            e.target.setVolume(volume);
          } catch {
            // 무시
          }
          if (desiredEnabled && pendingPlay) {
            startPlayback();
          }
        },
        onStateChange: (e) => {
          const YTState = window.YT && window.YT.PlayerState;
          if (!YTState) return;
          if (e.data === YTState.PLAYING) {
            isPlaying = true;
            pendingPlay = false;
            hasError = false;
            try {
              e.target.unMute();
              e.target.setVolume(volume);
            } catch {
              // 무시
            }
            updateBgmUI();
          } else if (e.data === YTState.PAUSED) {
            isPlaying = false;
            pendingPlay = false;
            updateBgmUI();
          } else if (e.data === YTState.ENDED) {
            // 1시간 종료 시에도 자연스럽게 무한 반복
            if (desiredEnabled) {
              try {
                e.target.seekTo(0, true);
                e.target.playVideo();
              } catch {
                // 무시
              }
            }
          }
        },
        onError: () => {
          hasError = true;
          isPlaying = false;
          pendingPlay = false;
          updateBgmUI();
          if (!errorNotified) {
            errorNotified = true;
            showToast('유튜브 배경음악을 불러올 수 없습니다. (네트워크·유튜브 차단 여부 확인)', 'error');
          }
        },
      },
    });
  }

  function loadYoutubeApi() {
    if (window.YT && window.YT.Player) {
      createYoutubePlayer();
      return;
    }
    const prevReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof prevReady === 'function') prevReady();
      createYoutubePlayer();
    };
    if (!document.querySelector('script[src="https://www.youtube.com/iframe_api"]')) {
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      tag.async = true;
      document.head.appendChild(tag);
    }
  }

  // 브라우저 자동재생 정책 준수: 첫 클릭/터치 시 BGM 자동 시작
  function handleFirstGesture(e) {
    if (!desiredEnabled || isPlaying || hasError) return;
    if (e.target && e.target.closest && e.target.closest('#bgmControlPill')) return;
    startPlayback();
  }

  document.addEventListener('pointerdown', handleFirstGesture, { passive: true });

  toggleBtn.addEventListener('click', () => {
    if (hasError) {
      hasError = false;
      errorNotified = false;
      if (!player) loadYoutubeApi();
      startPlayback();
      return;
    }
    if (isPlaying || (desiredEnabled && pendingPlay)) {
      try {
        localStorage.setItem(STORAGE_ENABLED, 'off');
      } catch {
        // 무시
      }
      pausePlayback();
    } else {
      try {
        localStorage.setItem(STORAGE_ENABLED, 'on');
      } catch {
        // 무시
      }
      startPlayback();
    }
  });

  volumeSlider?.addEventListener('input', () => {
    volume = Number(volumeSlider.value);
    try {
      localStorage.setItem(STORAGE_VOLUME, String(volume));
    } catch {
      // 무시
    }
    if (player && playerReady) {
      try {
        if (volume === 0) player.mute();
        else {
          player.unMute();
          player.setVolume(volume);
        }
      } catch {
        // 무시
      }
    }
  });

  expandBtn?.addEventListener('click', () => {
    setMiniExpanded(!miniExpanded);
  });

  miniCloseBtn?.addEventListener('click', () => {
    setMiniExpanded(false);
  });

  updateBgmUI();
  loadYoutubeApi();
}

(async function init() {
  bindGlobalEvents();
  initAmbientSnowHearts();
  initPaperSoundFx();
  initClassBgmPlayer();
  await navigate('home');
})();
