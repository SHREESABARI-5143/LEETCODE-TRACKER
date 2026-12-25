const { Pool } = require('pg');
require('dotenv').config();

// PostgreSQL Connection Pool using DATABASE_URL or environment variables
// Use 127.0.0.1 to avoid Windows IPv6 resolution delay (::1)
const rawDbUrl = process.env.DATABASE_URL || 'postgresql://postgres:postgrespassword@localhost:5432/codetrack_db?schema=public';
const connectionString = rawDbUrl.includes('localhost') ? rawDbUrl.replace('localhost', '127.0.0.1') : rawDbUrl;

const pool = new Pool({
  connectionString,
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 20000,
});

// Catch errors on idle clients so they don't terminate unexpectedly or cause unhandled rejections
pool.on('error', (err: any) => {
  console.error('[PostgreSQL Pool Error]:', err.message);
});

/**
 * Helper to translate MySQL-style '?' placeholders into PostgreSQL '$1, $2, $3' placeholders.
 */
function translatePlaceholders(sql: string): string {
  let paramIndex = 1;
  return sql.replace(/\?/g, () => `$${paramIndex++}`);
}

/**
 * Helper to convert MySQL 'ON DUPLICATE KEY UPDATE' to PostgreSQL 'ON CONFLICT ... DO UPDATE SET'
 */
function translateQuerySyntax(sql: string): string {
  let converted = sql;
  
  // Replace MySQL backticks with PostgreSQL quotes
  converted = converted.replace(/`([^`]+)`/g, '"$1"');

  // Replace NOW() and CURDATE()
  converted = converted.replace(/NOW\(\)/gi, 'CURRENT_TIMESTAMP');
  converted = converted.replace(/CURDATE\(\)/gi, 'CURRENT_DATE');

  // Replace DATE_SUB(...) and DATE_FORMAT(...)
  converted = converted.replace(/DATE_SUB\(([^,]+),\s*INTERVAL\s+(\d+)\s+DAY\)/gi, "($1 - INTERVAL '$2 days')");
  converted = converted.replace(/DATE_SUB\(([^,]+),\s*INTERVAL\s+(\d+)\s+HOUR\)/gi, "($1 - INTERVAL '$2 hours')");
  converted = converted.replace(/DATE_FORMAT\(([^,]+),\s*'%Y-%m-%d'\)/gi, "TO_CHAR($1, 'YYYY-MM-DD')");

  // Replace boolean = 1 or = 0 comparisons for PostgreSQL
  converted = converted.replace(/\b(is_active|solved|checksum_valid|needs_department_assignment)\s*=\s*1\b/gi, '$1 = true');
  converted = converted.replace(/\b(is_active|solved|checksum_valid|needs_department_assignment)\s*=\s*0\b/gi, '$1 = false');

  return converted;
}

/**
 * Helper to process query SQL and parameters, expanding array arguments for IN (?) clauses
 * and converting MySQL '?' placeholders to PostgreSQL '$1, $2, ...'.
 */
function processSqlAndParams(text: string, params?: any[]): { sql: string; queryParams?: any[] } {
  let sql = translateQuerySyntax(text);
  let queryParams = params;

  if (queryParams && Array.isArray(queryParams)) {
    let newParams: any[] = [];
    let paramIdx = 0;
    sql = sql.replace(/\?/g, () => {
      if (paramIdx >= queryParams!.length) return '?';
      const val = queryParams![paramIdx++];
      if (Array.isArray(val)) {
        if (val.length === 0) {
          return 'NULL';
        }
        newParams.push(...val);
        return val.map(() => '?').join(', ');
      } else {
        newParams.push(val);
        return '?';
      }
    });
    queryParams = newParams;
    sql = translatePlaceholders(sql);
  }

  return { sql, queryParams };
}

/**
 * Enhanced query method on pool supporting both array-style and standard postgres result returns
 */
const tenant=require('../platform/context');
const activity=require('../platform/activity');
async function scopedQuery(sql,params){
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL search_path TO '+tenant.schema(tenant.current()));
    await activity.bind(client);
    const result=await client.query(sql,params);
    await client.query('COMMIT');
    return result;
  } catch(e){await client.query('ROLLBACK');throw e;}
  finally{client.release();}
}
const originalQuery = pool.query.bind(pool);

pool.query = async function (text: any, params?: any): Promise<any> {
  let sql = text;
  let queryParams = params;

  if (typeof text === 'string') {
    const processed = processSqlAndParams(text, queryParams);
    sql = processed.sql;
    queryParams = processed.queryParams;
  }

  const result = await (tenant.current()===1 && !(activity.current() && /^\s*(UPDATE|INSERT|DELETE|WITH)\b/i.test(sql)) ? originalQuery : scopedQuery)(sql, queryParams);
  // Return mysql2-style tuple array format [rows, fields] for code compatibility, while attaching pg result properties
  const rows: any = result.rows || [];
  rows.affectedRows = result.rowCount || 0;
  rows.insertId = result.rows && result.rows[0] && result.rows[0].id ? result.rows[0].id : null;
  rows.rowCount = result.rowCount || 0;
  return [rows, result.fields || []];
};

/**
 * Connection wrapper for transactions and explicit client acquisitions
 */
pool.getConnection = async function (): Promise<any> {
  const client = await pool.connect();

  const college=tenant.current();
  let transaction=false;
  async function begin(){
    await client.query('BEGIN');
    transaction=true;
    await client.query('SET LOCAL search_path TO '+tenant.schema(college));
    await activity.bind(client);
  }
  const connWrapper = {
    query: async function (text: any, params?: any): Promise<any> {
      let sql = text;
      let queryParams = params;
      if (typeof text === 'string') {
        const processed = processSqlAndParams(text, queryParams);
        sql = processed.sql;
        queryParams = processed.queryParams;
      }
      if (/^BEGIN$/i.test(sql)) return begin();
      if (!transaction && college!==1) throw Error('College connection requires transaction');
      const result = await client.query(sql, queryParams);
      if (/^(COMMIT|ROLLBACK)$/i.test(sql)) transaction=false;
      const rows: any = result.rows || [];
      rows.affectedRows = result.rowCount || 0;
      rows.insertId = result.rows && result.rows[0] && result.rows[0].id ? result.rows[0].id : null;
      rows.rowCount = result.rowCount || 0;
      return [rows, result.fields || []];
    },
    beginTransaction: async function () {
      await begin();
    },
    commit: async function () {
      await client.query('COMMIT'); transaction=false;
    },
    rollback: async function () {
      await client.query('ROLLBACK'); transaction=false;
    },
    release: function () {
      client.release(transaction);
    }
  };

  return connWrapper;
};

/**
 * PostgreSQL Schema Migrations
 */
async function runMigrations(external=null) {
  console.log('[PostgreSQL] Checking schema & executing idempotent migrations...');
  const conn = external || await pool.getConnection();

  try {
    if(!external) await conn.query('BEGIN');
    if(tenant.current()===1) await conn.query(require('fs').readFileSync(require('path').join(__dirname,'../platform/schema.sql'),'utf8'));

    // 1. departments
    await conn.query(`
      CREATE TABLE IF NOT EXISTS departments (
        id SERIAL PRIMARY KEY,
        name VARCHAR(120) NOT NULL UNIQUE,
        code VARCHAR(20) NOT NULL UNIQUE,
        created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // 2. users
    await conn.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        name VARCHAR(120) NOT NULL,
        email VARCHAR(150) NOT NULL UNIQUE,
        password_hash VARCHAR(255) NOT NULL,
        role VARCHAR(20) NOT NULL,
        department_id INT DEFAULT NULL REFERENCES departments(id) ON DELETE SET NULL,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        last_login_at TIMESTAMPTZ DEFAULT NULL,
        created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_user_role ON users (role);
      CREATE INDEX IF NOT EXISTS idx_user_dept ON users (department_id);
    `);

    // 3. proctors
    await conn.query(`
      CREATE TABLE IF NOT EXISTS proctors (
        id SERIAL PRIMARY KEY,
        user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        full_name VARCHAR(150) NOT NULL,
        normalized_name VARCHAR(150) NOT NULL UNIQUE,
        designation VARCHAR(50) DEFAULT NULL,
        department VARCHAR(50) DEFAULT NULL,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_proctor_user ON proctors (user_id);
      CREATE INDEX IF NOT EXISTS idx_proctor_normalized ON proctors (normalized_name);
    `);

    // 4. proctor_aliases
    await conn.query(`
      CREATE TABLE IF NOT EXISTS proctor_aliases (
        id SERIAL PRIMARY KEY,
        proctor_id INT NOT NULL REFERENCES proctors(id) ON DELETE CASCADE,
        alias_normalized VARCHAR(150) NOT NULL UNIQUE,
        created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_alias ON proctor_aliases (alias_normalized);
    `);

    // 5. students
    await conn.query(`
      CREATE TABLE IF NOT EXISTS students (
        id SERIAL PRIMARY KEY,
        roll_number VARCHAR(30) NOT NULL UNIQUE,
        name VARCHAR(120) NOT NULL,
        year_of_study SMALLINT NOT NULL DEFAULT 1,
        placement_status VARCHAR(50) NOT NULL DEFAULT 'Placement',
        leetcode_username VARCHAR(120) NOT NULL UNIQUE,
        section VARCHAR(20) NOT NULL DEFAULT 'A',
        department_id INT DEFAULT NULL REFERENCES departments(id) ON DELETE SET NULL,
        proctor_id INT DEFAULT NULL REFERENCES proctors(id) ON DELETE SET NULL,
        sync_status VARCHAR(20) NOT NULL DEFAULT 'Pending',
        last_synced_at TIMESTAMPTZ DEFAULT NULL,
        needs_department_assignment BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
      );
      ALTER TABLE students ADD COLUMN IF NOT EXISTS section VARCHAR(20) NOT NULL DEFAULT 'A';
      ALTER TABLE students ADD COLUMN IF NOT EXISTS profile_link TEXT;
      CREATE INDEX IF NOT EXISTS idx_year_of_study ON students (year_of_study);
      CREATE INDEX IF NOT EXISTS idx_roll_number ON students (roll_number);
      CREATE INDEX IF NOT EXISTS idx_leetcode_username ON students (leetcode_username);
      CREATE INDEX IF NOT EXISTS idx_sync_status ON students (sync_status);
      CREATE INDEX IF NOT EXISTS idx_student_dept ON students (department_id);
      CREATE INDEX IF NOT EXISTS idx_student_proctor ON students (proctor_id);
      CREATE INDEX IF NOT EXISTS idx_student_section ON students (section);
    `);

    // 6. leetcode_stats
    await conn.query(`
      CREATE TABLE IF NOT EXISTS leetcode_stats (
        student_id INT PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE,
        easy_solved INT NOT NULL DEFAULT 0,
        medium_solved INT NOT NULL DEFAULT 0,
        hard_solved INT NOT NULL DEFAULT 0,
        total_solved INT NOT NULL DEFAULT 0,
        ranking INT DEFAULT NULL,
        contest_rating NUMERIC(10,2) DEFAULT NULL,
        contest_global_rank INT DEFAULT NULL,
        daily_start_total INT NOT NULL DEFAULT 0,
        baseline_cycle VARCHAR(20) DEFAULT NULL,
        baseline_updated_at TIMESTAMPTZ DEFAULT NULL,
        daily_solved INT DEFAULT NULL,
        weekly_solved INT NOT NULL DEFAULT 0,
        monthly_solved INT NOT NULL DEFAULT 0,
        last_fetch_status VARCHAR(50) NOT NULL DEFAULT 'OK',
        last_fetch_error TEXT DEFAULT NULL,
        checksum_valid BOOLEAN NOT NULL DEFAULT TRUE,
        updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_total_solved ON leetcode_stats (total_solved);
      CREATE INDEX IF NOT EXISTS idx_ranking ON leetcode_stats (ranking);
    `);

    // 7. ranking_snapshots
    await conn.query(`
      CREATE TABLE IF NOT EXISTS ranking_snapshots (
        id BIGSERIAL PRIMARY KEY,
        student_id INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
        snapshot_date DATE NOT NULL,
        ranking INT DEFAULT NULL,
        total_solved INT NOT NULL DEFAULT 0,
        easy_solved INT NOT NULL DEFAULT 0,
        medium_solved INT NOT NULL DEFAULT 0,
        hard_solved INT NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT uq_student_date UNIQUE (student_id, snapshot_date)
      );
      CREATE INDEX IF NOT EXISTS idx_snapshot_date ON ranking_snapshots (snapshot_date);
      CREATE INDEX IF NOT EXISTS idx_snapshot_student ON ranking_snapshots (student_id);
    `);

    // 8. question_lists
    await conn.query(`
      CREATE TABLE IF NOT EXISTS question_lists (
        id SERIAL PRIMARY KEY,
        name VARCHAR(150) NOT NULL,
        contest_number INT DEFAULT NULL,
        contest_type VARCHAR(20) DEFAULT NULL,
        department_id INT DEFAULT NULL REFERENCES departments(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_qlist_dept ON question_lists (department_id);
    `);

    // 9. question_list_items
    await conn.query(`
      CREATE TABLE IF NOT EXISTS question_list_items (
        id SERIAL PRIMARY KEY,
        question_list_id INT NOT NULL REFERENCES question_lists(id) ON DELETE CASCADE,
        input_title VARCHAR(255) NOT NULL,
        resolved_slug VARCHAR(255) DEFAULT NULL,
        resolved_title VARCHAR(255) DEFAULT NULL,
        difficulty VARCHAR(20) DEFAULT NULL,
        resolution_status VARCHAR(30) NOT NULL DEFAULT 'Unresolved',
        resolution_candidates JSONB DEFAULT NULL,
        created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_qitem_list ON question_list_items (question_list_id);
    `);

    // 10. student_question_status
    await conn.query(`
      CREATE TABLE IF NOT EXISTS student_question_status (
        id SERIAL PRIMARY KEY,
        student_id INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
        question_list_item_id INT NOT NULL REFERENCES question_list_items(id) ON DELETE CASCADE,
        solved BOOLEAN NOT NULL DEFAULT FALSE,
        solved_at TIMESTAMPTZ DEFAULT NULL,
        checked_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
        verified_via VARCHAR(50) DEFAULT 'graphql_progress_check',
        CONSTRAINT uq_student_question UNIQUE (student_id, question_list_item_id)
      );
      CREATE INDEX IF NOT EXISTS idx_sqs_student ON student_question_status (student_id);
      CREATE INDEX IF NOT EXISTS idx_sqs_item ON student_question_status (question_list_item_id);
    `);

    // 10b. student_contest_ranks
    await conn.query(`
      CREATE TABLE IF NOT EXISTS student_contest_ranks (
        id SERIAL PRIMARY KEY,
        student_id INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
        question_list_id INT NOT NULL REFERENCES question_lists(id) ON DELETE CASCADE,
        contest_rank INT DEFAULT NULL,
        score INT DEFAULT NULL,
        finish_time INT DEFAULT NULL,
        updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT uq_student_contest_rank UNIQUE (student_id, question_list_id)
      );
      CREATE INDEX IF NOT EXISTS idx_scr_student ON student_contest_ranks (student_id);
      CREATE INDEX IF NOT EXISTS idx_scr_qlist ON student_contest_ranks (question_list_id);
    `);

    // 11. upload_history
    await conn.query(`
      CREATE TABLE IF NOT EXISTS upload_history (
        id SERIAL PRIMARY KEY,
        file_name VARCHAR(255) NOT NULL,
        department_id INT DEFAULT NULL REFERENCES departments(id) ON DELETE SET NULL,
        year_of_study SMALLINT DEFAULT NULL,
        total_records INT NOT NULL DEFAULT 0,
        successful_records INT NOT NULL DEFAULT 0,
        failed_records INT NOT NULL DEFAULT 0,
        error_report JSONB DEFAULT NULL,
        created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_upload_dept ON upload_history (department_id);
    `);

    // 12. proctor_assignment_history
    await conn.query(`
      CREATE TABLE IF NOT EXISTS proctor_assignment_history (
        id SERIAL PRIMARY KEY,
        student_id INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
        old_proctor_id INT DEFAULT NULL REFERENCES proctors(id) ON DELETE SET NULL,
        new_proctor_id INT NOT NULL REFERENCES proctors(id) ON DELETE CASCADE,
        changed_by INT DEFAULT NULL,
        source VARCHAR(50) NOT NULL DEFAULT 'excel',
        changed_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // 13. import_logs
    await conn.query(`
      CREATE TABLE IF NOT EXISTS import_logs (
        id SERIAL PRIMARY KEY,
        uploaded_by INT DEFAULT NULL,
        file_name VARCHAR(255) NOT NULL,
        total INT NOT NULL DEFAULT 0,
        mapped INT NOT NULL DEFAULT 0,
        unmatched INT NOT NULL DEFAULT 0,
        errors INT NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // 14. alerts
    await conn.query(`
      CREATE TABLE IF NOT EXISTS alerts (
        id SERIAL PRIMARY KEY,
        student_id INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
        proctor_id INT DEFAULT NULL REFERENCES proctors(id) ON DELETE SET NULL,
        department_id INT DEFAULT NULL REFERENCES departments(id) ON DELETE SET NULL,
        alert_type VARCHAR(50) NOT NULL DEFAULT 'inactivity_3_days',
        title VARCHAR(255) NOT NULL,
        message TEXT NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'Unacknowledged',
        created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
        acknowledged_at TIMESTAMPTZ DEFAULT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_alerts_student ON alerts (student_id);
      CREATE INDEX IF NOT EXISTS idx_alerts_proctor ON alerts (proctor_id);
      CREATE INDEX IF NOT EXISTS idx_alerts_dept ON alerts (department_id);
      CREATE INDEX IF NOT EXISTS idx_alerts_status ON alerts (status);
    `);

    // 15. daily_activity
    await conn.query(`
      CREATE TABLE IF NOT EXISTS daily_activity (
        id SERIAL PRIMARY KEY,
        student_id INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
        activity_date DATE NOT NULL,
        solved_count INT NOT NULL DEFAULT 0,
        submissions_count INT NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT uq_student_activity_date UNIQUE (student_id, activity_date)
      );
      CREATE INDEX IF NOT EXISTS idx_daily_act_student ON daily_activity (student_id);
      CREATE INDEX IF NOT EXISTS idx_daily_act_date ON daily_activity (activity_date);
    `);

    // 16. leetcode_id_history
    await conn.query(`
      CREATE TABLE IF NOT EXISTS leetcode_id_history (
        id SERIAL PRIMARY KEY,
        student_id INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
        old_username VARCHAR(120) DEFAULT NULL,
        new_username VARCHAR(120) NOT NULL,
        old_profile_link VARCHAR(255) DEFAULT NULL,
        new_profile_link VARCHAR(255) DEFAULT NULL,
        changed_by INT DEFAULT NULL REFERENCES users(id) ON DELETE SET NULL,
        source VARCHAR(50) NOT NULL DEFAULT 'manual',
        changed_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_lc_hist_student ON leetcode_id_history (student_id);
      CREATE INDEX IF NOT EXISTS idx_lc_hist_changed_at ON leetcode_id_history (changed_at DESC);
    `);

    // One rule for bulk sync, single profiles, contest sync and scheduled rollover.
    // PostgreSQL serializes updates per student, even across two Render processes.
    await conn.query(`
      ALTER TABLE leetcode_stats ADD COLUMN IF NOT EXISTS last_total_at TIMESTAMPTZ;
      CREATE OR REPLACE FUNCTION codetrack_daily_count() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        IF TG_OP = 'INSERT' THEN
          IF NEW.baseline_cycle IS NOT NULL AND NEW.last_fetch_status='OK' THEN
            NEW.last_total_at := statement_timestamp();
          END IF;
          RETURN NEW;
        END IF;
        IF NEW.baseline_cycle IS NULL AND NEW.last_fetch_status='Pending' THEN
          RETURN NEW;
        END IF;
        IF NEW.baseline_cycle < OLD.baseline_cycle THEN
          RETURN NULL;
        END IF;
        IF NEW.last_fetch_status <> 'OK' THEN
          OLD.last_fetch_status := NEW.last_fetch_status;
          OLD.last_fetch_error := NEW.last_fetch_error;
          RETURN OLD;
        END IF;
        NEW.last_total_at := statement_timestamp();
        IF OLD.baseline_cycle IS NULL THEN
          NEW.daily_start_total := NEW.total_solved;
          NEW.baseline_updated_at := NEW.last_total_at;
          NEW.daily_solved := NULL;
          RETURN NEW;
        ELSIF NEW.baseline_cycle = OLD.baseline_cycle THEN
          NEW.daily_start_total := OLD.daily_start_total;
          NEW.baseline_updated_at := OLD.baseline_updated_at;
        ELSE
          NEW.daily_start_total := OLD.total_solved;
          NEW.baseline_updated_at := OLD.last_total_at;
        END IF;
        NEW.daily_solved := GREATEST(0, NEW.total_solved - NEW.daily_start_total);
        RETURN NEW;
      END $$;
      CREATE OR REPLACE TRIGGER codetrack_total_write
        BEFORE INSERT OR UPDATE OF total_solved ON leetcode_stats
        FOR EACH ROW EXECUTE FUNCTION codetrack_daily_count();

      CREATE OR REPLACE FUNCTION codetrack_changed_handle() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        UPDATE leetcode_stats SET baseline_cycle=NULL, daily_start_total=0,
          baseline_updated_at=NULL, last_total_at=NULL, daily_solved=NULL,
          last_fetch_status='Pending' WHERE student_id=NEW.id;
        RETURN NEW;
      END $$;
      CREATE OR REPLACE TRIGGER codetrack_handle_write AFTER UPDATE OF leetcode_username ON students
        FOR EACH ROW WHEN (lower(OLD.leetcode_username) IS DISTINCT FROM lower(NEW.leetcode_username))
        EXECUTE FUNCTION codetrack_changed_handle();
    `);

    await conn.query(`ALTER TABLE question_lists ADD COLUMN IF NOT EXISTS scheduled_end TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS sync_after TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS manual_questions BOOLEAN DEFAULT FALSE`);
    await require('../services/contestHistory').migrate(conn);
    await conn.query('ALTER TABLE students ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true; ALTER TABLE users ADD COLUMN IF NOT EXISTS student_id int UNIQUE REFERENCES students(id) ON DELETE CASCADE; ALTER TABLE users ADD COLUMN IF NOT EXISTS session_version int NOT NULL DEFAULT 1');
    await activity.triggers(conn);
    if(!external) await conn.query('COMMIT');
    console.log('[PostgreSQL] Schema verified & migrations completed successfully.');
  } catch (err) {
    if(!external) await conn.query('ROLLBACK');
    console.error('[PostgreSQL Migration Error]:', err);
    throw err;
  } finally {
    if(!external) conn.release();
  }
}

pool.runMigrations = runMigrations;

module.exports = pool;
