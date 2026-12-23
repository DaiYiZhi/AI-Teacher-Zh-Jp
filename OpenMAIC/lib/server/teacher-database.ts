import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import path from 'node:path';
import {
  englishLocalSpeech,
  japaneseLocalSpeech,
  type ServiceSlot,
  type TeacherService,
} from '@/lib/teacher-services';
import type { Activity, HistoryEntry, Learner } from '@/lib/teacher-activity';

// Supported Node versions (>=22.19) ship SQLite. This workspace still targets
// the Node 20 type definitions. Keep the minimal synchronous driver surface here.
type Value = string | number | Uint8Array;
// Only the active slot is resolved by learner requests.
export const alternateJapaneseTts = 'ja:alternate:tts';
export const alternateEnglishTts = 'en:alternate:tts';
type StoredSlot = ServiceSlot | typeof alternateJapaneseTts | typeof alternateEnglishTts;
interface Connection {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...args: Value[]): { changes: number };
    get(...args: Value[]): unknown;
    all(...args: Value[]): unknown[];
  };
  close(): void;
}

export function openTeacherDatabase(filename: string) {
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite') as {
    DatabaseSync: new (filename: string) => Connection;
  };
  const db = new DatabaseSync(filename);
  db.exec(`PRAGMA busy_timeout=3000;
    PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS learners (
      email TEXT PRIMARY KEY, paused INTEGER NOT NULL DEFAULT 0,
      firstSeen INTEGER NOT NULL, lastSeen INTEGER NOT NULL,
      ai INTEGER NOT NULL DEFAULT 0, speech INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS activity (
      seq INTEGER PRIMARY KEY, email TEXT NOT NULL REFERENCES learners(email),
      id TEXT NOT NULL, time INTEGER NOT NULL, language TEXT NOT NULL, kind TEXT NOT NULL,
      title TEXT NOT NULL, items TEXT NOT NULL, answers INTEGER, graded INTEGER, correct INTEGER,
      UNIQUE(email,id)
    );
    CREATE INDEX IF NOT EXISTS learner_history ON activity(email,seq);
    CREATE TABLE IF NOT EXISTS teacher_services (
      kind TEXT PRIMARY KEY, revision TEXT NOT NULL, config TEXT NOT NULL, secret BLOB NOT NULL
    );`);
  // SQLite backups alone must not reveal the API keys. The local service
  // account needs the companion key file. Never create a key on reads.
  let key: Buffer | undefined;
  function encryptionKey(create: boolean) {
    if (key) return key;
    if (filename === ':memory:') return (key = randomBytes(32));
    const file = filename + '.key';
    if (create) {
      try {
        writeFileSync(file, randomBytes(32), { flag: 'wx', mode: 0o600 });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
    }
    const value = readFileSync(file);
    if (value.length !== 32) throw new Error('Invalid classroom key file');
    return (key = value);
  }
  function service(kind: StoredSlot) {
    const row = db
      .prepare('SELECT revision,config,length(secret) AS bytes FROM teacher_services WHERE kind=?')
      .get(kind) as { revision: string; config: string; bytes: number } | undefined;
    if (!row) return;
    return {
      revision: row.revision,
      config: JSON.parse(row.config) as TeacherService,
      hasKey: row.bytes > 28,
    };
  }
  function serviceKey(kind: StoredSlot, revision: string) {
    const row = db
      .prepare('SELECT config,secret FROM teacher_services WHERE kind=? AND revision=?')
      .get(kind, revision) as { config: string; secret: Uint8Array } | undefined;
    if (!row) throw new Error('Classroom settings changed');
    const bytes = Buffer.from(row.secret);
    const decipher = createDecipheriv('aes-256-gcm', encryptionKey(false), bytes.subarray(0, 12));
    decipher.setAAD(Buffer.from(kind + revision + row.config));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
  }
  function storeService(slot: StoredSlot, config: TeacherService, apiKey: string) {
    const revision = randomUUID();
    const iv = randomBytes(12);
    const json = JSON.stringify(config);
    const cipher = createCipheriv('aes-256-gcm', encryptionKey(true), iv);
    cipher.setAAD(Buffer.from(slot + revision + json));
    const sealed = Buffer.concat([cipher.update(apiKey, 'utf8'), cipher.final()]);
    db.prepare(
      'INSERT OR REPLACE INTO teacher_services(kind,revision,config,secret) VALUES(?,?,?,?)',
    ).run(slot, revision, json, Buffer.concat([iv, cipher.getAuthTag(), sealed]));
  }
  return {
    service,
    serviceKey,
    saveService(slot: ServiceSlot, config: TeacherService, apiKey: string) {
      if (!slot.endsWith(':' + config.kind)) throw new Error('Invalid service type');
      const old = config.kind === 'tts' ? service(slot) : undefined;
      const english = slot === 'en:tts';
      const local = english ? englishLocalSpeech : japaneseLocalSpeech;
      if (!old || (old.config.provider === local) === (config.provider === local)) {
        return storeService(slot, config, apiKey);
      }
      // Re-seal the previous mode under its new slot, atomically with the switch.
      db.exec('BEGIN IMMEDIATE');
      try {
        storeService(
          english ? alternateEnglishTts : alternateJapaneseTts,
          old.config,
          serviceKey(slot, old.revision),
        );
        storeService(slot, config, apiKey);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    removeService(kind: ServiceSlot) {
      db.prepare('DELETE FROM teacher_services WHERE kind IN (?,?)').run(
        kind,
        kind === 'ja:tts' ? alternateJapaneseTts : kind === 'en:tts' ? alternateEnglishTts : kind,
      );
    },
    visit(email: string, metric: 'ai' | 'speech' | null = null) {
      const now = Date.now();
      const allowed = db
        .prepare(
          `INSERT INTO learners(email,firstSeen,lastSeen,ai,speech)
        VALUES(?,?,?,?,?) ON CONFLICT(email) DO UPDATE SET lastSeen=excluded.lastSeen,
        ai=ai+excluded.ai,speech=speech+excluded.speech WHERE paused=0`,
        )
        .run(email, now, now, Number(metric === 'ai'), Number(metric === 'speech'));
      return allowed.changes > 0;
    },
    enabled(email: string) {
      return !!db.prepare('SELECT 1 FROM learners WHERE email=? AND paused=0').get(email);
    },
    pause(email: string, paused: boolean) {
      return (
        db.prepare('UPDATE learners SET paused=? WHERE email=?').run(Number(paused), email)
          .changes > 0
      );
    },
    record(email: string, event: Activity) {
      const { id, language, kind, title, items } = event;
      const attempts = kind === 'answer' || kind === 'paper' ? items : [];
      db.prepare(
        `INSERT INTO activity(email,id,time,language,kind,title,items,answers,graded,correct)
        SELECT email,?,?,?,?,?,?,?,?,? FROM learners WHERE email=? AND paused=0
        ON CONFLICT(email,id) DO NOTHING`,
      ).run(
        id,
        Date.now(),
        language,
        kind,
        title,
        JSON.stringify(items),
        attempts.filter((a) => a.student.trim()).length,
        attempts.filter((a) => a.correct !== null).length,
        attempts.filter((a) => a.correct).length,
        email,
      );
    },
    list() {
      return db
        .prepare(
          `SELECT l.*,
        COUNT(CASE WHEN kind='visit' THEN 1 END) visits,
        COUNT(CASE WHEN kind='visit' AND language='en' THEN 1 END) english,
        COUNT(CASE WHEN kind='visit' AND language='ja' THEN 1 END) japanese,
        COUNT(CASE WHEN kind='chat' THEN 1 END) chats,
        COUNT(CASE WHEN kind='paper' THEN 1 END) papers,
        COALESCE(SUM(answers),0) answers, COALESCE(SUM(graded),0) graded, COALESCE(SUM(correct),0) correct
        FROM learners l LEFT JOIN activity a ON a.email=l.email GROUP BY l.email
        ORDER BY lastSeen DESC`,
        )
        .all() as Learner[];
    },
    history(email: string, before: number) {
      const rows = db
        .prepare(
          `SELECT seq,id,time,language,kind,title,items FROM activity
        WHERE email=? AND seq<? ORDER BY seq DESC LIMIT 20`,
        )
        .all(email, before);
      return rows.map((row) => {
        const value = row as Omit<HistoryEntry, 'items'> & { items: string };
        return { ...value, items: JSON.parse(value.items) } as HistoryEntry;
      });
    },
    close() {
      db.close();
    },
  };
}

let shared: ReturnType<typeof openTeacherDatabase> | undefined;
export function teacherDatabase() {
  if (!shared) {
    const dir = path.join(process.cwd(), 'data', 'teacher');
    mkdirSync(dir, { recursive: true });
    shared = openTeacherDatabase(path.join(dir, 'classroom.sqlite'));
  }
  return shared;
}
