import type { BbPluginApi } from "@get-bb/plugin-sdk";

type Db = ReturnType<BbPluginApi["storage"]["database"]>;

export const STORE_MIGRATIONS: string[] = [
  `CREATE TABLE IF NOT EXISTS rooms (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    closed_at INTEGER,
    last_recipient_thread_ids TEXT NOT NULL DEFAULT '[]'
  )`,
  `CREATE TABLE IF NOT EXISTS room_members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id TEXT NOT NULL,
    thread_id TEXT NOT NULL,
    added_at INTEGER NOT NULL,
    removed_at INTEGER,
    last_reply_at INTEGER NOT NULL DEFAULT 0,
    read_at INTEGER NOT NULL DEFAULT 0,
    context_built_at INTEGER,
    UNIQUE(room_id, thread_id)
  )`,
  `CREATE INDEX IF NOT EXISTS room_members_thread_idx ON room_members(thread_id)`,
  `CREATE TABLE IF NOT EXISTS room_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id TEXT NOT NULL,
    thread_id TEXT NOT NULL,
    group_id TEXT,
    message_seq INTEGER,
    queued_message_id TEXT,
    visible_text TEXT NOT NULL,
    quote_thread_id TEXT,
    quote_message_seq INTEGER,
    dispatched_at INTEGER,
    created_at INTEGER NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS room_messages_seq_idx ON room_messages(room_id, thread_id, message_seq) WHERE message_seq IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS room_messages_thread_idx ON room_messages(thread_id)`,
  `CREATE INDEX IF NOT EXISTS room_messages_queued_idx ON room_messages(queued_message_id)`,
];

export interface RoomRow {
  id: string;
  name: string;
  createdAt: number;
  closedAt: number | null;
  lastRecipientThreadIds: string[];
}

export interface MemberRow {
  id: number;
  threadId: string;
  addedAt: number;
  removedAt: number | null;
}

export interface MessageMetadataRow {
  id: number;
  roomId: string;
  roomName: string;
  threadId: string;
  groupId: string | null;
  messageSeq: number | null;
  queuedMessageId: string | null;
  visibleText: string;
  quoteThreadId: string | null;
  quoteMessageSeq: number | null;
  dispatchedAt: number | null;
  createdAt: number;
}

interface RoomDbRow extends Omit<RoomRow, "lastRecipientThreadIds"> {
  lastRecipientThreadIds: string;
}

function toRoomRow(row: RoomDbRow): RoomRow {
  return { ...row, lastRecipientThreadIds: JSON.parse(row.lastRecipientThreadIds) };
}

const ROOM_SELECT = `SELECT id, name, created_at AS createdAt,
  closed_at AS closedAt, last_recipient_thread_ids AS lastRecipientThreadIds
  FROM rooms`;
const MEMBER_COLUMNS = `id, thread_id AS threadId,
  added_at AS addedAt, removed_at AS removedAt`;
const MESSAGE_SELECT = `SELECT m.id, m.room_id AS roomId, r.name AS roomName,
  m.thread_id AS threadId, m.group_id AS groupId, m.message_seq AS messageSeq,
  m.queued_message_id AS queuedMessageId, m.visible_text AS visibleText,
  m.quote_thread_id AS quoteThreadId, m.quote_message_seq AS quoteMessageSeq,
  m.dispatched_at AS dispatchedAt, m.created_at AS createdAt
  FROM room_messages m JOIN rooms r ON r.id = m.room_id`;

export class RoomsStore {
  constructor(private readonly db: Db) {}

  listRooms(): RoomRow[] {
    return (
      this.db
        .prepare(`${ROOM_SELECT} ORDER BY created_at ASC, id ASC`)
        .all() as RoomDbRow[]
    ).map(toRoomRow);
  }

  getRoom(roomId: string): RoomRow | null {
    const row = this.db.prepare(`${ROOM_SELECT} WHERE id = ?`).get(roomId) as
      RoomDbRow | undefined;
    return row ? toRoomRow(row) : null;
  }

  createRoom(args: { id: string; name: string; createdAt: number }): void {
    this.db
      .prepare("INSERT INTO rooms (id, name, created_at) VALUES (?, ?, ?)")
      .run(args.id, args.name, args.createdAt);
  }

  updateRoom(
    roomId: string,
    name: string | undefined,
    closedAt: number | null | undefined,
  ): void {
    this.db
      .prepare(
        `UPDATE rooms SET
           name = CASE WHEN ? THEN ? ELSE name END,
           closed_at = CASE WHEN ? THEN ? ELSE closed_at END
         WHERE id = ?`,
      )
      .run(
        name !== undefined ? 1 : 0,
        name ?? null,
        closedAt !== undefined ? 1 : 0,
        closedAt ?? null,
        roomId,
      );
  }

  setLastRecipients(roomId: string, threadIds: ReadonlyArray<string>): void {
    this.db
      .prepare("UPDATE rooms SET last_recipient_thread_ids = ? WHERE id = ?")
      .run(JSON.stringify(threadIds), roomId);
  }

  deleteRoom(roomId: string): void {
    this.db.transaction(() => {
      this.db.prepare("DELETE FROM room_messages WHERE room_id = ?").run(roomId);
      this.db.prepare("DELETE FROM room_members WHERE room_id = ?").run(roomId);
      this.db.prepare("DELETE FROM rooms WHERE id = ?").run(roomId);
    })();
  }

  listMembers(roomId: string): MemberRow[] {
    return this.db
      .prepare(
        `SELECT ${MEMBER_COLUMNS} FROM room_members
         WHERE room_id = ? ORDER BY added_at ASC, id ASC`,
      )
      .all(roomId) as MemberRow[];
  }

  listActiveMembers(roomId: string): MemberRow[] {
    return this.db
      .prepare(
        `SELECT ${MEMBER_COLUMNS} FROM room_members
         WHERE room_id = ? AND removed_at IS NULL ORDER BY added_at ASC, id ASC`,
      )
      .all(roomId) as MemberRow[];
  }

  getActiveMember(roomId: string, threadId: string): MemberRow | null {
    const row = this.db
      .prepare(
        `SELECT ${MEMBER_COLUMNS} FROM room_members
         WHERE room_id = ? AND thread_id = ? AND removed_at IS NULL`,
      )
      .get(roomId, threadId) as MemberRow | undefined;
    return row ?? null;
  }

  addMember(roomId: string, threadId: string, at: number): void {
    if (this.getActiveMember(roomId, threadId)) return;
    this.db
      .prepare(
        `INSERT INTO room_members (room_id, thread_id, added_at, removed_at)
         VALUES (?, ?, ?, NULL)
         ON CONFLICT(room_id, thread_id) DO UPDATE SET removed_at = NULL`,
      )
      .run(roomId, threadId, at);
  }

  removeMember(roomId: string, threadId: string, at: number): void {
    this.db
      .prepare(
        `UPDATE room_members SET removed_at = ?
         WHERE room_id = ? AND thread_id = ? AND removed_at IS NULL`,
      )
      .run(at, roomId, threadId);
  }

  roomsForThread(threadId: string): string[] {
    return this.db
      .prepare(
        "SELECT room_id FROM room_members WHERE thread_id = ? ORDER BY room_id ASC",
      )
      .pluck()
      .all(threadId) as string[];
  }

  allMemberThreadIds(): string[] {
    return this.db
      .prepare("SELECT DISTINCT thread_id FROM room_members ORDER BY thread_id ASC")
      .pluck()
      .all() as string[];
  }

  purgeThread(threadId: string): string[] {
    const affectedRooms = this.roomsForThread(threadId);
    this.db.transaction(() => {
      this.db.prepare("DELETE FROM room_messages WHERE thread_id = ?").run(threadId);
      this.db.prepare("DELETE FROM room_members WHERE thread_id = ?").run(threadId);
    })();
    return affectedRooms;
  }

  getContextBuiltAt(roomId: string, threadId: string): number | null {
    return (
      (this.db
        .prepare(
          "SELECT context_built_at FROM room_members WHERE room_id = ? AND thread_id = ?",
        )
        .pluck()
        .get(roomId, threadId) as number | null | undefined) ?? null
    );
  }

  setContextBuiltAt(roomId: string, threadId: string, builtAt: number): void {
    this.db
      .prepare(
        "UPDATE room_members SET context_built_at = ? WHERE room_id = ? AND thread_id = ?",
      )
      .run(builtAt, roomId, threadId);
  }

  insertMessageMetadata(args: Omit<MessageMetadataRow, "id" | "roomName">): void {
    this.db
      .prepare(
        `INSERT INTO room_messages (
           room_id, thread_id, group_id, message_seq, queued_message_id,
           visible_text, quote_thread_id, quote_message_seq, dispatched_at,
           created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        args.roomId,
        args.threadId,
        args.groupId,
        args.messageSeq,
        args.queuedMessageId,
        args.visibleText,
        args.quoteThreadId,
        args.quoteMessageSeq,
        args.dispatchedAt,
        args.createdAt,
      );
  }

  markQueuedDispatched(queuedMessageId: string, at: number): void {
    this.db
      .prepare(
        `UPDATE room_messages SET dispatched_at = COALESCE(dispatched_at, ?)
         WHERE queued_message_id = ?`,
      )
      .run(at, queuedMessageId);
  }

  deleteMessageByQueuedId(queuedMessageId: string): void {
    this.db
      .prepare("DELETE FROM room_messages WHERE queued_message_id = ?")
      .run(queuedMessageId);
  }

  setMatchedMessageSeq(metadataId: number, messageSeq: number, at: number): void {
    this.db
      .prepare(
        `UPDATE room_messages SET message_seq = ?, dispatched_at = COALESCE(dispatched_at, ?)
         WHERE id = ? AND message_seq IS NULL`,
      )
      .run(messageSeq, at, metadataId);
  }

  messageRowsForThread(threadId: string): MessageMetadataRow[] {
    return this.db
      .prepare(`${MESSAGE_SELECT} WHERE m.thread_id = ? ORDER BY m.id ASC`)
      .all(threadId) as MessageMetadataRow[];
  }

  messageRowsForQueuedId(queuedMessageId: string): MessageMetadataRow | null {
    const row = this.db
      .prepare(
        `${MESSAGE_SELECT} WHERE m.queued_message_id = ? ORDER BY m.id DESC LIMIT 1`,
      )
      .get(queuedMessageId) as MessageMetadataRow | undefined;
    return row ?? null;
  }

  hasRoomMessages(threadId: string): boolean {
    return !!this.db
      .prepare("SELECT 1 FROM room_messages WHERE thread_id = ? LIMIT 1")
      .get(threadId);
  }

  lastMessagedAtByThread(roomId: string): Map<string, number> {
    const rows = this.db
      .prepare(
        `SELECT thread_id AS threadId, MAX(created_at) AS lastAt
         FROM room_messages WHERE room_id = ? GROUP BY thread_id`,
      )
      .all(roomId) as Array<{ threadId: string; lastAt: number }>;
    return new Map(rows.map((row) => [row.threadId, row.lastAt]));
  }

  raiseLastReplyAt(roomId: string, threadId: string, at: number): boolean {
    return (
      this.db
        .prepare(
          `UPDATE room_members SET last_reply_at = MAX(last_reply_at, ?)
           WHERE room_id = ? AND thread_id = ? AND last_reply_at < ?`,
        )
        .run(at, roomId, threadId, at).changes > 0
    );
  }

  markThreadRead(roomId: string, threadId: string, at: number): boolean {
    return (
      this.db
        .prepare(
          `UPDATE room_members SET read_at = MAX(read_at, ?)
           WHERE room_id = ? AND thread_id = ? AND read_at < ?`,
        )
        .run(at, roomId, threadId, at).changes > 0
    );
  }

  getReadAt(roomId: string, threadId: string): number {
    return (
      (this.db
        .prepare("SELECT read_at FROM room_members WHERE room_id = ? AND thread_id = ?")
        .pluck()
        .get(roomId, threadId) as number | undefined) ?? 0
    );
  }

  hasUnreadInRoom(roomId: string): boolean {
    return !!this.db
      .prepare(
        `SELECT 1 FROM room_members
         WHERE room_id = ? AND removed_at IS NULL AND last_reply_at > read_at LIMIT 1`,
      )
      .get(roomId);
  }

  hasUnreadInOtherRoom(threadId: string, excludeRoomId: string): boolean {
    return !!this.db
      .prepare(
        `SELECT 1 FROM room_members
         WHERE thread_id = ? AND room_id != ? AND removed_at IS NULL
           AND last_reply_at > read_at LIMIT 1`,
      )
      .get(threadId, excludeRoomId);
  }
}
