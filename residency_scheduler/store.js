'use strict';

const { DatabaseSync } = require('node:sqlite');
const Model = require('./model');

const { Problem, settingsFor, homeAssistant, owns } = require('./calendar');
class Store {
  constructor(file, settings, transact) {
    this.settings = settings;
    this.transact = transact;
    this.busy = false;
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS schedule(
        id INTEGER PRIMARY KEY CHECK (id=1), revision INTEGER NOT NULL, plan TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS receipts(
        day TEXT PRIMARY KEY, details TEXT NOT NULL, status TEXT NOT NULL
        CHECK (status IN ('pending','submitted','uncertain'))
      );
      UPDATE receipts SET status='uncertain' WHERE status='pending';
    `);
    this.db.prepare('INSERT OR IGNORE INTO schedule VALUES (1,0,?)').run(JSON.stringify(Model.freshPlan()));
  }
  close() {
    this.db.close();
  }
  raw(date) {
    const row = this.db.prepare('SELECT details,status FROM receipts WHERE day=?').get(date);
    return row && { ...JSON.parse(row.details), status: row.status };
  }
  read() {
    const { revision, plan } = this.db.prepare('SELECT revision,plan FROM schedule WHERE id=1').get();
    const receipts = {};
    for (const { day, details, status } of this.db.prepare('SELECT * FROM receipts').all()) {
      const record = JSON.parse(details);
      const { date, preset, start, end, zone, target } = record;
      const editable =
        status === 'submitted' && this.settings.zone === zone && owns(record, this.settings.target);
      // No live UID, reference or journal data is exposed to the browser.
      receipts[day] = {
        date,
        preset,
        start,
        end,
        zone,
        target,
        status,
        editable,
        description: Model.DESCRIPTION,
      };
    }
    return { settings: this.settings, revision, plan: JSON.parse(plan), receipts };
  }
  checkRevision(revision) {
    if (this.busy) throw new Problem(409, 'A calendar change is in progress. Reload after it finishes.');
    const state = this.read();
    if (state.revision !== revision)
      throw new Problem(409, 'The schedule changed in another window. Reload to review it.');
    return state;
  }
  update(plan, revision) {
    const op = this.db.prepare('UPDATE schedule SET plan=?,revision=revision+1 WHERE id=1 AND revision=?');
    if (op.run(JSON.stringify(plan), revision).changes !== 1)
      throw new Problem(409, 'Reload to see the latest schedule.');
  }
  save(input) {
    Model.fields(input, ['plan', 'revision']);
    const state = this.checkRevision(input.revision);
    Model.validatePlan(input.plan, state.receipts, state.plan);
    this.update(input.plan, input.revision);
    return this.read();
  }
  async commit(input) {
    if (!this.settings.enabled || !this.transact) throw new Problem(403, 'Calendar changes are disabled.');
    const state = this.checkRevision(input.revision);
    const next = Model.prepare(state, input);
    const date = input.date;
    const old = this.raw(date);
    if (old && (old.status !== 'submitted' || old.date !== date || !owns(old, this.settings.target)))
      throw new Problem(409, 'No verified record for this date.');
    let started = false;
    const journal = (phase, candidate) => {
      const record = { ...(candidate || old), operation: { phase, old: old || null } };
      const data = JSON.stringify(record);
      if (started) {
        this.db.prepare("UPDATE receipts SET details=? WHERE day=? AND status='pending'").run(data, date);
        return;
      }
      this.db.exec('BEGIN IMMEDIATE');
      try {
        delete state.plan.drafts[date];
        if (state.plan.pending) delete state.plan.pending[date];
        this.update(state.plan, state.revision);
        this.db
          .prepare(
            "INSERT INTO receipts VALUES (?,?,'pending') ON CONFLICT(day) DO UPDATE SET details=excluded.details,status='pending'"
          )
          .run(date, data);
        this.db.exec('COMMIT');
        started = true;
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
    };
    this.busy = true;
    try {
      const confirmed = await this.transact({ date, old, next }, journal);
      if (!started) throw new Error('Missing local record.');
      if (input.action === 'remove' && confirmed === null && old)
        this.db.prepare("DELETE FROM receipts WHERE day=? AND status='pending'").run(date);
      else if (
        input.action !== 'remove' &&
        confirmed?.date === date &&
        owns(confirmed, this.settings.target)
      )
        this.db
          .prepare("UPDATE receipts SET details=?,status='submitted' WHERE day=? AND status='pending'")
          .run(JSON.stringify(confirmed), date);
      else throw new Error('Unconfirmed shift.');
      return this.read();
    } catch (error) {
      if (!started) {
        if (error instanceof Problem) throw error;
        throw new Problem(502, 'Cannot verify the calendar. No change was sent.');
      }
      // The persisted operation keeps both records when replacement failed.
      // Neither a network failure nor a restart permits a second write.
      this.db.prepare("UPDATE receipts SET status='uncertain' WHERE day=?").run(date);
      return this.read();
    } finally {
      this.busy = false;
    }
  }
}
module.exports = { Store, settingsFor, homeAssistant, Problem };
