import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { normalizeQuestion, safeId } from './auth.mjs';
import { normalizeMath } from './math.mjs';
import { usageDay } from './cost.mjs';
import { normalizeDashboardContext, normalizeResumeRequest } from './dashboard.mjs';
import { buildLearningProfile, DEFAULT_LEARNING_PREFERENCES, LEARNING_FEEDBACK_LIMIT, validateLearningFeedback, validateLearningPreferencesPatch } from './learner-memory.mjs';

export class StoreError extends Error {
  constructor(message = 'That item was not found.', { status = 404, code = 'NOT_FOUND' } = {}) {
    super(message);
    this.name = 'StoreError';
    this.status = status;
    this.code = code;
  }
}

const hash = (value) => createHash('sha256').update(value).digest('hex');
const STATUS = new Set(['in_progress', 'understood', 'needs_review']);
const MODES = new Set(['TEXT', 'VOICE', 'SUMMARY']);
const SESSION_TOKEN = /^[A-Za-z0-9_-]{43}$/;

function input(condition, message = 'Invalid input.') {
  if (!condition) throw new StoreError(message, { status: 400, code: 'INVALID_INPUT' });
}
function identity(value) { input(safeId(value, 128), 'Invalid user identity.'); return value; }
function itemId(value) { input(safeId(value), 'Invalid identifier.'); return value; }
function iso(value) { return value === null || value === undefined ? null : new Date(value).toISOString(); }

/**
 * Single-process durable store. All content reads/writes take the authenticated
 * user first. Opaque session values are hashed before persistence. No audio or
 * provider key is stored. `now` is injectable only for deterministic tests.
 */
export function createStore(filename, { now = () => Date.now() } = {}) {
  input(typeof filename === 'string' && filename.length > 0, 'Invalid database path.');
  const disk = filename !== ':memory:';
  if (disk) mkdirSync(dirname(resolve(filename)), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(filename);
  if (disk && process.platform !== 'win32') chmodSync(filename, 0o600);
  db.exec(`
    PRAGMA foreign_keys=ON;
    PRAGMA busy_timeout=5000;
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=NORMAL;
    CREATE TABLE IF NOT EXISTS cly_users (
      id TEXT PRIMARY KEY, display_name TEXT NOT NULL,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS cly_questions (
      user_id TEXT NOT NULL, id TEXT NOT NULL, topic TEXT NOT NULL,
      reference_json TEXT NOT NULL, updated_at INTEGER NOT NULL,
      PRIMARY KEY(user_id,id),
      FOREIGN KEY(user_id) REFERENCES cly_users(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS cly_conversations (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, question_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      UNIQUE(id,user_id),
      FOREIGN KEY(user_id,question_id) REFERENCES cly_questions(user_id,id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS cly_conversations_owner ON cly_conversations(user_id,question_id,created_at DESC);
    CREATE TABLE IF NOT EXISTS cly_messages (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, conversation_id TEXT NOT NULL,
      sequence INTEGER NOT NULL, role TEXT NOT NULL CHECK(role IN ('USER','ASSISTANT')),
      content_markdown TEXT NOT NULL, mode TEXT NOT NULL CHECK(mode IN ('TEXT','VOICE','SUMMARY')),
      interrupted INTEGER NOT NULL DEFAULT 0, hint_only INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
      math_json TEXT NOT NULL DEFAULT '[]',
      UNIQUE(conversation_id,sequence),
      FOREIGN KEY(conversation_id,user_id) REFERENCES cly_conversations(id,user_id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS cly_progress (
      user_id TEXT NOT NULL, question_id TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('not_started','in_progress','understood','needs_review')),
      discussion_count INTEGER NOT NULL DEFAULT 0, doubts_asked INTEGER NOT NULL DEFAULT 0,
      last_activity_at INTEGER,
      PRIMARY KEY(user_id,question_id),
      FOREIGN KEY(user_id,question_id) REFERENCES cly_questions(user_id,id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS cly_turn_results (
      user_id TEXT NOT NULL, conversation_id TEXT NOT NULL, client_turn_id TEXT NOT NULL,
      result_json TEXT NOT NULL, created_at INTEGER NOT NULL,
      PRIMARY KEY(user_id,conversation_id,client_turn_id),
      FOREIGN KEY(conversation_id,user_id) REFERENCES cly_conversations(id,user_id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS cly_reply_retries (
      user_id TEXT NOT NULL, conversation_id TEXT NOT NULL, client_turn_id TEXT NOT NULL,
      message_id TEXT NOT NULL, created_at INTEGER NOT NULL,
      PRIMARY KEY(user_id,conversation_id,client_turn_id),
      FOREIGN KEY(conversation_id,user_id) REFERENCES cly_conversations(id,user_id) ON DELETE CASCADE,
      FOREIGN KEY(message_id) REFERENCES cly_messages(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS cly_dashboard_conversations (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at INTEGER NOT NULL,
      UNIQUE(id,user_id), FOREIGN KEY(user_id) REFERENCES cly_users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS cly_dashboard_owner ON cly_dashboard_conversations(user_id,created_at DESC);
    CREATE TABLE IF NOT EXISTS cly_dashboard_messages (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, conversation_id TEXT NOT NULL,
      sequence INTEGER NOT NULL, role TEXT NOT NULL CHECK(role IN ('USER','ASSISTANT')),
      content_markdown TEXT NOT NULL, mode TEXT NOT NULL CHECK(mode IN ('TEXT','VOICE','SUMMARY')),
      interrupted INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
      math_json TEXT NOT NULL DEFAULT '[]', feedback TEXT CHECK(feedback IN ('up','down')),
      UNIQUE(conversation_id,sequence),
      FOREIGN KEY(conversation_id,user_id) REFERENCES cly_dashboard_conversations(id,user_id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS cly_dashboard_turn_results (
      user_id TEXT NOT NULL, conversation_id TEXT NOT NULL, client_turn_id TEXT NOT NULL,
      result_json TEXT NOT NULL, created_at INTEGER NOT NULL,
      PRIMARY KEY(user_id,conversation_id,client_turn_id),
      FOREIGN KEY(conversation_id,user_id) REFERENCES cly_dashboard_conversations(id,user_id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS cly_dashboard_reply_retries (
      user_id TEXT NOT NULL, conversation_id TEXT NOT NULL, client_turn_id TEXT NOT NULL,
      message_id TEXT NOT NULL, created_at INTEGER NOT NULL,
      PRIMARY KEY(user_id,conversation_id,client_turn_id),
      FOREIGN KEY(conversation_id,user_id) REFERENCES cly_dashboard_conversations(id,user_id) ON DELETE CASCADE,
      FOREIGN KEY(message_id) REFERENCES cly_dashboard_messages(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS cly_sessions (
      token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL, scope_json TEXT,
      FOREIGN KEY(user_id) REFERENCES cly_users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS cly_sessions_expiry ON cly_sessions(expires_at);
    CREATE TABLE IF NOT EXISTS cly_used_nonces (nonce_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS cly_learning_profiles (
      user_id TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
      preferences_json TEXT NOT NULL, updated_at INTEGER NOT NULL,
      FOREIGN KEY(user_id) REFERENCES cly_users(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS cly_learning_feedback (
      user_id TEXT NOT NULL, message_id TEXT NOT NULL, conversation_id TEXT NOT NULL,
      topic TEXT NOT NULL,
      approach TEXT NOT NULL CHECK(approach IN ('step_by_step','example_first','concept_first','concise')),
      outcome TEXT NOT NULL CHECK(outcome IN ('helpful','not_helpful','incorrect')),
      updated_at INTEGER NOT NULL, PRIMARY KEY(user_id,message_id),
      FOREIGN KEY(user_id) REFERENCES cly_users(id) ON DELETE CASCADE,
      FOREIGN KEY(message_id) REFERENCES cly_messages(id) ON DELETE CASCADE,
      FOREIGN KEY(conversation_id,user_id) REFERENCES cly_conversations(id,user_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS cly_learning_feedback_recent ON cly_learning_feedback(user_id,updated_at DESC);
    CREATE TABLE IF NOT EXISTS cly_visual_cache (
      fingerprint TEXT PRIMARY KEY CHECK(length(fingerprint) BETWEEN 16 AND 64),
      visual_json TEXT NOT NULL CHECK(length(visual_json) <= 16384),
      created_at INTEGER NOT NULL, uses INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS cly_daily_usage (
      user_id TEXT NOT NULL, day TEXT NOT NULL, tokens INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(user_id,day),
      FOREIGN KEY(user_id) REFERENCES cly_users(id) ON DELETE CASCADE
    );
  `);

  // Additive migration for a pilot database created before scoped sessions.
  if (!db.prepare('PRAGMA table_info(cly_sessions)').all().some((column) => column.name === 'scope_json')) {
    db.exec('ALTER TABLE cly_sessions ADD COLUMN scope_json TEXT');
    // Old sessions have no proven scope. Reauthenticate instead of silently
    // granting a site user access to every historical imported reference.
    db.exec('DELETE FROM cly_sessions');
  }
  if (!db.prepare('PRAGMA table_info(cly_sessions)').all().some((column) => column.name === 'dashboard_json')) {
    db.exec('ALTER TABLE cly_sessions ADD COLUMN dashboard_json TEXT');
  }

  // Existing messages predate the trusted hint marker. Keep their default
  // false so old explanation history can never enter a restricted hint turn.
  if (!db.prepare('PRAGMA table_info(cly_messages)').all().some((column) => column.name === 'hint_only')) {
    db.exec('ALTER TABLE cly_messages ADD COLUMN hint_only INTEGER NOT NULL DEFAULT 0');
  }
  if (!db.prepare('PRAGMA table_info(cly_messages)').all().some((column) => column.name === 'math_json')) {
    db.exec("ALTER TABLE cly_messages ADD COLUMN math_json TEXT NOT NULL DEFAULT '[]'");
  }
  if (!db.prepare('PRAGMA table_info(cly_messages)').all().some((column) => column.name === 'feedback')) {
    db.exec("ALTER TABLE cly_messages ADD COLUMN feedback TEXT CHECK(feedback IN ('up','down'))");
  }

  const query = (sql, ...params) => db.prepare(sql).get(...params);
  const all = (sql, ...params) => db.prepare(sql).all(...params);
  const run = (sql, ...params) => db.prepare(sql).run(...params);
  let transactionDepth = 0;
  function transaction(operation) {
    if (transactionDepth > 0) return operation();
    db.exec('BEGIN IMMEDIATE');
    transactionDepth++;
    try { const result = operation(); db.exec('COMMIT'); return result; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
    finally { transactionDepth--; }
  }
  function requireUser(userId) {
    identity(userId);
    if (!query('SELECT id FROM cly_users WHERE id=?', userId)) throw new StoreError();
  }
  function ownQuestion(userId, questionId) {
    identity(userId); itemId(questionId);
    const row = query('SELECT reference_json FROM cly_questions WHERE user_id=? AND id=?', userId, questionId);
    return row ? JSON.parse(row.reference_json) : null;
  }
  function ownConversation(userId, conversationId) {
    identity(userId); itemId(conversationId);
    const row = query('SELECT id,question_id FROM cly_conversations WHERE user_id=? AND id=?', userId, conversationId);
    return row ? { id: row.id, questionId: row.question_id } : null;
  }
  function requireConversation(userId, conversationId) {
    const row = ownConversation(userId, conversationId);
    if (!row) throw new StoreError();
    return row;
  }
  function ownDashboardConversation(userId, conversationId) {
    identity(userId); itemId(conversationId);
    const row = query('SELECT id FROM cly_dashboard_conversations WHERE user_id=? AND id=?', userId, conversationId);
    return row ? { id: row.id, kind: 'dashboard', questionId: null } : null;
  }
  function requireDashboardConversation(userId, conversationId) {
    const row = ownDashboardConversation(userId, conversationId);
    if (!row) throw new StoreError();
    return row;
  }
  function message(row) {
    const math = JSON.parse(row.math_json || '[]');
    return {
      id: row.id, role: row.role, contentMarkdown: row.content_markdown,
      mode: row.mode, createdAt: iso(row.created_at),
      ...(row.interrupted ? { interrupted: true } : {}),
      ...(row.hint_only ? { hintOnly: true } : {}),
      ...(math.length ? { math } : {}),
      ...(row.feedback ? { feedback: row.feedback } : {}),
      ...(row.learning_approach ? { learningFeedback: { approach: row.learning_approach, outcome: row.learning_outcome } } : {}),
    };
  }
  function purgeExpired() {
    const time = now();
    run('DELETE FROM cly_sessions WHERE expires_at<=?', time);
    run('DELETE FROM cly_used_nonces WHERE expires_at<=?', Math.floor(time / 1000));
    run('DELETE FROM cly_daily_usage WHERE day<?', usageDay(time - 8 * 86_400_000));
  }

  const store = {
    upsertUser({ id, displayName }) {
      identity(id);
      input(typeof displayName === 'string' && displayName.trim().length > 0 && displayName.length <= 80
        && !/[\x00-\x1f\x7f-\x9f]/u.test(displayName), 'Invalid display name.');
      const time = now();
      run(`INSERT INTO cly_users(id,display_name,created_at,updated_at) VALUES(?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET display_name=excluded.display_name,updated_at=excluded.updated_at`, id, displayName.trim(), time, time);
      return { id, displayName: displayName.trim() };
    },
    getUser(userId) {
      identity(userId);
      const row = query('SELECT id,display_name FROM cly_users WHERE id=?', userId);
      return row ? { id: row.id, displayName: row.display_name } : null;
    },
    /** Account-scoped, structured memory. Reading an untouched profile writes nothing. */
    getLearningProfile(userId, { topic } = {}) {
      requireUser(userId);
      input(topic === undefined || (typeof topic === 'string' && topic.length > 0 && topic.length <= 200), 'Invalid learning topic.');
      const row = query('SELECT enabled,preferences_json,updated_at FROM cly_learning_profiles WHERE user_id=?', userId);
      const feedback = all('SELECT approach,outcome,topic FROM cly_learning_feedback WHERE user_id=? ORDER BY updated_at DESC,rowid DESC LIMIT ?', userId, LEARNING_FEEDBACK_LIMIT);
      return buildLearningProfile({ enabled: row ? row.enabled === 1 : true, preferences: row ? JSON.parse(row.preferences_json) : {}, feedback, topic, updatedAt: iso(row?.updated_at) });
    },
    updateLearningPreferences(userId, patch) {
      requireUser(userId);
      let checked;
      try { checked = validateLearningPreferencesPatch(patch); }
      catch (error) { throw new StoreError(error.message, { status: 400, code: 'INVALID_INPUT' }); }
      return transaction(() => {
        const previous = store.getLearningProfile(userId);
        const enabled = checked.enabled ?? previous.enabled;
        const preferences = { ...previous.preferences, ...checked.preferences };
        run(`INSERT INTO cly_learning_profiles(user_id,enabled,preferences_json,updated_at) VALUES(?,?,?,?)
          ON CONFLICT(user_id) DO UPDATE SET enabled=excluded.enabled,preferences_json=excluded.preferences_json,updated_at=excluded.updated_at`,
          userId, enabled ? 1 : 0, JSON.stringify(preferences), now());
        return store.getLearningProfile(userId);
      });
    },
    resetLearningProfile(userId) {
      requireUser(userId);
      return transaction(() => {
        const paused = query('SELECT enabled FROM cly_learning_profiles WHERE user_id=?', userId)?.enabled === 0;
        run('DELETE FROM cly_learning_feedback WHERE user_id=?', userId);
        run('DELETE FROM cly_learning_profiles WHERE user_id=?', userId);
        // Forgetting saved teaching information must not undo an opt-out.
        if (paused) run('INSERT INTO cly_learning_profiles(user_id,enabled,preferences_json,updated_at) VALUES(?,0,?,?)', userId, JSON.stringify(DEFAULT_LEARNING_PREFERENCES), now());
        return store.getLearningProfile(userId);
      });
    },
    /** One explicit presentation label per owned answer; never a mastery update. */
    setLearningFeedback(userId, conversationId, messageId, value) {
      const conversation = requireConversation(userId, conversationId); itemId(messageId);
      let checked;
      try { checked = validateLearningFeedback(value); }
      catch (error) { throw new StoreError(error.message, { status: 400, code: 'INVALID_INPUT' }); }
      const question = ownQuestion(userId, conversation.questionId);
      const target = query("SELECT id,hint_only FROM cly_messages WHERE user_id=? AND conversation_id=? AND id=? AND role='ASSISTANT' AND mode IN ('TEXT','VOICE') AND interrupted=0", userId, conversationId, messageId);
      if (!target || (question.mode === 'hint' && !target.hint_only)) throw new StoreError();
      return transaction(() => {
        const profile = store.getLearningProfile(userId);
        if (checked && !profile.enabled) throw new StoreError('Learning memory is paused. Enable it before adding explanation feedback.', { status: 409, code: 'LEARNING_PAUSED' });
        const existing = query('SELECT approach,outcome FROM cly_learning_feedback WHERE user_id=? AND message_id=?', userId, messageId);
        if ((checked === null && !existing) || (checked && existing?.approach === checked.approach && existing?.outcome === checked.outcome)) return { messageId, learningFeedback: checked };
        if (checked) {
          run(`INSERT INTO cly_learning_feedback(user_id,message_id,conversation_id,topic,approach,outcome,updated_at) VALUES(?,?,?,?,?,?,?)
            ON CONFLICT(user_id,message_id) DO UPDATE SET topic=excluded.topic,approach=excluded.approach,outcome=excluded.outcome,updated_at=excluded.updated_at`,
            userId, messageId, conversationId, question.topic, checked.approach, checked.outcome, now());
        } else run('DELETE FROM cly_learning_feedback WHERE user_id=? AND message_id=?', userId, messageId);
        run(`INSERT INTO cly_learning_profiles(user_id,enabled,preferences_json,updated_at) VALUES(?,?,?,?)
          ON CONFLICT(user_id) DO UPDATE SET updated_at=excluded.updated_at`, userId, profile.enabled ? 1 : 0, JSON.stringify(profile.preferences ?? DEFAULT_LEARNING_PREFERENCES), now());
        return { messageId, learningFeedback: checked };
      });
    },
    saveQuestion(userId, reference) {
      requireUser(userId);
      const checked = normalizeQuestion(reference);
      run(`INSERT INTO cly_questions(user_id,id,topic,reference_json,updated_at) VALUES(?,?,?,?,?)
        ON CONFLICT(user_id,id) DO UPDATE SET topic=excluded.topic,reference_json=excluded.reference_json,updated_at=excluded.updated_at`,
        userId, checked.id, checked.topic, JSON.stringify(checked), now());
      return checked;
    },
    listQuestions(userId) {
      requireUser(userId);
      return all('SELECT reference_json FROM cly_questions WHERE user_id=? ORDER BY rowid', userId).map((row) => JSON.parse(row.reference_json));
    },
    getQuestion: ownQuestion,
    openConversation(userId, questionId, { newChat = false, resumeLastDoubt = false } = {}) {
      input(typeof newChat === 'boolean' && typeof resumeLastDoubt === 'boolean' && !(newChat && resumeLastDoubt));
      const question = ownQuestion(userId, questionId);
      if (!question) throw new StoreError();
      return transaction(() => {
        if (resumeLastDoubt) {
          // The host has reauthorized this exact question. Continue its last
          // visible learner doubt, not an unrelated newer empty New chat.
          const last = query(`SELECT c.id,c.question_id FROM cly_messages m
            JOIN cly_conversations c ON c.id=m.conversation_id AND c.user_id=m.user_id
            WHERE c.user_id=? AND c.question_id=? AND m.role='USER' AND m.mode IN ('TEXT','VOICE')
            AND (?=0 OR m.hint_only=1) ORDER BY m.created_at DESC,m.rowid DESC LIMIT 1`,
            userId, questionId, question.mode === 'hint' ? 1 : 0);
          if (last) return { id: last.id, questionId: last.question_id };
        } else if (!newChat) {
          // Continuing a restored chat makes it the active conversation again.
          // A newly opened empty chat still wins over older saved activity.
          const current = query(`SELECT c.id,c.question_id FROM cly_conversations c
            WHERE c.user_id=? AND c.question_id=?
            ORDER BY MAX(c.created_at,COALESCE((SELECT MAX(m.created_at) FROM cly_messages m
              WHERE m.user_id=c.user_id AND m.conversation_id=c.id AND (?=0 OR m.hint_only=1)),c.created_at)) DESC,c.rowid DESC LIMIT 1`,
            userId, questionId, question.mode === 'hint' ? 1 : 0);
          if (current) return { id: current.id, questionId: current.question_id };
        }
        const id = randomUUID();
        run('INSERT INTO cly_conversations(id,user_id,question_id,created_at) VALUES(?,?,?,?)', id, userId, questionId, now());
        return { id, questionId };
      });
    },
    getConversation: ownConversation,
    /** Only this question's visible, nonempty chats; no cross-question search. */
    listConversations(userId, questionId) {
      const question = ownQuestion(userId, questionId);
      if (!question) throw new StoreError();
      const hint = question.mode === 'hint' ? 1 : 0;
      return all(`SELECT c.id,c.question_id,c.created_at,MAX(m.created_at) AS updated_at,COUNT(m.id) AS message_count,
        (SELECT content_markdown FROM cly_messages preview
          WHERE preview.user_id=c.user_id AND preview.conversation_id=c.id
          AND (?=0 OR preview.hint_only=1) ORDER BY preview.sequence LIMIT 1) AS preview
        FROM cly_conversations c JOIN cly_messages m ON m.conversation_id=c.id AND m.user_id=c.user_id
        WHERE c.user_id=? AND c.question_id=? AND (?=0 OR m.hint_only=1)
        GROUP BY c.id ORDER BY updated_at DESC,c.rowid DESC LIMIT 40`, hint, userId, questionId, hint)
        .map(row => ({ id: row.id, questionId: row.question_id, createdAt: iso(row.created_at), updatedAt: iso(row.updated_at),
          preview: row.preview.replace(/\s+/gu, ' ').slice(0, 160), messageCount: row.message_count }));
    },
    getUsage(userId, questionId) {
      const question = ownQuestion(userId, questionId);
      if (!question) throw new StoreError();
      const counts = query(`SELECT COUNT(DISTINCT c.id) AS conversations,
        COALESCE(SUM(m.role='USER'),0) AS learnerMessages,COALESCE(SUM(m.role='ASSISTANT'),0) AS tutorMessages,
        COALESCE(SUM(m.role='ASSISTANT' AND m.mode='TEXT'),0) AS textReplies,
        COALESCE(SUM(m.role='ASSISTANT' AND m.mode='VOICE'),0) AS voiceReplies
        FROM cly_conversations c JOIN cly_messages m ON m.conversation_id=c.id AND m.user_id=c.user_id
        WHERE c.user_id=? AND c.question_id=? AND (?=0 OR m.hint_only=1)`, userId, questionId, question.mode === 'hint' ? 1 : 0);
      return { scope: 'question', questionId, ...counts };
    },
    listMessages(userId, conversationId) {
      requireConversation(userId, conversationId);
      return all(`SELECT m.*,f.approach AS learning_approach,f.outcome AS learning_outcome FROM cly_messages m
        LEFT JOIN cly_learning_feedback f ON f.user_id=m.user_id AND f.message_id=m.id
        WHERE m.user_id=? AND m.conversation_id=? ORDER BY m.sequence`, userId, conversationId).map(message);
    },
    visibleMessages(userId, conversationId) {
      const conversation = requireConversation(userId, conversationId);
      const question = ownQuestion(userId, conversation.questionId);
      return store.listMessages(userId, conversationId).filter(item => question.mode !== 'hint' || item.hintOnly);
    },
    setMessageFeedback(userId, conversationId, messageId, rating) {
      const conversation = requireConversation(userId, conversationId); itemId(messageId);
      input(rating === null || rating === 'up' || rating === 'down', 'Choose helpful, not helpful, or clear feedback.');
      const question = ownQuestion(userId, conversation.questionId);
      const target = query("SELECT id,hint_only FROM cly_messages WHERE user_id=? AND conversation_id=? AND id=? AND role='ASSISTANT'", userId, conversationId, messageId);
      if (!target || (question.mode === 'hint' && !target.hint_only)) throw new StoreError();
      run('UPDATE cly_messages SET feedback=? WHERE user_id=? AND conversation_id=? AND id=?', rating, userId, conversationId, messageId);
      return { messageId, feedback: rating };
    },
    /** A retry is safe only for the final complete, paired text exchange. */
    getRetryTarget(userId, conversationId) {
      const conversation = requireConversation(userId, conversationId);
      const question = ownQuestion(userId, conversation.questionId);
      const [answer, request] = all('SELECT * FROM cly_messages WHERE user_id=? AND conversation_id=? ORDER BY sequence DESC LIMIT 2', userId, conversationId);
      if (!answer || !request || answer.role !== 'ASSISTANT' || request.role !== 'USER'
        || answer.mode !== 'TEXT' || request.mode !== 'TEXT' || answer.interrupted || request.interrupted
        || answer.hint_only !== request.hint_only || (question.mode === 'hint' && !answer.hint_only)) return null;
      return { messageId: answer.id, userMessageId: request.id, message: request.content_markdown, mode: answer.hint_only ? 'hint' : 'explain' };
    },
    getReplyRetry(userId, conversationId, clientTurnId) {
      requireConversation(userId, conversationId); itemId(clientTurnId);
      return query('SELECT message_id AS messageId FROM cly_reply_retries WHERE user_id=? AND conversation_id=? AND client_turn_id=?', userId, conversationId, clientTurnId) ?? null;
    },
    /** Replace only after successful generation; retain the original request and counts. */
    commitReplyRetry(userId, conversationId, clientTurnId, messageId, assistantText) {
      requireConversation(userId, conversationId); itemId(clientTurnId); itemId(messageId);
      input(typeof assistantText === 'string' && assistantText.trim().length > 0 && assistantText.length <= 24_000
        && !/[\x00-\x08\x0b\x0c\x0e-\x1f]/u.test(assistantText), 'Invalid message.');
      return transaction(() => {
        const replay = store.getReplyRetry(userId, conversationId, clientTurnId);
        if (replay) { input(replay.messageId === messageId, 'Retry identifier already used for another reply.'); return; }
        const target = store.getRetryTarget(userId, conversationId);
        if (!target || target.messageId !== messageId) throw new StoreError('Only the latest completed text reply can be tried again.', { status: 409, code: 'RETRY_UNAVAILABLE' });
        const time = now();
        run("UPDATE cly_messages SET content_markdown=?,math_json='[]',feedback=NULL,created_at=? WHERE user_id=? AND conversation_id=? AND id=?", assistantText.trim(), time, userId, conversationId, messageId);
        const removedFeedback = run('DELETE FROM cly_learning_feedback WHERE user_id=? AND message_id=?', userId, messageId).changes;
        if (removedFeedback) run('UPDATE cly_learning_profiles SET updated_at=? WHERE user_id=?', time, userId);
        run('INSERT INTO cly_reply_retries(user_id,conversation_id,client_turn_id,message_id,created_at) VALUES(?,?,?,?,?)', userId, conversationId, clientTurnId, messageId, time);
      });
    },
    appendMessage(userId, conversationId, { role, contentMarkdown, mode = 'TEXT', interrupted = false, countDoubt = mode !== 'SUMMARY', hintOnly = false, math = [] }) {
      const conversation = requireConversation(userId, conversationId);
      input(role === 'USER' || role === 'ASSISTANT', 'Invalid message role.');
      let checkedMath;
      try { checkedMath = normalizeMath(math); } catch { throw new StoreError('Invalid symbolic equation.', { status: 400, code: 'INVALID_INPUT' }); }
      input(role === 'ASSISTANT' || checkedMath.length === 0, 'Only tutor messages can contain displayed equations.');
      input(typeof contentMarkdown === 'string' && (contentMarkdown.trim().length > 0 || checkedMath.length > 0) && contentMarkdown.length <= 24_000
        && !/[\x00-\x08\x0b\x0c\x0e-\x1f]/u.test(contentMarkdown), 'Invalid message.');
      input(MODES.has(mode) && typeof interrupted === 'boolean' && typeof countDoubt === 'boolean' && typeof hintOnly === 'boolean');
      return transaction(() => {
        const id = randomUUID();
        const time = now();
        const sequence = query('SELECT COALESCE(MAX(sequence),0)+1 AS next FROM cly_messages WHERE user_id=? AND conversation_id=?', userId, conversationId).next;
        run('INSERT INTO cly_messages(id,user_id,conversation_id,sequence,role,content_markdown,mode,interrupted,hint_only,created_at,math_json) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
          id, userId, conversationId, sequence, role, contentMarkdown.trim(), mode, interrupted ? 1 : 0, hintOnly ? 1 : 0, time, JSON.stringify(checkedMath));
        // Only real learner discussion changes activity counts. Neither an
        // assistant claim nor an on-demand summary proves understanding.
        if (role === 'USER' && mode !== 'SUMMARY') {
          run(`INSERT INTO cly_progress(user_id,question_id,status,discussion_count,doubts_asked,last_activity_at)
            VALUES(?,?,'in_progress',1,?,?)
            ON CONFLICT(user_id,question_id) DO UPDATE SET
              status=CASE WHEN cly_progress.status='not_started' THEN 'in_progress' ELSE cly_progress.status END,
              discussion_count=cly_progress.discussion_count+1,
              doubts_asked=cly_progress.doubts_asked+excluded.doubts_asked,
              last_activity_at=excluded.last_activity_at`, userId, conversation.questionId, countDoubt ? 1 : 0, time);
        }
        return { id, role, contentMarkdown: contentMarkdown.trim(), mode, createdAt: iso(time), ...(interrupted ? { interrupted: true } : {}), ...(hintOnly ? { hintOnly: true } : {}), ...(checkedMath.length ? { math: checkedMath } : {}) };
      });
    },
    setProgress(userId, questionId, status) {
      if (!ownQuestion(userId, questionId)) throw new StoreError();
      input(STATUS.has(status), 'Invalid self-reported progress status.');
      run(`INSERT INTO cly_progress(user_id,question_id,status,discussion_count,doubts_asked,last_activity_at)
        VALUES(?,?,?,0,0,?) ON CONFLICT(user_id,question_id) DO UPDATE SET status=excluded.status,last_activity_at=excluded.last_activity_at`,
        userId, questionId, status, now());
      return store.getProgress(userId);
    },
    getProgress(userId) {
      requireUser(userId);
      const rows = all(`SELECT q.id,q.topic,p.status,p.discussion_count,p.doubts_asked,p.last_activity_at
        FROM cly_questions q LEFT JOIN cly_progress p ON p.user_id=q.user_id AND p.question_id=q.id
        WHERE q.user_id=? ORDER BY q.rowid`, userId);
      const items = rows.map((row) => ({
        questionId: row.id, topic: row.topic, status: row.status ?? 'not_started',
        doubtsAsked: row.doubts_asked ?? 0, lastActivityAt: iso(row.last_activity_at),
      }));
      const discussed = rows.filter((row) => row.discussion_count > 0).length;
      const understood = items.filter((row) => row.status === 'understood').length;
      const needsReview = items.filter((row) => row.status === 'needs_review').length;
      const doubtsAsked = items.reduce((total, row) => total + row.doubtsAsked, 0);
      let summary = `You have discussed ${discussed} of ${items.length} questions saved in this tutor. You marked ${understood} as understood and ${needsReview} as needing review. ${doubtsAsked} learner ${doubtsAsked === 1 ? 'turn has' : 'turns have'} been recorded.`;
      const reviewTopics = [...new Set(items.filter((row) => row.status === 'needs_review').map((row) => row.topic))].slice(0, 5);
      if (reviewTopics.length) summary += ` Your review topics are ${reviewTopics.join(', ')}.`;
      summary += ' Understanding is self-reported; this is not a test score or a summary of all your activity on Clymber.';
      return { totalQuestions: items.length, discussed, understood, needsReview, doubtsAsked, items, summary };
    },
    /** Metadata only; a saved locator must be authorized by the host again. */
    getLastDoubt(userId, { mode = 'site' } = {}) {
      requireUser(userId);
      const row = query(`SELECT m.conversation_id,m.sequence,m.created_at,m.interrupted,c.question_id,q.reference_json,p.status
        FROM cly_messages m JOIN cly_conversations c ON c.id=m.conversation_id AND c.user_id=m.user_id
        JOIN cly_questions q ON q.id=c.question_id AND q.user_id=c.user_id
        LEFT JOIN cly_progress p ON p.question_id=q.id AND p.user_id=q.user_id
        WHERE m.user_id=? AND m.role='USER' AND m.mode IN ('TEXT','VOICE')
        ORDER BY m.created_at DESC,m.rowid DESC LIMIT 1`, userId);
      if (!row) return null;
      const question = JSON.parse(row.reference_json);
      const answer = query(`SELECT COALESCE(MAX(interrupted),0) AS interrupted FROM cly_messages
        WHERE user_id=? AND conversation_id=? AND role='ASSISTANT' AND sequence>?
        AND sequence<COALESCE((SELECT MIN(sequence) FROM cly_messages WHERE user_id=? AND conversation_id=? AND role='USER' AND sequence>?),9223372036854775807)`,
        userId, row.conversation_id, row.sequence, userId, row.conversation_id, row.sequence);
      let resume = null;
      if (mode === 'demo') resume = { kind: 'demo', questionId: row.question_id };
      else if (question.resumeRequest) {
        try { resume = { kind: 'site', request: normalizeResumeRequest(question.resumeRequest) }; } catch { /* Legacy locators cannot grant access. */ }
      }
      const number = question.displayNumber ?? question.resumeRequest?.questionNumber ?? (question.resumeRequest?.domain === 'QA' ? question.resumeRequest.questionIndex + 1 : undefined);
      return { topic: question.topic, label: number ? `Question ${number}` : question.topic, lastActivityAt: iso(row.created_at),
        status: row.status ?? 'not_started', interrupted: Boolean(row.interrupted || answer.interrupted), resume };
    },
    openDashboardConversation(userId, { newChat = false } = {}) {
      requireUser(userId); input(typeof newChat === 'boolean');
      return transaction(() => {
        if (!newChat) {
          const current = query(`SELECT c.id FROM cly_dashboard_conversations c WHERE c.user_id=?
            ORDER BY MAX(c.created_at,COALESCE((SELECT MAX(m.created_at) FROM cly_dashboard_messages m
              WHERE m.user_id=c.user_id AND m.conversation_id=c.id),c.created_at)) DESC,c.rowid DESC LIMIT 1`, userId);
          if (current) return { id: current.id, kind: 'dashboard', questionId: null };
        }
        const id = randomUUID();
        run('INSERT INTO cly_dashboard_conversations(id,user_id,created_at) VALUES(?,?,?)', id, userId, now());
        return { id, kind: 'dashboard', questionId: null };
      });
    },
    getDashboardConversation: ownDashboardConversation,
    listDashboardConversations(userId) {
      requireUser(userId);
      return all(`SELECT c.id,c.created_at,MAX(m.created_at) AS updated_at,COUNT(m.id) AS message_count,
        (SELECT content_markdown FROM cly_dashboard_messages preview WHERE preview.user_id=c.user_id AND preview.conversation_id=c.id ORDER BY sequence LIMIT 1) AS preview
        FROM cly_dashboard_conversations c JOIN cly_dashboard_messages m ON m.conversation_id=c.id AND m.user_id=c.user_id
        WHERE c.user_id=? GROUP BY c.id ORDER BY updated_at DESC,c.rowid DESC LIMIT 40`, userId)
        .map(row => ({ id: row.id, kind: 'dashboard', questionId: null, createdAt: iso(row.created_at), updatedAt: iso(row.updated_at), preview: row.preview.replace(/\s+/gu, ' ').slice(0, 160), messageCount: row.message_count }));
    },
    getDashboardUsage(userId) {
      requireUser(userId);
      const counts = query(`SELECT COUNT(DISTINCT conversation_id) AS conversations,
        COALESCE(SUM(role='USER'),0) AS learnerMessages,COALESCE(SUM(role='ASSISTANT'),0) AS tutorMessages,
        COALESCE(SUM(role='ASSISTANT' AND mode='TEXT'),0) AS textReplies,
        COALESCE(SUM(role='ASSISTANT' AND mode='VOICE'),0) AS voiceReplies
        FROM cly_dashboard_messages WHERE user_id=?`, userId);
      return { scope: 'dashboard', questionId: null, ...counts };
    },
    listDashboardMessages(userId, conversationId) {
      requireDashboardConversation(userId, conversationId);
      return all('SELECT * FROM cly_dashboard_messages WHERE user_id=? AND conversation_id=? ORDER BY sequence', userId, conversationId).map(message);
    },
    appendDashboardMessage(userId, conversationId, { role, contentMarkdown, mode = 'TEXT', interrupted = false, math = [] }) {
      requireDashboardConversation(userId, conversationId);
      input(role === 'USER' || role === 'ASSISTANT', 'Invalid message role.');
      let checkedMath;
      try { checkedMath = normalizeMath(math); } catch { throw new StoreError('Invalid symbolic equation.', { status: 400, code: 'INVALID_INPUT' }); }
      input(role === 'ASSISTANT' || checkedMath.length === 0, 'Only tutor messages can contain displayed equations.');
      input(typeof contentMarkdown === 'string' && (contentMarkdown.trim().length > 0 || checkedMath.length > 0) && contentMarkdown.length <= 24_000
        && !/[\x00-\x08\x0b\x0c\x0e-\x1f]/u.test(contentMarkdown), 'Invalid message.');
      input(MODES.has(mode) && typeof interrupted === 'boolean');
      const id = randomUUID(); const time = now();
      const sequence = query('SELECT COALESCE(MAX(sequence),0)+1 AS next FROM cly_dashboard_messages WHERE user_id=? AND conversation_id=?', userId, conversationId).next;
      run('INSERT INTO cly_dashboard_messages(id,user_id,conversation_id,sequence,role,content_markdown,mode,interrupted,created_at,math_json) VALUES(?,?,?,?,?,?,?,?,?,?)',
        id, userId, conversationId, sequence, role, contentMarkdown.trim(), mode, interrupted ? 1 : 0, time, JSON.stringify(checkedMath));
      return { id, role, contentMarkdown: contentMarkdown.trim(), mode, createdAt: iso(time), ...(interrupted ? { interrupted: true } : {}), ...(checkedMath.length ? { math: checkedMath } : {}) };
    },
    getDashboardTurnResult(userId, conversationId, clientTurnId) {
      requireDashboardConversation(userId, conversationId); itemId(clientTurnId);
      const row = query('SELECT result_json FROM cly_dashboard_turn_results WHERE user_id=? AND conversation_id=? AND client_turn_id=?', userId, conversationId, clientTurnId);
      return row ? JSON.parse(row.result_json) : null;
    },
    commitDashboardTurn(userId, conversationId, clientTurnId, { userText, assistantText, mode = 'TEXT' }) {
      requireDashboardConversation(userId, conversationId); itemId(clientTurnId); input(mode === 'TEXT' || mode === 'SUMMARY');
      return transaction(() => {
        if (store.getDashboardTurnResult(userId, conversationId, clientTurnId)) return;
        const user = store.appendDashboardMessage(userId, conversationId, { role: 'USER', contentMarkdown: userText, mode });
        const assistant = store.appendDashboardMessage(userId, conversationId, { role: 'ASSISTANT', contentMarkdown: assistantText, mode });
        run('INSERT INTO cly_dashboard_turn_results(user_id,conversation_id,client_turn_id,result_json,created_at) VALUES(?,?,?,?,?)', userId, conversationId, clientTurnId, JSON.stringify({ userMessageId: user.id, assistantMessageId: assistant.id }), now());
      });
    },
    setDashboardFeedback(userId, conversationId, messageId, rating) {
      requireDashboardConversation(userId, conversationId); itemId(messageId); input(rating === null || rating === 'up' || rating === 'down', 'Invalid reply feedback.');
      if (!query("SELECT id FROM cly_dashboard_messages WHERE user_id=? AND conversation_id=? AND id=? AND role='ASSISTANT'", userId, conversationId, messageId)) throw new StoreError();
      run('UPDATE cly_dashboard_messages SET feedback=? WHERE user_id=? AND conversation_id=? AND id=?', rating, userId, conversationId, messageId);
      return { messageId, feedback: rating };
    },
    getDashboardRetryTarget(userId, conversationId) {
      requireDashboardConversation(userId, conversationId);
      const [answer, request] = all('SELECT * FROM cly_dashboard_messages WHERE user_id=? AND conversation_id=? ORDER BY sequence DESC LIMIT 2', userId, conversationId);
      if (!answer || !request || answer.role !== 'ASSISTANT' || request.role !== 'USER' || answer.mode !== 'TEXT' || request.mode !== 'TEXT' || answer.interrupted || request.interrupted) return null;
      return { messageId: answer.id, userMessageId: request.id, message: request.content_markdown };
    },
    getDashboardReplyRetry(userId, conversationId, clientTurnId) {
      requireDashboardConversation(userId, conversationId); itemId(clientTurnId);
      return query('SELECT message_id AS messageId FROM cly_dashboard_reply_retries WHERE user_id=? AND conversation_id=? AND client_turn_id=?', userId, conversationId, clientTurnId) ?? null;
    },
    commitDashboardReplyRetry(userId, conversationId, clientTurnId, messageId, assistantText) {
      requireDashboardConversation(userId, conversationId); itemId(clientTurnId); itemId(messageId);
      input(typeof assistantText === 'string' && assistantText.trim() && assistantText.length <= 24_000 && !/[\x00-\x08\x0b\x0c\x0e-\x1f]/u.test(assistantText), 'Invalid reply.');
      return transaction(() => {
        const replay = store.getDashboardReplyRetry(userId, conversationId, clientTurnId);
        if (replay) { input(replay.messageId === messageId, 'Retry identifier already used.'); return; }
        const target = store.getDashboardRetryTarget(userId, conversationId);
        if (!target || target.messageId !== messageId) throw new StoreError('Only the latest completed text reply can be tried again.', { status: 409, code: 'RETRY_UNAVAILABLE' });
        const time = now();
        run("UPDATE cly_dashboard_messages SET content_markdown=?,math_json='[]',feedback=NULL,created_at=? WHERE user_id=? AND conversation_id=? AND id=?", assistantText.trim(), time, userId, conversationId, messageId);
        run('INSERT INTO cly_dashboard_reply_retries(user_id,conversation_id,client_turn_id,message_id,created_at) VALUES(?,?,?,?,?)', userId, conversationId, clientTurnId, messageId, time);
      });
    },
    getTurnResult(userId, conversationId, clientTurnId) {
      if (!ownConversation(userId, conversationId)) return null;
      itemId(clientTurnId);
      const row = query('SELECT result_json FROM cly_turn_results WHERE user_id=? AND conversation_id=? AND client_turn_id=?', userId, conversationId, clientTurnId);
      return row ? JSON.parse(row.result_json) : null;
    },
    saveTurnResult(userId, conversationId, clientTurnId, result) {
      requireConversation(userId, conversationId); itemId(clientTurnId);
      const json = JSON.stringify(result);
      input(typeof json === 'string' && Buffer.byteLength(json, 'utf8') <= 1_048_576, 'Turn result is too large.');
      run(`INSERT INTO cly_turn_results(user_id,conversation_id,client_turn_id,result_json,created_at) VALUES(?,?,?,?,?)
        ON CONFLICT(user_id,conversation_id,client_turn_id) DO NOTHING`, userId, conversationId, clientTurnId, json, now());
      return store.getTurnResult(userId, conversationId, clientTurnId);
    },
    /** Save a successful text exchange and its idempotency marker together. */
    commitTurn(userId, conversationId, clientTurnId, { userText, assistantText, mode = 'TEXT', hintOnly = false }) {
      requireConversation(userId, conversationId); itemId(clientTurnId);
      input((mode === 'TEXT' || mode === 'SUMMARY') && typeof hintOnly === 'boolean', 'Invalid turn mode.');
      return transaction(() => {
        if (!store.getTurnResult(userId, conversationId, clientTurnId)) {
          const user = store.appendMessage(userId, conversationId, { role: 'USER', contentMarkdown: userText, mode, countDoubt: mode !== 'SUMMARY', hintOnly });
          const assistant = store.appendMessage(userId, conversationId, { role: 'ASSISTANT', contentMarkdown: assistantText, mode, hintOnly });
          // References avoid storing a second copy of the entire transcript
          // after every turn. Replays return the current owned conversation.
          store.saveTurnResult(userId, conversationId, clientTurnId, { userMessageId: user.id, assistantMessageId: assistant.id });
        }
        return { messages: store.listMessages(userId, conversationId), progress: store.getProgress(userId) };
      });
    },
    createSession(userId, { ttlSeconds = 28_800, questionIds = null, dashboardContext = null } = {}) {
      requireUser(userId);
      input(Number.isInteger(ttlSeconds) && ttlSeconds > 0 && ttlSeconds <= 86_400, 'Invalid session lifetime.');
      input(questionIds === null || (Array.isArray(questionIds) && questionIds.length <= 15 && new Set(questionIds).size === questionIds.length), 'Invalid session question scope.');
      if (questionIds !== null) for (const questionId of questionIds) { if (!ownQuestion(userId, questionId)) throw new StoreError(); }
      let dashboard = null;
      if (dashboardContext !== null) {
        input(Array.isArray(questionIds) && questionIds.length === 0, 'Dashboard and question capabilities cannot be mixed.');
        try { dashboard = normalizeDashboardContext(dashboardContext, { checkFreshness: false }); } catch { throw new StoreError('Invalid dashboard context.', { status: 400, code: 'INVALID_INPUT' }); }
      }
      purgeExpired();
      const token = randomBytes(32).toString('base64url');
      run('INSERT INTO cly_sessions(token_hash,user_id,expires_at,scope_json,dashboard_json) VALUES(?,?,?,?,?)', hash(token), userId, now() + ttlSeconds * 1000, questionIds === null ? null : JSON.stringify(questionIds), dashboard ? JSON.stringify(dashboard) : null);
      return token;
    },
    getSession(token) {
      if (typeof token !== 'string' || !SESSION_TOKEN.test(token)) return null;
      const row = query(`SELECT s.user_id,u.display_name,s.expires_at,s.scope_json,s.dashboard_json FROM cly_sessions s JOIN cly_users u ON u.id=s.user_id
        WHERE s.token_hash=? AND s.expires_at>?`, hash(token), now());
      return row ? { userId: row.user_id, displayName: row.display_name, expiresAt: row.expires_at, questionIds: row.scope_json === null ? null : JSON.parse(row.scope_json), ...(row.dashboard_json ? { dashboard: JSON.parse(row.dashboard_json) } : {}) } : null;
    },
    deleteSession(token) {
      if (typeof token !== 'string' || !SESSION_TOKEN.test(token)) return false;
      return run('DELETE FROM cly_sessions WHERE token_hash=?', hash(token)).changes > 0;
    },
    /** expiresAt is epoch SECONDS, directly from a verified site payload.exp. */
    consumeNonce(nonce, expiresAt) {
      if (typeof nonce !== 'string' || !/^[A-Za-z0-9_-]{20,128}$/.test(nonce)
        || !Number.isSafeInteger(expiresAt) || expiresAt <= Math.floor(now() / 1000)
        || expiresAt > Math.floor(now() / 1000) + 125) return false;
      purgeExpired();
      return run('INSERT INTO cly_used_nonces(nonce_hash,expires_at) VALUES(?,?) ON CONFLICT(nonce_hash) DO NOTHING', hash(nonce), expiresAt).changes > 0;
    },
    /**
     * The validated diagram first drawn for a question, shared by every learner (Cly 1.17.0). Keyed by
     * the question's wording, so an edited question gets none. The first one stays; it is replaced
     * only by deleting it (for example after a review).
     */
    getCachedVisual(fingerprint) {
      if (typeof fingerprint !== 'string' || !/^[a-f0-9]{16,64}$/.test(fingerprint)) return null;
      const row = all('SELECT visual_json FROM cly_visual_cache WHERE fingerprint=?', fingerprint)[0];
      if (!row) return null;
      try { return JSON.parse(row.visual_json); } catch { return null; }
    },
    saveCachedVisual(fingerprint, visual) {
      if (typeof fingerprint !== 'string' || !/^[a-f0-9]{16,64}$/.test(fingerprint) || !visual || typeof visual !== 'object') return false;
      const json = JSON.stringify(visual);
      if (json.length > 16384) return false;
      return run('INSERT INTO cly_visual_cache(fingerprint,visual_json,created_at) VALUES(?,?,?) ON CONFLICT(fingerprint) DO NOTHING', fingerprint, json, now()).changes > 0;
    },
    countCachedVisualUse(fingerprint) {
      if (typeof fingerprint === 'string') run('UPDATE cly_visual_cache SET uses=uses+1 WHERE fingerprint=?', fingerprint);
    },
    deleteCachedVisual(fingerprint) {
      return typeof fingerprint === 'string' && run('DELETE FROM cly_visual_cache WHERE fingerprint=?', fingerprint).changes > 0;
    },
    /** Provider tokens a learner used on one UTC day (text and voice), for the daily budget. */
    addDailyTokens(userId, day, tokens) {
      identity(userId);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isSafeInteger(tokens) || tokens <= 0) return;
      run('INSERT INTO cly_daily_usage(user_id,day,tokens) VALUES(?,?,?) ON CONFLICT(user_id,day) DO UPDATE SET tokens=tokens+excluded.tokens', userId, day, tokens);
    },
    dailyTokens(userId, day) {
      identity(userId);
      return all('SELECT tokens FROM cly_daily_usage WHERE user_id=? AND day=?', userId, day)[0]?.tokens ?? 0;
    },
    /** Explicit account erasure utility; all owned rows cascade, including sessions. */
    deleteUserData(userId) {
      identity(userId);
      return run('DELETE FROM cly_users WHERE id=?', userId).changes > 0;
    },
    close() { db.close(); },
  };
  return store;
}
