const jwt = require('jsonwebtoken');
const pool = require('../config/db');

const JWT_SECRET = process.env.JWT_SECRET || 'leetcode-tracker-super-jwt-secret-key-2026-prod-grade';
const JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'leetcode-tracker-refresh-jwt-secret-key-2026-prod-grade';

// In-memory cache for authenticated users to avoid flooding the DB on concurrent requests
const userCache = new Map();
const USER_CACHE_TTL = 60 * 1000; // 60s

async function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.split(' ')[1] : req.cookies?.token;

  if (!token) {
    return res.status(401).json({ error: 'Authentication required.' });
  }

  // 1. Verify cryptographic token signature first
  let decoded;
  try {
    decoded = jwt.verify(token, JWT_SECRET);
  } catch (jwtErr: any) {
    console.error('JWT signature verification failed:', jwtErr.message);
    return res.status(401).json({ error: 'Token expired or invalid. Please log in again.' });
  }

  // 2. Check in-memory user cache
  const cached = userCache.get(decoded.userId);
  if (cached && (Date.now() - cached.cachedAt < USER_CACHE_TTL)) {
    req.user = cached.user;
    return next();
  }

  // 3. Query DB for user details & active status
  try {
    const [users] = await pool.query(
      `SELECT u.id, u.name, u.email, u.role, u.department_id, u.is_active, d.name AS department_name, d.code AS department_code 
       FROM users u 
       LEFT JOIN departments d ON u.department_id = d.id 
       WHERE u.id = ? LIMIT 1`,
      [decoded.userId]
    );

    if (users.length > 0 && users[0].is_active) {
      req.user = users[0];
      userCache.set(decoded.userId, { user: users[0], cachedAt: Date.now() });
      return next();
    } else {
      return res.status(401).json({ error: 'User account not found or deactivated.' });
    }
  } catch (dbErr: any) {
    // If DB is busy or timed out, do NOT log user out with 401
    console.error('[Auth] Database error during token authentication:', dbErr.message);
    if (cached) {
      // Graceful fallback to cached user even if slightly stale
      req.user = cached.user;
      return next();
    }
    return res.status(503).json({ error: 'Database service temporarily busy. Please retry.' });
  }
}

function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const normalizedRole = req.user.role.toUpperCase();
    const normalizedAllowed = allowedRoles.map(r => r.toUpperCase());

    if (!normalizedAllowed.includes(normalizedRole)) {
      return res.status(403).json({ 
        error: `Access forbidden for role '${req.user.role}'. Required: ${allowedRoles.join(' or ')}.` 
      });
    }

    next();
  };
}

module.exports = {
  authenticateToken,
  requireRole,
  JWT_SECRET,
  JWT_REFRESH_SECRET
};

// Trigger nodemon restart
