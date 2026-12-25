const bcrypt = require('bcrypt');
const pool = require('../config/db');

const SALT_ROUNDS = 12;
const { login, refreshToken } = require('../platform/access');
async function createUser(payload, creatorRole) {
  if (creatorRole !== 'ADMIN' && creatorRole !== 'HOD') {
    throw new Error('You do not have permission to create users.');
  }

  if (creatorRole === 'HOD' && payload.role?.toUpperCase() !== 'PROCTOR') {
    throw new Error('HODs can only create Proctor accounts.');
  }

  const { name, email, password, role, department_id } = payload;

  if (!name || !email || !password || !role) {
    throw new Error('Name, email, password, and role are required.');
  }

  const validRoles = ['ADMIN', 'PLACEMENT', 'HOD', 'PROCTOR'];
  const normalizedRole = role.toUpperCase();
  if (!validRoles.includes(normalizedRole)) {
    throw new Error(`Invalid role '${role}'. Must be one of: ${validRoles.join(', ')}`);
  }

  // Validate department requirements
  let finalDeptId = null;
  let finalDeptCode = null;
  if (['HOD', 'PROCTOR'].includes(normalizedRole)) {
    if (!department_id) {
      throw new Error(`A department is required for ${normalizedRole} accounts.`);
    }
    const [depts] = await pool.query('SELECT id, code FROM departments WHERE id = ?', [department_id]);
    if (depts.length === 0) {
      throw new Error('Specified department does not exist.');
    }
    finalDeptId = parseInt(department_id);
    finalDeptCode = depts[0].code;
  }

  if (!name.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))
    throw Error('Enter a name and valid email.');
  const [reserved] = await pool.query('SELECT 1 FROM public.ct_creators WHERE email=?', [
    email.trim().toLowerCase(),
  ]);
  if (reserved.length) throw Error('Protected account.');
  // Check email uniqueness
  const [existing] = await pool.query('SELECT id FROM users WHERE email = ?', [email.trim().toLowerCase()]);
  if (existing.length > 0) {
    throw new Error(`A user with email '${email}' already exists.`);
  }

  if (
    typeof password !== 'string' ||
    password.length < 14 ||
    Buffer.byteLength(password) > 72 ||
    password.toLowerCase() === email.trim().toLowerCase().split('@')[0]
  )
    throw Error('Use a unique password of 14–72 bytes.');
  const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);

  return require('../platform/billing').tx(async (conn) => {
    const [result] = await conn.query(
      `INSERT INTO users (name, email, password_hash, role, department_id, is_active, created_at)
     VALUES (?, ?, ?, ?, ?, TRUE, NOW()) RETURNING id`,
      [name.trim(), email.trim().toLowerCase(), passwordHash, normalizedRole, finalDeptId],
    );

    const userId = result.insertId;

    // If role is PROCTOR, we must create a record in the proctors table
    if (normalizedRole === 'PROCTOR') {
      const { normalizeProctorName } = require('../utils/nameNormalizer');
      const normalizedName = normalizeProctorName(name.trim());
      await conn.query(
        `INSERT INTO proctors (user_id, full_name, normalized_name, department, created_at) VALUES (?, ?, ?, ?, NOW())`,
        [userId, name.trim(), normalizedName, finalDeptCode],
      );
    }

    return {
      id: userId,
      name: name.trim(),
      email: email.trim().toLowerCase(),
      role: normalizedRole,
      departmentId: finalDeptId,
    };
  });
}

module.exports = {
  login,
  refreshToken,
  createUser,
};
